// A map icon for each service, drawn on a 20 by 20 tile. `dot` is the color when there are too many to draw.
const star = Array.from({ length: 10 }, (_, k) => {
  const r = k % 2 ? 1.6 : 3.9, a = (k * Math.PI) / 5;
  return `${(10 + r * Math.sin(a)).toFixed(2)} ${(9.7 - r * Math.cos(a)).toFixed(2)}`;
}).join("L");

export const ICONS = {
  emergency: { tile: "#d81f2e", dot: "#ff5563", shapes: [["#fff", "M7.8 3.5h4.4v4.3h4.3v4.4h-4.3v4.3H7.8v-4.3H3.5V7.8h4.3z"]] },
  hospital: { tile: "#fff", dot: "#fff", shapes: [
    ["#1d4f87", "M3 17V8.5h3.5V3h7v5.5H17V17h-5.3v-3.2H8.3V17z"],
    ["#fff", "M9.3 4.4h1.4v1.5h1.5v1.4h-1.5v1.5H9.3V7.3H7.8V5.9h1.5zM4.5 10.2h1.6v1.6H4.5zM13.9 10.2h1.6v1.6h-1.6zM4.5 13.3h1.6v1.6H4.5zM13.9 13.3h1.6v1.6h-1.6z"]] },
  fire_station: { tile: "#fff", dot: "#ff8a5c", shapes: [
    ["#d3301c", "M10.6 1.8C11 5.6 15.6 7.7 15.6 12.3a5.6 5.7 0 0 1-11.2 0C4.4 9.7 6 8.4 6.6 6.3c1 .8 1.5 1.7 1.6 2.8C9.9 7.4 10.9 4.9 10.6 1.8z"],
    ["#ffc83d", "M10 17.6a2.6 2.6 0 0 1-2.6-2.7c0-1.7 1.8-2.3 2.6-4.3.8 2 2.6 2.6 2.6 4.3A2.6 2.6 0 0 1 10 17.6z"]] },
  police: { tile: "#2b46b8", dot: "#9db0ff", shapes: [
    ["#fff", "M10 2 16.8 4.6v5c0 4.2-2.8 7-6.8 8.5-4-1.5-6.8-4.3-6.8-8.5v-5z"], ["#2b46b8", `M${star}z`]] },
  school: { tile: "#7a3fa8", dot: "#d3a6f5", shapes: [
    ["#fff", "M10 3.8 1.3 7.8 10 11.8l8.7-4zM4.8 10.6v3.9c2.8 2.3 7.6 2.3 10.4 0v-3.9L10 13zM16.9 9h1.2v5.4h-1.2z"]] },
};

/** Draw one on the map, centered on a point. `r` is half its width; under 5 it is a plain dot. */
export function drawIcon(c, key, x, y, r) {
  const icon = ICONS[key], dot = r < 5;
  c.save(); c.translate(x - r, y - r); c.scale(r / 10, r / 10);
  c.beginPath(); c.roundRect(0, 0, 20, 20, 4);
  c.strokeStyle = "#04111e"; c.lineWidth = 3.5; c.stroke();
  if (!dot && icon.tile !== "#fff") { c.strokeStyle = "#fff"; c.lineWidth = 1.2; c.stroke(); }
  c.fillStyle = dot ? icon.dot : icon.tile; c.fill();
  if (!dot) for (const [color, path] of (icon.paths ??= icon.shapes.map(([color, d]) => [color, new Path2D(d)]))) { c.fillStyle = color; c.fill(path); }
  c.restore();
}

/** The same picture for the legend. */
export const iconSvg = (key) => `<svg width="22" height="22" viewBox="-1 -1 22 22" aria-hidden="true"><rect width="20" height="20" rx="4" fill="${ICONS[key].tile}"/>${
  ICONS[key].shapes.map(([color, d]) => `<path d="${d}" fill="${color}"/>`).join("")}</svg>`;
