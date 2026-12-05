import { DurableObject } from "cloudflare:workers";
import { TOPICS, getTopic } from "../shared/questions.js";
import { sendTuyaCommands, lightColorCommands, lightAmbientSceneCommands, lightOffCommands, tuyaConfigured } from "./tuya.js";

const ROOM_NAME = "main-quiz-room";
const TEAM_ROLES = new Set(["red", "blue"]);
const MAX_MESSAGE_LENGTH = 4096;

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
      this.lightRequestChain = Promise.resolve();
    });
  }

  async fetch(request) {
    await this.ready;
    await this.ensureIdleLight();
    const url = new URL(request.url);

    if (url.pathname === "/score-state" && request.method === "GET") {
      return json(this.publicState("team"));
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
      game.status = "ready";
      game.selectedTopicId = topic.id;
      game.questionIndex = 0;
      game.buzzedBy = null;
      game.answerShown = false;
      game.roundPoints = { red: 0, blue: 0 };
      this.event("topic-selected", { topicId: topic.id });
      await this.saveAndBroadcast();
      return;
    }

    if (action === "start-duel") {
      if (game.status !== "ready" || !getTopic(game.selectedTopicId)) return;
      game.status = "question";
      game.buzzedBy = null;
      game.answerShown = false;
      this.event("question-started", { questionIndex: game.questionIndex });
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
    }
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
      await this.ctx.storage.deleteAlarm();
      console.warn("Tuya is nog niet ingesteld. Voeg de TUYA Worker Secrets toe.");
      return;
    }

    if (effect === "off") {
      await this.ctx.storage.deleteAlarm();
      await this.sendLight(lightOffCommands(this.env));
      return;
    }
    if (effect === "ambient") {
      await this.ctx.storage.deleteAlarm();
      const sent = await this.sendLight(lightAmbientSceneCommands(this.env));
      const versionId = this.env.CF_VERSION_METADATA?.id;
      if (sent && versionId) await this.ctx.storage.put("ambientSceneAttemptVersion", versionId);
      return;
    }
    if (effect === "blink" && team) {
      this.lightPhase = 1;
      await this.ctx.storage.put("lightPhase", this.lightPhase);
      await this.sendLight(lightColorCommands(team, 1000, this.env));
      await this.ctx.storage.setAlarm(Date.now() + 1100);
      return;
    }
    if (effect === "result" && team) {
      await this.sendLight(lightColorCommands(team, 1000, this.env));
      await this.ctx.storage.setAlarm(Date.now() + 2600);
    }
  }

  async resumePreferredLight() {
    if (this.lightPreference === "off") await this.setLightEffect("off");
    else await this.setLightEffect("ambient");
  }

  async alarm() {
    await this.ready;
    const effect = this.lightEffect;
    if (!effect) return;

    if (effect.type === "blink" && effect.team) {
      this.lightPhase = this.lightPhase ? 0 : 1;
      await this.ctx.storage.put("lightPhase", this.lightPhase);
      const brightness = this.lightPhase ? 1000 : 200;
      await this.sendLight(lightColorCommands(effect.team, brightness, this.env));
      await this.ctx.storage.setAlarm(Date.now() + 1100);
      return;
    }

    if (effect.type === "result") {
      await this.resumePreferredLight();
    }
  }

  event(type, extra = {}) {
    this.game.lastEvent = { id: crypto.randomUUID(), type, at: Date.now(), ...extra };
  }

  async saveAndBroadcast() {
    await this.ctx.storage.put("game", this.game);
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
      topics: TOPICS.map(({ id, title, icon }) => ({ id, title, icon })),
      completedTopics: game.completedTopics,
      topicResults: game.topicResults,
      selectedTopicId: game.selectedTopicId,
      selectedTopicTitle: topic?.title || null,
      selectedTopicIcon: topic?.icon || null,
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
