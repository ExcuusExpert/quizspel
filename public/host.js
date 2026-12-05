const $ = (id) => document.getElementById(id);

const els = {
  loginOverlay: $("login-overlay"), loginForm: $("login-form"), loginError: $("login-error"), pin: $("host-pin"),
  liveDot: $("host-live-dot"), connectionLabel: $("connection-label"), scoreRed: $("score-red"), scoreBlue: $("score-blue"),
  board: $("board-section"), topicGrid: $("topic-grid"), topicCount: $("topic-count"), ready: $("ready-section"),
  readyIcon: $("ready-icon"), readyTitle: $("ready-title"), readyRed: $("ready-red"), readyBlue: $("ready-blue"),
  question: $("question-section"), questionTopicLabel: $("question-topic-label"), questionProgress: $("question-progress"),
  questionTopicIcon: $("question-topic-icon"), questionText: $("question-text"), answerReveal: $("answer-reveal"), answerText: $("answer-text"),
  buzzerResult: $("buzzer-result"), buzzerTeamLabel: $("buzzer-team-label"), waitingBuzz: $("waiting-buzz"),
  questionActions: $("question-actions"), judgeActions: $("judge-actions"), duelPoints: $("duel-points"),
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

function audioReady() {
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
  const showFinish = state.status === "finished";
  els.board.classList.toggle("hidden", !showBoard);
  els.ready.classList.toggle("hidden", !showReady);
  els.question.classList.toggle("hidden", !showQuestion);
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
    button.disabled = completed || state.status !== "lobby";
    button.style.setProperty("--tile-color", topic.id === "atletiek" || topic.id === "fietsen" || topic.id === "schaatsen" ? "#e9a34b" : topic.id === "europa" || topic.id === "nederland" || topic.id === "regering" ? "#4a9cff" : topic.id === "bergen" || topic.id === "friesland" ? "#2dd4a4" : topic.id === "kerst" || topic.id === "oud-en-nieuw" ? "#fb7185" : "#a78bfa");
    const icon = document.createElement("span");
    icon.className = "topic-icon";
    icon.textContent = topic.icon;
    const title = document.createElement("span");
    title.className = "topic-title";
    title.textContent = topic.title;
    const status = document.createElement("span");
    status.className = "topic-state";
    if (!completed) status.textContent = "5 VRAGEN · KIES";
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
  els.readyRed.textContent = state.connected.red ? "Telefoon verbonden" : "Wacht op telefoon";
  els.readyBlue.textContent = state.connected.blue ? "Telefoon verbonden" : "Wacht op telefoon";
  els.readyRed.parentElement.classList.toggle("connected", state.connected.red);
  els.readyBlue.parentElement.classList.toggle("connected", state.connected.blue);
}

function render(state) {
  currentState = state;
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
      els.buzzerTeamLabel.style.color = state.buzzedBy === "red" ? "#ff7180" : "#75b8ff";
    }
    $("show-answer-button").disabled = state.answerShown;
    $("show-answer-button").textContent = state.answerShown ? "✓ Antwoord getoond" : "◉ Toon antwoord";
    els.duelPoints.textContent = `DUELSCORE · ROOD ${state.roundPoints.red} — ${state.roundPoints.blue} BLAUW`;
  }

  if (state.status === "finished") {
    const winner = state.scores.red > state.scores.blue ? "red" : state.scores.blue > state.scores.red ? "blue" : "tie";
    els.finishTitle.textContent = winner === "tie" ? "HET IS GELIJKSPEL!" : `TEAM ${winner === "red" ? "ROOD" : "BLAUW"} WINT!`;
    els.finishTitle.style.color = winner === "red" ? "#ff7180" : winner === "blue" ? "#75b8ff" : "#f6d58a";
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
  playSound(event.type);
  const teamName = event.team === "red" ? "Team Rood" : event.team === "blue" ? "Team Blauw" : "";
  const messages = {
    "topic-selected": "Onderwerp gekozen. Stuur beide spelers naar voren!",
    "topic-cancelled": "Onderwerpkeuze geannuleerd.",
    "question-started": `Vraag ${event.questionIndex + 1} — buzzers vrijgegeven!`,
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

function sendAction(action, payload = {}) {
  audioReady();
  if (!socket || socket.readyState !== WebSocket.OPEN) {
    showToast("Geen verbinding met het spelbord.");
    return;
  }
  socket.send(JSON.stringify({ type: "action", action, payload }));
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
loadBuildVersion();
if (token) connect();
