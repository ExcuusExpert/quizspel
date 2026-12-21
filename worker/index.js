import { DurableObject } from "cloudflare:workers";
import { TOPICS, getTopic } from "../shared/questions.js";
import { sendTuyaCommands, lightColorCommands, lightAmbientSceneCommands, lightOffCommands, tuyaConfigured } from "./tuya.js";

const ROOM_NAME = "main-quiz-room";
const TEAM_ROLES = new Set(["red", "blue"]);
const MAX_MESSAGE_LENGTH = 100_000;
const DRAWING_SECONDS = 40;
const DRAWING_GRACE_MS = 1500;
const FINALE_SECONDS = 180;
const FINALE_TURN_SECONDS = 10;

function freshGame() {
  return {
    status: "lobby",
    scores: { red: 0, blue: 0 },
    completedTopics: [],
    topicResults: {},
    selectedTopicId: null,
    questionIndex: 0,
    buzzedBy: null,
    answerShown: false,
    roundPoints: { red: 0, blue: 0 },
    drawingRound: null,
    flappyRound: null,
    finaleRound: null,
    lastEvent: { id: crypto.randomUUID(), type: "new-game" },
    lightMode: "normal",
    createdAt: Date.now()
  };
}

function json(data, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      "Cache-Control": "no-store"
    }
  });
}

function safeJsonParse(value) {
  try {
    return JSON.parse(value);
  } catch {
    return null;
  }
}

function sanitizeDrawing(value) {
  if (!value || typeof value !== "object" || !Array.isArray(value.strokes) || value.strokes.length > 100) return null;
  let totalPoints = 0;
  const strokes = [];
  for (const stroke of value.strokes) {
    if (!Array.isArray(stroke) || stroke.length < 1 || stroke.length > 300) return null;
    totalPoints += stroke.length;
    if (totalPoints > 1600) return null;
    const cleanStroke = [];
    for (const point of stroke) {
      if (!Array.isArray(point) || point.length !== 2) return null;
      const [x, y] = point;
      if (!Number.isInteger(x) || !Number.isInteger(y) || x < 0 || x > 1000 || y < 0 || y > 1000) return null;
      cleanStroke.push([x, y]);
    }
    strokes.push(cleanStroke);
  }
  return { strokes };
}

async function sameSecret(a, b) {
  const encoder = new TextEncoder();
  const [hashA, hashB] = await Promise.all([
    crypto.subtle.digest("SHA-256", encoder.encode(String(a))),
    crypto.subtle.digest("SHA-256", encoder.encode(String(b)))
  ]);
  const left = new Uint8Array(hashA);
  const right = new Uint8Array(hashB);
  let difference = 0;
  for (let i = 0; i < left.length; i += 1) difference |= left[i] ^ right[i];
  return difference === 0;
}

