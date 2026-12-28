// Drive recording: turns sensor readings into a stored drive with stats.

import { sensors } from './sensors.js';
import { putDrive, allDrives } from './store.js';
import { haversine } from './util.js';

const TICK_MS = 200;
const SAVE_MS = 10000;
const G_STORE_MS = 500;
const GAP_MS = 12000;         // a fix older than this is not used as the starting point
const TA_ON_KMH = 100, TA_ON_MS = 10000;
const TA_OFF_KMH = 80, TA_OFF_MS = 20000;
const ENV_BINS = 12;
// Automatic stop (traffic lights and the like): 0 km/h for STOP_MS pauses the
// driving time; 1 km/h or more resumes it.
const STOP_MS = 3000;
const RESUME_KMH = 1;

function newDrive(now) {
  return {
    id: now.toString(36),
    startedAt: now,
    endedAt: null,
    title: '',
    complete: false,
    points: [],                 // {t, la, lo, v(km/h), al, f: 0 | 1 after GPS gap | 2 after pause}
    g: [],                      // [t, lon G, lat G]
    rests: [],                  // {t0, t1, auto?: true for automatic stops}
    env: new Array(ENV_BINS).fill(0),
    stats: {
      distM: 0, estM: 0, maxKmh: 0,
      maxAccel: 0, maxBrake: 0, maxLeft: 0, maxRight: 0,
      taMs: 0, taCount: 0, gapMs: 0,
    },
  };
}

