// Values for each screen template (js/templates.js), from live or stored data.

import { sensors } from './sensors.js';
import { recorder } from './recorder.js';
import {
  fmtMinSec, fmtDuration, dateDot, dateDotWd, dateJa, hhmm, defaultTitle,
  clamp, speedColor, projector,
} from './util.js';
import { layout } from './layout.js';

// ---------- shared pieces ----------

const KEY_LABELS = ['ENGINE CHECK\nLAMP', 'AT\nWARNING LIGHT', 'TIRE PRESSURE\nWARNING LIGHT', 'BRAKE\nWARNING LIGHT', 'EPS\nWARNING LIGHT', 'COOLANT TEMP\nWARNING LIGHT', 'CHARGE\nWARNING LIGHT', 'OIL PRESSURE\nWARNING LIGHT', 'HYBRID SYSTEM\nWARNING LIGHT', 'MASTER\nWARNING', 'SEAT BELT\nWARNING LIGHT', 'DOOR AJAR\nWARNING LIGHT'];
const keyCache = {};
// Background "keys" (warning lamp switches); rows from r0 to 5 on both sides.
// Right-hand keys follow the right edge, and all keys sit below the status bar.
export function keys(r0) {
  const ck = r0 + '|' + layout.sig;
  if (keyCache[ck]) return keyCache[ck];
  const out = [], H = 76, G = 22;
  const dur = (i) => 7 + ((i * 5 + 3) % 7);
  const del = (i) => (-(((i * 7 + 2) % 12) * 0.97)).toFixed(2);
  for (let r = r0; r < 6; r++) {
    const y = +(139 + r * (H + G) + layout.top).toFixed(1);
    out.push({ x: -30, y, d: dur(r), t: del(r), label: KEY_LABELS[r], no: 'No.' + (r + 1) });
    out.push({ x: +(324 + 2 * layout.dx).toFixed(1), y, d: dur(r + 6), t: del(r + 6), label: KEY_LABELS[r + 6], no: 'No.' + (r + 7) });
  }
  return (keyCache[ck] = out);
}

// Round gauge: θ(v) = 135° + 1.5° per km/h, 0–180 km/h.
function gxy(v, r) { const t = (135 + 1.5 * v) * Math.PI / 180; return [150 + r * Math.cos(t), 150 + r * Math.sin(t)]; }
function gpt(v, r) { const c = gxy(v, r); return c[0].toFixed(1) + ' ' + c[1].toFixed(1); }
function arc(v0, v1, color) {
  if (v1 - v0 < 0.3) return '';
  const large = (v1 - v0) * 1.5 > 180 ? 1 : 0;
  return `<path d="M${gpt(v0, 124)} A124 124 0 ${large} 1 ${gpt(v1, 124)}" stroke="${color}" stroke-width="22"></path>`;
}
function gaugeArcs(v) {
  v = clamp(v, 0, 180);
  return arc(0, Math.min(v, 20), '#7FDCF5') + (v > 20 ? arc(20, Math.min(v, 40), '#35A8F0') : '') + (v > 40 ? arc(40, v, '#1F56E0') : '');
}
function gaugeMarks(avg, mx) {
  avg = clamp(avg, 0, 180); mx = clamp(mx, 0, 180);
  return {
    avgMarkD: 'M' + gpt(avg, 110) + 'L' + gpt(avg, 138),
    maxMarkD: 'M' + gpt(mx, 110) + 'L' + gpt(mx, 138),
    avgLeadD: 'M' + gpt(avg, 138) + 'L' + gpt(avg, 153),
    maxLeadD: 'M' + gpt(mx, 138) + 'L' + gpt(mx, 153),
    avgLx: gxy(avg, 163)[0].toFixed(1), avgLy: (gxy(avg, 163)[1] + 4).toFixed(1),
    maxLx: gxy(mx, 163)[0].toFixed(1), maxLy: (gxy(mx, 163)[1] + 4).toFixed(1),
  };
}

