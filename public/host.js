import { paintDrawing } from "./drawing.js";
import { finaleTimes, formatClock, createFinaleSound } from "./finale.js";

const $ = (id) => document.getElementById(id);

const els = {
  loginOverlay: $("login-overlay"), loginForm: $("login-form"), loginError: $("login-error"), pin: $("host-pin"),
  liveDot: $("host-live-dot"), connectionLabel: $("connection-label"), scoreRed: $("score-red"), scoreBlue: $("score-blue"),
  board: $("board-section"), topicGrid: $("topic-grid"), topicCount: $("topic-count"), ready: $("ready-section"),
  readyIcon: $("ready-icon"), readyTitle: $("ready-title"), readyInstruction: $("ready-instruction"), readyStageKicker: $("ready-stage-kicker"), readyRed: $("ready-red"), readyBlue: $("ready-blue"),
  drawing: $("drawing-section"), flappy: $("flappy-host-section"), drawingRoundLabel: $("host-drawing-round-label"), drawingCountdown: $("host-drawing-countdown"),
  drawingPrompt: $("host-drawing-prompt"), drawingStatus: $("host-drawing-status"), redDrawingStatus: $("host-red-drawing-status"),
  blueDrawingStatus: $("host-blue-drawing-status"), hostDrawingRed: $("host-drawing-red"), hostDrawingBlue: $("host-drawing-blue"),
  drawingJudgeActions: $("drawing-judge-actions"), drawingNextActions: $("drawing-next-actions"), drawingWinnerResult: $("drawing-winner-result"),
  drawingRoundPoints: $("drawing-round-points"), nextDrawingButton: $("next-drawing-button"),
  question: $("question-section"), questionTopicLabel: $("question-topic-label"), questionProgress: $("question-progress"),
  questionTopicIcon: $("question-topic-icon"), questionText: $("question-text"), answerReveal: $("answer-reveal"), answerText: $("answer-text"),
  buzzerResult: $("buzzer-result"), buzzerTeamLabel: $("buzzer-team-label"), waitingBuzz: $("waiting-buzz"),
  questionActions: $("question-actions"), judgeActions: $("judge-actions"), duelPoints: $("duel-points"),
  flappyStatus: $("host-flappy-status"), flappyInstruction: $("host-flappy-instruction"), flappyRed: $("host-flappy-red"), flappyBlue: $("host-flappy-blue"), flappyRedAttempts: $("host-flappy-red-attempts"), flappyBlueAttempts: $("host-flappy-blue-attempts"), flappyJudge: $("flappy-judge-actions"), flappyResultActions: $("flappy-result-actions"), flappyResultText: $("flappy-result-text"),
  finish: $("finish-section"), finishTitle: $("finish-title"), finishSubtitle: $("finish-subtitle"), finalRed: $("final-red"), finalBlue: $("final-blue"),
  toast: $("toast"), redStatus: $("red-connect-status"), blueStatus: $("blue-connect-status"), redJoinLink: $("red-join-link"), blueJoinLink: $("blue-join-link"),
  redQr: $("red-qr"), blueQr: $("blue-qr"),
  lightNormal: $("light-normal-button"), lightOff: $("light-off-button"), buildVersion: $("host-build-version")
};

let socket = null;
let token = sessionStorage.getItem("quiz-host-token") || "";
let reconnectTimer = null;
let lastEventId = null;
let currentState = null;
let audioContext = null;
let toastTimer = null;
let serverOffset = 0;
let lastFinaleTurn = null;
const finaleSound = createFinaleSound();

function audioReady() {
  finaleSound.unlock();
  const AudioContextClass = window.AudioContext || window.webkitAudioContext;
  if (!AudioContextClass) return;
  if (!audioContext) audioContext = new AudioContextClass();
  if (audioContext.state === "suspended") audioContext.resume().catch(() => {});
}

function tone(frequency, duration = 0.13, type = "sine", volume = 0.045, start = 0) {
  if (!audioContext) return;
  const oscillator = audioContext.createOscillator();
  const gain = audioContext.createGain();
  oscillator.type = type;
  oscillator.frequency.setValueAtTime(frequency, audioContext.currentTime + start);
  gain.gain.setValueAtTime(0.0001, audioContext.currentTime + start);
  gain.gain.exponentialRampToValueAtTime(volume, audioContext.currentTime + start + 0.012);
  gain.gain.exponentialRampToValueAtTime(0.0001, audioContext.currentTime + start + duration);
  oscillator.connect(gain);
  gain.connect(audioContext.destination);
  oscillator.start(audioContext.currentTime + start);
  oscillator.stop(audioContext.currentTime + start + duration + 0.02);
}

