/* Closure cycles: the durations after which both bodies are back near where they started.
 *
 * 1. Mean-motion candidates (p fast revolutions : q slow revolutions) come from the period
 *    ratio. For each, the duration is balanced so the two bodies' angular errors match.
 * 2. Each candidate is refined with REAL positions at the chosen start date: the end date
 *    is searched near the mean-motion estimate for the minimum of
 *        max( angle(startA, endA), angle(startB, endB) )
 *    as seen from the system centre, in the drawing plane.
 * 3. Candidates within the tolerance become presets ("cycles"); each carries its measured
 *    deviation in degrees.
 */
(function (root) {
  'use strict';
  const ORG = (root.ORG = root.ORG || {});
  const P = ORG.positions;
  const DAY = P.DAY;
  const YEAR_DAYS = 365.25;

  function gcd(a, b) { while (b) { const t = a % b; a = b; b = t; } return a; }

  /* Angle in degrees [0,180] between two 2D vectors. */
  function angDeg(ax, ay, bx, by) {
    return Math.atan2(Math.abs(ax * by - ay * bx), ax * bx + ay * by) * 180 / Math.PI;
  }

  /* Mean-motion candidates, keeping only "record" improvements (each kept candidate has at most
   * 70% of the previous kept candidate's error). Sorted by duration. */
  function meanCandidates(Pa, Pb, opts) {
    opts = opts || {};
    const capDays = opts.capDays || 1000 * YEAR_DAYS;
    const maxQ = opts.maxQ || 200;
    const Pf = Math.min(Pa, Pb), Ps = Math.max(Pa, Pb);
    const r = Ps / Pf;
    const wf = 360 / Pf, ws = 360 / Ps;
    const list = [];
    for (let q = 1; q <= maxQ; q++) {
      if (q * Ps > capDays) break;
      const p = Math.round(q * r);
      if (p < 1 || gcd(p, q) !== 1) continue;
      const Tf = p * Pf, Ts = q * Ps;
      const T = (Tf * wf + Ts * ws) / (wf + ws);
      const err = Math.max(Math.abs(T - Tf) * wf, Math.abs(T - Ts) * ws);
      if (T > capDays) continue;
      list.push({ p: p, q: q, T: T, meanErr: err, lobes: Math.abs(p - q) });
    }
    list.sort(function (x, y) { return x.T - y.T; });
    const kept = [];
    let prev = Infinity;
    list.forEach(function (c) {
      if (kept.length === 0 || c.meanErr <= 0.7 * prev) { kept.push(c); prev = c.meanErr; }
    });
    return kept;
  }

  /* Closure error (degrees) of ending at t1 when starting at t0. */
  function closureError(model, A, B, t0, t1) {
    const sA = P.xy(model, A, t0), sB = P.xy(model, B, t0);
    const eA = P.xy(model, A, t1), eB = P.xy(model, B, t1);
    return Math.max(angDeg(sA[0], sA[1], eA[0], eA[1]), angDeg(sB[0], sB[1], eB[0], eB[1]));
  }

  /* Search for the end date (as a duration in days) minimising the real closure error. */
  function refine(model, A, B, t0, Tdays) {
    const sA = P.xy(model, A, t0), sB = P.xy(model, B, t0);
    const a = [0, 0], b = [0, 0];
    function err(d) {
      const ms = t0 + d * DAY;
      P.xyInto(model, A, ms, a); P.xyInto(model, B, ms, b);
      return Math.max(angDeg(sA[0], sA[1], a[0], a[1]), angDeg(sB[0], sB[1], b[0], b[1]));
    }
    const Pf = Math.min(A.periodDays, B.periodDays);
    const half = Math.min(0.5 * Pf, 0.06 * Tdays);
    let best = { d: Tdays, e: err(Tdays) };
    const coarse = 160;
    for (let i = -coarse; i <= coarse; i++) {
      const d = Tdays + half * i / coarse;
      if (d <= 0) continue;
      const e = err(d);
      if (e < best.e) best = { d: d, e: e };
    }
    const w = half / coarse * 1.5, fine = 120;
    const center = best.d;
    for (let i = -fine; i <= fine; i++) {
      const d = center + w * i / fine;
      if (d <= 0) continue;
      const e = err(d);
      if (e < best.e) best = { d: d, e: e };
    }
    return best;
  }

  /* Cycle presets for a pair. Returns an array of
   * { index, p, q, revsA, revsB, lobes, durationDays, endMs, errDeg, approximate } */
  function computeCycles(model, A, B, t0, tolDeg, opts) {
    opts = opts || {};
    const cands = meanCandidates(A.periodDays, B.periodDays, opts);
    const screen = Math.max(3 * tolDeg, 10);
    const aIsFast = A.periodDays <= B.periodDays;

    function finish(c, r, approximate) {
      return {
        p: c.p, q: c.q,
        revsA: aIsFast ? c.p : c.q,
        revsB: aIsFast ? c.q : c.p,
        lobes: c.lobes,
        durationDays: r.d,
        endMs: t0 + r.d * DAY,
        errDeg: r.e,
        approximate: !!approximate,
      };
    }

    let good = [];
    cands.forEach(function (c) {
      if (c.meanErr > screen) return;
      const r = refine(model, A, B, t0, c.T);
      if (r.e <= tolDeg) good.push(finish(c, r, false));
    });

    if (!good.length) {
      // Nothing closes within tolerance: offer the best few candidates, labelled approximate.
      const pool = cands.slice().sort(function (x, y) { return x.meanErr - y.meanErr; }).slice(0, 3);
      let best = null;
      pool.forEach(function (c) {
        const r = refine(model, A, B, t0, c.T);
        if (!best || r.e < best.r.e) best = { c: c, r: r };
      });
      if (best) good = [finish(best.c, best.r, true)];
    }
    good.sort(function (x, y) { return x.durationDays - y.durationDays; });
    good = good.slice(0, 5);
    good.forEach(function (c, i) { c.index = i; });
    return good;
  }

  /* Synodic period in days. */
  function synodic(Pa, Pb) { return 1 / Math.abs(1 / Pa - 1 / Pb); }

  ORG.closure = {
    computeCycles: computeCycles,
    closureError: closureError,
    meanCandidates: meanCandidates,
    synodic: synodic,
    angDeg: angDeg,
  };
})(typeof window !== 'undefined' ? window : globalThis);