// TRANS-AM bar meter: bars every 5 km/h, rising with speed.
const BX = (v) => 2 + 1.8 * v, BH = (v) => 36 + (v / 175) ** 2 * 140;
const bcol = (v) => (v < 60 ? '#EE7FB0' : v < 100 ? '#E4559A' : '#D81B72');
function taBars(cur, intro) {
  let sh = '', off = '', lit = '';
  for (let i = 0; i < 36; i++) {
    const v = i * 5, x = BX(v), h = BH(v), y = 220 - h;
    const r = (xx, yy, fill, style) => `<rect x="${xx.toFixed(1)}" y="${yy.toFixed(1)}" width="6.6" height="${h.toFixed(1)}" fill="${fill}"${style ? ` style="${style}"` : ''}></rect>`;
    sh += r(x + 1.5, y + 5, '#B9C1CA');
    off += r(x, y, '#DDE2E8');
    if (intro) {
      const up = 1.4 + i * 0.0175;
      if (v < cur) lit += r(x, y, bcol(v), `animation: barOn .08s ${up.toFixed(3)}s both`);
      else {
        const down = 2.18 + (35 - i) * 0.03;
        lit += r(x, y, bcol(v), `opacity: 0; animation: barPeak ${(down - up).toFixed(3)}s ${up.toFixed(3)}s linear both`);
      }
    } else if (v < cur) lit += r(x, y, bcol(v));
  }
  return sh + off + lit;
}
function taMarks(avg, mx) {
  const geo = (v, side) => {
    v = clamp(v, 0, 180);
    const x = 2 + 1.8 * v, hh = BH(v) + 10;
    let dir = side;
    if (side < 0 && x < 48) dir = 1;
    if (side > 0 && x > 320) dir = -1;
    return { mark: `M${x.toFixed(1)} ${(220 - hh).toFixed(1)}V220`, lead: `M${x.toFixed(1)} 250l-4 7h8Z`, lx: (x + 7 * dir).toFixed(1), ly: '260', anchor: dir > 0 ? 'start' : 'end' };
  };
  const a = geo(avg, -1), m = geo(mx, 1);
  return {
    avgMarkD: a.mark, avgLeadD: a.lead, avgLx: a.lx, avgLy: a.ly, avgAnchor: a.anchor,
    maxMarkD: m.mark, maxLeadD: m.lead, maxLx: m.lx, maxLy: m.ly, maxAnchor: m.anchor,
  };
}

// G-map card: 0.5 G at the outer guide ring (220 px per G). The dot shows the
// force the driver feels: accelerating moves it back (down), braking forward
// (up), a right turn to the left.
function envPoints(env, scale, minG) {
  const n = env.length;
  return env.map((g, i) => {
    const a = i * 2 * Math.PI / n, r = clamp(Math.max(g, minG), 0, 0.6) * scale;
    return `${(150 - r * Math.cos(a)).toFixed(1)},${(150 + r * Math.sin(a)).toFixed(1)}`;
  }).join(' ');
}
function gcard(env) {
  const lon = sensors.lon || 0, lat = sensors.lat || 0;
  const mag = Math.hypot(lon, lat), k = mag > 0.62 ? 0.62 / mag : 1;
  const gx = +(150 - lat * k * 220).toFixed(1), gy = +(150 + lon * k * 220).toFixed(1);
  let gArc = 'M0 0';
  if (mag > 0.03) {
    const a = Math.atan2(lon, -lat), s = 8.5 * Math.PI / 180;
    const p = (t) => `${(150 + 124 * Math.cos(t)).toFixed(1)} ${(150 + 124 * Math.sin(t)).toFixed(1)}`;
    gArc = `M${p(a - s)}A124 124 0 0 1 ${p(a + s)}`;
  }
  const bar = (x) => { const w = Math.min(Math.abs(x), 0.5) * 104; return { x: x >= 0 ? 52 : (52 - w).toFixed(1), w: w.toFixed(1) }; };
  const lb = bar(lon), tb = bar(lat);
  const yaw = sensors.yaw || 0, grade = sensors.grade || 0;
  return {
    gx, gy, gArc,
    gEnv: envPoints(env || new Array(12).fill(0), 220, 0.02),
    lonLabel: lon >= 0 ? 'ACCEL' : 'BRAKE', lonText: Math.abs(lon).toFixed(2), lonX: lb.x, lonW: lb.w,
    latLabel: lat >= 0 ? 'RIGHT' : 'LEFT', latText: Math.abs(lat).toFixed(2), latX: tb.x, latW: tb.w,
    yawText: Math.abs(yaw).toFixed(1),
    yawSub: Math.abs(yaw) < 0.5 ? 'STRAIGHT' : yaw > 0 ? 'RIGHT' : 'LEFT',
    gradeText: (grade >= 0 ? '+' : '−') + Math.abs(grade).toFixed(1),
    gradeSub: Math.abs(grade) < 0.5 ? 'FLAT' : grade > 0 ? 'UPHILL' : 'DOWNHILL',
    gradeColor: '#15181C',
  };
}