function playSound(type) {
  audioReady();
  if (!audioContext) return;
  if (type === "topic-selected") { tone(520, .12, "sine", .035); tone(760, .17, "sine", .04, .11); }
  if (type === "question-started") { tone(660, .09, "triangle", .05); tone(880, .12, "triangle", .045, .12); }
  if (type === "buzzed") { tone(210, .2, "sawtooth", .055); tone(150, .19, "square", .035, .12); }
  if (type === "correct") { tone(520, .12, "sine", .045); tone(660, .13, "sine", .045, .12); tone(880, .2, "sine", .05, .25); }
  if (type === "wrong") { tone(260, .18, "triangle", .045); tone(195, .24, "triangle", .04, .15); }
  if (type === "topic-finished" || type === "game-finished") { tone(523, .15, "sine", .04); tone(659, .15, "sine", .04, .14); tone(784, .3, "sine", .05, .28); }
  if (type === "buzzer-reset") { tone(440, .1, "triangle", .035); }
}

function showToast(message) {
  els.toast.textContent = message;
  els.toast.classList.add("show");
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => els.toast.classList.remove("show"), 2600);
}

function setOnline(online) {
  els.liveDot.classList.toggle("online", online);
  els.connectionLabel.textContent = online ? "Live verbonden" : "Verbinding verbroken";
}

async function loadBuildVersion() {
  try {
    const response = await fetch("/api/version", { cache: "no-store" });
    const result = await response.json();
    if (!response.ok || !result.ok || typeof result.versionId !== "string") {
      throw new Error(result.error || "Buildversie kon niet worden opgehaald.");
    }
    els.buildVersion.textContent = `BUILD ${result.versionId.slice(0, 8)}`;
    els.buildVersion.title = `Cloudflare Worker-versie: ${result.versionId}`;
  } catch (error) {
    els.buildVersion.textContent = "BUILD ONBEKEND";
    els.buildVersion.title = error.message || "Buildversie kon niet worden opgehaald.";
    console.warn("Buildversie niet beschikbaar:", error);
  }
}

function setStage(state) {
  const showBoard = state.status === "lobby";
  const showReady = state.status === "ready";
  const showQuestion = state.status === "question" || state.status === "buzzed";
  const showDrawing = ["drawing", "drawing-review", "drawing-judged"].includes(state.status);
  const showFlappy = ["flappy", "flappy-review", "flappy-judged"].includes(state.status);
  const showFinale = state.status === "finale";
  const showFinish = state.status === "finished";
  els.board.classList.toggle("hidden", !showBoard);
  els.ready.classList.toggle("hidden", !showReady);
  els.question.classList.toggle("hidden", !showQuestion);
  els.drawing.classList.toggle("hidden", !showDrawing);
  els.flappy.classList.toggle("hidden", !showFlappy);
  $("finale-section").classList.toggle("hidden", !showFinale);
  document.body.classList.toggle("finale-mode", showFinale);
  els.finish.classList.toggle("hidden", !showFinish);
}

