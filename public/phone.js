import { paintDrawing, drawSegment } from "./drawing.js";

const team = document.body.dataset.team;
const isRed = team === "red";
const teamName = isRed ? "Team Rood" : "Team Blauw";
const $ = (id) => document.getElementById(id);
const els = {
  liveDot: $("phone-live-dot"), connection: $("phone-connection-label"), status: $("phone-status"),
  button: $("buzzer-button"), label: $("buzzer-label"), subtitle: $("buzzer-subtitle"), helper: $("phone-helper"),
  buzzerPanel: $("buzzer-panel"), drawingPanel: $("drawing-panel"), drawingRoundLabel: $("drawing-round-label"),
  drawingPrompt: $("drawing-prompt"), drawingStatus: $("drawing-phone-status"), drawingTimer: $("drawing-timer"),
  drawingCanvas: $("phone-drawing-canvas"), undoDrawing: $("drawing-undo"), clearDrawing: $("drawing-clear"),
  footerInstruction: $("phone-footer-instruction")
};

let socket = null;
let reconnectTimer = null;
let currentState = null;
let lastEventId = null;
let localPressed = false;
let drawingStrokes = [];
let activeStroke = null;
let drawingRoundIndex = null;
let lastServerDrawingAt = 0;
let timerInterval = null;
let finalDrawingSent = false;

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
    els.drawingStatus.textContent = "Verbinding verbroken. Je tekening wordt opnieuw gesynchroniseerd zodra je terug bent.";
  }
}

function vibrateForWin() {
  try { if ("vibrate" in navigator) navigator.vibrate(200); } catch { /* trillen is optioneel */ }
}

function canDraw() {
  return Boolean(
    currentState?.status === "drawing" &&
    currentState.drawingRound &&
    Date.now() < currentState.drawingRound.deadlineAt &&
    socket?.readyState === WebSocket.OPEN
  );
}

function pointFromEvent(event) {
  const rect = els.drawingCanvas.getBoundingClientRect();
  return [
    Math.max(0, Math.min(1000, Math.round(((event.clientX - rect.left) / rect.width) * 1000))),
    Math.max(0, Math.min(1000, Math.round(((event.clientY - rect.top) / rect.height) * 1000)))
  ];
}

function sendDrawing() {
  if (!currentState?.drawingRound || !socket || socket.readyState !== WebSocket.OPEN) return;
  const payload = {
    type: "action",
    action: "save-drawing",
    payload: { roundIndex: drawingRoundIndex, drawing: { strokes: drawingStrokes } }
  };
  try {
    socket.send(JSON.stringify(payload));
  } catch (error) {
    console.warn("Tekening kon niet worden verzonden:", error);
  }
}

function updateDrawingTools() {
  const enabled = canDraw();
  els.undoDrawing.disabled = !enabled || drawingStrokes.length === 0;
  els.clearDrawing.disabled = !enabled || drawingStrokes.length === 0;
  els.drawingCanvas.classList.toggle("drawing-locked", !enabled);
}

function updateDrawingTimer() {
  if (!currentState?.drawingRound) {
    els.drawingTimer.textContent = "—";
    updateDrawingTools();
    return;
  }
  const remaining = Math.max(0, Math.ceil((currentState.drawingRound.deadlineAt - Date.now()) / 1000));
  els.drawingTimer.textContent = String(remaining);
  els.drawingTimer.classList.toggle("timer-finished", remaining === 0);
  if (remaining === 0 && currentState.status === "drawing" && !finalDrawingSent) {
    finalDrawingSent = true;
    sendDrawing();
    els.drawingStatus.textContent = "Tijd is om! Je tekening wordt ingediend.";
  }
  updateDrawingTools();
}