function routeToAsset(request, pathname) {
  const url = new URL(request.url);
  url.pathname = pathname;
  return new Request(url, request);
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);

    if (url.pathname === "/api/health") {
      return json({ ok: true, service: "quizspel-worker", websocket: "/ws" });
    }

    if (url.pathname === "/api/version") {
      const versionId = env.CF_VERSION_METADATA?.id;
      if (typeof versionId !== "string" || !versionId) {
        return json({ ok: false, error: "Cloudflare-buildversie is niet beschikbaar." }, 503);
      }
      return json({ ok: true, versionId });
    }

    if (url.pathname === "/api/score-state") {
      const room = env.QUIZ_ROOM.get(env.QUIZ_ROOM.idFromName(ROOM_NAME));
      return room.fetch("https://quiz-room.internal/score-state");
    }

    if (url.pathname === "/api/host-login" && request.method === "POST") {
      if (!env.HOST_PIN) {
        return json({ ok: false, error: "HOST_PIN ontbreekt. Stel deze in als Cloudflare secret." }, 503);
      }
      const body = await request.json().catch(() => null);
      if (!body || typeof body.pin !== "string" || !(await sameSecret(body.pin, env.HOST_PIN))) {
        return json({ ok: false, error: "Onjuiste pincode." }, 401);
      }
      const room = env.QUIZ_ROOM.get(env.QUIZ_ROOM.idFromName(ROOM_NAME));
      const token = crypto.randomUUID();
      const response = await room.fetch("https://quiz-room.internal/issue-host-token", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ token })
      });
      if (!response.ok) return json({ ok: false, error: "Hostsessie kon niet worden gestart." }, 500);
      return json({ ok: true, token });
    }

    if (url.pathname === "/ws") {
      if (request.headers.get("Upgrade")?.toLowerCase() !== "websocket") {
        return new Response("WebSocket upgrade required", { status: 426 });
      }
      const role = url.searchParams.get("role");
      if (role !== "host" && !TEAM_ROLES.has(role)) {
        return json({ ok: false, error: "Onbekende rol." }, 400);
      }
      const token = url.searchParams.get("token") || "";
      const room = env.QUIZ_ROOM.get(env.QUIZ_ROOM.idFromName(ROOM_NAME));
      const internalUrl = new URL("https://quiz-room.internal/connect");
      internalUrl.searchParams.set("role", role);
      if (role === "host") internalUrl.searchParams.set("token", token);
      return room.fetch(new Request(internalUrl, request));
    }

    if (url.pathname === "/") {
      return Response.redirect(new URL("/host", request.url), 302);
    }
    if (url.pathname === "/host") {
      return env.ASSETS.fetch(routeToAsset(request, "/host.html"));
    }
    if (url.pathname === "/score") {
      return env.ASSETS.fetch(routeToAsset(request, "/score.html"));
    }
    if (url.pathname === "/team-rood") {
      return env.ASSETS.fetch(routeToAsset(request, "/team-rood.html"));
    }
    if (url.pathname === "/team-blauw") {
      return env.ASSETS.fetch(routeToAsset(request, "/team-blauw.html"));
    }

    return env.ASSETS.fetch(request);
  }
};

export class QuizRoom extends DurableObject {
  constructor(ctx, env) {
    super(ctx, env);
    this.env = env;
    this.game = null;
    this.ready = this.ctx.blockConcurrencyWhile(async () => {
      this.game = (await this.ctx.storage.get("game")) || freshGame();
      this.hostToken = (await this.ctx.storage.get("hostToken")) || null;
      this.lightPreference = (await this.ctx.storage.get("lightPreference")) || "normal";
      this.lightEffect = (await this.ctx.storage.get("lightEffect")) || null;
      this.lightPhase = (await this.ctx.storage.get("lightPhase")) || 0;
      this.lightAlarmAt = (await this.ctx.storage.get("lightAlarmAt")) || null;
      this.lightRequestChain = Promise.resolve();
    });
  }

  async fetch(request) {
    await this.ready;
    await this.ensureIdleLight();
    const url = new URL(request.url);

    if (url.pathname === "/score-state" && request.method === "GET") {
      return json(this.publicState("score"));
    }

    if (url.pathname === "/issue-host-token" && request.method === "POST") {
      const body = await request.json().catch(() => null);
      if (!body || typeof body.token !== "string" || body.token.length < 20) {
        return json({ ok: false, error: "Ongeldige sessie." }, 400);
      }
      this.hostToken = body.token;
      await this.ctx.storage.put("hostToken", this.hostToken);
      for (const socket of this.ctx.getWebSockets("host")) {
        try { socket.close(4001, "Nieuwe hostsessie gestart"); } catch { /* socket is al gesloten */ }
      }
      return json({ ok: true });
    }

    if (url.pathname === "/connect") {
      const role = url.searchParams.get("role");
      if (role === "host" && (!this.hostToken || !(await sameSecret(url.searchParams.get("token") || "", this.hostToken)))) {
        return json({ ok: false, error: "Host niet geautoriseerd." }, 401);
      }
      if (role !== "host" && !TEAM_ROLES.has(role)) return json({ ok: false, error: "Onbekende rol." }, 400);

      // Per rol blijft maximaal één actieve verbinding over. Een opnieuw geopende telefoon vervangt de oude tab.
      for (const oldSocket of this.ctx.getWebSockets(role)) {
        try { oldSocket.close(4001, "Deze rol is op een ander scherm geopend"); } catch { /* negeren */ }
      }

      const pair = new WebSocketPair();
      const [client, server] = Object.values(pair);
      this.ctx.acceptWebSocket(server, [role]);
      server.serializeAttachment({ role, connectedAt: Date.now() });
      this.sendState(server);
      this.broadcastState();
      return new Response(null, { status: 101, webSocket: client });
    }

    return new Response("Not found", { status: 404 });
  }