function renderTopics(state) {
  els.topicGrid.replaceChildren();
  els.topicCount.textContent = `${state.topics.length - state.completedTopics.length} VAN ${state.topics.length} OPEN`;
  for (const topic of state.topics) {
    const completed = state.completedTopics.includes(topic.id);
    const result = state.topicResults[topic.id];
    const button = document.createElement("button");
    button.type = "button";
    button.className = `topic-tile${completed ? " completed" : ""}`;
    const othersDone = state.topics.filter((t) => t.type !== "finale").every((t) => state.completedTopics.includes(t.id));
    const locked = topic.type === "finale" && !othersDone;
    button.disabled = completed || locked || state.status !== "lobby";
    button.style.setProperty("--tile-color", topic.id === "atletiek" || topic.id === "fietsen" || topic.id === "schaatsen" ? "#e9a34b" : topic.id === "muziek" || topic.id === "nederland" || topic.id === "regering" ? "#4a9cff" : topic.id === "bergen" || topic.id === "friesland" ? "#2dd4a4" : topic.id === "kerst" || topic.id === "finale" || topic.id === "oud-en-nieuw" ? "#fb7185" : "#a78bfa");
    const icon = document.createElement("span");
    icon.className = "topic-icon";
    icon.textContent = topic.icon;
    const title = document.createElement("span");
    title.className = "topic-title";
    title.textContent = topic.title;
    const status = document.createElement("span");
    status.className = "topic-state";
    if (!completed) status.textContent = topic.type === "finale" ? (locked ? "EERST DE ANDERE RONDES" : "3 MINUTEN · SAMEN · KIES") : topic.type === "drawing" ? "5 TEKENINGEN · KIES" : "5 VRAGEN · KIES";
    else if (result?.together) status.textContent = "GESPEELD · SAMEN";
    else if (result?.winner === "red") status.textContent = `GESPEELD · ROOD ${result.points.red}–${result.points.blue}`;
    else if (result?.winner === "blue") status.textContent = `GESPEELD · BLAUW ${result.points.blue}–${result.points.red}`;
    else status.textContent = "GESPEELD · GELIJKSPEL";
    button.append(icon, title, status);
    button.addEventListener("click", () => sendAction("select-topic", { topicId: topic.id }));
    els.topicGrid.append(button);
  }
}

function renderConnections(state) {
  const set = (statusEl, connected) => {
    statusEl.textContent = connected ? "Verbonden · klaar" : "Niet verbonden";
    statusEl.parentElement.classList.toggle("connected", connected);
  };
  set(els.redStatus, state.connected.red);
  set(els.blueStatus, state.connected.blue);
  els.readyRed.textContent = state.connected.red ? "Buzzer verbonden" : "Wacht op buzzer";
  els.readyBlue.textContent = state.connected.blue ? "Buzzer verbonden" : "Wacht op buzzer";
  els.readyRed.parentElement.classList.toggle("connected", state.connected.red);
  els.readyBlue.parentElement.classList.toggle("connected", state.connected.blue);
}

