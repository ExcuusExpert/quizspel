export const DRAWING_WIDTH = 560;
export const DRAWING_HEIGHT = 400;

function pointToCanvas(point, canvas) {
  return {
    x: (point[0] / 1000) * canvas.width,
    y: (point[1] / 1000) * canvas.height
  };
}

export function clearDrawingCanvas(canvas) {
  const context = canvas.getContext("2d");
  context.fillStyle = "#ffffff";
  context.fillRect(0, 0, canvas.width, canvas.height);
}

export function paintDrawing(canvas, drawing) {
  if (canvas.width !== DRAWING_WIDTH || canvas.height !== DRAWING_HEIGHT) {
    canvas.width = DRAWING_WIDTH;
    canvas.height = DRAWING_HEIGHT;
  }
  clearDrawingCanvas(canvas);
  const context = canvas.getContext("2d");
  context.strokeStyle = "#172033";
  context.fillStyle = "#172033";
  context.lineWidth = 8;
  context.lineCap = "round";
  context.lineJoin = "round";

  for (const stroke of drawing?.strokes || []) {
    if (!Array.isArray(stroke) || !stroke.length) continue;
    const first = pointToCanvas(stroke[0], canvas);
    if (stroke.length === 1) {
      context.beginPath();
      context.arc(first.x, first.y, context.lineWidth / 2, 0, Math.PI * 2);
      context.fill();
      continue;
    }
    context.beginPath();
    context.moveTo(first.x, first.y);
    for (let index = 1; index < stroke.length; index += 1) {
      const point = pointToCanvas(stroke[index], canvas);
      context.lineTo(point.x, point.y);
    }
    context.stroke();
  }
}

export function drawSegment(canvas, from, to) {
  const context = canvas.getContext("2d");
  const start = pointToCanvas(from, canvas);
  const end = pointToCanvas(to, canvas);
  context.strokeStyle = "#172033";
  context.fillStyle = "#172033";
  context.lineWidth = 8;
  context.lineCap = "round";
  context.lineJoin = "round";
  if (start.x === end.x && start.y === end.y) {
    // Eén tik: een nul-lange lijn wordt in veel browsers niet getekend, dus teken een stip.
    context.beginPath();
    context.arc(start.x, start.y, context.lineWidth / 2, 0, Math.PI * 2);
    context.fill();
    return;
  }
  context.beginPath();
  context.moveTo(start.x, start.y);
  context.lineTo(end.x, end.y);
  context.stroke();
}