  async ensureIdleLight() {
    const gameIsActive = this.game.status === "question" || this.game.status === "buzzed";
    const resultLightIsPlaying = this.lightEffect?.type === "result";
    const versionId = this.env.CF_VERSION_METADATA?.id;
    const savedSceneAttempt = versionId ? await this.ctx.storage.get("ambientSceneAttemptVersion") : null;
    const sceneNeedsRefresh = this.lightEffect?.type !== "ambient" || (versionId && savedSceneAttempt !== versionId);
    if (!gameIsActive && !resultLightIsPlaying && this.lightPreference !== "off" && tuyaConfigured(this.env) && sceneNeedsRefresh) {
      if (versionId) await this.ctx.storage.put("ambientSceneAttemptVersion", versionId);
      await this.setLightEffect("ambient");
    }
  }

  async webSocketMessage(socket, rawMessage) {
    await this.ready;
    const attachment = socket.deserializeAttachment() || {};
    const role = attachment.role;
    if (typeof rawMessage !== "string" || rawMessage.length > MAX_MESSAGE_LENGTH) {
      socket.close(1009, "Bericht te groot");
      return;
    }
    const message = safeJsonParse(rawMessage);
    if (!message || message.type !== "action" || typeof message.action !== "string") return;

    if (role === "host") {
      await this.handleHostAction(message.action, message.payload || {});
      return;
    }
    if (TEAM_ROLES.has(role) && message.action === "buzz") {
      await this.handleBuzz(role);
      return;
    }
    if (TEAM_ROLES.has(role) && message.action === "save-drawing") {
      await this.handleDrawingSave(role, message.payload || {});
    }
    if (TEAM_ROLES.has(role) && message.action === "flappy-result") {
      await this.handleFlappyResult(role, message.payload || {});
    }
    if (TEAM_ROLES.has(role) && message.action === "flappy-progress") {
      await this.handleFlappyProgress(role, message.payload || {});
    }
  }

  async webSocketClose(socket, code, reason) {
    // De roomstatus wordt na het sluiten opnieuw naar de overblijvende schermen gestuurd.
    try { socket.close(code, reason); } catch { /* al gesloten */ }
    await this.ready;
    this.broadcastState();
  }

  async webSocketError() {
    await this.ready;
    this.broadcastState();
  }