function syncDrawingFromState(state) {
  const round = state.drawingRound;
  if (!round) return;
  const serverDrawing = round.drawings?.[team];
  const newRound = drawingRoundIndex !== round.promptIndex;
  if (newRound) {
    drawingRoundIndex = round.promptIndex;
    drawingStrokes = serverDrawing?.strokes || [];
    lastServerDrawingAt = serverDrawing?.updatedAt || 0;
    finalDrawingSent = false;
    paintDrawing(els.drawingCanvas, { strokes: drawingStrokes });
    return;
  }
  if (serverDrawing && serverDrawing.updatedAt > lastServerDrawingAt) {
    lastServerDrawingAt = serverDrawing.updatedAt;
    drawingStrokes = serverDrawing.strokes || [];
    paintDrawing(els.drawingCanvas, { strokes: drawingStrokes });
  }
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
  const drawingMode = state.selectedTopicType === "drawing" && ["ready", "drawing", "drawing-review", "drawing-judged"].includes(state.status);
  els.buzzerPanel.classList.toggle("hidden", drawingMode);
  els.drawingPanel.classList.toggle("hidden", !drawingMode);
  els.footerInstruction.textContent = drawingMode ? "5 OPDRACHTEN · 40 SECONDEN" : "ÉÉN DRUK · ÉÉN KANS";

  if (!online) {
    setConnection(false);
    return;
  }

  els.button.className = "buzzer-button";
  els.button.disabled = true;
  els.helper.textContent = "Je buzzer wordt automatisch geactiveerd zodra de host de vraag start.";

  if (drawingMode) {
    if (state.drawingRound) {
      syncDrawingFromState(state);
      els.drawingRoundLabel.textContent = `TEKENRONDE · ${state.drawingRound.promptIndex + 1} / ${state.drawingRound.promptTotal}`;
      els.drawingPrompt.textContent = state.drawingRound.prompt;
      if (state.status === "drawing") {
        els.drawingStatus.textContent = Date.now() >= state.drawingRound.deadlineAt
          ? "Tijd is om! Je tekening wordt ingediend."
          : "Teken zo goed mogelijk binnen de tijd.";
      } else if (state.status === "drawing-review") {
        els.drawingStatus.textContent = "Tijd is om! De spelleider bekijkt de tekeningen.";
      } else if (state.status === "drawing-judged") {
        els.drawingStatus.textContent = "Beoordeeld! Klaarmaken voor de volgende opdracht.";
      }
      updateDrawingTimer();
    } else {
      els.drawingRoundLabel.textContent = "TEKENRONDE · 5 OPDRACHTEN";
      els.drawingPrompt.textContent = "Maak je klaar om te tekenen!";
      els.drawingStatus.textContent = "De host start zo de eerste tekenopdracht.";
      els.drawingTimer.textContent = "40";
      drawingStrokes = [];
      drawingRoundIndex = null;
      paintDrawing(els.drawingCanvas, { strokes: [] });
      updateDrawingTools();
    }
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
    if (currentState) {
      render(currentState);
      if (currentState.status === "drawing") sendDrawing();
    }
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

els.drawingCanvas.addEventListener("pointerdown", (event) => {
  if (!canDraw() || drawingStrokes.length >= 100) return;
  event.preventDefault();
  els.drawingCanvas.setPointerCapture(event.pointerId);
  activeStroke = [pointFromEvent(event)];
  drawSegment(els.drawingCanvas, activeStroke[0], activeStroke[0]);
});
els.drawingCanvas.addEventListener("pointermove", (event) => {
  if (!activeStroke || !canDraw()) return;
  event.preventDefault();
  const point = pointFromEvent(event);
  const previous = activeStroke[activeStroke.length - 1];
  if (Math.abs(point[0] - previous[0]) + Math.abs(point[1] - previous[1]) < 2) return;
  if (drawingStrokes.reduce((sum, stroke) => sum + stroke.length, 0) + activeStroke.length >= 1600) return;
  activeStroke.push(point);
  drawSegment(els.drawingCanvas, previous, point);
});
function finishStroke() {
  if (!activeStroke) return;
  drawingStrokes.push(activeStroke);
  activeStroke = null;
  sendDrawing();
  updateDrawingTools();
}
els.drawingCanvas.addEventListener("pointerup", finishStroke);
els.drawingCanvas.addEventListener("pointercancel", finishStroke);
els.undoDrawing.addEventListener("click", () => {
  if (!canDraw() || !drawingStrokes.length) return;
  drawingStrokes.pop();
  paintDrawing(els.drawingCanvas, { strokes: drawingStrokes });
  sendDrawing();
  updateDrawingTools();
});
els.clearDrawing.addEventListener("click", () => {
  if (!canDraw()) return;
  drawingStrokes = [];
  paintDrawing(els.drawingCanvas, { strokes: drawingStrokes });
  sendDrawing();
  updateDrawingTools();
});

paintDrawing(els.drawingCanvas, { strokes: [] });
timerInterval = setInterval(updateDrawingTimer, 200);
connect();
