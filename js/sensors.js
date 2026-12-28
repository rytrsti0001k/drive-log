// Phone sensors: GPS, motion (acceleration + gyro), screen wake lock.
//
// Motion is turned into vehicle axes using the gravity direction measured
// while parked (SYSTEM CHECK). Browsers differ in the sign conventions of the
// motion API, and the phone may sit in its holder either way round, so the
// signs of longitudinal G, lateral G and yaw are checked against what GPS sees
// while driving and corrected automatically; the result is remembered.

import { Ema, WindowAvg, haversine, wrap180, clamp } from './util.js';

const G0 = 9.80665;
const SIGN_KEY = 'drive-log.signs.v1';

// iPhone Safari does not send positions at a steady rate: they slow down or
// pause while the car is stopped, and arrive late or with poor accuracy near
// tall buildings and under elevated roads. A short silence is therefore not a
// lost signal. GPS counts as lost only after these gaps without a usable fix:
const LOST_MOVING_MS = 12000;     // while driving
const LOST_STOPPED_MS = 60000;    // while stopped (last speed under 5 km/h)
const POOR_GRACE_MS = 20000;      // extra time while poor-accuracy fixes still arrive
const WATCHDOG_MS = 15000;        // restart the position watch after this long with no callback at all

// Speed between GPS fixes. The browser cannot ask for positions more often
// (iPhone sends about one per second, a little late), so speed changes are
// filled in from the accelerometer: a small Kalman filter integrates the
// forward acceleration (~60 times a second) and corrects speed and sensor bias
// with every GPS speed reading, compared at the time the reading was taken.
const KF_ACC_SD = 0.6;            // m/s² noise of the forward acceleration
const KF_BIAS_SD = 0.03;          // m/s² per √s drift of the accelerometer bias
const KF_GPS_SD = 0.35;           // m/s noise of a GPS speed reading
const STILL_G = 0.05;             // below this forward G a standing car stays at 0

const dot = (a, b) => a.x * b.x + a.y * b.y + a.z * b.z;
const sub = (a, b) => ({ x: a.x - b.x, y: a.y - b.y, z: a.z - b.z });
const scale = (a, k) => ({ x: a.x * k, y: a.y * k, z: a.z * k });
const norm = (a) => Math.hypot(a.x, a.y, a.z);
const unit = (a) => scale(a, 1 / (norm(a) || 1));
const cross = (a, b) => ({ x: a.y * b.z - a.z * b.y, y: a.z * b.x - a.x * b.z, z: a.x * b.y - a.y * b.x });
const vec = (o) => (o && o.x != null ? { x: o.x, y: o.y, z: o.z } : null);

// Learns whether a raw signal agrees or disagrees in sign with a GPS-derived reference.
class SignLearner {
  constructor(initial) { this.sign = initial; this.score = 0; this.n = 0; this.locked = false; }
  add(raw, ref, weight) {
    if (!raw || !ref) return;
    this.score += Math.sign(raw * ref) * weight; this.n += 1;
    if (this.n >= 8 && Math.abs(this.score) >= 3) {
      const s = Math.sign(this.score);
      if (s !== this.sign) this.sign = s;
      this.locked = true;
    }
  }
}