  async handleHostAction(action, payload) {
    const game = this.game;

    if (action === "new-game") {
      this.game = freshGame();
      this.game.lightMode = this.lightPreference;
      await this.resumePreferredLight();
      this.game.lastEvent = { id: crypto.randomUUID(), type: "new-game" };
      await this.saveAndBroadcast();
      return;
    }

    if (action === "set-light-mode") {
      const mode = payload.mode === "off" ? "off" : payload.mode === "normal" ? "normal" : null;
      if (!mode) return;
      this.lightPreference = mode;
      game.lightMode = mode;
      await this.ctx.storage.put("lightPreference", mode);
      if (mode === "off") await this.setLightEffect("off");
      else await this.setLightEffect("ambient");
      await this.saveAndBroadcast();
      return;
    }

    if (action === "select-topic") {
      const topic = getTopic(payload.topicId);
      if (!topic || game.status !== "lobby" || game.completedTopics.includes(topic.id)) return;
      // De finale kan pas als alle andere onderdelen gespeeld zijn.
      if (topic.type === "finale" && !TOPICS.filter((t) => t.type !== "finale").every((t) => game.completedTopics.includes(t.id))) return;
      game.status = "ready";
      game.selectedTopicId = topic.id;
      game.questionIndex = 0;
      game.buzzedBy = null;
      game.answerShown = false;
      game.roundPoints = { red: 0, blue: 0 };
      game.drawingRound = null;
      game.flappyRound = null;
      game.finaleRound = null;
      this.event("topic-selected", { topicId: topic.id });
      await this.saveAndBroadcast();
      return;
    }

    if (action === "start-duel") {
      const topic = getTopic(game.selectedTopicId);
      if (game.status !== "ready" || !topic) return;
      game.buzzedBy = null;
      game.answerShown = false;
      if (topic.type === "drawing") {
        game.drawingRound = this.makeDrawingRound(topic, 0);
        game.status = "drawing";
        this.event("drawing-started", { promptIndex: 0, prompt: game.drawingRound.prompt });
      } else if (topic.type === "finale") {
        game.finaleRound = this.makeFinaleRound();
        game.status = "finale";
        this.event("finale-started");
      } else if (topic.type === "flappy") {
        game.flappyRound = { attempts: { red: [], blue: [] }, best: { red: 0, blue: 0 }, live: { red: 0, blue: 0 }, lastProgressAt: { red: 0, blue: 0 }, winner: null };
        game.status = "flappy";
        this.event("flappy-started");
      } else {
        game.status = "question";
        this.event("question-started", { questionIndex: game.questionIndex });
      }
      await this.resumePreferredLight();
      await this.saveAndBroadcast();
      return;
    }

    if (action === "cancel-topic") {
      if (game.status !== "ready") return;
      game.status = "lobby";
      game.selectedTopicId = null;
      game.questionIndex = 0;
      game.buzzedBy = null;
      game.answerShown = false;
      game.roundPoints = { red: 0, blue: 0 };
      this.event("topic-cancelled");
      await this.saveAndBroadcast();
      return;
    }

    if (action === "show-answer") {
      if (game.status !== "buzzed" || !game.buzzedBy) return;
      game.answerShown = true;
      this.event("answer-shown");
      await this.saveAndBroadcast();
      return;
    }

    if (action === "mark-correct" || action === "mark-wrong") {
      if (game.status !== "buzzed" || !game.buzzedBy) return;
      const scoringTeam = action === "mark-correct"
        ? game.buzzedBy
        : (game.buzzedBy === "red" ? "blue" : "red");
      game.scores[scoringTeam] += 1;
      game.roundPoints[scoringTeam] += 1;
      this.advanceQuestion(action === "mark-correct" ? "correct" : "wrong", scoringTeam);
      await this.setLightEffect("result", scoringTeam);
      await this.saveAndBroadcast();
      return;
    }

    if (action === "reset-buzzer") {
      if (game.status !== "buzzed") return;
      game.status = "question";
      game.buzzedBy = null;
      game.answerShown = false;
      this.event("buzzer-reset");
      await this.resumePreferredLight();
      await this.saveAndBroadcast();
      return;
    }

    if (action === "skip-question") {
      if (game.status !== "question" && game.status !== "buzzed") return;
      this.advanceQuestion("skipped", null);
      await this.resumePreferredLight();
      await this.saveAndBroadcast();
      return;
    }

    if (action === "adjust-score") {
      const team = payload.team;
      const delta = Number(payload.delta);
      if (!TEAM_ROLES.has(team) || !Number.isInteger(delta) || delta === 0 || Math.abs(delta) > 10) return;
      game.scores[team] = Math.max(0, game.scores[team] + delta);
      this.event("score-adjusted", { team, delta });
      await this.saveAndBroadcast();
      return;
    }

    if (action === "finale-start") {
      const round = game.finaleRound;
      if (game.status !== "finale" || !round || (round.timer !== "idle" && round.timer !== "paused")) return;
      const first = round.timer === "idle";
      round.timer = "running";
      round.startedAt = Date.now();
      this.event(first ? "finale-timer-start" : "finale-timer-resume");
      await this.saveAndBroadcast();
      return;
    }

    if (action === "finale-pause") {
      const round = game.finaleRound;
      if (game.status !== "finale" || !round || round.timer !== "running") return;
      round.elapsedMs = Math.min(round.durationMs, round.elapsedMs + (Date.now() - round.startedAt));
      round.startedAt = null;
      if (round.elapsedMs >= round.durationMs) {
        round.timer = "ended";
        this.event("finale-time-ended");
      } else {
        round.timer = "paused";
        this.event("finale-timer-pause");
      }
      await this.saveAndBroadcast();
      return;
    }

    if (action === "finale-reset") {
      if (game.status !== "finale" || !game.finaleRound) return;
      game.finaleRound = this.makeFinaleRound();
      this.event("finale-timer-reset");
      await this.saveAndBroadcast();
      return;
    }

    if (action === "finish-finale") {
      if (game.status !== "finale") return;
      const topic = getTopic(game.selectedTopicId);
      if (topic) {
        game.topicResults[topic.id] = { winner: "tie", points: { red: 0, blue: 0 }, together: true };
        if (!game.completedTopics.includes(topic.id)) game.completedTopics.push(topic.id);
      }
      game.finaleRound = null;
      game.status = game.completedTopics.length === TOPICS.length ? "finished" : "lobby";
      game.selectedTopicId = null;
      game.questionIndex = 0;
      game.buzzedBy = null;
      game.answerShown = false;
      const overallWinner = game.scores.red > game.scores.blue ? "red" : game.scores.blue > game.scores.red ? "blue" : "tie";
      this.event(game.status === "finished" ? "game-finished" : "topic-finished", { topicId: "finale", overallWinner });
      await this.resumePreferredLight();
      await this.saveAndBroadcast();
      return;
    }

    if (action === "award-flappy") {
      if (game.status !== "flappy-review" || !game.flappyRound || game.flappyRound.winner) return;
      const winner = ["red", "blue", "tie"].includes(payload.winner) ? payload.winner : null;
      if (!winner) return;
      if (winner === "red" || winner === "blue") game.scores[winner] += 5;
      game.flappyRound.winner = winner;
      const topic = getTopic(game.selectedTopicId);
      if (topic) {
        game.topicResults[topic.id] = { winner, points: { red: winner === "red" ? 5 : 0, blue: winner === "blue" ? 5 : 0 }, best: { ...game.flappyRound.best } };
        game.completedTopics.push(topic.id);
      }
      game.status = "flappy-judged";
      this.event("flappy-judged", { winner, best: { ...game.flappyRound.best } });
      await this.saveAndBroadcast();
      return;
    }

    if (action === "finish-flappy") {
      if (game.status !== "flappy-judged") return;
      const overallWinner = game.scores.red > game.scores.blue ? "red" : game.scores.blue > game.scores.red ? "blue" : "tie";
      game.status = game.completedTopics.length === TOPICS.length ? "finished" : "lobby";
      game.selectedTopicId = null;
      game.questionIndex = 0;
      game.buzzedBy = null;
      game.answerShown = false;
      this.event(game.status === "finished" ? "game-finished" : "topic-finished", { topicId: "flappy-run", overallWinner });
      await this.saveAndBroadcast();
      return;
    }

    if (action === "award-drawing") {
      if (game.status !== "drawing-review" || !game.drawingRound || game.drawingRound.winner) return;
      const winner = ["red", "blue", "tie"].includes(payload.winner) ? payload.winner : null;
      if (!winner) return;
      if (winner === "red" || winner === "blue") {
        game.scores[winner] += 1;
        game.roundPoints[winner] += 1;
      }
      game.drawingRound.winner = winner;
      game.status = "drawing-judged";
      this.event("drawing-judged", { winner, promptIndex: game.drawingRound.promptIndex });
      await this.saveAndBroadcast();
      return;
    }

    if (action === "next-drawing") {
      if (game.status !== "drawing-judged" || !game.drawingRound) return;
      const topic = getTopic(game.selectedTopicId);
      if (!topic || topic.type !== "drawing") return;
      const nextIndex = game.drawingRound.promptIndex + 1;
      if (nextIndex < topic.drawingPrompts.length) {
        game.drawingRound = this.makeDrawingRound(topic, nextIndex);
        game.status = "drawing";
        this.event("drawing-started", { promptIndex: nextIndex, prompt: game.drawingRound.prompt });
      } else {
        const red = game.roundPoints.red;
        const blue = game.roundPoints.blue;
        const winner = red > blue ? "red" : blue > red ? "blue" : "tie";
        game.topicResults[topic.id] = { winner, points: { ...game.roundPoints } };
        game.completedTopics.push(topic.id);
        game.status = game.completedTopics.length === TOPICS.length ? "finished" : "lobby";
        game.buzzedBy = null;
        game.answerShown = false;
        game.selectedTopicId = null;
        game.questionIndex = 0;
        const overallWinner = game.scores.red > game.scores.blue ? "red" : game.scores.blue > game.scores.red ? "blue" : "tie";
        this.event(game.status === "finished" ? "game-finished" : "topic-finished", {
          topicId: topic.id,
          topicWinner: winner,
          overallWinner,
          drawingRound: true
        });
      }
      await this.resumePreferredLight();
      await this.saveAndBroadcast();
      return;
    }
  }

