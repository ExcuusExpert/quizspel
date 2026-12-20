// Gedeelde timer- en geluidslogica voor "De finale" (host + scorebord).

export function finaleTimes(round, offset = 0) {
  const durationMs = round?.durationMs || 180000;
  const turnMs = round?.turnMs || 10000;
  const timer = round?.timer || "idle";
  let elapsed = round?.elapsedMs || 0;
  if (timer === "running" && round?.startedAt) elapsed += Date.now() + offset - round.startedAt;
  elapsed = Math.max(0, Math.min(durationMs, elapsed));
  const ended = timer === "ended" || (timer === "running" && elapsed >= durationMs);
  const running = timer === "running" && !ended;
  const totalTurns = Math.ceil(durationMs / turnMs);
  const turnIndex = Math.min(totalTurns, Math.floor(elapsed / turnMs) + 1);
  const turnElapsed = elapsed - (turnIndex - 1) * turnMs;
  return {
    durationMs, turnMs, elapsed, ended, running,
    paused: timer === "paused",
    idle: timer === "idle" && elapsed === 0,
    remaining: durationMs - elapsed,
    totalTurns, turnIndex,
    turnRemaining: ended ? 0 : turnMs - turnElapsed,
    turnProgress: ended ? 1 : turnElapsed / turnMs,
    totalProgress: elapsed / durationMs
  };
}

export function formatClock(ms) {
  const total = Math.max(0, Math.ceil(ms / 1000));
  return `${Math.floor(total / 60)}:${String(total % 60).padStart(2, "0")}`;
}

export function createFinaleSound({ enabled = true } = {}) {
  let ctx = null;
  let on = enabled;
  let lastSecond = null;
  let endFired = false;

  function unlock() {
    const Ctx = window.AudioContext || window.webkitAudioContext;
    if (!Ctx) return;
    if (!ctx) ctx = new Ctx();
    if (ctx.state === "suspended") ctx.resume().catch(() => {});
  }

  function tone(freq, duration = 0.15, type = "sine", volume = 0.09, start = 0) {
    if (!ctx) return;
    const t = ctx.currentTime + start;
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = type;
    osc.frequency.setValueAtTime(freq, t);
    gain.gain.setValueAtTime(0.0001, t);
    gain.gain.exponentialRampToValueAtTime(volume, t + 0.012);
    gain.gain.exponentialRampToValueAtTime(0.0001, t + duration);
    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start(t);
    osc.stop(t + duration + 0.03);
  }

  function play(kind) {
    if (!on) return;
    unlock();
    if (!ctx) return;
    if (kind === "tick") tone(880, 0.07, "sine", 0.08);
    if (kind === "swap") { tone(660, 0.14, "triangle", 0.11); tone(990, 0.26, "triangle", 0.11, 0.12); }
    if (kind === "start") { tone(523, 0.14, "sine", 0.1); tone(659, 0.14, "sine", 0.1, 0.14); tone(784, 0.14, "sine", 0.1, 0.28); tone(1046, 0.4, "sine", 0.11, 0.42); }
    if (kind === "pause") tone(330, 0.18, "triangle", 0.08);
    if (kind === "end") {
      tone(784, 0.5, "sine", 0.12); tone(587, 0.5, "sine", 0.12, 0.35);
      tone(392, 1.4, "sine", 0.14, 0.7); tone(196, 1.6, "triangle", 0.1, 0.7);
    }
  }

  // Elke ~100 ms aanroepen met de actuele finaleTimes(); speelt geluiden op seconde-overgangen.
  function process(t) {
    const sec = Math.floor(t.elapsed / 1000);
    if (lastSecond === null) { lastSecond = sec; endFired = t.ended; return; }
    if (sec < lastSecond) endFired = false;
    if (t.running && sec > lastSecond) {
      const turnSec = t.turnMs / 1000;
      const pos = sec % turnSec;
      if (pos === 0) play("swap");
      else if (pos >= turnSec - 3) play("tick");
    }
    if (t.ended && !endFired) { endFired = true; play("end"); }
    lastSecond = sec;
  }

  return {
    unlock, play, process,
    get enabled() { return on; },
    setEnabled(value) { on = Boolean(value); if (on) unlock(); }
  };
}
