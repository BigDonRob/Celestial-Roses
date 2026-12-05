/* Orbital Rose Generator: UI, state, and the update pipeline. */
(function () {
  'use strict';
  const ORG = window.ORG;
  const C = ORG.catalog, P = ORG.positions, CL = ORG.closure, R = ORG.render;
  const DAY = P.DAY, YEAR = 365.25;
  const $ = function (id) { return document.getElementById(id); };
  const clamp = function (x, lo, hi) { return Math.min(hi, Math.max(lo, x)); };
  const tick = function () { return new Promise(function (r) { setTimeout(r, 0); }); };

  /* ---------------- defaults & state ---------------- */

  const DEFAULT_STYLE = {
    palette: 'aurora', colorMode: 'time', lineColor: '#9ad7ff',
    thickness: 1, opacityAuto: true, opacity: 0.2,
    bg: '#07080d', additive: true,
    showOrbits: true, showCenter: true, showMarkers: true,
    framing: 'auto',
  };
  const PER_CYCLE_DEFAULT = 36, N_DEFAULT_MIN = 1500, N_DEFAULT_MAX = 20000;
  const LINES_MIN = 20, SLIDER_MIN = 50, LINES_MAX = 50000, LINES_MAX_HIGH = 250000;

  function todayUTC() {
    const n = new Date();
    return Date.UTC(n.getUTCFullYear(), n.getUTCMonth(), n.getUTCDate());
  }

  const state = {
    system: 'solar', a: 'earth', b: 'venus', model: 'real',
    start: todayUTC(),
    durMode: 'cycle', cycleIndex: 0, customDays: 8 * YEAR, customUnit: 'years',
    tol: 6,
    cycles: [],
    density: { driver: 'lines', value: 1500, touched: false },
    allowHigh: false,
    style: Object.assign({}, DEFAULT_STYLE),
    view: { zoom: 1, px: 0, py: 0 },
    lastSlot: 'b',
  };

  let geom = null;       // derived numbers for the current pair and duration
  let scene = null;      // everything the renderer needs
  let token = 0;         // cancels stale async updates

  /* ---------------- formatting ---------------- */

  function isoDate(ms) { return new Date(ms).toISOString().slice(0, 10); }
  function fmtInt(n) { return Math.round(n).toLocaleString('en-US'); }
  function fmtDur(days) {
    if (days < 1) return (days * 24).toFixed(1) + ' h';
    if (days < 400) return (days < 10 ? days.toFixed(2) : days.toFixed(1)) + ' d';
    return (days / YEAR).toFixed(1) + ' y';
  }
  function fmtDurFile(days) {
    if (days < 1) return (days * 24).toFixed(1) + 'h';
    if (days < 400) return days.toFixed(1) + 'd';
    return (days / YEAR).toFixed(1) + 'y';
  }
  function fmtStep(days) {
    if (days >= 1) return days.toFixed(days < 10 ? 2 : 1) + ' d';
    if (days * 24 >= 1) return (days * 24).toFixed(2) + ' h';
    return (days * 1440).toFixed(1) + ' min';
  }
  function fmtDev(deg) {
    if (deg < 0.05) return '<0.1\u00B0';
    return deg.toFixed(deg < 10 ? 1 : 0) + '\u00B0';
  }
  function num(x, digits) {
    if (!isFinite(x)) return '';
    const s = Number(x.toPrecision(digits || 5));
    return String(s);
  }

  /* ---------------- geometry & density ---------------- */

  function bodies() { return [C.body(state.a), C.body(state.b)]; }

  function computeGeom() {
    const A = C.body(state.a), B = C.body(state.b);
    const cyc = state.cycles[state.cycleIndex];
    const T = state.durMode === 'cycle' ? (cyc ? cyc.durationDays : 365.25) : state.customDays;
    const Pf = Math.min(A.periodDays, B.periodDays);
    return {
      A: A, B: B, T: T, t0: state.start, t1: state.start + T * DAY,
      S: CL.synodic(A.periodDays, B.periodDays), Pf: Pf,
      wf: 360 / Pf, wA: 360 / A.periodDays, wB: 360 / B.periodDays,
    };
  }

  function nMax() { return state.allowHigh ? LINES_MAX_HIGH : LINES_MAX; }

  function defaultDensity(g) {
    const N = clamp(Math.round(PER_CYCLE_DEFAULT * g.T / g.S), N_DEFAULT_MIN, N_DEFAULT_MAX);
    return { driver: 'lines', value: N, touched: false };
  }

  /* Resolve the primary driver into a concrete sampling: N lines spaced delta days apart. */
  function derive(g) {
    const d = state.density, Nmax = nMax();
    let N, delta, capped = null;
    if (d.driver === 'lines') {
      const want = Math.round(d.value);
      N = clamp(want, LINES_MIN, Nmax);
      if (N !== want) capped = want > Nmax ? 'max' : 'min';
      delta = g.T / (N - 1);
    } else {
      let d0 = d.driver === 'step' ? d.value : d.driver === 'cycle' ? g.S / d.value : d.value / g.wf;
      if (!(d0 > 0)) d0 = g.T / 1499;
      N = Math.floor(g.T / d0) + 1;
      delta = d0;
      if (N > Nmax) { N = Nmax; delta = g.T / (Nmax - 1); capped = 'max'; }
      else if (N < LINES_MIN) { N = LINES_MIN; delta = g.T / (LINES_MIN - 1); capped = 'min'; }
    }
    return { N: N, delta: delta, capped: capped };
  }

  function valueFromN(driver, N, g) {
    switch (driver) {
      case 'lines':  return N;
      case 'step':   return g.T / (N - 1);
      case 'cycle':  return g.S * (N - 1) / g.T;
      case 'motion': return g.wf * g.T / (N - 1);
    }
    return N;
  }

  function sliderFromN(N) {
    const lo = SLIDER_MIN, hi = nMax();
    return 1000 * Math.log(clamp(N, lo, hi) / lo) / Math.log(hi / lo);
  }
  function nFromSlider(s) {
    const lo = SLIDER_MIN, hi = nMax();
    return Math.round(lo * Math.pow(hi / lo, s / 1000));
  }

  /* ---------------- update pipeline ---------------- */

  function setStatus(text) { $('hudStatus').textContent = text || ''; }

  async function updateAll(full, opts) {
    opts = opts || {};
    const mine = ++token;
    try {
      if (full) {
        setStatus('Finding cycles\u2026');
        await tick();
        if (mine !== token) return;
        const ab = bodies();
        state.cycles = CL.computeCycles(state.model, ab[0], ab[1], state.start, state.tol);
        if (state.cycleIndex >= state.cycles.length) state.cycleIndex = 0;
      }
      geom = computeGeom();
      if (opts.resetDensity || !state.density.touched) state.density = defaultDensity(geom);
      renderCycles();
      renderCustomInfo();
      await rebuildScene(mine);
    } catch (err) {
      console.error(err);
      setStatus('');
      showNotices([{ cls: 'bad', text: 'Could not compute this rose: ' + err.message }]);
    }
  }

  async function rebuildScene(mine) {
    const g = geom;
    setStatus('Computing positions\u2026');
    const ctl = {
      cancelled: function () { return mine !== token; },
      onProgress: function (f) { setStatus('Computing positions\u2026 ' + Math.round(f * 100) + '%'); },
    };
    const tA = await P.buildTrack(state.model, g.A, g.t0, g.t1, ctl);
    if (!tA || mine !== token) return;
    const tB = await P.buildTrack(state.model, g.B, g.t0, g.t1, ctl);
    if (!tB || mine !== token) return;

    const orbitA = P.orbitPoints(state.model, g.A, g.t0, 257);
    const orbitB = P.orbitPoints(state.model, g.B, g.t0, 257);
    function orbitR(o) { let m = 0; for (let i = 0; i < o.length; i += 2) m = Math.max(m, Math.hypot(o[i], o[i + 1])); return m; }
    const rA = Math.max(tA.rmax, orbitR(orbitA)), rB = Math.max(tB.rmax, orbitR(orbitB));
    const rmax = Math.max(rA, rB);
    const sys = C.system(state.system);
    scene = {
      A: g.A, B: g.B, rmax: rmax * 1.04, rBoth: rmax * 1.04, rInner: Math.min(rA, rB) * 1.8, rRatio: rmax / Math.min(rA, rB),
      tracks: { A: tA, B: tB },
      orbitA: orbitA, orbitB: orbitB,
      startA: P.xy(state.model, g.A, g.t0), startB: P.xy(state.model, g.B, g.t0),
      endA: P.xy(state.model, g.A, g.t1),   endB: P.xy(state.model, g.B, g.t1),
      centerColor: sys.centerColor,
      lines: null, title: '', subtitle: '',
    };
    applyFraming();
    rebuildLines();
    setStatus('');
    draw();
    refreshPanel();
    drawMap();
    scheduleHash();
  }

  /* Pick the radius the view frames. Pairs whose orbits differ a lot in size (Venus-Saturn) put all
   * the interesting structure near the inner orbit, so 'auto' crops to it. */
  function applyFraming() {
    if (!scene) return;
    const f = state.style.framing;
    const useInner = f === 'inner' || (f === 'auto' && scene.rRatio > 3.5);
    scene.rmax = useInner ? Math.min(scene.rInner, scene.rBoth) : scene.rBoth;
    scene.framedInner = useInner && scene.rInner < scene.rBoth;
  }

  /* Interpolate sample positions from the cached tracks. Cheap enough to run while dragging. */
  function rebuildLines() {
    if (!scene || !geom) return;
    const g = geom, dens = derive(g), N = dens.N;
    const ax = new Float32Array(N), ay = new Float32Array(N), bx = new Float32Array(N), by = new Float32Array(N);
    const o = [0, 0];
    const tA = scene.tracks.A, tB = scene.tracks.B;
    for (let i = 0; i < N; i++) {
      const ms = g.t0 + i * dens.delta * DAY;
      P.interpInto(tA, ms, o); ax[i] = o[0]; ay[i] = o[1];
      P.interpInto(tB, ms, o); bx[i] = o[0]; by[i] = o[1];
    }
    scene.lines = { N: N, ax: ax, ay: ay, bx: bx, by: by };
    scene.peak = R.estimatePeak(scene.lines, scene.rmax);
    scene.dens = dens;
    scene.title = g.A.name + ' \u2013 ' + g.B.name;
    scene.subtitle = (state.model === 'real' ? 'Real orbits' : 'Ideal circles') + ' \u00B7 ' + isoDate(g.t0) + ' \u2192 ' +
      isoDate(g.t1) + ' \u00B7 ' + fmtDur(g.T) + ' \u00B7 ' + fmtInt(N) + ' lines';
  }

  let drawQueued = false;
  function requestDraw() {
    if (drawQueued) return;
    drawQueued = true;
    requestAnimationFrame(function () { drawQueued = false; draw(); });
  }
  let linesQueued = false;
  function requestLines() {
    if (linesQueued) return;
    linesQueued = true;
    requestAnimationFrame(function () {
      linesQueued = false;
      rebuildLines();
      draw();
      refreshPanel();
      scheduleHash();
    });
  }

  /* ---------------- drawing ---------------- */

  const canvas = $('rose');
  const ctx = canvas.getContext('2d');
  let dpr = 1;

  function sizeCanvas() {
    dpr = Math.min(window.devicePixelRatio || 1, 3);
    const r = canvas.getBoundingClientRect();
    canvas.width = Math.max(1, Math.round(r.width * dpr));
    canvas.height = Math.max(1, Math.round(r.height * dpr));
    const m = $('map'), mr = m.getBoundingClientRect();
    m.width = Math.max(1, Math.round(mr.width * dpr));
    m.height = Math.max(1, Math.round(mr.height * dpr));
  }

  function draw() {
    if (!scene) { R.render(ctx, canvas.width, canvas.height, null, state.view, state.style); return; }
    const st = R.render(ctx, canvas.width, canvas.height, scene, state.view, state.style);
    $('hudTitle').textContent = scene.title + ' \u00B7 ' + fmtDur(geom.T) + ' \u00B7 ' + fmtInt(scene.lines.N) + ' lines';
    if (!$('hudStatus').textContent || /ms$/.test($('hudStatus').textContent)) {
      $('hudStatus').textContent = 'drawn in ' + st.ms.toFixed(0) + ' ms';
    }
  }

  /* ---------------- panel refresh ---------------- */

  function setIfIdle(el, value) { if (document.activeElement !== el) el.value = value; }

  function refreshPanel() {
    if (!geom || !scene) return;
    const g = geom, d = scene.dens, st = state.style;
    // density fields
    setIfIdle($('fLines'), String(d.N));
    setIfIdle($('fStep'), num(d.delta, 4));
    setIfIdle($('fCycle'), num(g.S / d.delta, 4));
    setIfIdle($('fMotion'), num(g.wf * d.delta, 4));
    $('selDriver').value = state.density.driver;
    if (document.activeElement !== $('sldDensity')) $('sldDensity').value = String(sliderFromN(d.N));

    const rows = [
      ['Duration', fmtDur(g.T) + (state.durMode === 'cycle' ? '' : ' (custom)')],
      ['Start \u2192 end', isoDate(g.t0) + ' \u2192 ' + isoDate(g.t1)],
      ['Lines', fmtInt(d.N)],
      ['Spacing', fmtStep(d.delta) + ' per line'],
      ['Per synodic cycle', num(g.S / d.delta, 4) + ' lines (cycle = ' + fmtDur(g.S) + ')'],
      [g.A.name + ' moves', (g.wA * d.delta).toFixed(2) + '\u00B0 per line'],
      [g.B.name + ' moves', (g.wB * d.delta).toFixed(2) + '\u00B0 per line'],
    ];
    $('readouts').innerHTML = rows.map(function (r) { return '<dt>' + r[0] + '</dt><dd>' + r[1] + '</dd>'; }).join('');

    // appearance read-outs
    $('outThick').textContent = st.thickness.toFixed(1);
    const op = st.opacityAuto ? R.autoOpacity(d.N, scene.peak) : st.opacity;
    $('outOp').textContent = op.toFixed(3) + (st.opacityAuto ? ' (auto)' : '');
    $('sldOp').disabled = st.opacityAuto;
    if (st.opacityAuto) $('sldOp').value = String(clamp(op, 0.005, 1));

    // notices
    const items = [];
    if (state.model === 'real') {
      const w = C.windowWarning([g.A, g.B], g.t0, g.t1);
      if (w) items.push({ text: w });
    }
    const cyc = state.cycles[state.cycleIndex];
    if (state.durMode === 'cycle' && cyc && cyc.approximate) {
      items.push({ text: 'No cycle closes within ' + state.tol + '\u00B0 for this pair. Showing the best approximate one (' + fmtDev(cyc.errDeg) + ' deviation).' });
    }
    const fastMove = g.wf * d.delta;
    if (fastMove > 20) {
      items.push({ text: 'Sparse sampling: the faster body moves ' + fastMove.toFixed(0) + '\u00B0 per line, so the image may show moir\u00E9 instead of true geometry. Add lines or reduce the step.' });
    }
    if (d.capped === 'max') items.push({ text: 'Line count capped at ' + fmtInt(nMax()) + '. Tick "Allow up to 250,000 lines" for more.', cls: 'info' });
    if (d.capped === 'min') items.push({ text: 'Line count raised to the minimum of ' + LINES_MIN + '.', cls: 'info' });
    showNotices(items);

    $('exportHint').textContent = exportFileName();
  }

  function showNotices(items) {
    const box = $('notices');
    box.innerHTML = '';
    items.forEach(function (it) {
      const div = document.createElement('div');
      div.className = 'notice' + (it.cls ? ' ' + it.cls : '');
      div.textContent = it.text;
      box.appendChild(div);
    });
  }

  /* ---------------- cycles UI ---------------- */

  function devClass(c) {
    if (c.approximate) return 'loose';
    if (c.errDeg <= 1.5) return 'good';
    return 'ok';
  }

  function renderCycles() {
    const list = $('cycleList');
    list.innerHTML = '';
    const A = C.body(state.a), B = C.body(state.b);
    state.cycles.forEach(function (c, i) {
      const b = document.createElement('button');
      const on = state.durMode === 'cycle' && i === state.cycleIndex;
      b.className = 'cycle' + (on ? ' on' : '');
      b.setAttribute('role', 'radio');
      b.setAttribute('aria-checked', on ? 'true' : 'false');
      b.dataset.index = String(i);
      b.title = 'Over this span ' + A.name + ' completes about ' + c.revsA + ' revolutions and ' + B.name + ' about ' + c.revsB +
        '. The rose has roughly ' + c.lobes + ' lobe' + (c.lobes === 1 ? '' : 's') + '.';
      b.innerHTML =
        '<span class="dot"></span>' +
        '<span class="main"><span class="dur">' + fmtDur(c.durationDays) + '<em>Cycle ' + (i + 1) + (c.approximate ? ' \u00B7 approximate' : '') + '</em></span>' +
        '<span class="meta">' + A.name + ' ' + c.revsA + ' \u00B7 ' + B.name + ' ' + c.revsB + ' \u00B7 ' + c.lobes + ' lobe' + (c.lobes === 1 ? '' : 's') + ' \u00B7 ends ' + isoDate(c.endMs) + '</span></span>' +
        '<span class="dev ' + devClass(c) + '"><b>' + fmtDev(c.errDeg) + '</b><span>deviation</span></span>';
      b.addEventListener('click', function () { selectCycle(i); });
      list.appendChild(b);
    });
    $('segCycles').classList.toggle('on', state.durMode === 'cycle');
    $('segCustom').classList.toggle('on', state.durMode === 'custom');
    $('cycleBox').hidden = state.durMode !== 'cycle';
    $('customBox').hidden = state.durMode !== 'custom';
  }

  function renderCustomInfo() {
    if (state.durMode !== 'custom' || !geom) { $('customInfo').innerHTML = ''; return; }
    const g = geom;
    let dev = NaN;
    try { dev = CL.closureError(state.model, g.A, g.B, g.t0, g.t1); } catch (e) { /* ignore */ }
    const closes = dev <= state.tol;
    $('customInfo').innerHTML = 'Ends <b>' + isoDate(g.t1) + '</b><br>' +
      'Deviation from start positions: <b>' + fmtDev(dev) + '</b> ' +
      (closes ? '(closes)' : '(open pattern: the rose is unfinished at this length)');
  }

  function selectCycle(i) {
    state.durMode = 'cycle';
    state.cycleIndex = i;
    updateAll(false);
  }

  function setCustomFromInputs() {
    const v = parseFloat($('inpCustomVal').value);
    if (!(v > 0)) return;
    const days = $('selCustomUnit').value === 'years' ? v * YEAR : v;
    state.customDays = clamp(days, 0.01, 5000 * YEAR);
    state.customUnit = $('selCustomUnit').value;
    updateAll(false);
  }

  function enterCustom() {
    if (state.durMode === 'custom') return;
    const cyc = state.cycles[state.cycleIndex];
    state.customDays = cyc ? cyc.durationDays : state.customDays;
    state.customUnit = state.customDays >= 2 * YEAR ? 'years' : 'days';
    $('selCustomUnit').value = state.customUnit;
    $('inpCustomVal').value = num(state.customUnit === 'years' ? state.customDays / YEAR : state.customDays, 5);
    state.durMode = 'custom';
    updateAll(false);
  }

  /* ---------------- pair selection ---------------- */

  function fillBodySelects() {
    const list = C.bodiesIn(state.system);
    ['selA', 'selB'].forEach(function (id) {
      const sel = $(id);
      sel.innerHTML = '';
      const groups = {};
      list.forEach(function (b) {
        if (!groups[b.group]) {
          groups[b.group] = document.createElement('optgroup');
          groups[b.group].label = b.group;
          sel.appendChild(groups[b.group]);
        }
        const o = document.createElement('option');
        o.value = b.id; o.textContent = b.name;
        groups[b.group].appendChild(o);
      });
    });
    $('selA').value = state.a;
    $('selB').value = state.b;
  }

  function pairChanged() {
    state.cycleIndex = 0;
    state.durMode = 'cycle';
    state.view = { zoom: 1, px: 0, py: 0 };
    updateAll(true, { resetDensity: true });
  }

  function setBody(slot, id) {
    if (slot === 'a') {
      if (id === state.b) state.b = state.a;
      state.a = id;
    } else {
      if (id === state.a) state.a = state.b;
      state.b = id;
    }
    state.lastSlot = slot;
    $('selA').value = state.a; $('selB').value = state.b;
    pairChanged();
  }

  function setSystem(id) {
    state.system = id;
    const list = C.bodiesIn(id);
    state.a = list[id === 'solar' ? 2 : 0].id;
    state.b = list[id === 'solar' ? 1 : 1].id;
    fillBodySelects();
    pairChanged();
  }

  /* ---------------- system map ---------------- */

  const mapCanvas = $('map');
  const mapCtx = mapCanvas.getContext('2d');
  let mapHits = [];
  let mapHover = null;

  function drawMap() {
    const W = mapCanvas.width, H = mapCanvas.height;
    mapCtx.setTransform(1, 0, 0, 1, 0, 0);
    mapCtx.clearRect(0, 0, W, H);
    const list = C.bodiesIn(state.system), sys = C.system(state.system);
    const cx = W / 2, cy = H / 2, Rmax = Math.min(W, H) / 2 - 16 * dpr;
    if (!(Rmax > 8)) return; // map not laid out yet
    const aMax = Math.max.apply(null, list.map(function (b) { return b.a; }));
    mapHits = [];
    mapCtx.lineWidth = dpr;
    list.forEach(function (b) {
      const r = Rmax * Math.sqrt(b.a / aMax);
      mapCtx.strokeStyle = 'rgba(255,255,255,0.12)';
      mapCtx.beginPath(); mapCtx.arc(cx, cy, r, 0, Math.PI * 2); mapCtx.stroke();
    });
    mapCtx.fillStyle = sys.centerColor;
    mapCtx.beginPath(); mapCtx.arc(cx, cy, 4 * dpr, 0, Math.PI * 2); mapCtx.fill();
    list.forEach(function (b) {
      let th = 0;
      try { const p = P.xy('real', b, state.start); th = Math.atan2(p[1], p[0]); } catch (e) { /* ignore */ }
      const r = Rmax * Math.sqrt(b.a / aMax);
      const x = cx + r * Math.cos(th), y = cy - r * Math.sin(th);
      const sel = b.id === state.a ? 'A' : b.id === state.b ? 'B' : null;
      mapHits.push({ id: b.id, x: x, y: y });
      mapCtx.fillStyle = b.color;
      mapCtx.beginPath(); mapCtx.arc(x, y, (sel ? 6 : 4) * dpr, 0, Math.PI * 2); mapCtx.fill();
      if (sel) {
        mapCtx.strokeStyle = '#fff'; mapCtx.lineWidth = 1.5 * dpr;
        mapCtx.beginPath(); mapCtx.arc(x, y, 9 * dpr, 0, Math.PI * 2); mapCtx.stroke();
      }
      if (sel || mapHover === b.id) {
        mapCtx.fillStyle = '#e8eaf2';
        mapCtx.font = (11 * dpr) + 'px system-ui, sans-serif';
        mapCtx.fillText((sel ? sel + ': ' : '') + b.name, x + 11 * dpr, y + (sel === 'B' ? 16 : -8) * dpr);
      }
    });
  }

  function mapPick(ev) {
    const r = mapCanvas.getBoundingClientRect();
    const x = (ev.clientX - r.left) * dpr, y = (ev.clientY - r.top) * dpr;
    let best = null, bd = 18 * dpr;
    mapHits.forEach(function (h) {
      const d = Math.hypot(h.x - x, h.y - y);
      if (d < bd) { bd = d; best = h; }
    });
    return best;
  }
  mapCanvas.addEventListener('click', function (ev) {
    const h = mapPick(ev);
    if (!h || h.id === state.a || h.id === state.b) return;
    setBody(state.lastSlot === 'a' ? 'b' : 'a', h.id);
  });
  mapCanvas.addEventListener('mousemove', function (ev) {
    const h = mapPick(ev), id = h ? h.id : null;
    if (id !== mapHover) { mapHover = id; drawMap(); }
  });
  mapCanvas.addEventListener('mouseleave', function () { mapHover = null; drawMap(); });

  /* ---------------- view interaction (zoom, pan) ---------------- */

  let drag = null;
  canvas.addEventListener('pointerdown', function (e) {
    canvas.setPointerCapture(e.pointerId);
    drag = { x: e.clientX, y: e.clientY, px: state.view.px, py: state.view.py };
    canvas.classList.add('dragging');
  });
  canvas.addEventListener('pointermove', function (e) {
    if (!drag) return;
    const m = Math.min(canvas.width, canvas.height);
    state.view.px = drag.px + (e.clientX - drag.x) * dpr / m;
    state.view.py = drag.py + (e.clientY - drag.y) * dpr / m;
    requestDraw();
  });
  function endDrag() { drag = null; canvas.classList.remove('dragging'); }
  canvas.addEventListener('pointerup', endDrag);
  canvas.addEventListener('pointercancel', endDrag);
  canvas.addEventListener('dblclick', resetView);
  canvas.addEventListener('wheel', function (e) {
    e.preventDefault();
    if (!scene) return;
    const v = state.view, W = canvas.width, H = canvas.height, m = Math.min(W, H);
    const z0 = v.zoom, z1 = clamp(z0 * Math.exp(-e.deltaY * 0.0015), 0.2, 300);
    const fit = R.fitScale(scene, W, H), k0 = fit * z0, k1 = fit * z1;
    const r = canvas.getBoundingClientRect();
    const ox = (e.clientX - r.left) * dpr, oy = (e.clientY - r.top) * dpr;
    const wx = (ox - W / 2 - v.px * m) / k0, wy = -(oy - H / 2 - v.py * m) / k0;
    v.px = (ox - W / 2 - wx * k1) / m;
    v.py = (oy - H / 2 + wy * k1) / m;
    v.zoom = z1;
    requestDraw();
  }, { passive: false });

  function resetView() { state.view = { zoom: 1, px: 0, py: 0 }; requestDraw(); }

  /* ---------------- export ---------------- */

  function exportFileName() {
    if (!geom || !scene || !scene.lines) return '';
    return geom.A.name + '-' + geom.B.name + '_Orbital-Rose_' + fmtDurFile(geom.T) + '_' + scene.lines.N + '-lines.png';
  }

  function exportSize() {
    const v = $('selExport').value;
    if (v === 'custom') return [clamp(parseInt($('expW').value, 10) || 4000, 200, 12000), clamp(parseInt($('expH').value, 10) || 4000, 200, 12000)];
    return v.split('x').map(Number);
  }

  function exportPNG() {
    if (!scene || !scene.lines) return;
    const wh = exportSize();
    const c = document.createElement('canvas');
    c.width = wh[0]; c.height = wh[1];
    R.render(c.getContext('2d'), wh[0], wh[1], scene, state.view, state.style,
      { transparent: $('chkTransparent').checked, labels: $('chkLabels').checked });
    c.toBlob(function (blob) {
      if (!blob) { showNotices([{ cls: 'bad', text: 'Export failed. Try a smaller size.' }]); return; }
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url; a.download = exportFileName();
      document.body.appendChild(a); a.click(); a.remove();
      setTimeout(function () { URL.revokeObjectURL(url); }, 2000);
    }, 'image/png');
  }

  /* ---------------- URL hash (shareable state) ---------------- */

  let hashTimer = null;
  function scheduleHash() {
    clearTimeout(hashTimer);
    hashTimer = setTimeout(writeHash, 250);
  }
  function writeHash() {
    const s = state, st = s.style, p = new URLSearchParams();
    p.set('s', s.system); p.set('a', s.a); p.set('b', s.b); p.set('m', s.model);
    p.set('d', isoDate(s.start));
    if (s.durMode === 'custom') { p.set('dm', 'x'); p.set('cd', num(s.customDays, 8)); }
    else if (s.cycleIndex) p.set('ci', String(s.cycleIndex));
    if (s.tol !== 6) p.set('tol', String(s.tol));
    if (s.density.touched) { p.set('dr', s.density.driver); p.set('dv', num(s.density.value, 8)); }
    if (s.allowHigh) p.set('hi', '1');
    p.set('pal', st.palette); p.set('cm', st.colorMode);
    if (st.colorMode === 'single') p.set('lc', st.lineColor.slice(1));
    p.set('th', String(st.thickness));
    p.set('op', st.opacityAuto ? 'auto' : String(st.opacity));
    p.set('bg', st.bg.slice(1)); p.set('ad', st.additive ? '1' : '0');
    if (st.framing !== 'auto') p.set('fr', st.framing);
    p.set('ob', st.showOrbits ? '1' : '0'); p.set('ct', st.showCenter ? '1' : '0'); p.set('mk', st.showMarkers ? '1' : '0');
    history.replaceState(null, '', '#' + p.toString());
  }
  function readHash() {
    const h = location.hash.replace(/^#/, '');
    if (!h) return;
    const p = new URLSearchParams(h), s = state, st = s.style;
    const sys = C.system(p.get('s')); if (sys) s.system = sys.id;
    const a = C.body(p.get('a')), b = C.body(p.get('b'));
    if (a && b && a.id !== b.id && a.system === s.system && b.system === s.system) { s.a = a.id; s.b = b.id; }
    else { const l = C.bodiesIn(s.system); s.a = l[s.system === 'solar' ? 2 : 0].id; s.b = l[1].id; }
    if (p.get('m') === 'ideal') s.model = 'ideal';
    const d = p.get('d');
    if (d && /^\d{4}-\d{2}-\d{2}$/.test(d)) { const ms = Date.parse(d + 'T00:00:00Z'); if (isFinite(ms)) s.start = ms; }
    if (p.get('dm') === 'x' && parseFloat(p.get('cd')) > 0) { s.durMode = 'custom'; s.customDays = clamp(parseFloat(p.get('cd')), 0.01, 5000 * YEAR); s.customUnit = s.customDays >= 2 * YEAR ? 'years' : 'days'; }
    const ci = parseInt(p.get('ci'), 10); if (ci >= 0 && ci < 5) s.cycleIndex = ci;
    const tol = parseFloat(p.get('tol')); if (tol >= 1 && tol <= 15) s.tol = tol;
    const dr = p.get('dr'), dv = parseFloat(p.get('dv'));
    if (['lines', 'step', 'cycle', 'motion'].indexOf(dr) >= 0 && dv > 0) s.density = { driver: dr, value: dv, touched: true };
    s.allowHigh = p.get('hi') === '1';
    if (R.palettes[p.get('pal')]) st.palette = p.get('pal');
    if (p.get('cm') === 'single') st.colorMode = 'single';
    const hex = function (v) { return /^[0-9a-fA-F]{6}$/.test(v || '') ? '#' + v : null; };
    if (hex(p.get('lc'))) st.lineColor = hex(p.get('lc'));
    if (hex(p.get('bg'))) st.bg = hex(p.get('bg'));
    const th = parseFloat(p.get('th')); if (th >= 0.2 && th <= 4) st.thickness = th;
    const op = p.get('op');
    if (op === 'auto') st.opacityAuto = true; else if (parseFloat(op) > 0) { st.opacityAuto = false; st.opacity = clamp(parseFloat(op), 0.01, 1); }
    if (['auto', 'both', 'inner'].indexOf(p.get('fr')) >= 0) st.framing = p.get('fr');
    if (p.get('ad') !== null) st.additive = p.get('ad') === '1';
    if (p.get('ob') !== null) st.showOrbits = p.get('ob') === '1';
    if (p.get('ct') !== null) st.showCenter = p.get('ct') === '1';
    if (p.get('mk') !== null) st.showMarkers = p.get('mk') === '1';
  }

  /* ---------------- wiring ---------------- */

  function syncControlsFromState() {
    const st = state.style;
    $('selSystem').value = state.system;
    fillBodySelects();
    $('selModel').value = state.model;
    $('inpStart').value = isoDate(state.start);
    $('inpTol').value = String(state.tol);
    $('chkHigh').checked = state.allowHigh;
    $('selColorMode').value = st.colorMode;
    $('selPalette').value = st.palette;
    $('selFraming').value = st.framing;
    $('inpLineColor').value = st.lineColor;
    $('sldThick').value = String(st.thickness);
    $('sldOp').value = String(st.opacity);
    $('chkAutoOp').checked = st.opacityAuto;
    $('inpBg').value = st.bg;
    $('chkAdd').checked = st.additive;
    $('chkOrbits').checked = st.showOrbits;
    $('chkCenter').checked = st.showCenter;
    $('chkMarkers').checked = st.showMarkers;
    $('palField').hidden = st.colorMode === 'single';
    $('singleField').hidden = st.colorMode !== 'single';
    $('selCustomUnit').value = state.customUnit;
    $('inpCustomVal').value = num(state.customUnit === 'years' ? state.customDays / YEAR : state.customDays, 5);
  }

  function styleChanged() { requestDraw(); refreshPanel(); scheduleHash(); }

  function wire() {
    // system and bodies
    C.systems.forEach(function (s) {
      const o = document.createElement('option'); o.value = s.id; o.textContent = s.name; $('selSystem').appendChild(o);
    });
    Object.keys(R.palettes).forEach(function (k) {
      const o = document.createElement('option'); o.value = k; o.textContent = R.palettes[k].name; $('selPalette').appendChild(o);
    });
    $('selSystem').addEventListener('change', function () { setSystem(this.value); });
    $('selA').addEventListener('change', function () { setBody('a', this.value); });
    $('selB').addEventListener('change', function () { setBody('b', this.value); });
    $('btnSwap').addEventListener('click', function () {
      const t = state.a; state.a = state.b; state.b = t;
      $('selA').value = state.a; $('selB').value = state.b;
      pairChanged();
    });
    $('selModel').addEventListener('change', function () { state.model = this.value; P.clearCache(); updateAll(true); });
    $('inpStart').addEventListener('change', function () {
      const ms = Date.parse(this.value + 'T00:00:00Z');
      if (!isFinite(ms)) return;
      state.start = ms; updateAll(true);
    });
    $('btnRandom').addEventListener('click', function () {
      const list = C.bodiesIn(state.system);
      let a, b;
      do { a = list[Math.floor(Math.random() * list.length)]; b = list[Math.floor(Math.random() * list.length)]; } while (a.id === b.id);
      state.a = a.id; state.b = b.id;
      $('selA').value = state.a; $('selB').value = state.b;
      pairChanged();
    });

    // duration
    $('segCycles').addEventListener('click', function () { if (state.durMode !== 'cycle') { state.durMode = 'cycle'; updateAll(false); } });
    $('segCustom').addEventListener('click', enterCustom);
    $('inpCustomVal').addEventListener('input', setCustomFromInputs);
    $('selCustomUnit').addEventListener('change', function () {
      const v = parseFloat($('inpCustomVal').value);
      if (v > 0) {
        // keep the same real duration when switching units
        const days = state.customUnit === 'years' ? v * YEAR : v;
        const unit = this.value;
        $('inpCustomVal').value = num(unit === 'years' ? days / YEAR : days, 5);
      }
      setCustomFromInputs();
    });
    $('inpTol').addEventListener('change', function () {
      const v = parseFloat(this.value);
      if (!(v >= 1 && v <= 15)) { this.value = String(state.tol); return; }
      state.tol = v; updateAll(true);
    });

    // density
    $('sldDensity').addEventListener('input', function () {
      if (!geom) return;
      const N = nFromSlider(parseFloat(this.value));
      const drv = state.density.driver;
      state.density = { driver: drv, value: valueFromN(drv, N, geom), touched: true };
      requestLines();
    });
    $('selDriver').addEventListener('change', function () {
      if (!geom || !scene) return;
      const drv = this.value, N = scene.dens.N;
      state.density = { driver: drv, value: valueFromN(drv, N, geom), touched: state.density.touched };
      refreshPanel(); scheduleHash();
    });
    [['fLines', 'lines'], ['fStep', 'step'], ['fCycle', 'cycle'], ['fMotion', 'motion']].forEach(function (pair) {
      $(pair[0]).addEventListener('input', function () {
        const v = parseFloat(this.value);
        if (!(v > 0)) return;
        state.density = { driver: pair[1], value: v, touched: true };
        $('selDriver').value = pair[1];
        requestLines();
      });
    });
    $('chkHigh').addEventListener('change', function () { state.allowHigh = this.checked; requestLines(); });

    // appearance
    const st = state.style;
    $('selColorMode').addEventListener('change', function () {
      st.colorMode = this.value;
      $('palField').hidden = st.colorMode === 'single'; $('singleField').hidden = st.colorMode !== 'single';
      styleChanged();
    });
    $('selPalette').addEventListener('change', function () { st.palette = this.value; styleChanged(); });
    $('selFraming').addEventListener('change', function () {
      st.framing = this.value; state.view = { zoom: 1, px: 0, py: 0 };
      applyFraming(); requestLines();
    });
    $('inpLineColor').addEventListener('input', function () { st.lineColor = this.value; styleChanged(); });
    $('sldThick').addEventListener('input', function () { st.thickness = parseFloat(this.value); styleChanged(); });
    $('sldOp').addEventListener('input', function () { st.opacity = parseFloat(this.value); styleChanged(); });
    $('chkAutoOp').addEventListener('change', function () { st.opacityAuto = this.checked; styleChanged(); });
    $('inpBg').addEventListener('input', function () { st.bg = this.value; styleChanged(); });
    $('chkAdd').addEventListener('change', function () { st.additive = this.checked; styleChanged(); });
    $('chkOrbits').addEventListener('change', function () { st.showOrbits = this.checked; styleChanged(); });
    $('chkCenter').addEventListener('change', function () { st.showCenter = this.checked; styleChanged(); });
    $('chkMarkers').addEventListener('change', function () { st.showMarkers = this.checked; styleChanged(); });
    $('btnResetAppearance').addEventListener('click', function () {
      Object.assign(state.style, DEFAULT_STYLE);
      syncControlsFromState(); styleChanged();
    });

    // export
    $('selExport').addEventListener('change', function () { $('exportCustom').hidden = this.value !== 'custom'; });
    $('btnExport').addEventListener('click', exportPNG);

    // chrome
    $('btnReset').addEventListener('click', resetView);
    $('btnLink').addEventListener('click', function () {
      writeHash();
      const btn = this, url = location.href;
      const done = function (ok) { const old = btn.textContent; btn.textContent = ok ? 'Link copied' : 'Copy from address bar'; setTimeout(function () { btn.textContent = old; }, 1600); };
      if (navigator.clipboard && navigator.clipboard.writeText) navigator.clipboard.writeText(url).then(function () { done(true); }, function () { done(false); });
      else done(false);
    });
    function setHidden(h) { document.body.classList.toggle('ui-hidden', h); $('btnShow').hidden = !h; setTimeout(function () { sizeCanvas(); draw(); drawMap(); }, 30); }
    $('btnHide').addEventListener('click', function () { setHidden(true); });
    $('btnShow').addEventListener('click', function () { setHidden(false); });
    window.addEventListener('keydown', function (e) { if (e.key === 'Escape' && document.body.classList.contains('ui-hidden')) setHidden(false); });

    window.addEventListener('resize', function () { sizeCanvas(); draw(); drawMap(); });
    if (window.ResizeObserver) new ResizeObserver(function () { sizeCanvas(); draw(); drawMap(); }).observe($('stage'));
    window.addEventListener('hashchange', function () { /* links are opened fresh; ignore */ });
  }

  /* ---------------- start ---------------- */

  function init() {
    wire();
    readHash();
    syncControlsFromState();
    sizeCanvas();
    draw();
    updateAll(true);
  }

  ORG.app = { state: state, getScene: function () { return scene; }, getGeom: function () { return geom; } };
  init();
})();