  async handleFlappyProgress(role, payload) {
    const round = this.game.flappyRound;
    if (!round || this.game.status !== "flappy" || round.attempts[role].length >= 3) return;
    const now = Date.now();
    if (now - (round.lastProgressAt?.[role] || 0) < 350) return;
    round.lastProgressAt[role] = now;
    round.live[role] = Math.max(0, Math.min(100000, Math.floor(Number(payload.distance) || 0)));
    await this.ctx.storage.put("game", this.game);
    this.broadcastState();
  }

  async handleFlappyResult(role, payload) {
    const round = this.game.flappyRound;
    if (!round || this.game.status !== "flappy" || round.attempts[role].length >= 3) return;
    const distance = Math.max(0, Math.min(100000, Math.floor(Number(payload.distance) || 0)));
    round.attempts[role].push(distance);
    round.best[role] = Math.max(...round.attempts[role]);
    round.live[role] = distance;
    const complete = round.attempts.red.length >= 3 && round.attempts.blue.length >= 3;
    if (complete) {
      const winner = round.best.red > round.best.blue ? "red" : round.best.blue > round.best.red ? "blue" : "tie";
      round.winner = winner;
      if (winner === "red" || winner === "blue") this.game.scores[winner] += 5;
      const topic = getTopic(this.game.selectedTopicId);
      if (topic) {
        this.game.topicResults[topic.id] = { winner, points: { red: winner === "red" ? 5 : 0, blue: winner === "blue" ? 5 : 0 }, best: { ...round.best } };
        if (!this.game.completedTopics.includes(topic.id)) this.game.completedTopics.push(topic.id);
      }
      this.game.status = "flappy-judged";
      this.event("flappy-judged", { winner, best: { ...round.best } });
    } else {
      this.event("flappy-progress", { team: role, attempt: round.attempts[role].length, distance, best: round.best[role] });
    }
    await this.saveAndBroadcast();
  }

