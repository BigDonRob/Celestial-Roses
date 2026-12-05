/* Position providers and cached tracks.
 *
 * Models:
 *   real  - Astronomy Engine (planets, Pluto, Galilean moons), ecliptic J2000, AU.
 *   ideal - circular, coplanar, constant-speed orbits using catalog period and
 *           semi-major axis. Starting phase is taken from the real longitude at J2000
 *           so the two models agree on where bodies begin.
 *
 * A "track" is a dense uniform time grid of positions for one body, sampled once
 * and then interpolated (4-point cubic Lagrange). Dragging the density slider only
 * re-interpolates; it never re-runs the astronomy.
 */
(function (root) {
  'use strict';
  const ORG = (root.ORG = root.ORG || {});
  const DAY = 86400000;
  const J2000_MS = Date.UTC(2000, 0, 1, 12, 0, 0);
  const EPS = 23.4392911 * Math.PI / 180; // mean obliquity at J2000
  const COS_E = Math.cos(EPS), SIN_E = Math.sin(EPS);

  // Astronomy is a global in the browser (vendor/astronomy.browser.min.js);
  // in Node tests it is injected as globalThis.Astronomy before this file loads.
  function AE() { return root.Astronomy; }

  const phase0 = {}; // body id -> longitude at J2000 (rad), for the ideal model

  /* Real position into out[0..1], ecliptic J2000 AU, relative to the system centre. */
  function realInto(body, ms, out) {
    const A = AE();
    const t = A.MakeTime(new Date(ms));
    let v;
    if (body.engine === 'ae') {
      v = A.HelioVector(A.Body[body.ae], t);
    } else if (body.engine === 'aejm') {
      v = A.JupiterMoons(t)[body.ae];
    } else {
      throw new Error('Unknown engine ' + body.engine);
    }
    out[0] = v.x;
    out[1] = v.y * COS_E + v.z * SIN_E;
  }

  const tmp = [0, 0];
  function longitudeAtJ2000(body) {
    if (phase0[body.id] === undefined) {
      realInto(body, J2000_MS, tmp);
      phase0[body.id] = Math.atan2(tmp[1], tmp[0]);
    }
    return phase0[body.id];
  }

  function idealInto(body, ms, out) {
    const th = longitudeAtJ2000(body) + 2 * Math.PI * ((ms - J2000_MS) / DAY) / body.periodDays;
    out[0] = body.a * Math.cos(th);
    out[1] = body.a * Math.sin(th);
  }

  function xyInto(model, body, ms, out) {
    if (model === 'ideal') idealInto(body, ms, out); else realInto(body, ms, out);
  }

  function xy(model, body, ms) {
    const o = [0, 0];
    xyInto(model, body, ms, o);
    return o;
  }

  /* ---------- tracks ---------- */

  const cache = new Map();
  const CACHE_MAX = 10;
  const MAX_TRACK_POINTS = 160000;

  function yieldToUI() { return new Promise(function (r) { setTimeout(r, 0); }); }

  /* Build (or fetch) a track covering [t0, t1] ms. ctl = { cancelled(): bool, onProgress(f) } */
  async function buildTrack(model, body, t0, t1, ctl) {
    const key = model + '|' + body.id + '|' + t0 + '|' + t1;
    if (cache.has(key)) {
      const hit = cache.get(key);
      cache.delete(key); cache.set(key, hit); // LRU touch
      return hit;
    }
    const periodMs = body.periodDays * DAY;
    const orbits = Math.max((t1 - t0) / periodMs, 1);
    const ppo = Math.max(16, Math.min(64, Math.floor(MAX_TRACK_POINTS / orbits)));
    const h = periodMs / ppo;
    const T0 = t0 - 2 * h;
    const n = Math.ceil((t1 - T0) / h) + 4;
    const xs = new Float64Array(n), ys = new Float64Array(n);
    const o = [0, 0];
    let rmax = 0;
    for (let i = 0; i < n; i++) {
      xyInto(model, body, T0 + i * h, o);
      xs[i] = o[0]; ys[i] = o[1];
      const r = Math.hypot(o[0], o[1]);
      if (r > rmax) rmax = r;
      if ((i & 4095) === 4095) {
        if (ctl && ctl.cancelled && ctl.cancelled()) return null;
        if (ctl && ctl.onProgress) ctl.onProgress(i / n);
        await yieldToUI();
      }
    }
    const track = { key: key, t0: T0, h: h, n: n, xs: xs, ys: ys, rmax: rmax, ppo: ppo };
    cache.set(key, track);
    while (cache.size > CACHE_MAX) cache.delete(cache.keys().next().value);
    return track;
  }

  /* 4-point cubic Lagrange interpolation of a track at time ms, into out[0..1]. */
  function interpInto(track, ms, out) {
    const u = (ms - track.t0) / track.h;
    let i = Math.floor(u);
    const f = u - i;
    if (i < 1) i = 1;
    if (i > track.n - 3) i = track.n - 3;
    const xs = track.xs, ys = track.ys;
    const w0 = -f * (f - 1) * (f - 2) / 6;
    const w1 = (f + 1) * (f - 1) * (f - 2) / 2;
    const w2 = -(f + 1) * f * (f - 2) / 2;
    const w3 = (f + 1) * f * (f - 1) / 6;
    out[0] = w0 * xs[i - 1] + w1 * xs[i] + w2 * xs[i + 1] + w3 * xs[i + 2];
    out[1] = w0 * ys[i - 1] + w1 * ys[i] + w2 * ys[i + 1] + w3 * ys[i + 2];
  }

  /* One orbit's worth of points (Float32Array x,y pairs) starting at ms, for drawing the orbit path. */
  function orbitPoints(model, body, ms, count) {
    const out = new Float32Array(count * 2);
    const o = [0, 0];
    const step = body.periodDays * DAY / (count - 1);
    for (let i = 0; i < count; i++) {
      xyInto(model, body, ms + i * step, o);
      out[2 * i] = o[0]; out[2 * i + 1] = o[1];
    }
    return out;
  }

  ORG.positions = {
    DAY: DAY,
    xy: xy,
    xyInto: xyInto,
    buildTrack: buildTrack,
    interpInto: interpInto,
    orbitPoints: orbitPoints,
    clearCache: function () { cache.clear(); },
  };
})(typeof window !== 'undefined' ? window : globalThis);
