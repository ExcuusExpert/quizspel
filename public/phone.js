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
  footerInstruction: $("phone-footer-instruction"),
  flappyPanel: $("flappy-panel"), flappyCanvas: $("flappy-canvas"), flappyStart: $("flappy-start"),
  flappyAttempt: $("flappy-attempt-label"), flappyDistance: $("flappy-distance"),
  flappyInstruction: $("flappy-instruction"), flappyBest: $("flappy-best")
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
let flappyRunning = false;
let flappyEnded = false;
let flappyBirdY = 250;
let flappyVelocity = 0;
let flappyPipes = [];
let flappyDistance = 0;
let flappyLastFrame = 0;
let flappyAnimation = 0;
let flappyLastAttemptCount = -1;
let flappyLastProgressSent = 0;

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

function flappyDraw() {
  const canvas = els.flappyCanvas;
  if (!canvas) return;
  const ctx = canvas.getContext("2d");
  const w = canvas.width, h = canvas.height;
  const sky = ctx.createLinearGradient(0, 0, 0, h); sky.addColorStop(0, "#80d5ff"); sky.addColorStop(1, "#e5f8ff");
  ctx.fillStyle = sky; ctx.fillRect(0, 0, w, h);
  ctx.fillStyle = "rgba(255,255,255,.55)";
  for (let i=0;i<4;i++){const x=((i*103 - flappyDistance*1.4)%(w+70)+w+70)%(w+70)-30;ctx.beginPath();ctx.arc(x,70+i*48,17,0,Math.PI*2);ctx.arc(x+18,72+i*48,13,0,Math.PI*2);ctx.fill();}
  const speed = 2.2 + Math.min(4.5, flappyDistance/180);
  for (const pipe of flappyPipes) {
    ctx.fillStyle="#25a66a"; ctx.fillRect(pipe.x,0,48,pipe.gapY-72); ctx.fillRect(pipe.x,pipe.gapY+72,48,h-pipe.gapY-72);
    ctx.fillStyle="#168653"; ctx.fillRect(pipe.x-5,pipe.gapY-82,58,10); ctx.fillRect(pipe.x-5,pipe.gapY+72,58,10);
  }
  ctx.fillStyle="#f7c948";ctx.beginPath();ctx.arc(95,flappyBirdY,15,0,Math.PI*2);ctx.fill();ctx.fillStyle="#fff";ctx.beginPath();ctx.arc(101,flappyBirdY-5,5,0,Math.PI*2);ctx.fill();ctx.fillStyle="#172033";ctx.beginPath();ctx.arc(103,flappyBirdY-5,2,0,Math.PI*2);ctx.fill();ctx.fillStyle="#f28b35";ctx.beginPath();ctx.moveTo(108,flappyBirdY);ctx.lineTo(123,flappyBirdY+5);ctx.lineTo(108,flappyBirdY+9);ctx.fill();
  ctx.fillStyle="#4b9b57";ctx.fillRect(0,h-22,w,22);
  if (!flappyRunning && !flappyEnded) {ctx.fillStyle="rgba(10,25,42,.72)";ctx.fillRect(25,190,w-50,90);ctx.fillStyle="#fff";ctx.textAlign="center";ctx.font="bold 18px sans-serif";ctx.fillText("KLAAR VOOR DE START?",w/2,225);ctx.font="14px sans-serif";ctx.fillText("Tik op START en vlieg!",w/2,251);}
  if (flappyEnded) {ctx.fillStyle="rgba(10,25,42,.76)";ctx.fillRect(25,190,w-50,90);ctx.fillStyle="#fff";ctx.textAlign="center";ctx.font="bold 22px sans-serif";ctx.fillText("POGING AFGELOPEN",w/2,228);ctx.font="15px sans-serif";ctx.fillText(`${Math.floor(flappyDistance)} meter`,w/2,253);}
}
function startFlappyAttempt() {
  if (!currentState || currentState.status !== "flappy" || flappyRunning) return;
  const attempts = currentState.flappyRound?.attempts?.[team] || [];
  if (attempts.length >= 3) return;
  flappyRunning = true; flappyEnded = false; flappyBirdY = 250; flappyVelocity = 0; flappyPipes = []; flappyDistance = 0; flappyLastFrame = 0;
  els.flappyStart.classList.add("hidden");
  els.flappyInstruction.textContent = "Tik om omhoog te vliegen!";
  flappyAnimation = requestAnimationFrame(flappyFrame);
}
function flap() { if (flappyRunning) flappyVelocity = -5.2; }
function finishFlappy() {
  if (!flappyRunning) return;
  flappyRunning = false; flappyEnded = true; cancelAnimationFrame(flappyAnimation);
  const distance = Math.floor(flappyDistance);
  els.flappyDistance.textContent = `${distance} m`;
  els.flappyInstruction.textContent = "Poging klaar! Je afstand is opgeslagen.";
  if (socket?.readyState === WebSocket.OPEN) socket.send(JSON.stringify({type:"action",action:"flappy-result",payload:{distance}}));
  flappyDraw();
}
function flappyFrame(now) {
  if (!flappyRunning) return;
  const dt = Math.min(2, (now - (flappyLastFrame || now)) / 16.67); flappyLastFrame = now;
  const speed = 2.2 + Math.min(4.5, flappyDistance/180);
  flappyDistance += speed * dt * .75;
  if (now - flappyLastProgressSent > 450 && socket?.readyState === WebSocket.OPEN) {
    flappyLastProgressSent = now;
    socket.send(JSON.stringify({ type: "action", action: "flappy-progress", payload: { distance: Math.floor(flappyDistance) } }));
  }
  flappyVelocity += .27 * dt; flappyBirdY += flappyVelocity * dt;
  if (!flappyPipes.length || flappyPipes[flappyPipes.length-1].x < 185) flappyPipes.push({x:390,gapY:115+Math.random()*245});
  for (const pipe of flappyPipes) pipe.x -= speed * dt;
  flappyPipes = flappyPipes.filter(pipe=>pipe.x>-60);
  const hit = flappyBirdY < 12 || flappyBirdY > 478 || flappyPipes.some(pipe=>95+15>pipe.x-2 && 95-15<pipe.x+48 && (flappyBirdY<pipe.gapY-70 || flappyBirdY>pipe.gapY+70));
  flappyDraw();
  if (hit) finishFlappy(); else flappyAnimation = requestAnimationFrame(flappyFrame);
}
function renderFlappy(state) {
  const panelVisible = state.selectedTopicType === "flappy" && ["ready","flappy","flappy-review","flappy-judged"].includes(state.status);
  els.flappyPanel.classList.toggle("hidden", !panelVisible);
  if (!panelVisible) return;
  const attempts = state.flappyRound?.attempts?.[team] || [];
  const best = state.flappyRound?.best?.[team] || 0;
  els.flappyAttempt.textContent = `POGING ${Math.min(3, attempts.length + 1)} / 3`;
  els.flappyBest.textContent = `Beste afstand: ${best} m · ${attempts.length}/3 pogingen gebruikt`;
  if (state.status === "ready") { els.flappyInstruction.textContent = "De host start zo de challenge."; els.flappyStart.textContent = "WACHT OP START"; els.flappyStart.disabled = true; }
  else if (state.status === "flappy") {
    if (attempts.length !== flappyLastAttemptCount) { flappyLastAttemptCount = attempts.length; flappyRunning = false; flappyEnded = false; cancelAnimationFrame(flappyAnimation); flappyDistance = 0; flappyBirdY=250; flappyPipes=[]; flappyDraw(); }
    if (attempts.length >= 3) { els.flappyInstruction.textContent = "Alle 3 pogingen zijn gedaan. Wacht op het andere team."; els.flappyStart.classList.add("hidden"); }
    else if (!flappyRunning && !flappyEnded) { els.flappyStart.classList.remove("hidden"); els.flappyStart.disabled = false; els.flappyStart.textContent = `START POGING ${attempts.length+1}`; els.flappyDistance.textContent = "0 m"; }
  } else {
    flappyRunning = false; cancelAnimationFrame(flappyAnimation); els.flappyStart.classList.add("hidden");
    els.flappyInstruction.textContent = state.status === "flappy-review" ? "De scores zijn binnen! De host kiest de winnaar." : (state.flappyRound?.winner === team ? "Jullie winnen 5 punten!" : "De Flappy Challenge is afgerond.");
    els.flappyDistance.textContent = `${best} m`;
  }
  flappyDraw();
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
  const flappyMode = state.selectedTopicType === "flappy" && ["ready", "flappy", "flappy-review", "flappy-judged"].includes(state.status);
  els.buzzerPanel.classList.toggle("hidden", drawingMode || flappyMode);
  els.drawingPanel.classList.toggle("hidden", !drawingMode);
  els.footerInstruction.textContent = state.selectedTopicType === "finale" ? "3 MINUTEN · SAMEN TEKENEN" : drawingMode ? "5 OPDRACHTEN · 40 SECONDEN" : flappyMode ? "3 POGINGEN · VERZAMEL METERS" : "ÉÉN DRUK · ÉÉN KANS";
  renderFlappy(state);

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

  const finaleSelected = state.selectedTopicType === "finale";
  if (state.status === "finale" || (state.status === "ready" && finaleSelected)) {
    const live = state.status === "finale";
    els.status.textContent = live ? "De finale is bezig!" : "De finale: iedereen samen!";
    els.label.textContent = live ? "TEKEN" : "SAMEN";
    els.subtitle.textContent = live ? "OP HET PAPIER" : "AAN TAFEL";
    els.helper.textContent = live
      ? "Leg je telefoon neer en teken om de beurt max. 10 seconden. Niet overleggen!"
      : "De teams zijn opgeheven. Kom allemaal aan tafel voor het groepskunstwerk.";
    els.button.classList.add("ready");
  } else if (state.status === "lobby") {
    els.status.textContent = "Wacht op nieuw onderwerp...";
    els.label.textContent = "WACHT";
    els.subtitle.textContent = "OP HET SPELBORD";
    els.helper.textContent = "Jullie kiezen een nieuw onderwerp. Houd je telefoon klaar.";
    els.button.classList.add("ready");
  } else if (state.status === "ready") {
    els.status.textContent = `Onderwerp: ${state.selectedTopicTitle} — stuur 1 speler naar voren!`;
    els.label.textContent = "KLAAR";
    els.subtitle.textContent = "WACHT OP DE VRAAG";
    els.helper.textContent = "De buzzer gaat pas aan zodra de Jonne Pieter & Hessel op Start Duel drukken.";
    els.button.classList.add("ready");
  } else if (state.status === "question") {
    els.status.textContent = `Onderwerp: ${state.selectedTopicTitle} · Vraag ${state.questionIndex + 1} van 5`;
    els.label.textContent = "DRUK NU!";
    els.subtitle.textContent = "WEES ALS EERSTE";
    els.helper.textContent = "Tik of druk op de spatiebalk — één keer. Daarna wordt de buzzer automatisch vergrendeld.";
    els.button.classList.add("active");
    els.button.disabled = false;
  } else if (state.status === "buzzed") {
    if (state.buzzedBy === team) {
      els.status.textContent = "JIJ WAS HET EERST!";
      els.label.textContent = "JIJ BENT";
      els.subtitle.textContent = "ALS EERSTE";
      els.helper.textContent = "Geef nu je antwoord aan Jonne Pieter of Hessel.";
      els.button.classList.add("winner");
    } else {
      els.status.textContent = "TE LET!";
      els.label.textContent = "TE LET";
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

function buzz() {
  if (!currentState || currentState.status !== "question" || !socket || socket.readyState !== WebSocket.OPEN || localPressed) return;
  localPressed = true;
  els.button.disabled = true;
  els.button.classList.remove("active");
  els.button.classList.add("ready");
  els.label.textContent = "VERSTUURD";
  els.subtitle.textContent = "WACHT OP UITSLAG";
  socket.send(JSON.stringify({ type: "action", action: "buzz" }));
}

// Reageer direct bij aanraking (touchscreen/muis) in plaats van pas bij loslaten.
els.button.addEventListener("pointerdown", (event) => {
  if (event.pointerType === "mouse" && event.button !== 0) return;
  event.preventDefault();
  buzz();
});
els.button.addEventListener("click", buzz); // toetsenbord (Enter) en vangnet
els.button.addEventListener("contextmenu", (event) => event.preventDefault()); // lang indrukken op touchscreen
document.addEventListener("keydown", (event) => {
  if (event.code !== "Space" && event.code !== "Enter") return;
  if (event.repeat || event.target.closest?.("canvas, input, textarea")) return;
  if (currentState?.status !== "question") return;
  event.preventDefault();
  buzz();
});

// Volledig scherm (handig op een laptop)
const fullscreenButton = $("fullscreen-button");
if (fullscreenButton && document.fullscreenEnabled) {
  fullscreenButton.classList.remove("hidden");
  fullscreenButton.addEventListener("click", () => {
    if (document.fullscreenElement) document.exitFullscreen().catch(() => {});
    else document.documentElement.requestFullscreen().catch(() => {});
  });
}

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
els.flappyStart?.addEventListener("click", startFlappyAttempt);
els.flappyCanvas?.addEventListener("pointerdown", (event) => { if (!flappyRunning) return; event.preventDefault(); flap(); });
connect();