  makeDrawingRound(topic, promptIndex) {
    return {
      promptIndex,
      promptTotal: topic.drawingPrompts.length,
      prompt: topic.drawingPrompts[promptIndex],
      deadlineAt: Date.now() + DRAWING_SECONDS * 1000,
      drawings: { red: null, blue: null },
      winner: null
    };
  }

  makeFinaleRound() {
    return {
      durationMs: FINALE_SECONDS * 1000,
      turnMs: FINALE_TURN_SECONDS * 1000,
      timer: "idle",
      startedAt: null,
      elapsedMs: 0
    };
  }

  finaleEndsAt() {
    const round = this.game?.finaleRound;
    if (this.game?.status !== "finale" || !round || round.timer !== "running" || !round.startedAt) return null;
    return round.startedAt + (round.durationMs - round.elapsedMs);
  }

  async handleDrawingSave(role, payload) {
    const round = this.game.drawingRound;
    if (!round || (this.game.status !== "drawing" && this.game.status !== "drawing-review")) return;
    if (payload.roundIndex !== round.promptIndex || Date.now() > round.deadlineAt + DRAWING_GRACE_MS) return;
    const drawing = sanitizeDrawing(payload.drawing);
    if (!drawing) return;
    round.drawings[role] = { ...drawing, updatedAt: Date.now() };
    await this.ctx.storage.put("game", this.game);
  }

  async handleBuzz(role) {
    if (this.game.status !== "question" || this.game.buzzedBy !== null) return;
    this.game.status = "buzzed";
    this.game.buzzedBy = role;
    this.game.answerShown = false;
    this.event("buzzed", { team: role });
    await this.setLightEffect("blink", role);
    await this.saveAndBroadcast();
  }