export class Recorder {
  constructor() {
    this.state = 'idle';
    this.drive = null;
    this.ta = { active: false, since: 0, above: null, below: null };
    this.lost = false; this.lostSince = 0;
    this.autoStopped = false; this.stillSince = null;
    this.nextFlag = 0;
    this.lastGStore = 0; this.lastSave = 0;
    this.timer = null;
    sensors.on((type, fix) => { if (type === 'fix') this.onFix(fix); });
    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState === 'hidden') this.save();
    });
  }

  get active() { return this.state !== 'idle'; }

  start() {
    const now = Date.now();
    this.drive = newDrive(now);
    this.state = 'recording';
    this.ta = { active: false, since: 0, above: null, below: null };
    this.lost = false; this.nextFlag = 0;
    this.autoStopped = false; this.stillSince = null;
    sensors.resetGradeHistory();
    if (sensors.fix && now - sensors.lastFixAt < GAP_MS) this.addPoint(sensors.fix);
    this.timer = setInterval(() => this.tick(), TICK_MS);
    this.save();
  }

  pause() {
    if (this.state !== 'recording') return;
    const now = Date.now();
    this.closeAutoStop(now);
    this.endTransAm(now);
    this.drive.rests.push({ t0: now, t1: null });
    this.state = 'paused';
    this.nextFlag = 2;
    this.save();
  }

  resume() {
    if (this.state !== 'paused') return;
    const r = this.drive.rests[this.drive.rests.length - 1];
    if (r && !r.t1) r.t1 = Date.now();
    this.state = 'recording';
    this.stillSince = null;
    this.save();
  }

  async stop() {
    if (!this.active) return null;
    const now = Date.now();
    if (this.state === 'paused') this.resume();
    this.closeAutoStop(now);
    this.endTransAm(now);
    if (this.lost) this.drive.stats.gapMs += now - this.lostSince;
    clearInterval(this.timer); this.timer = null;
    const d = this.drive;
    d.endedAt = now; d.complete = true;
    this.state = 'idle';
    await putDrive(d);
    this.drive = null;
    return d.id;
  }

  // ---------- live values ----------

  restMs(now = Date.now()) {
    return this.drive ? this.drive.rests.reduce((s, r) => s + ((r.t1 || now) - r.t0), 0) : 0;
  }
  // Driving time: stops and pauses left out. Total: from the start, everything included.
  movingMs(now = Date.now()) { return this.drive ? now - this.drive.startedAt - this.restMs(now) : 0; }
  totalMs(now = Date.now()) { return this.drive ? now - this.drive.startedAt : 0; }
  currentRestMs(now = Date.now()) {
    const r = this.drive && this.drive.rests[this.drive.rests.length - 1];
    return r && !r.t1 ? now - r.t0 : 0;
  }
  avgKmh(now = Date.now()) {
    const h = this.movingMs(now) / 3600000;
    return h > 0.0003 ? this.drive.stats.distM / 1000 / h : 0;
  }
  taMs(now = Date.now()) { return this.ta.active ? now - this.ta.since : 0; }

  // ---------- internals ----------

  addPoint(fix) {
    const d = this.drive;
    const last = d.points[d.points.length - 1];
    let flag = this.nextFlag;
    if (last && flag !== 2) {
      const dist = haversine(last.la, last.lo, fix.la, fix.lo);
      const dt = (fix.t - last.t) / 1000;
      // drop jitter while standing still and impossible jumps
      if (dist < Math.max(2, fix.ac * 0.3) && (sensors.speedKmh || 0) < 3) return;
      if (dt > 0 && dist / dt > 90 && flag !== 1) return;
      d.stats.distM += dist;
      if (flag === 1) d.stats.estM += dist;
    }
    d.points.push({
      t: fix.t, la: +fix.la.toFixed(6), lo: +fix.lo.toFixed(6),
      v: +(sensors.speedKmh || 0).toFixed(1),
      al: fix.al == null ? null : +fix.al.toFixed(1), f: flag,
    });
    if (fix.ac <= 25 && sensors.speedKmh > d.stats.maxKmh) d.stats.maxKmh = sensors.speedKmh;
    this.nextFlag = 0;
  }

  onFix(fix) {
    if (this.state !== 'recording') return;
    this.addPoint(fix);
  }

  tick() {
    const now = Date.now();
    const d = this.drive;
    if (!d) return;
    // GPS lost / back
    const lost = sensors.gpsLost;
    if (this.state === 'recording') {
      // The next point after a dropout is marked so the route shows the gap.
      if (lost && !this.lost) { this.lost = true; this.lostSince = sensors.lastFixAt || now; if (!this.nextFlag) this.nextFlag = 1; }
      if (!lost && this.lost) { this.lost = false; d.stats.gapMs += now - this.lostSince; }
    }
    if (this.state === 'recording') {
      // G samples
      const lon = sensors.lon, lat = sensors.lat;
      const s = d.stats;
      s.maxAccel = Math.max(s.maxAccel, sensors.lonPeak);
      s.maxBrake = Math.max(s.maxBrake, -sensors.lonPeak);
      s.maxRight = Math.max(s.maxRight, sensors.latPeak);
      s.maxLeft = Math.max(s.maxLeft, -sensors.latPeak);
      const mag = Math.hypot(lon, lat);
      if (mag > 0.02) {
        const ang = (Math.atan2(lon, lat) + 2 * Math.PI) % (2 * Math.PI);
        const bin = Math.round(ang / (2 * Math.PI / ENV_BINS)) % ENV_BINS;
        d.env[bin] = Math.max(d.env[bin], mag);
      }
      if (sensors.calibrated && now - this.lastGStore >= G_STORE_MS) {
        d.g.push([now, +lon.toFixed(3), +lat.toFixed(3)]);
        this.lastGStore = now;
      }
      this.transAm(now, lost ? null : sensors.speedKmh);
      this.autoStop(now, lost);
    }
    if (now - this.lastSave >= SAVE_MS) this.save();
  }

  // ---------- automatic stop ----------

  autoStop(now, lost) {
    const kmh = sensors.speedKmh || 0;
    if (!this.autoStopped) {
      // iPhone may stop sending positions once the car stands still, so a slow
      // last reading followed by silence also counts as stopped.
      const silentSlow = now - sensors.lastFixAt > 4000 && (sensors.rawKmh ?? 99) < 3;
      const still = !lost && (kmh < 0.8 || silentSlow);
      if (!still) { this.stillSince = null; return; }
      if (this.stillSince == null) this.stillSince = now;
      if (now - this.stillSince >= STOP_MS) {
        // the stop began when the car reached 0 km/h, not 3 s later
        this.endTransAm(this.stillSince);
        this.drive.rests.push({ t0: this.stillSince, t1: null, auto: true });
        this.autoStopped = true;
        sensors.holdStill(true);
        this.save();
      }
      return;
    }
    if (kmh >= RESUME_KMH) { this.closeAutoStop(now); this.save(); }
  }

  closeAutoStop(now) {
    if (!this.autoStopped) return;
    const r = this.drive.rests[this.drive.rests.length - 1];
    if (r && r.auto && !r.t1) r.t1 = now;
    this.autoStopped = false; this.stillSince = null;
    sensors.holdStill(false);
  }

  transAm(now, kmh) {
    const ta = this.ta;
    if (kmh == null) return;
    if (!ta.active) {
      if (kmh >= TA_ON_KMH) {
        if (ta.above == null) ta.above = now;
        if (now - ta.above >= TA_ON_MS) {
          ta.active = true; ta.since = now; ta.below = null;
          this.drive.stats.taCount += 1;
        }
      } else ta.above = null;
    } else if (kmh <= TA_OFF_KMH) {
      if (ta.below == null) ta.below = now;
      if (now - ta.below >= TA_OFF_MS) this.endTransAm(now);
    } else ta.below = null;
  }

  endTransAm(now) {
    const ta = this.ta;
    if (ta.active) this.drive.stats.taMs += now - ta.since;
    ta.active = false; ta.above = null; ta.below = null;
  }

  save() {
    if (!this.drive) return;
    this.lastSave = Date.now();
    putDrive(this.drive).catch(() => {});
  }
}

export const recorder = new Recorder();

// A drive left unfinished (the app was closed while recording) is closed at
// its last saved point so it shows up in the history.
export async function recoverUnfinished() {
  const list = await allDrives();
  for (const d of list) {
    if (d.complete) continue;
    const last = d.points[d.points.length - 1];
    d.endedAt = Math.max(last ? last.t : d.startedAt, d.g.length ? d.g[d.g.length - 1][0] : 0, d.startedAt);
    for (const r of d.rests) if (!r.t1) r.t1 = d.endedAt;
    d.complete = true;
    await putDrive(d);
  }
}