function render(state) {
  currentState = state;
  if (typeof state.serverNow === "number") serverOffset = state.serverNow - Date.now();
  const normalLights = state.lightMode !== "off";
  els.lightNormal.classList.toggle("is-active", normalLights);
  els.lightOff.classList.toggle("is-active", !normalLights);
  els.lightNormal.setAttribute("aria-pressed", String(normalLights));
  els.lightOff.setAttribute("aria-pressed", String(!normalLights));
  els.scoreRed.textContent = state.scores.red;
  els.scoreBlue.textContent = state.scores.blue;
  setStage(state);
  renderConnections(state);
  renderTopics(state);

  if (state.status === "ready") {
    els.readyIcon.textContent = state.selectedTopicIcon || "🎯";
    els.readyTitle.textContent = state.selectedTopicTitle || "Onderwerp";
    const isDrawing = state.selectedTopicType === "drawing";
    const isFlappy = state.selectedTopicType === "flappy";
    const isFinale = state.selectedTopicType === "finale";
    $("player-readiness").classList.toggle("hidden", isFinale);
    els.readyInstruction.innerHTML = isFinale
      ? "We heffen de twee teams op! Leg <strong>1 groot vel papier</strong> en een stift op tafel. Iedereen tekent om de beurt <strong>max. 10 seconden</strong> en geeft de stift direct door. Overleggen mag niet!"
      : isDrawing
      ? "Beide teams tekenen op hun tablet. Jullie krijgen <strong>5 opdrachten</strong> en per tekening <strong>40 seconden</strong>."
      : isFlappy ? "Beide teams spelen <strong>3 pogingen</strong> op hun eigen scherm. De verste afstand wint <strong>5 punten</strong>." : "Stuur beide <strong>1 speler</strong> naar voren voor het duel!";
    els.readyStageKicker.textContent = isFinale ? "DE FINALE" : isDrawing ? "NIEUWE TEKENRONDE" : isFlappy ? "NIEUWE FLAPPY CHALLENGE" : "NIEUW DUEL";
    $("start-duel-button").innerHTML = isFinale ? "START DE FINALE <span>→</span>" : isDrawing ? "START TEKENRONDE <span>→</span>" : isFlappy ? "START FLAPPY CHALLENGE <span>→</span>" : "START DUEL <span>→</span>";
  }

  if (["drawing", "drawing-review", "drawing-judged"].includes(state.status) && state.drawingRound) {
    const round = state.drawingRound;
    els.drawingRoundLabel.textContent = `TEKENRONDE · TEKENING ${round.promptIndex + 1} / ${round.promptTotal}`;
    els.drawingPrompt.textContent = round.prompt;
    const redDrawing = round.drawings?.red;
    const blueDrawing = round.drawings?.blue;
    els.redDrawingStatus.textContent = redDrawing ? "Ingestuurd ✓" : (state.status === "drawing" ? "Tekent…" : "Geen tekening");
    els.blueDrawingStatus.textContent = blueDrawing ? "Ingestuurd ✓" : (state.status === "drawing" ? "Tekent…" : "Geen tekening");
    paintDrawing(els.hostDrawingRed, redDrawing);
    paintDrawing(els.hostDrawingBlue, blueDrawing);
    els.drawingJudgeActions.classList.toggle("hidden", state.status !== "drawing-review");
    els.drawingNextActions.classList.toggle("hidden", state.status !== "drawing-judged");
    if (state.status === "drawing") {
      els.drawingStatus.textContent = "Beide teams tekenen op hun tablet. De tekeningen worden automatisch opgeslagen.";
    } else if (state.status === "drawing-review") {
      els.drawingStatus.textContent = "De tijd is om! Bekijk de tekeningen en kies welke het meest op de opdracht lijkt.";
    } else {
      const winnerText = round.winner === "tie" ? "Gelijkspel — geen punt" : `${round.winner === "red" ? "Team Rood" : "Team Blauw"} krijgt een punt!`;
      els.drawingStatus.textContent = `Beoordeeld: ${winnerText}`;
      els.drawingWinnerResult.textContent = winnerText;
    }
    els.drawingRoundPoints.textContent = `TEKENRONDE · ROOD ${state.roundPoints.red} — ${state.roundPoints.blue} BLAUW`;
    els.nextDrawingButton.innerHTML = round.promptIndex + 1 >= round.promptTotal
      ? "RONDE AFRONDEN <span>✓</span>"
      : "VOLGENDE TEKENING <span>→</span>";
  }

  if (["flappy", "flappy-review", "flappy-judged"].includes(state.status) && state.flappyRound) {
    const round = state.flappyRound;
    els.flappyRed.textContent = `${Math.max(round.best.red || 0, round.live?.red || 0)} m`;
    els.flappyBlue.textContent = `${Math.max(round.best.blue || 0, round.live?.blue || 0)} m`;
    els.flappyRedAttempts.textContent = `${round.attempts.red.length} / 3 pogingen`;
    els.flappyBlueAttempts.textContent = `${round.attempts.blue.length} / 3 pogingen`;
    els.flappyJudge.classList.toggle("hidden", state.status !== "flappy-review");
    els.flappyResultActions.classList.toggle("hidden", state.status !== "flappy-judged");
    els.flappyStatus.textContent = state.status === "flappy" ? "LIVE · SPELERS ZIJN AAN HET VLIEGEN" : state.status === "flappy-review" ? "ALLE POGINGEN VOLTOOID" : "UITSLAG";
    els.flappyInstruction.textContent = state.status === "flappy" ? "De afstanden worden live bijgewerkt. Na drie pogingen per team verschijnt de beoordeling." : state.status === "flappy-review" ? "Beide teams hebben drie pogingen gedaan. Vergelijk de beste afstanden en kies de winnaar." : "De Flappy Challenge is afgerond.";
    if (state.status === "flappy-judged") els.flappyResultText.textContent = round.winner === "tie" ? "Gelijkspel · geen punten toegekend." : `${round.winner === "red" ? "Team Rood" : "Team Blauw"} wint 5 punten!`;
  }

  if (state.status === "question" || state.status === "buzzed") {
    const number = state.questionIndex + 1;
    const topicName = state.selectedTopicTitle || "Duel";
    els.questionTopicLabel.textContent = `DUEL · ${topicName.toUpperCase()}`;
    els.questionProgress.textContent = `VRAAG ${number} / ${state.questionTotal}`;
    els.questionTopicIcon.textContent = `${state.selectedTopicIcon || "🎯"} ${topicName.toUpperCase()}`;
    els.questionText.textContent = state.question || "Vraag wordt geladen…";
    els.answerText.textContent = state.answer || "";
    els.answerReveal.classList.toggle("hidden", !state.answerShown || !state.answer);
    const buzzed = state.status === "buzzed" && Boolean(state.buzzedBy);
    els.buzzerResult.classList.toggle("hidden", !buzzed);
    els.waitingBuzz.classList.toggle("hidden", buzzed);
    els.questionActions.classList.toggle("hidden", buzzed);
    els.judgeActions.classList.toggle("hidden", !buzzed);
    if (buzzed) {
      const name = state.buzzedBy === "red" ? "TEAM ROOD" : "TEAM BLAUW";
      els.buzzerTeamLabel.textContent = `${name} HEEFT GEDRUKT!`;
      els.buzzerTeamLabel.style.color = state.buzzedBy === "red" ? "#d62a45" : "#1f6fd1";
    }
    $("show-answer-button").disabled = state.answerShown;
    $("show-answer-button").textContent = state.answerShown ? "✓ Antwoord getoond" : "◉ Toon antwoord";
    els.duelPoints.textContent = `DUELSCORE · ROOD ${state.roundPoints.red} — ${state.roundPoints.blue} BLAUW`;
  }

  if (state.status === "finale") updateFinaleUi();

  if (state.status === "finished") {
    const winner = state.scores.red > state.scores.blue ? "red" : state.scores.blue > state.scores.red ? "blue" : "tie";
    els.finishTitle.textContent = winner === "tie" ? "HET IS GELIJKSPEL!" : `TEAM ${winner === "red" ? "ROOD" : "BLAUW"} WINT!`;
    els.finishTitle.style.color = winner === "red" ? "#d62a45" : winner === "blue" ? "#1f6fd1" : "#b7791f";
    els.finishSubtitle.textContent = winner === "tie" ? "Wat een strijd. Beide teams eindigen gelijk." : "Wat een strijd. Dit is de eindstand.";
    els.finalRed.textContent = state.scores.red;
    els.finalBlue.textContent = state.scores.blue;
  }

  if (state.lastEvent?.id && state.lastEvent.id !== lastEventId) {
    if (lastEventId !== null) handleEvent(state.lastEvent);
    lastEventId = state.lastEvent.id;
  }
}