  advanceQuestion(resultType, scoringTeam) {
    const game = this.game;
    const finishedTopic = game.questionIndex >= 4;
    if (finishedTopic) {
      const red = game.roundPoints.red;
      const blue = game.roundPoints.blue;
      const winner = red > blue ? "red" : blue > red ? "blue" : "tie";
      game.topicResults[game.selectedTopicId] = { winner, points: { ...game.roundPoints } };
      game.completedTopics.push(game.selectedTopicId);
      game.status = game.completedTopics.length === TOPICS.length ? "finished" : "lobby";
      game.buzzedBy = null;
      game.answerShown = false;
      const selectedTopicId = game.selectedTopicId;
      game.selectedTopicId = null;
      game.questionIndex = 0;
      const overallWinner = game.scores.red > game.scores.blue ? "red" : game.scores.blue > game.scores.red ? "blue" : "tie";
      this.event(game.status === "finished" ? "game-finished" : "topic-finished", {
        resultType,
        scoringTeam,
        topicId: selectedTopicId,
        topicWinner: winner,
        overallWinner
      });
      return;
    }

    game.questionIndex += 1;
    game.status = "question";
    game.buzzedBy = null;
    game.answerShown = false;
    this.event(resultType, { team: scoringTeam, nextQuestion: game.questionIndex + 1 });
  }

  async scheduleNextAlarm() {
    const alarmTimes = [];
    if (this.game?.status === "drawing" && this.game.drawingRound?.deadlineAt) {
      alarmTimes.push(this.game.drawingRound.deadlineAt + DRAWING_GRACE_MS);
    }
    const finaleEnd = this.finaleEndsAt();
    if (finaleEnd) alarmTimes.push(finaleEnd);
    if (this.lightAlarmAt) alarmTimes.push(this.lightAlarmAt);
    if (alarmTimes.length) await this.ctx.storage.setAlarm(Math.min(...alarmTimes));
    else await this.ctx.storage.deleteAlarm();
  }

  async setLightAlarm(delayMs) {
    this.lightAlarmAt = Date.now() + delayMs;
    await this.ctx.storage.put("lightAlarmAt", this.lightAlarmAt);
    await this.scheduleNextAlarm();
  }

  async clearLightAlarm() {
    this.lightAlarmAt = null;
    await this.ctx.storage.delete("lightAlarmAt");
    await this.scheduleNextAlarm();
  }

  async sendLight(commands) {
    // Serialiseer lichtcommando's zodat een oude kleuractie geen nieuwere actie overschrijft.
    this.lightRequestChain = this.lightRequestChain
      .catch(() => {})
      .then(() => sendTuyaCommands(this.env, this.ctx.storage, commands));
    try {
      await this.lightRequestChain;
      return true;
    } catch (error) {
      console.warn("Tuya lichtactie mislukt:", error?.message || error);
      return false;
    }
  }

  async setLightEffect(effect, team = null) {
    if (this.lightPreference === "off" && effect !== "off") return;
    this.lightEffect = { type: effect, team, changedAt: Date.now() };
    this.lightPhase = 0;
    await this.ctx.storage.put("lightEffect", this.lightEffect);
    await this.ctx.storage.put("lightPhase", this.lightPhase);

    if (!tuyaConfigured(this.env)) {
      await this.clearLightAlarm();
      console.warn("Tuya is nog niet ingesteld. Voeg de TUYA Worker Secrets toe.");
      return;
    }

    if (effect === "off") {
      await this.clearLightAlarm();
      await this.sendLight(lightOffCommands(this.env));
      return;
    }
    if (effect === "ambient") {
      await this.clearLightAlarm();
      const sent = await this.sendLight(lightAmbientSceneCommands(this.env));
      const versionId = this.env.CF_VERSION_METADATA?.id;
      if (sent && versionId) await this.ctx.storage.put("ambientSceneAttemptVersion", versionId);
      return;
    }
    if (effect === "blink" && team) {
      this.lightPhase = 1;
      await this.ctx.storage.put("lightPhase", this.lightPhase);
      await this.sendLight(lightColorCommands(team, 1000, this.env));
      await this.setLightAlarm(1100);
      return;
    }
    if (effect === "result" && team) {
      await this.sendLight(lightColorCommands(team, 1000, this.env));
      await this.setLightAlarm(2600);
    }
  }

  async resumePreferredLight() {
    if (this.lightPreference === "off") await this.setLightEffect("off");
    else await this.setLightEffect("ambient");
  }