export class Sensors {
  constructor() {
    this.listeners = new Set();
    // GPS
    this.watchId = null;
    this.fix = null;            // last accepted fix
    this.lastFixAt = 0;
    this.lastSeenAt = 0;        // any position, including poor accuracy
    this.lastCallbackAt = 0;    // any answer from the watch, including errors
    this.watchdog = null;
    this.speedEma = new Ema(0.5);   // used only while the accelerometer is unavailable
    this.speedKmh = null;
    this.rawKmh = null;             // last GPS speed reading
    this.kf = null;                 // { v, b, P: [pvv, pvb, pbb], t, hist: [[epoch ms, v]] }
    this.still = false;             // the recorder has detected a stop
    this.heading = null;
    // motion
    this.motionOn = false;
    this.motionAvailable = false;
    this.g0 = null; this.u = null; this.f = null; this.r = null; this.conv = 1;
    this.lonEma = new Ema(0.25); this.latEma = new Ema(0.25);
    this.lonAvg = new WindowAvg(500); this.latAvg = new WindowAvg(500);
    this.yawAvg = new WindowAvg(500);
    this.tiltEma = new Ema(1.0); this.gradeAvg = new WindowAvg(3000);
    this.gradeBias = 0;
    this.gravEma = null;
    this.lon = 0; this.lat = 0; this.yaw = 0; this.grade = 0;
    this.lonPeak = 0; this.latPeak = 0;          // 0.5 s averages, for maxima
    this.interval = { lon: 0, lat: 0, yaw: 0, n: 0 };
    this.calib = null;
    this.signs = this.loadSigns();
    this.altHist = [];
    // wake lock
    this.wakeLock = null; this.wakeVideo = null; this.wantWake = false;
    this.onMotion = this.onMotion.bind(this);
    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState === 'visible' && this.wantWake) this.requestWake().catch(() => {});
    });
  }

  on(fn) { this.listeners.add(fn); return () => this.listeners.delete(fn); }
  emit(type, data) { for (const fn of this.listeners) fn(type, data); }

  loadSigns() {
    try { const s = JSON.parse(localStorage.getItem(SIGN_KEY)); if (s && s.lon) return s; } catch (e) { /* ignore */ }
    return null;
  }
  saveSigns() {
    try {
      localStorage.setItem(SIGN_KEY, JSON.stringify({ lon: this.sLon.sign, lat: this.sLat.sign, yaw: this.sYaw.sign }));
    } catch (e) { /* ignore */ }
  }

  // ---------- permissions (must start inside a tap) ----------

  // iOS asks for motion access through a prompt that only opens from a tap.
  requestMotion() {
    const DME = window.DeviceMotionEvent;
    if (!DME) return Promise.resolve(false);
    if (typeof DME.requestPermission === 'function') {
      return DME.requestPermission().then((r) => r === 'granted').catch(() => false);
    }
    return Promise.resolve(true);
  }

  startMotion() {
    if (this.motionOn) return;
    window.addEventListener('devicemotion', this.onMotion);
    this.motionOn = true;
  }

  // First position; resolves with the accuracy in metres.
  requestGps() {
    return new Promise((resolve, reject) => {
      if (!navigator.geolocation) { reject(new Error('unsupported')); return; }
      navigator.geolocation.getCurrentPosition(
        (p) => { this.onFix(p); this.startGps(); resolve(p.coords.accuracy); },
        (e) => reject(e),
        { enableHighAccuracy: true, maximumAge: 0, timeout: 20000 },
      );
    });
  }

  startGps() {
    if (this.watchId !== null || !navigator.geolocation) return;
    this.lastCallbackAt = Date.now();
    // No timeout: on iPhone a timeout only produces error callbacks while the
    // car is stopped; the watch keeps running either way.
    this.watchId = navigator.geolocation.watchPosition(
      (p) => { this.lastCallbackAt = Date.now(); this.onFix(p); },
      () => { this.lastCallbackAt = Date.now(); },
      { enableHighAccuracy: true, maximumAge: 0 },
    );
    if (!this.watchdog) this.watchdog = setInterval(() => this.checkWatch(), 5000);
  }

  // A watch that has gone completely silent is started again. This helps when
  // the browser stops delivering after the app was briefly in the background.
  checkWatch() {
    if (this.watchId === null || document.visibilityState !== 'visible') return;
    if (Date.now() - this.lastCallbackAt < WATCHDOG_MS) return;
    navigator.geolocation.clearWatch(this.watchId);
    this.watchId = null;
    this.startGps();
  }

  async requestWake() {
    this.wantWake = true;
    if ('wakeLock' in navigator) {
      try {
        this.wakeLock = await navigator.wakeLock.request('screen');
        this.wakeLock.addEventListener('release', () => { this.wakeLock = null; });
        return 'wakelock';
      } catch (e) { /* fall back to the video below */ }
    }
    // Fallback: a muted looping video keeps iOS from dimming the screen.
    if (!this.wakeVideo) {
      const v = document.createElement('video');
      v.src = 'img/keepawake.mp4';
      v.muted = true; v.loop = true; v.playsInline = true;
      v.setAttribute('playsinline', ''); v.setAttribute('muted', '');
      v.style.cssText = 'position:fixed;width:1px;height:1px;opacity:0.01;pointer-events:none;left:0;top:0';
      document.body.appendChild(v);
      this.wakeVideo = v;
    }
    await this.wakeVideo.play();
    return 'video';
  }

  get wakeActive() { return !!this.wakeLock || !!(this.wakeVideo && !this.wakeVideo.paused); }

  // ---------- calibration (parked) ----------

  // Collects ~1.5 s of motion; resolves true when the phone was still.
  calibrate(ms = 1500) {
    return new Promise((resolve) => {
      this.calib = { samples: [], until: performance.now() + ms, resolve };
      setTimeout(() => this.finishCalib(), ms + 600);
    });
  }

  finishCalib() {
    const c = this.calib; if (!c) return;
    this.calib = null;
    const s = c.samples;
    if (s.length < 10) { c.resolve({ ok: false, reason: 'nodata' }); return; }
    const mean = s.reduce((a, v) => ({ x: a.x + v.x / s.length, y: a.y + v.y / s.length, z: a.z + v.z / s.length }), { x: 0, y: 0, z: 0 });
    const sd = Math.sqrt(s.reduce((a, v) => a + norm(sub(v, mean)) ** 2, 0) / s.length);
    if (sd > 0.35 || Math.abs(norm(mean) - G0) > 1.5) { c.resolve({ ok: false, reason: 'moving' }); return; }
    this.setGravity(mean);
    c.resolve({ ok: true });
  }

  setGravity(g) {
    this.g0 = g;
    this.u = unit(g);
    // Vehicle forward: the direction out of the back of the phone (it faces the
    // driver), levelled. A phone lying flat uses its top edge instead.
    const back = { x: 0, y: 0, z: -1 };
    let f = sub(back, scale(this.u, dot(back, this.u)));
    if (norm(f) < 0.3) { const top = { x: 0, y: 1, z: 0 }; f = sub(top, scale(this.u, dot(top, this.u))); }
    this.f = unit(f);
    this.r = cross(this.f, this.u);
    // Which way the browser reports gravity: with the phone upright or face up,
    // the top edge / screen point up, so a positive reading there means the
    // W3C convention (+1); iOS Safari has historically reported the opposite.
    this.conv = g.y + g.z >= 0 ? 1 : -1;
    const saved = this.signs;
    this.sLon = new SignLearner(saved ? saved.lon : this.conv);
    this.sLat = new SignLearner(saved ? saved.lat : 1);
    this.sYaw = new SignLearner(saved ? saved.yaw : -this.conv);
    this.gradeBias = 0;
  }

  // ---------- motion ----------

  onMotion(e) {
    const ai = vec(e.accelerationIncludingGravity);
    if (!ai) return;
    this.motionAvailable = true;
    const t = performance.now();
    if (this.calib && t <= this.calib.until) this.calib.samples.push(ai);
    if (!this.u) return;

    const al = vec(e.acceleration);
    // gravity as the phone sees it now (moves with the car on hills)
    let grav;
    if (al) grav = sub(ai, al);
    else {
      this.gravEma = this.gravEma || { x: new Ema(1), y: new Ema(1), z: new Ema(1) };
      grav = { x: this.gravEma.x.push(ai.x, t), y: this.gravEma.y.push(ai.y, t), z: this.gravEma.z.push(ai.z, t) };
    }
    const lin = al || sub(ai, this.g0);

    const lonRaw = dot(lin, this.f) / G0;
    const latRaw = dot(lin, this.r) / G0;
    const rr = e.rotationRate;
    const w = rr ? { x: rr.beta || 0, y: rr.gamma || 0, z: rr.alpha || 0 } : { x: 0, y: 0, z: 0 };
    const yawRaw = dot(w, this.u);

    this.interval.lon += lonRaw; this.interval.lat += latRaw; this.interval.yaw += yawRaw; this.interval.n += 1;

    this.lon = this.lonEma.push(this.sLon.sign * lonRaw, t);
    this.lat = this.latEma.push(this.sLat.sign * latRaw, t);
    this.lonPeak = this.lonAvg.push(this.sLon.sign * lonRaw, t);
    this.latPeak = this.latAvg.push(this.sLat.sign * latRaw, t);
    this.yaw = this.yawAvg.push(this.sYaw.sign * yawRaw, t);
    this.kfPredict(this.sLon.sign * lonRaw * G0, t);

    // Grade from the pitch of the gravity vector along the forward axis.
    // f is level at calibration, so this reads 0 % where the car was parked;
    // GPS altitude corrects that zero while driving (updateGradeBias).
    const sinT = clamp(-this.sLon.sign * dot(unit(grav), this.f), -0.6, 0.6);
    const tilt = Math.tan(Math.asin(sinT)) * 100;
    this.tilt = this.tiltEma.push(tilt, t);
    this.grade = this.gradeAvg.push(this.tilt + this.gradeBias, t);
  }

  // ---------- GPS ----------

  onFix(p) {
    const c = p.coords;
    const t = p.timestamp || Date.now();
    this.lastSeenAt = Date.now();
    if (c.accuracy > 50) { this.emit('poorfix', c.accuracy); return; }
    const prev = this.fix;
    let mps = c.speed != null && c.speed >= 0 ? c.speed : null;
    let hdg = c.heading != null && !isNaN(c.heading) && c.heading >= 0 ? c.heading : null;
    const fix = { t, la: c.latitude, lo: c.longitude, al: c.altitude, aac: c.altitudeAccuracy, ac: c.accuracy, mps, hdg };
    if (prev) {
      const dt = (t - prev.t) / 1000;
      if (dt <= 0) return;
      const d = haversine(prev.la, prev.lo, fix.la, fix.lo);
      if (mps === null && dt < 5) mps = d / dt;
      fix.mps = mps;
      if (dt < 3) this.learn(prev, fix, dt);
    }
    this.fix = fix;
    this.lastFixAt = Date.now();
    this.rawKmh = mps == null ? null : mps * 3.6;
    const ema = this.speedEma.push((mps || 0) * 3.6, t);
    if (this.fusing()) { if (mps != null) this.kfUpdate(mps, t, c.accuracy); }
    else { this.kf = null; this.speedKmh = ema < 0.8 ? 0 : ema; }
    if (!this.kf && mps != null) this.kfInit(mps);
    this.heading = hdg;
    this.updateGradeBias(fix);
    this.interval = { lon: 0, lat: 0, yaw: 0, n: 0 };
    this.emit('fix', fix);
  }

  learn(prev, fix, dt) {
    if (!this.sLon || !this.interval.n) return;
    const n = this.interval.n;
    const L = this.interval.lon / n, Lt = this.interval.lat / n, Y = this.interval.yaw / n;
    if (prev.mps != null && fix.mps != null && fix.mps > 3) {
      const dv = (fix.mps - prev.mps) / dt / G0;
      if (Math.abs(dv) > 0.05) this.sLon.add(L, dv, Math.min(Math.abs(dv), 0.3) * 10);
    }
    if (prev.hdg != null && fix.hdg != null && fix.mps > 4) {
      const psi = wrap180(fix.hdg - prev.hdg) / dt;           // deg/s, + = turning right
      if (Math.abs(psi) > 3 && Math.abs(psi) < 60) {
        this.sYaw.add(Y, psi, 1);
        const ac = fix.mps * psi * Math.PI / 180 / G0;          // centripetal, + = right
        if (Math.abs(ac) > 0.05) this.sLat.add(Lt, ac, 1);
      }
    }
    if (this.sLon.locked || this.sLat.locked || this.sYaw.locked) this.saveSigns();
  }

  // ---------- speed fusion ----------

  // Fusion needs the forward axis and its sign learned from earlier driving.
  fusing() {
    return !!(this.kf && this.u && this.sLon && (this.sLon.locked || this.signs)
      && performance.now() - this.kf.t < 1000);
  }

  kfInit(mps) {
    this.kf = { v: mps, b: 0, P: [1, 0, 0.25], t: performance.now(), hist: [] };
  }

  kfPredict(a, t) {
    const k = this.kf;
    if (!k) return;
    const dt = Math.min(0.1, Math.max(0, (t - k.t) / 1000));
    k.t = t;
    if (!dt) return;
    const standing = (this.still || (this.rawKmh != null && this.rawKmh < 1)) && Math.abs(this.lon) < STILL_G;
    if (standing) k.v += (0 - k.v) * (1 - Math.exp(-dt / 0.3));    // hold a standing car at 0
    else k.v += (a - k.b) * dt;
    if (k.v < 0) k.v = 0;
    const [pvv, pvb, pbb] = k.P;
    // P = F P Fᵀ + Q with F = [[1, -dt], [0, 1]]
    k.P = [
      pvv - 2 * dt * pvb + dt * dt * pbb + (KF_ACC_SD * dt) ** 2,
      pvb - dt * pbb,
      pbb + KF_BIAS_SD ** 2 * dt,
    ];
    const now = Date.now(), h = k.hist;
    if (!h.length || now - h[h.length - 1][0] >= 50) { h.push([now, k.v]); if (h.length > 80) h.shift(); }
    if (this.fusing()) { const kmh = k.v * 3.6; this.speedKmh = kmh < 0.8 ? 0 : kmh; }
  }

  kfUpdate(mps, tFix, acc) {
    const k = this.kf, h = k.hist;
    // fused speed at the moment the GPS reading was taken
    let vThen = k.v;
    for (let i = h.length - 1; i > 0; i--) {
      if (h[i - 1][0] <= tFix) {
        const [t0, v0] = h[i - 1], [t1, v1] = h[i];
        vThen = t1 > t0 ? v0 + (v1 - v0) * Math.min(1, (tFix - t0) / (t1 - t0)) : v1;
        break;
      }
    }
    const R = (KF_GPS_SD * (acc > 20 ? 2 : 1)) ** 2;
    const [pvv, pvb, pbb] = k.P;
    const S = pvv + R, kv = pvv / S, kb = pvb / S, y = mps - vThen;
    k.v = Math.max(0, k.v + kv * y);
    k.b = clamp(k.b + kb * y, -1.5, 1.5);
    k.P = [(1 - kv) * pvv, (1 - kv) * pvb, pbb - kb * pvb];
    const kmh = k.v * 3.6; this.speedKmh = kmh < 0.8 ? 0 : kmh;
  }

  holdStill(on) { this.still = on; }

  // Keeps the tilt-based grade honest using GPS altitude over ~80 m.
  updateGradeBias(fix) {
    if (fix.al == null || (fix.aac != null && fix.aac > 15)) return;
    const h = this.altHist;
    const last = h[h.length - 1];
    const dist = last ? last.d + haversine(last.la, last.lo, fix.la, fix.lo) : 0;
    h.push({ d: dist, al: fix.al, la: fix.la, lo: fix.lo, tilt: this.tilt || 0 });
    while (h.length > 2 && h[h.length - 1].d - h[1].d > 80) h.shift();
    const a = h[0], b = h[h.length - 1];
    if (b.d - a.d > 60) {
      const gpsGrade = (b.al - a.al) / (b.d - a.d) * 100;
      const tiltMean = h.reduce((s, x) => s + x.tilt, 0) / h.length;
      this.gradeBias += 0.08 * (gpsGrade - tiltMean - this.gradeBias);
    }
  }

  get gpsLost() {
    if (!this.fix) return true;
    const now = Date.now();
    const stopped = (this.speedKmh || 0) < 5;
    let limit = stopped ? LOST_STOPPED_MS : LOST_MOVING_MS;
    if (now - this.lastSeenAt < 5000) limit += POOR_GRACE_MS;
    return now - this.lastFixAt > limit;
  }
  get calibrated() { return !!this.u; }
  // Without GPS altitude the grade comes from the phone's tilt alone.
  resetGradeHistory() { this.altHist = []; }
}

export const sensors = new Sensors();