function handleEvent(event) {
  if (event.type === "finale-timer-start") finaleSound.play("start");
  else if (event.type === "finale-timer-pause") finaleSound.play("pause");
  else if (event.type === "finale-timer-resume") finaleSound.play("start");
  else if (event.type === "finale-time-ended") { /* gong komt uit de timer-ticker */ }
  else playSound(event.type);
  const teamName = event.team === "red" ? "Team Rood" : event.team === "blue" ? "Team Blauw" : "";
  const messages = {
    "topic-selected": "Onderwerp gekozen. Stuur beide spelers naar voren!",
    "topic-cancelled": "Onderwerpkeuze geannuleerd.",
    "question-started": `Vraag ${event.questionIndex + 1} — buzzers vrijgegeven!`,
    "drawing-started": `Tekenopdracht ${event.promptIndex + 1}: ${event.prompt}`,
    "flappy-started": "Flappy Challenge gestart! Beide teams hebben drie pogingen.",
    "flappy-time-ended": "Alle pogingen zijn voltooid. Kies de winnaar voor vijf punten!",
    "flappy-judged": event.winner === "tie" ? "Flappy Challenge eindigt gelijk." : `${event.winner === "red" ? "Team Rood" : "Team Blauw"} wint vijf punten!`,
    "finale-started": "De finale! Start de timer als iedereen klaarstaat.",
    "finale-time-ended": "Tijd is om! Bekijk het kunstwerk.",
    "score-adjusted": `${teamName}: score aangepast (${event.delta > 0 ? "+" : "−"}${Math.abs(event.delta || 0)}).`,
    "drawing-time-ended": "Tijd is om! Bekijk de tekeningen op het scorebord.",
    "drawing-judged": event.winner === "tie" ? "De tekeningen eindigen gelijk." : `${event.winner === "red" ? "Team Rood" : "Team Blauw"} krijgt een punt voor de tekening!`,
    buzzed: `${teamName} was als eerste!`,
    correct: "Goed antwoord! Punt toegekend.",
    wrong: "Helaas! Het andere team krijgt het punt.",
    "buzzer-reset": "Buzzer opnieuw vrijgegeven.",
    skipped: "Vraag overgeslagen. Geen punten.",
    "topic-finished": "Onderwerp afgerond. Kies het volgende duel!",
    "game-finished": "Alle onderwerpen gespeeld. De winnaar is bekend!",
    "new-game": "Nieuw spel gestart. Succes allebei!"
  };
  if (messages[event.type]) showToast(messages[event.type]);
}