  async alarm() {
    await this.ready;
    const now = Date.now();
    let stateChanged = false;

    if (this.game.status === "drawing" && this.game.drawingRound && now >= this.game.drawingRound.deadlineAt + DRAWING_GRACE_MS) {
      this.game.status = "drawing-review";
      this.event("drawing-time-ended", { promptIndex: this.game.drawingRound.promptIndex });
      stateChanged = true;
    }

    const finaleEnd = this.finaleEndsAt();
    if (finaleEnd && now >= finaleEnd) {
      const round = this.game.finaleRound;
      round.elapsedMs = round.durationMs;
      round.startedAt = null;
      round.timer = "ended";
      this.event("finale-time-ended");
      stateChanged = true;
    }

    if (this.lightAlarmAt && now >= this.lightAlarmAt) {
      this.lightAlarmAt = null;
      await this.ctx.storage.delete("lightAlarmAt");
      const effect = this.lightEffect;
      if (effect?.type === "blink" && effect.team) {
        this.lightPhase = this.lightPhase ? 0 : 1;
        await this.ctx.storage.put("lightPhase", this.lightPhase);
        const brightness = this.lightPhase ? 1000 : 200;
        await this.sendLight(lightColorCommands(effect.team, brightness, this.env));
        this.lightAlarmAt = Date.now() + 1100;
        await this.ctx.storage.put("lightAlarmAt", this.lightAlarmAt);
      } else if (effect?.type === "result") {
        await this.resumePreferredLight();
      }
    }

    if (stateChanged) await this.ctx.storage.put("game", this.game);
    await this.scheduleNextAlarm();
    if (stateChanged) this.broadcastState();
  }

  event(type, extra = {}) {
    this.game.lastEvent = { id: crypto.randomUUID(), type, at: Date.now(), ...extra };
  }

  async saveAndBroadcast() {
    await this.ctx.storage.put("game", this.game);
    await this.scheduleNextAlarm();
    this.broadcastState();
  }

  publicState(role = "team") {
    const game = this.game;
    const topic = game.selectedTopicId ? getTopic(game.selectedTopicId) : null;
    const question = topic && (game.status === "question" || game.status === "buzzed")
      ? topic.questions[game.questionIndex]
      : null;
    const state = {
      status: game.status,
      lightMode: this.lightPreference,
      scores: game.scores,
      topics: TOPICS.map(({ id, title, icon, type }) => ({ id, title, icon, type: type || "quiz" })),
      completedTopics: game.completedTopics,
      topicResults: game.topicResults,
      selectedTopicId: game.selectedTopicId,
      selectedTopicTitle: topic?.title || null,
      selectedTopicIcon: topic?.icon || null,
      selectedTopicType: topic?.type || "quiz",
      serverNow: Date.now(),
      finaleRound: game.finaleRound || null,
      flappyRound: game.flappyRound ? { attempts: game.flappyRound.attempts, best: game.flappyRound.best, live: game.flappyRound.live || { red: 0, blue: 0 }, winner: game.flappyRound.winner } : null,
      drawingRound: game.drawingRound ? {
        ...game.drawingRound,
        drawings: game.status === "drawing"
          ? (role === "red" || role === "blue" ? { [role]: game.drawingRound.drawings[role] } : {})
          : game.drawingRound.drawings
      } : null,
      questionIndex: game.questionIndex,
      questionTotal: 5,
      question: question?.q || null,
      answer: role === "host" && game.answerShown ? question?.a || null : null,
      answerShown: game.answerShown,
      buzzedBy: game.buzzedBy,
      roundPoints: game.roundPoints,
      lastEvent: game.lastEvent,
      connected: {
        host: this.ctx.getWebSockets("host").length > 0,
        red: this.ctx.getWebSockets("red").length > 0,
        blue: this.ctx.getWebSockets("blue").length > 0
      }
    };
    return state;
  }

  sendState(socket) {
    const role = socket.deserializeAttachment()?.role || "team";
    try { socket.send(JSON.stringify({ type: "state", state: this.publicState(role) })); } catch { /* verbroken socket */ }
  }

  broadcastState() {
    for (const socket of this.ctx.getWebSockets()) this.sendState(socket);
  }
}
