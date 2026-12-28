// App shell: screen routing, rendering and the controls on each screen.

import { T } from './templates.js';
import { sensors } from './sensors.js';
import { recorder, recoverUnfinished } from './recorder.js';
import { getDrive, putDrive, deleteDrive, allDrives, requestPersistence } from './store.js';
import { vMain, vRecording, vGpsLost, vTransAm, vPaused, vResult, vHistory } from './views.js';
import { morph } from './morph.js';
import { fmtMinSec } from './util.js';
import { layout } from './layout.js';

const stage = document.getElementById('stage');

const ui = {
  screen: 'Main',            // Main | Live | Result | History
  check: { running: false, done: false, step: 0, ok: [false, false, false, false], notes: ['未確認', '', '', ''], fail: '' },
  holding: false, holdDone: false, popup: false,
  liveScreen: null, taEnteredAt: 0, taIntroSpeed: 0, taIntroFor: 0, gaugeIntro: false,
  drive: null, editing: false, draft: null, from: 'History',
  drives: [],
};

// ---------- rendering ----------

const SCROLL_SCREENS = new Set(['Result']);

function currentTemplate() {
  if (ui.screen === 'Live') {
    let s;
    if (recorder.state === 'paused') s = 'Paused';
    else if (recorder.lost || sensors.gpsLost) s = 'GpsLost';
    else if (recorder.ta.active) s = 'TransAm';
    else s = 'Recording';
    if (s !== ui.liveScreen) {
      // Opening effects play once: the gauge sweep when recording starts, the
      // TRANS-AM intro when that mode switches on. Coming back after a GPS
      // dropout or a pause shows the screen as it is, without replaying them.
      ui.gaugeIntro = s === 'Recording' && ui.liveScreen === null;
      if (s === 'TransAm' && ui.taIntroFor !== recorder.ta.since) {
        ui.taIntroFor = recorder.ta.since;
        ui.taEnteredAt = Date.now();
        ui.taIntroSpeed = Math.round(sensors.speedKmh || 0);
      }
    }
    ui.liveScreen = s;
    return s;
  }
  return ui.screen;
}

const VALS = {
  Main: () => vMain(ui), Recording: () => vRecording(ui), GpsLost: () => vGpsLost(ui),
  TransAm: () => vTransAm(ui), Paused: () => vPaused(ui), Result: () => vResult(ui), History: () => vHistory(ui),
};

// Shown over the live screens while the car stands still (automatic stop).
// It lets taps through, so HOLD and END still work underneath.
function stopOverlay() {
  if (ui.screen !== 'Live' || recorder.state !== 'recording' || !recorder.autoStopped) return '';
  return `<div class="autostop" role="status" aria-live="polite">
<div style="filter: drop-shadow(6px 6px 0 #8C96A1); animation: popIn .18s ease-out both">
<div style="width: 260px; box-sizing: border-box; background: #FFFFFF; border-top: 6px solid #1F56E0; padding: 16px 20px 18px; display: flex; flex-direction: column; align-items: center; gap: 4px; clip-path: polygon(10px 0, calc(100% - 10px) 0, 100% 10px, 100% calc(100% - 10px), calc(100% - 10px) 100%, 10px 100%, 0 calc(100% - 10px), 0 10px)">
<div style="font-family: 'Share Tech Mono', monospace; font-size: 12px; color: #4A525C; letter-spacing: 0.14em">AUTO STOP</div>
<div style="font-family: 'Noto Sans JP', sans-serif; font-size: 30px; font-weight: 700; color: #15181C">停車検知</div>
<div style="font-family: 'Michroma', sans-serif; font-size: 20px; color: #1F56E0">${fmtMinSec(recorder.currentRestMs())}</div>
<div style="font-family: 'Noto Sans JP', sans-serif; font-size: 12px; line-height: 1.6; color: #4A525C; text-align: center">運転時間を止めています<br>走り出すと自動で再開します</div>
</div>
</div>
</div>`;
}

let shownTemplate = null;
function render() {
  const name = currentTemplate();
  if (name !== shownTemplate) fit(SCROLL_SCREENS.has(name));
  const v = VALS[name]();
  if (!v) return;
  const html = T[name](v) + stopOverlay();
  if (name !== shownTemplate) {
    stage.innerHTML = `<div class="screen" data-screen="${name}">${html}</div>`;
    shownTemplate = name;
    document.body.classList.toggle('scroll', SCROLL_SCREENS.has(name));
    window.scrollTo(0, 0);
  } else {
    const next = document.createElement('div');
    next.innerHTML = html;
    morph(stage.firstElementChild, next);
  }
}

