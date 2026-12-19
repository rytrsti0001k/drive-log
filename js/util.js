// Small shared helpers: formatting, geometry and colours.

export const pad2 = (n) => String(n).padStart(2, '0');

// Elapsed time as minutes:seconds; minutes keep counting past 60 so the
// value always fits the narrow stat cards ("84:36").
export function fmtMinSec(ms) {
  const s = Math.max(0, Math.floor(ms / 1000));
  return `${pad2(Math.floor(s / 60))}:${pad2(s % 60)}`;
}

// Drive duration for lists and the result page: 58:12 or 1:24:00.
export function fmtDuration(ms) {
  const s = Math.max(0, Math.floor(ms / 1000));
  const h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60), sec = s % 60;
  return h ? `${h}:${pad2(m)}:${pad2(sec)}` : `${pad2(m)}:${pad2(sec)}`;
}

const WD_JA = ['日', '月', '火', '水', '木', '金', '土'];
const WD_EN = ['SUN', 'MON', 'TUE', 'WED', 'THU', 'FRI', 'SAT'];

export const dateDot = (t) => { const d = new Date(t); return `${pad2(d.getMonth() + 1)}.${pad2(d.getDate())}`; };
export const dateDotWd = (t) => `${dateDot(t)} ${WD_EN[new Date(t).getDay()]}`;
export const hhmm = (t) => { const d = new Date(t); return `${d.getHours()}:${pad2(d.getMinutes())}`; };
export const dateJa = (t) => { const d = new Date(t); return `${d.getMonth() + 1}月${d.getDate()}日（${WD_JA[d.getDay()]}）`; };
export const defaultTitle = (t) => `${dateJa(t)}のドライブ`;

export const clamp = (x, a, b) => Math.min(b, Math.max(a, x));

// Distance between two lat/lon points in metres.
export function haversine(la1, lo1, la2, lo2) {
  const R = 6371000, r = Math.PI / 180;
  const dLa = (la2 - la1) * r, dLo = (lo2 - lo1) * r;
  const a = Math.sin(dLa / 2) ** 2 + Math.cos(la1 * r) * Math.cos(la2 * r) * Math.sin(dLo / 2) ** 2;
  return 2 * R * Math.asin(Math.min(1, Math.sqrt(a)));
}

// Initial bearing in degrees, clockwise from north.
export function bearing(la1, lo1, la2, lo2) {
  const r = Math.PI / 180;
  const y = Math.sin((lo2 - lo1) * r) * Math.cos(la2 * r);
  const x = Math.cos(la1 * r) * Math.sin(la2 * r) - Math.sin(la1 * r) * Math.cos(la2 * r) * Math.cos((lo2 - lo1) * r);
  return (Math.atan2(y, x) / r + 360) % 360;
}

export const wrap180 = (d) => ((d + 540) % 360) - 180;

function hls(h, l, s) {
  const hue = (p, q, t) => {
    t = (t % 1 + 1) % 1;
    if (t < 1 / 6) return p + (q - p) * 6 * t;
    if (t < 1 / 2) return q;
    if (t < 2 / 3) return p + (q - p) * (2 / 3 - t) * 6;
    return p;
  };
  const q = l < 0.5 ? l * (1 + s) : l + s - l * s, p = 2 * l - q;
  return [hue(p, q, h + 1 / 3), hue(p, q, h), hue(p, q, h - 1 / 3)]
    .map((c) => Math.round(c * 255).toString(16).padStart(2, '0').toUpperCase()).join('');
}

// Route colour in 5 km/h steps: cyan -> blue -> violet -> magenta, 120+ km/h one colour.
const SPEED_COLORS = Array.from({ length: 25 }, (_, b) => '#' + hls((190 + 140 * b / 24) / 360, 0.52 - 0.08 * b / 24, 0.92));
export const speedColor = (kmh) => SPEED_COLORS[clamp(Math.floor(kmh / 5), 0, 24)];

// Exponential smoothing with a time constant, robust to uneven sample rates.
export class Ema {
  constructor(tau) { this.tau = tau; this.v = null; this.t = 0; }
  push(x, t) {
    if (this.v === null) { this.v = x; this.t = t; return x; }
    const dt = Math.max(0, (t - this.t) / 1000); this.t = t;
    const a = 1 - Math.exp(-dt / this.tau);
    this.v += a * (x - this.v);
    return this.v;
  }
  reset() { this.v = null; }
}

// Moving average over a time window (ms).
export class WindowAvg {
  constructor(ms) { this.ms = ms; this.q = []; this.sum = 0; }
  push(x, t) {
    this.q.push([t, x]); this.sum += x;
    while (this.q.length && t - this.q[0][0] > this.ms) this.sum -= this.q.shift()[1];
    return this.value;
  }
  get value() { return this.q.length ? this.sum / this.q.length : 0; }
  reset() { this.q = []; this.sum = 0; }
}

// Fit lat/lon points into a box, keeping the map's proportions.
export function projector(points, w, h, margin) {
  let la0 = Infinity, la1 = -Infinity, lo0 = Infinity, lo1 = -Infinity;
  for (const p of points) { la0 = Math.min(la0, p.la); la1 = Math.max(la1, p.la); lo0 = Math.min(lo0, p.lo); lo1 = Math.max(lo1, p.lo); }
  const kx = Math.cos(((la0 + la1) / 2) * Math.PI / 180);
  const spanX = Math.max((lo1 - lo0) * kx, 1e-6), spanY = Math.max(la1 - la0, 1e-6);
  const s = Math.min((w - 2 * margin) / spanX, (h - 2 * margin) / spanY);
  const ox = (w - spanX * s) / 2, oy = (h - spanY * s) / 2;
  return (p) => [ox + (p.lo - lo0) * kx * s, h - (oy + (p.la - la0) * s)];
}