function updateFinaleUi() {
  const state = currentState;
  if (!state || state.status !== "finale" || !state.finaleRound) return;
  const t = finaleTimes(state.finaleRound, serverOffset);
  finaleSound.process(t);
  $("finale-clock").textContent = formatClock(t.remaining);
  $("finale-clock").classList.toggle("finale-warning", t.running && t.remaining <= 10000);
  $("finale-clock").classList.toggle("finale-ended", t.ended);
  $("finale-turn-number").textContent = t.turnIndex;
  $("finale-turn-total").textContent = t.totalTurns;
  const secondsLeft = t.ended ? 0 : Math.ceil(t.turnRemaining / 1000);
  $("finale-turn-seconds").textContent = secondsLeft;
  $("finale-turn").classList.toggle("finale-soon", t.running && secondsLeft <= 3);
  $("finale-turn-bar").style.width = `${t.turnProgress * 100}%`;
  $("finale-total-bar").style.width = `${t.totalProgress * 100}%`;
  if (t.running && lastFinaleTurn !== null && t.turnIndex !== lastFinaleTurn) {
    const turnEl = $("finale-turn");
    turnEl.classList.remove("finale-swap");
    void turnEl.offsetWidth;
    turnEl.classList.add("finale-swap");
  }
  lastFinaleTurn = t.turnIndex;
  $("finale-status").textContent = t.ended ? "TIJD IS OM" : t.running ? "LIVE · TEKENEN MAAR!" : t.paused ? "GEPAUZEERD" : "KLAAR OM TE STARTEN";
  $("finale-start-button").disabled = t.running || t.ended;
  $("finale-start-button").textContent = t.paused ? "▶ HERVAT" : "▶ START TIMER";
  $("finale-pause-button").disabled = !t.running;
  $("finale-reset-button").disabled = t.idle;
  $("finale-ended-box").classList.toggle("hidden", !t.ended);
  $("finale-sound-button").textContent = finaleSound.enabled ? "🔊 Geluid aan" : "🔇 Geluid uit";
}

function sendAction(action, payload = {}) {
  audioReady();
  if (!socket || socket.readyState !== WebSocket.OPEN) {
    showToast("Geen verbinding met het spelbord.");
    return;
  }
  socket.send(JSON.stringify({ type: "action", action, payload }));
}

function updateDrawingClock() {
  const round = currentState?.drawingRound;
  if (!round || currentState.status !== "drawing") return;
  const remaining = Math.max(0, Math.ceil((round.deadlineAt - Date.now()) / 1000));
  els.drawingCountdown.textContent = remaining > 0 ? `${remaining} SECONDEN` : "TIJD IS OM";
  els.drawingCountdown.classList.toggle("timer-finished", remaining === 0);
  if (remaining === 0) els.drawingStatus.textContent = "Tijd is om. De laatste tekeningen worden ontvangen…";
}

function connect() {
  if (!token) return;
  clearTimeout(reconnectTimer);
  const protocol = location.protocol === "https:" ? "wss:" : "ws:";
  socket = new WebSocket(`${protocol}//${location.host}/ws?role=host&token=${encodeURIComponent(token)}`);
  socket.addEventListener("open", () => {
    setOnline(true);
    els.loginOverlay.classList.add("hidden");
    showToast("Host verbonden met het spelbord.");
  });
  socket.addEventListener("message", (event) => {
    let message;
    try { message = JSON.parse(event.data); } catch { return; }
    if (message.type === "state" && message.state) render(message.state);
  });
  socket.addEventListener("close", (event) => {
    setOnline(false);
    if (event.code === 4001) {
      token = "";
      sessionStorage.removeItem("quiz-host-token");
      els.loginOverlay.classList.remove("hidden");
      els.loginError.textContent = "Deze hostsessie is vervangen. Log opnieuw in.";
      return;
    }
    reconnectTimer = setTimeout(connect, 1800);
  });
  socket.addEventListener("error", () => setOnline(false));
}

