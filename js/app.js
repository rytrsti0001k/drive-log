// App shell: screen routing, rendering and the controls on each screen.

import { T } from './templates.js';
import { sensors } from './sensors.js';
import { recorder, recoverUnfinished } from './recorder.js';
import { getDrive, putDrive, deleteDrive, allDrives, requestPersistence } from './store.js';
import { vMain, vRecording, vGpsLost, vTransAm, vPaused, vResult, vHistory } from './views.js';
import { morph } from './morph.js';

const stage = document.getElementById('stage');

const ui = {
  screen: 'Main',            // Main | Live | Result | History
  check: { running: false, done: false, step: 0, ok: [false, false, false, false], notes: ['未確認', '', '', ''], fail: '' },
  holding: false, holdDone: false, popup: false,
  liveScreen: null, taEnteredAt: 0, taIntroSpeed: 0,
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
    if (s === 'TransAm' && ui.liveScreen !== 'TransAm') {
      ui.taEnteredAt = Date.now();
      ui.taIntroSpeed = Math.round(sensors.speedKmh || 0);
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

let shownTemplate = null;
function render() {
  const name = currentTemplate();
  const v = VALS[name]();
  if (!v) return;
  const html = T[name](v);
  if (name !== shownTemplate) {
    stage.innerHTML = `<div class="screen" data-screen="${name}">${html}</div>`;
    shownTemplate = name;
    document.body.classList.toggle('scroll', SCROLL_SCREENS.has(name));
    window.scrollTo(0, 0);
    fit();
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

// The design is a 390 × 844 screen; zoom it to the phone's visible area.
function fit() {
  const cs = getComputedStyle(document.body);
  const w = window.innerWidth - parseFloat(cs.paddingLeft) - parseFloat(cs.paddingRight);
  const h = window.innerHeight - parseFloat(cs.paddingTop) - parseFloat(cs.paddingBottom);
  const scroll = document.body.classList.contains('scroll');
  const z = scroll ? w / 390 : Math.min(w / 390, h / 844);
  stage.style.zoom = String(Math.min(z, 2));
}
window.addEventListener('resize', fit);
window.addEventListener('orientationchange', () => setTimeout(fit, 300));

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
  fit();
  if ('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js').catch(() => {});
})();