// Live screens refresh four times a second; the others when something changes.
setInterval(() => {
  if (ui.screen === 'Live' || (ui.screen === 'Main' && (ui.check.running || ui.holding))) render();
}, 250);

// The design is a 390 × 844 screen. It is zoomed so its contents fit between
// the status bar and the home bar, and the screen itself is stretched to the
// phone's edges (backgrounds, tab bar and overlays reach every edge; the extra
// room goes to the sides and into the safe areas).
const probe = document.createElement('div');
probe.style.cssText = 'position:fixed;left:0;top:0;width:0;height:0;visibility:hidden;pointer-events:none;'
  + 'padding:env(safe-area-inset-top) 0 env(safe-area-inset-bottom) 0';
document.body.appendChild(probe);

let lastScroll = null;
function fit(scroll = lastScroll) {
  lastScroll = !!scroll;
  const W = window.innerWidth, H = window.innerHeight;
  const ps = getComputedStyle(probe);
  const st = parseFloat(ps.paddingTop) || 0, sb = parseFloat(ps.paddingBottom) || 0;
  const z = Math.min(scroll ? W / 390 : Math.min(W / 390, (H - st - sb) / 844), 2);
  const L = layout;
  L.w = scroll ? 390 : W / z; L.h = H / z;
  L.top = st / z; L.bottom = sb / z; L.dx = (L.w - 390) / 2;
  const sig = [L.w, L.h, L.top, L.bottom].map((n) => n.toFixed(1)).join(',');
  const changed = sig !== L.sig;
  L.sig = sig;
  const root = document.documentElement.style;
  root.setProperty('--sw', L.w + 'px'); root.setProperty('--sh', L.h + 'px');
  root.setProperty('--st', L.top + 'px'); root.setProperty('--sb', L.bottom + 'px');
  root.setProperty('--dx', L.dx + 'px'); root.setProperty('--dyc', (L.h - 844) / 2 + 'px');
  stage.style.zoom = String(z);
  return changed;
}
function refit() {
  if (fit() && shownTemplate) { shownTemplate = null; render(); }
}
window.addEventListener('resize', refit);
window.addEventListener('orientationchange', () => setTimeout(refit, 300));

function go(screen) {
  ui.screen = screen;
  if (screen !== 'Main') { ui.holding = false; ui.popup = false; }
  render();
}

// ---------- SYSTEM CHECK ----------

const wait = (ms) => new Promise((r) => setTimeout(r, ms));

async function runCheck() {
  const c = ui.check;
  if (c.running) return;
  Object.assign(c, { running: true, done: false, step: 0, ok: [false, false, false, false], notes: ['確認中…', '', '', ''], fail: '' });
  render();
  // Permission prompts must start inside the tap, before any await.
  const motionP = sensors.requestMotion();
  const wakeP = sensors.requestWake().then(() => true).catch(() => false);
  const gpsP = sensors.requestGps().then((acc) => ({ ok: true, acc }), (e) => ({ ok: false, e }));

  const reveal = async (i, ok, note) => { c.ok[i] = ok; if (note != null) c.notes[i] = note; await wait(300); c.step = i + 1; render(); };

  const gps = await gpsP;
  await reveal(0, gps.ok, gps.ok ? `誤差 ±${Math.round(gps.acc)} m`
    : (gps.e && gps.e.code === 1 ? '位置情報の利用が許可されていません' : '信号を受信できません'));

  // Some browsers expose requestPermission but answer "denied" while still
  // delivering events, so judge by whether events actually arrive.
  await motionP;
  sensors.startMotion();
  await wait(400);
  const motionLive = sensors.motionAvailable;
  await reveal(1, motionLive);

  let cal = { ok: false };
  if (motionLive) cal = await sensors.calibrate();
  await reveal(2, cal.ok);

  const wakeOk = await wakeP;
  await reveal(3, wakeOk);

  c.running = false; c.done = true;
  if (!gps.ok) c.fail = 'GPS を確認してください';
  else if (!motionLive) c.fail = 'モーションの利用を許可してください';
  else if (!cal.ok) c.fail = '停車した状態で RE-CHECK してください';
  else if (!wakeOk) c.fail = '画面の常時点灯を開始できませんでした';
  await wait(700);
  render();
}