els.loginForm.addEventListener("submit", async (event) => {
  event.preventDefault();
  audioReady();
  els.loginError.textContent = "";
  const pin = els.pin.value.trim();
  const submit = els.loginForm.querySelector("button[type='submit']");
  submit.disabled = true;
  submit.textContent = "CONTROLEREN…";
  try {
    const response = await fetch("/api/host-login", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ pin })
    });
    const result = await response.json();
    if (!response.ok || !result.ok) throw new Error(result.error || "Inloggen mislukt.");
    token = result.token;
    sessionStorage.setItem("quiz-host-token", token);
    connect();
  } catch (error) {
    els.loginError.textContent = error.message || "Er ging iets mis. Probeer opnieuw.";
  } finally {
    submit.disabled = false;
    submit.innerHTML = "VERBIND MET SPELBORD <span>→</span>";
  }
});

$("new-game-button").addEventListener("click", () => {
  if (confirm("Weet je zeker dat je een nieuw spel wilt starten? De huidige scores en voortgang worden gewist.")) sendAction("new-game");
});
$("play-again-button").addEventListener("click", () => sendAction("new-game"));
$("start-duel-button").addEventListener("click", () => sendAction("start-duel"));
$("cancel-topic-button").addEventListener("click", () => sendAction("cancel-topic"));
$("show-answer-button").addEventListener("click", () => sendAction("show-answer"));
$("correct-button").addEventListener("click", () => sendAction("mark-correct"));
$("wrong-button").addEventListener("click", () => sendAction("mark-wrong"));
$("reset-buzzer-button").addEventListener("click", () => sendAction("reset-buzzer"));
$("skip-question-button").addEventListener("click", () => sendAction("skip-question"));
$("skip-after-buzz-button").addEventListener("click", () => sendAction("skip-question"));
$("drawing-red-wins").addEventListener("click", () => sendAction("award-drawing", { winner: "red" }));
$("drawing-blue-wins").addEventListener("click", () => sendAction("award-drawing", { winner: "blue" }));
$("drawing-tie").addEventListener("click", () => sendAction("award-drawing", { winner: "tie" }));
$("next-drawing-button").addEventListener("click", () => sendAction("next-drawing"));
$("flappy-red-wins").addEventListener("click", () => sendAction("award-flappy", { winner: "red" }));
$("flappy-blue-wins").addEventListener("click", () => sendAction("award-flappy", { winner: "blue" }));
$("flappy-tie").addEventListener("click", () => sendAction("award-flappy", { winner: "tie" }));
$("finish-flappy-button").addEventListener("click", () => sendAction("finish-flappy"));
$("finale-start-button").addEventListener("click", () => sendAction("finale-start"));
$("finale-pause-button").addEventListener("click", () => sendAction("finale-pause"));
$("finale-reset-button").addEventListener("click", () => {
  if (confirm("Timer terugzetten naar 3:00?")) sendAction("finale-reset");
});
$("finish-finale-button").addEventListener("click", () => sendAction("finish-finale"));
$("finale-sound-button").addEventListener("click", () => { finaleSound.setEnabled(!finaleSound.enabled); updateFinaleUi(); });
document.querySelectorAll(".score-adjust-button").forEach((button) => {
  button.addEventListener("click", () => sendAction("adjust-score", { team: button.dataset.team, delta: Number(button.dataset.delta) }));
});
$("light-normal-button").addEventListener("click", () => sendAction("set-light-mode", { mode: "normal" }));
$("light-off-button").addEventListener("click", () => sendAction("set-light-mode", { mode: "off" }));

function setJoinLinks() {
  const redUrl = `${location.origin}/team-rood`;
  const blueUrl = `${location.origin}/team-blauw`;
  els.redJoinLink.href = redUrl;
  els.redJoinLink.textContent = new URL(redUrl).host + "/team-rood";
  els.blueJoinLink.href = blueUrl;
  els.blueJoinLink.textContent = new URL(blueUrl).host + "/team-blauw";
  const qrUrl = (value) => `https://api.qrserver.com/v1/create-qr-code/?size=180x180&margin=7&format=png&data=${encodeURIComponent(value)}`;
  els.redQr.src = qrUrl(redUrl);
  els.blueQr.src = qrUrl(blueUrl);
}

setJoinLinks();
setInterval(updateDrawingClock, 200);
setInterval(updateFinaleUi, 100);
loadBuildVersion();
if (token) connect();
