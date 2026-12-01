const team = document.body.dataset.team;
const isRed = team === "red";
const teamName = isRed ? "Team Rood" : "Team Blauw";
const $ = (id) => document.getElementById(id);
const els = {
  liveDot: $("phone-live-dot"), connection: $("phone-connection-label"), status: $("phone-status"),
  button: $("buzzer-button"), label: $("buzzer-label"), subtitle: $("buzzer-subtitle"), helper: $("phone-helper")
};

let socket = null;
let reconnectTimer = null;
let currentState = null;
let lastEventId = null;
let localPressed = false;

function setConnection(online) {
  els.liveDot.classList.toggle("online", online);
  els.connection.textContent = online ? "Live verbonden" : "Offline";
  if (!online) {
    els.status.textContent = "Verbinding verbroken";
    els.helper.textContent = "Probeer opnieuw verbinding te maken. Controleer je internetverbinding.";
    els.button.disabled = true;
    els.button.className = "buzzer-button ready";
    els.label.textContent = "OFFLINE";
    els.subtitle.textContent = "VERBINDING KWIJT";
  }
}

function vibrateForWin() {
  try { if ("vibrate" in navigator) navigator.vibrate(200); } catch { /* trillen is optioneel */ }
}

function render(state) {
  const newEvent = state.lastEvent?.id && state.lastEvent.id !== lastEventId;
  if (newEvent && lastEventId !== null && state.lastEvent.type === "buzzed" && state.lastEvent.team === team) {
    vibrateForWin();
  }
  if (state.lastEvent?.id) lastEventId = state.lastEvent.id;
  currentState = state;
  localPressed = state.status === "buzzed";
  const online = socket?.readyState === WebSocket.OPEN;

  els.button.className = "buzzer-button";
  els.button.disabled = true;
  els.helper.textContent = "Je buzzer wordt automatisch geactiveerd zodra de host de vraag start.";

  if (!online) {
    setConnection(false);
    return;
  }

  if (state.status === "lobby") {
    els.status.textContent = "Wacht op nieuw onderwerp...";
    els.label.textContent = "WACHT";
    els.subtitle.textContent = "OP HET SPELBORD";
    els.helper.textContent = "De host kiest een onderwerp. Houd je telefoon klaar.";
    els.button.classList.add("ready");
  } else if (state.status === "ready") {
    els.status.textContent = `Onderwerp: ${state.selectedTopicTitle} — stuur 1 speler naar voren!`;
    els.label.textContent = "KLAAR";
    els.subtitle.textContent = "WACHT OP DE VRAAG";
    els.helper.textContent = "De buzzer gaat pas aan zodra de host op Start Duel drukt.";
    els.button.classList.add("ready");
  } else if (state.status === "question") {
    els.status.textContent = `Onderwerp: ${state.selectedTopicTitle} · Vraag ${state.questionIndex + 1} van 5`;
    els.label.textContent = "DRUK NU!";
    els.subtitle.textContent = "WEES ALS EERSTE";
    els.helper.textContent = "Druk één keer. Daarna wordt de buzzer automatisch vergrendeld.";
    els.button.classList.add("active");
    els.button.disabled = false;
  } else if (state.status === "buzzed") {
    if (state.buzzedBy === team) {
      els.status.textContent = "JIJ WAS HET EERST!";
      els.label.textContent = "JIJ BENT";
      els.subtitle.textContent = "ALS EERSTE";
      els.helper.textContent = "Geef nu je antwoord aan de spelleider.";
      els.button.classList.add("winner");
    } else {
      els.status.textContent = "TE LAAT!";
      els.label.textContent = "TE LAAT";
      els.subtitle.textContent = "ANDER TEAM MAG ANTWOORDEN";
      els.helper.textContent = "De andere speler was sneller. Wacht op de volgende vraag.";
      els.button.classList.add("loser");
    }
  } else if (state.status === "finished") {
    els.status.textContent = "Het spel is afgelopen!";
    els.label.textContent = "KLAAR";
    els.subtitle.textContent = "BEDANKT VOOR HET SPELEN";
    els.helper.textContent = "Wacht tot de host een nieuw spel start.";
    els.button.classList.add("ready");
  }
}

function connect() {
  clearTimeout(reconnectTimer);
  const protocol = location.protocol === "https:" ? "wss:" : "ws:";
  socket = new WebSocket(`${protocol}//${location.host}/ws?role=${team}`);
  socket.addEventListener("open", () => {
    setConnection(true);
    if (currentState) render(currentState);
  });
  socket.addEventListener("message", (event) => {
    let message;
    try { message = JSON.parse(event.data); } catch { return; }
    if (message.type === "state" && message.state) render(message.state);
  });
  socket.addEventListener("close", () => {
    setConnection(false);
    reconnectTimer = setTimeout(connect, 1600);
  });
  socket.addEventListener("error", () => setConnection(false));
}

els.button.addEventListener("click", () => {
  if (!currentState || currentState.status !== "question" || !socket || socket.readyState !== WebSocket.OPEN || localPressed) return;
  localPressed = true;
  els.button.disabled = true;
  els.button.classList.remove("active");
  els.button.classList.add("ready");
  els.label.textContent = "VERSTUURD";
  els.subtitle.textContent = "WACHT OP UITSLAG";
  socket.send(JSON.stringify({ type: "action", action: "buzz" }));
});

connect();