function liveCommon(now) {
  const d = recorder.drive;
  const avg = recorder.avgKmh(now), mx = d ? d.stats.maxKmh : 0;
  return {
    keys: keys(2),
    timeText: fmtMinSec(recorder.movingMs(now)),
    totalText: fmtMinSec(recorder.totalMs(now)),
    avgText: avg.toFixed(1),
    maxText: String(Math.round(mx)),
    ...gcard(d && d.env),
    avg, mx,
  };
}

// ---------- screens ----------

export function vMain(ui) {
  const c = ui.check;
  const step = c.step;
  const ready = !!c.done && c.ok.every(Boolean);
  const shown = (i) => step > i;
  const ok = (i) => shown(i) && c.ok[i];
  const tag = (i) => (ok(i) ? 'ACCEPTED' : 'DISCONNECTED');
  const bg = (i) => (ok(i) ? '#1F56E0' : '#D4322C');
  const anim = (i) => (ok(i) ? 'acceptIn .7s ease-out both' : 'none');
  const holding = !!ui.holding, done = !!ui.holdDone;
  return {
    keys: keys(0),
    dateText: dateDotWd(Date.now()),
    bg1: bg(0), bg2: bg(1), bg3: bg(2), bg4: bg(3),
    tag1: tag(0), tag2: tag(1), tag3: tag(2), tag4: tag(3),
    anim1: anim(0), anim2: anim(1), anim3: anim(2), anim4: anim(3),
    gpsNote: shown(0) ? c.notes[0] : '未確認',
    checkLabel: c.running ? 'CHECKING…' : (c.done ? 'RE-CHECK' : 'SYSTEM CHECK'),
    checkDot: c.running ? '#8C96A1' : (ready ? '#1F56E0' : '#D4322C'),
    arcColor: ready ? '#35A8F0' : '#E5484D',
    popup: !!ui.popup && !ready,
    ready, standby: !ready,
    hintText: ready ? 'HOLD 1.5 SEC / 長押しで開始'
      : c.running ? 'CHECKING / 確認中'
        : c.done ? (c.fail || 'DISCONNECTED / 接続を確認してください') : 'SYSTEM CHECK を実行してください',
    ringOffset: (holding || done) ? '0' : '100',
    ringDur: holding ? '1.5s' : '0.25s',
  };
}

export function vRecording(ui) {
  const now = Date.now();
  const c = liveCommon(now);
  const v = Math.round(sensors.speedKmh || 0);
  const intro = !!ui.gaugeIntro;
  return {
    ...c, ...gaugeMarks(c.avg, c.mx), gaugeArcs: gaugeArcs(v), speedText: String(v), speedSize: v >= 100 ? 60 : 78,
    gaugeStaticStyle: intro ? 'animation: gaugeStatic 1.5s linear both' : '',
    gaugeSweepStyle: intro ? 'opacity: 0; stroke-dashoffset: 100; animation: gaugeSweep 1.5s cubic-bezier(.4,0,.2,1) both' : 'opacity: 0',
  };
}

export function vGpsLost() {
  const now = Date.now();
  const c = liveCommon(now);
  const lostMs = recorder.lost ? now - recorder.lostSince : now - (sensors.lastFixAt || now);
  return { ...c, ...gaugeMarks(c.avg, c.mx), lostText: fmtMinSec(lostMs).replace(/^0/, ''), gradeColor: '#8C96A1', gradeSub: 'TILT ONLY' };
}