// ---------- hold-to-start ----------

let holdTimer = null, popTimer = null;
function holdStart() {
  const v = vMain(ui);
  if (!v.ready) {
    ui.popup = true; render();
    clearTimeout(popTimer); popTimer = setTimeout(() => { ui.popup = false; render(); }, 1600);
    return;
  }
  if (holdTimer || ui.holdDone) return;
  ui.holding = true; render();
  holdTimer = setTimeout(() => {
    holdTimer = null;
    ui.holding = false; ui.holdDone = true;
    recorder.start();
    ui.liveScreen = null;
    go('Live');
    setTimeout(() => { ui.holdDone = false; }, 600);
  }, 1500);
}
function holdCancel() {
  if (holdTimer) { clearTimeout(holdTimer); holdTimer = null; }
  if (ui.holding) { ui.holding = false; render(); }
}

// ---------- result & history ----------

async function openResult(id, from) {
  ui.drive = await getDrive(id);
  ui.editing = false; ui.draft = null; ui.from = from;
  if (ui.drive) go('Result'); else go('History');
}
async function openHistory() {
  ui.drives = await allDrives();
  go('History');
}

const ACTIONS = {
  noop() {},
  runCheck,
  goHistory: openHistory,
  goMain() { go('Main'); },
  pause() { recorder.pause(); render(); },
  resume() { recorder.resume(); render(); },
  async end() {
    if (!confirm('記録を終了しますか？')) return;
    const id = await recorder.stop();
    if (id) openResult(id, 'Main'); else go('Main');
  },
  back() { if (ui.from === 'Main') go('Main'); else openHistory(); },
  startEdit() { ui.editing = true; ui.draft = ui.drive.title || ''; render(); setTimeout(() => { const i = document.getElementById('drive-title'); if (i) i.focus(); }, 50); },
  cancelEdit() { ui.editing = false; ui.draft = null; render(); },
  async saveEdit() {
    ui.drive.title = (ui.draft || '').trim();
    ui.editing = false; ui.draft = null;
    await putDrive(ui.drive);
    render();
  },
  async deleteDrive() {
    if (!confirm('この記録を削除しますか？元に戻せません。')) return;
    await deleteDrive(ui.drive.id);
    ui.drive = null;
    openHistory();
  },
  openDrive(el) { openResult(el.dataset.id, 'History'); },
};

// ---------- events ----------

stage.addEventListener('click', (e) => {
  const el = e.target.closest('[data-click]');
  if (!el) return;
  e.preventDefault();
  const fn = ACTIONS[el.dataset.click];
  if (fn) fn(el);
});
stage.addEventListener('pointerdown', (e) => { if (e.target.closest('[data-pdown]')) { e.preventDefault(); holdStart(); } });
for (const ev of ['pointerup', 'pointercancel']) stage.addEventListener(ev, () => holdCancel());
stage.addEventListener('pointerout', (e) => { const b = e.target.closest('[data-pleave]'); if (b && !b.contains(e.relatedTarget)) holdCancel(); });
stage.addEventListener('contextmenu', (e) => { if (e.target.closest('[data-ctx]')) e.preventDefault(); });
stage.addEventListener('keydown', (e) => {
  if (e.target.closest('[data-kdown]') && (e.key === 'Enter' || e.key === ' ') && !e.repeat) { e.preventDefault(); holdStart(); }
});
stage.addEventListener('keyup', (e) => { if (e.target.closest('[data-kup]')) holdCancel(); });
stage.addEventListener('input', (e) => { if (e.target.matches('[data-input]')) ui.draft = e.target.value; });

// Leaving the page while recording would stop the sensors; warn first.
window.addEventListener('beforeunload', (e) => { if (recorder.active) { e.preventDefault(); e.returnValue = ''; } });

// ---------- start ----------

(async function boot() {
  requestPersistence();
  try { await recoverUnfinished(); } catch (e) { /* storage unavailable */ }
  render();
  // Screen previews for development: open the app with #preview.
  if (location.hash === '#preview') window.__driveLog = { ui, go, render, recorder, sensors };
  if ('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js').catch(() => {});
})();