export function vTransAm(ui) {
  const now = Date.now();
  const c = liveCommon(now);
  const v = Math.round(sensors.speedKmh || 0);
  const intro = now - ui.taEnteredAt < 2400;
  return {
    ...c, ...taMarks(c.avg, c.mx),
    speedText: String(v),
    bars: taBars(intro ? ui.taIntroSpeed : v, intro),
    taText: fmtMinSec(recorder.taMs(now)),
    fxOn: now - ui.taEnteredAt < 1900,
  };
}

export function vPaused() {
  const now = Date.now();
  const d = recorder.drive;
  const lost = sensors.gpsLost;
  return {
    keys: keys(2),
    restText: fmtMinSec(recorder.currentRestMs(now)),
    gpsColor: lost ? '#D4322C' : '#1F56E0',
    gpsLabel: lost ? 'GPS DISCONNECTED' : 'GPS ACCEPTED',
    timeText: fmtMinSec(recorder.movingMs(now)),
    totalText: fmtMinSec(recorder.totalMs(now)),
    avgText: recorder.avgKmh(now).toFixed(1),
    maxText: String(Math.round(d ? d.stats.maxKmh : 0)),
  };
}

// ---------- stored drives ----------

export function summarize(d) {
  const end = d.endedAt || Date.now();
  // Driving time leaves out automatic stops (traffic lights) and manual pauses.
  const span = (r) => Math.max(0, (r.t1 || end) - r.t0);
  const restMs = d.rests.reduce((s, r) => s + span(r), 0);
  const stopMs = d.rests.filter((r) => r.auto).reduce((s, r) => s + span(r), 0);
  const totalMs = Math.max(0, end - d.startedAt);
  const movingMs = Math.max(0, totalMs - restMs);
  const s = d.stats;
  const h = movingMs / 3600000;
  // altitude: smoothed, with a 2 m dead band so GPS noise does not count as climbing
  const alts = d.points.filter((p) => p.al != null).map((p) => p.al);
  let climb = 0, altMin = null, altMax = null;
  if (alts.length) {
    const sm = alts.map((_, i) => { const a = alts.slice(Math.max(0, i - 2), i + 3); return a.reduce((x, y) => x + y, 0) / a.length; });
    altMin = Math.min(...sm); altMax = Math.max(...sm);
    let ref = sm[0];
    for (const a of sm) { if (a - ref > 2) { climb += a - ref; ref = a; } else if (ref - a > 2) ref = a; }
  }
  return {
    distKm: s.distM / 1000, estKm: s.estM / 1000, movingMs, totalMs, restMs, stopMs, pauseMs: restMs - stopMs,
    avg: h > 0.0003 ? s.distM / 1000 / h : 0, max: s.maxKmh,
    gAccel: s.maxAccel, gBrake: s.maxBrake, gLeft: s.maxLeft, gRight: s.maxRight,
    gMax: Math.max(s.maxAccel, s.maxBrake, s.maxLeft, s.maxRight),
    climb, altMin, altMax, gapMs: s.gapMs, taMs: s.taMs, taCount: s.taCount,
  };
}

// Route drawn as speed-coloured runs; consecutive pieces of one colour are merged.
function routePaths(points, proj, width, maxPts) {
  const step = Math.max(1, Math.ceil(points.length / maxPts));
  const pts = points.filter((p, i) => i % step === 0 || p.f || i === points.length - 1);
  let out = '', run = null;
  const flush = () => { if (run && run.d.length > 1) out += `<path d="M${run.d.join('L')}" stroke="${run.c}" stroke-width="${width}" stroke-linecap="round" stroke-linejoin="round"></path>`; run = null; };
  let gaps = '';
  for (let i = 1; i < pts.length; i++) {
    const a = pts[i - 1], b = pts[i];
    const pa = proj(a), pb = proj(b);
    const fa = `${pa[0].toFixed(1)} ${pa[1].toFixed(1)}`, fb = `${pb[0].toFixed(1)} ${pb[1].toFixed(1)}`;
    if (b.f === 2) { flush(); continue; }
    if (b.f === 1) { flush(); gaps += `<path d="M${fa}L${fb}" stroke="#6B7480" stroke-width="${width > 4 ? 3 : 2}" stroke-dasharray="3 7" stroke-linecap="round"></path>`; continue; }
    const c = speedColor((a.v + b.v) / 2);
    if (run && run.c === c) run.d.push(fb);
    else { flush(); run = { c, d: [fa, fb] }; }
  }
  flush();
  return gaps + out;
}

function routeSvg(d) {
  const pts = d.points;
  if (pts.length < 2) return '<text x="171" y="102" fill="#8C96A1" font-family="Noto Sans JP, sans-serif" font-size="12" text-anchor="middle">走行経路のデータがありません</text>';
  const proj = projector(pts, 342, 196, 22);
  let s = routePaths(pts, proj, 7, 800);
  const a = proj(pts[0]), b = proj(pts[pts.length - 1]);
  s += `<circle cx="${a[0].toFixed(1)}" cy="${a[1].toFixed(1)}" r="6" fill="#FFFFFF" stroke="#15181C" stroke-width="2.5"></circle>`;
  s += `<circle cx="${b[0].toFixed(1)}" cy="${b[1].toFixed(1)}" r="6" fill="#15181C" stroke="#FFFFFF" stroke-width="2"></circle>`;
  const label = (p, text, dy) => {
    const x = clamp(p[0] + 12, 4, 300), y = clamp(p[1] + dy, 12, 192);
    return `<text x="${x.toFixed(1)}" y="${y.toFixed(1)}">${text}</text>`;
  };
  let labels = label(a, '出発', 14) + label(b, '到着', -10);
  const restPt = pts.find((p) => p.f === 2);
  if (restPt) {
    const r = proj(restPt);
    s += `<rect x="${(r[0] - 5).toFixed(1)}" y="${(r[1] - 5).toFixed(1)}" width="10" height="10" fill="#FFFFFF" stroke="#15181C" stroke-width="2.5"></rect>`;
    labels += label(r, '休憩', 21);
  }
  return s + `<g fill="#4A525C" font-family="Noto Sans JP, sans-serif" font-size="12">${labels}</g>`;
}

function thumb(d) {
  if (d.points.length < 2) return '';
  return routePaths(d.points, projector(d.points, 56, 56, 8), 4, 120);
}

function altChart(d, sum) {
  const pts = d.points.filter((p) => p.al != null);
  if (pts.length < 2 || sum.altMin == null) return { altFill: '', altLine: '', altTop: '–', altMid: '', altBot: '–' };
  let lo = Math.floor(sum.altMin / 50) * 50, hi = Math.ceil(sum.altMax / 50) * 50;
  if (hi - lo < 50) hi = lo + 50;
  // distance along the route for each altitude point
  const all = d.points; let dist = 0; const xs = new Map();
  for (let i = 0; i < all.length; i++) {
    if (i) { const a = all[i - 1], b = all[i]; dist += Math.hypot((b.la - a.la) * 111320, (b.lo - a.lo) * 111320 * Math.cos(a.la * Math.PI / 180)); }
    xs.set(all[i], dist);
  }
  const total = dist || 1;
  const step = Math.max(1, Math.ceil(pts.length / 280));
  const line = pts.filter((_, i) => i % step === 0).map((p) => `${(xs.get(p) / total * 280).toFixed(1)} ${(100 - (p.al - lo) / (hi - lo) * 100).toFixed(1)}`);
  const altLine = 'M' + line.join(' L');
  return { altLine, altFill: `${altLine} L280 100 L0 100 Z`, altTop: hi, altMid: Math.round((hi + lo) / 2), altBot: lo };
}

function gDots(d) {
  const strong = d.g.filter((x) => Math.hypot(x[1], x[2]) > 0.05);
  const step = Math.max(1, Math.ceil(strong.length / 60));
  return strong.filter((_, i) => i % step === 0)
    .map((x) => `<circle cx="${(150 - clamp(x[2], -0.6, 0.6) * 240).toFixed(1)}" cy="${(150 + clamp(x[1], -0.6, 0.6) * 240).toFixed(1)}" r="3"></circle>`).join('');
}

export function vResult(ui) {
  const d = ui.drive;
  if (!d) return null;
  const sum = summarize(d);
  const title = d.title || defaultTitle(d.startedAt);
  const stopMin = Math.round(sum.stopMs / 60000), pauseMin = Math.round(sum.pauseMs / 60000);
  const distKm = sum.distKm;
  return {
    titleText: escapeHtml(title),
    defaultTitle: defaultTitle(d.startedAt),
    subText: `${dateDotWd(d.startedAt)} ${hhmm(d.startedAt)} – ${hhmm(d.endedAt || Date.now())}${stopMin ? ` / 停車 ${stopMin}分` : ''}${pauseMin ? ` / 休憩 ${pauseMin}分` : ''}`,
    editing: !!ui.editing,
    draft: escapeHtml(ui.draft ?? d.title ?? ''),
    gapText: sum.gapMs >= 1000 ? `破線：GPS途絶 ${Math.floor(sum.gapMs / 60000)}分${Math.round(sum.gapMs / 1000) % 60}秒` : '',
    routeSvg: routeSvg(d),
    distText: distKm.toFixed(1),
    estText: sum.estKm >= 0.05 ? `うち推定 ${sum.estKm.toFixed(1)} km` : '',
    timeText: fmtDuration(sum.movingMs),
    totalText: fmtDuration(sum.totalMs),
    avgText: sum.avg.toFixed(1),
    maxText: String(Math.round(sum.max)),
    gEnv: envPoints(d.env, 240, 0.02),
    gDots: gDots(d),
    gAccel: sum.gAccel.toFixed(2), gBrake: sum.gBrake.toFixed(2), gLeft: sum.gLeft.toFixed(2), gRight: sum.gRight.toFixed(2),
    climb: Math.round(sum.climb),
    ...altChart(d, sum),
    d1: (distKm / 3).toFixed(1), d2: (distKm * 2 / 3).toFixed(1), d3: distKm.toFixed(1),
    altMax: sum.altMax == null ? '–' : Math.round(sum.altMax),
    altMin: sum.altMin == null ? '–' : Math.round(sum.altMin),
  };
}

export function vHistory(ui) {
  const list = ui.drives || [];
  let recMax = null, recAccG = 0, recDist = null;
  for (const d of list) {
    if (!recMax || d.stats.maxKmh > recMax.stats.maxKmh) recMax = d;
    if (!recDist || d.stats.distM > recDist.stats.distM) recDist = d;
    recAccG = Math.max(recAccG, d.stats.maxAccel);
  }
  const items = list.map((d) => {
    const s = summarize(d);
    return {
      id: d.id,
      thumb: thumb(d),
      title: escapeHtml(d.title || defaultTitle(d.startedAt)),
      when: `${dateJa(d.startedAt)}${hhmm(d.startedAt)}`,
      summary: `${s.distKm.toFixed(1)} KM / ${fmtDuration(s.movingMs)}`,
      detail: `平均 ${s.avg.toFixed(1)}・最高 ${Math.round(s.max)} km/h・最大 ${s.gMax.toFixed(2)} G`,
    };
  });
  return {
    recMax: recMax ? Math.round(recMax.stats.maxKmh) : '–',
    recMaxDate: recMax ? dateDot(recMax.startedAt) : '–',
    // 0–100 km/h time at the best sustained acceleration: t = 27.78 m/s ÷ (a × 9.81) = 2.83 ÷ a[G]
    recAcc: recAccG > 0.05 ? (2.83 / recAccG).toFixed(1) : '–',
    recDist: recDist ? (recDist.stats.distM / 1000).toFixed(1) : '–',
    recDistDate: recDist ? dateDot(recDist.startedAt) : '–',
    items,
    empty: list.length ? '' : '<div style="padding: 28px 0; text-align: center; font-family: \'Noto Sans JP\', sans-serif; font-size: 13px; color: #4A525C">まだ記録がありません。<br>「記録」タブから最初のドライブを記録しましょう。</div>',
  };
}

export function escapeHtml(s) {
  return String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}
