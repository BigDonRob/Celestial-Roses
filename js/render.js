/* Canvas renderer. Pure drawing: no DOM access, no astronomy.
 * Resolution independent: everything scales with min(W, H), so the same scene
 * and view produce the same image on screen and in an exported PNG. */
(function (root) {
  'use strict';
  const ORG = (root.ORG = root.ORG || {});

  const palettes = {
    aurora:   { name: 'Aurora',   stops: ['#26e0c7', '#4f7cff', '#b25dff', '#ff5da8'] },
    ember:    { name: 'Ember',    stops: ['#ffe28a', '#ff9a3d', '#ff3d5a', '#8a1fa8'] },
    ocean:    { name: 'Ocean',    stops: ['#b8f6ff', '#3ec1ff', '#2a5bff', '#2a1a8e'] },
    spectrum: { name: 'Spectrum', stops: ['#ff4d4d', '#ffd24d', '#5dff7a', '#4dd2ff', '#9a5dff', '#ff4da6'] },
    gold:     { name: 'Gold',     stops: ['#fff6d6', '#f5c15a', '#c4802a'] },
    mono:     { name: 'White',    stops: ['#ffffff'] },
    bodies:   { name: 'Body colours (A to B)', stops: null },
  };

  function hexToRgb(h) {
    h = h.replace('#', '');
    if (h.length === 3) h = h.split('').map(function (c) { return c + c; }).join('');
    const n = parseInt(h, 16);
    return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
  }

  function stopColor(stops, u) {
    if (stops.length === 1) return hexToRgb(stops[0]);
    const x = Math.min(Math.max(u, 0), 1) * (stops.length - 1);
    const i = Math.min(Math.floor(x), stops.length - 2);
    const f = x - i;
    const c0 = hexToRgb(stops[i]), c1 = hexToRgb(stops[i + 1]);
    return [c0[0] + (c1[0] - c0[0]) * f, c0[1] + (c1[1] - c0[1]) * f, c0[2] + (c1[2] - c0[2]) * f];
  }

  function luminance(hex) {
    const c = hexToRgb(hex);
    return (0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2]) / 255;
  }

  /* Auto exposure. Counts how many lines cross each cell of a coarse grid and takes the 95th
   * percentile of the occupied cells as the "typical busy area". Opacity is then set so that area
   * has the same brightness whatever the pair, line count, or duration. Calibrated so Earth-Venus
   * at 1,500 lines comes out near 0.2. */
  const EXPOSURE = 3.7;
  function estimatePeak(lines, rmax) {
    const N = lines.N, G = 128, cell = 2 * rmax / G;
    const sub = Math.max(1, Math.floor(N / 5000));
    const grid = new Float32Array(G * G);
    for (let i = 0; i < N; i += sub) {
      const x0 = lines.ax[i], y0 = lines.ay[i], x1 = lines.bx[i], y1 = lines.by[i];
      const steps = Math.max(1, Math.ceil(Math.hypot(x1 - x0, y1 - y0) / cell));
      let last = -1;
      for (let s = 0; s <= steps; s++) {
        const u = s / steps;
        const gx = Math.floor((x0 + (x1 - x0) * u + rmax) / cell), gy = Math.floor((y0 + (y1 - y0) * u + rmax) / cell);
        if (gx < 0 || gy < 0 || gx >= G || gy >= G) continue;
        const idx = gy * G + gx;
        if (idx !== last) { grid[idx] += sub; last = idx; }
      }
    }
    const occupied = [];
    for (let i = 0; i < grid.length; i++) if (grid[i] > 0) occupied.push(grid[i]);
    if (!occupied.length) return 1;
    occupied.sort(function (a, b) { return a - b; });
    return occupied[Math.min(occupied.length - 1, Math.floor(0.95 * occupied.length))];
  }
  function autoOpacity(N, peak) {
    if (peak > 0) return Math.min(0.9, Math.max(0.01, EXPOSURE / peak));
    return Math.min(0.85, Math.max(0.025, 8 / Math.sqrt(Math.max(N, 1))));
  }

  function fitScale(scene, W, H) { return 0.45 * Math.min(W, H) / scene.rmax; }

  /* scene: { A, B, rmax, orbitA, orbitB, lines:{N,ax,ay,bx,by}, startA, startB, endA, endB, centerColor, title, subtitle }
   * view:  { zoom, px, py }   (pan in units of min(W,H))
   * style: see app.js defaults
   * opts:  { transparent, labels } */
  function render(ctx, W, H, scene, view, style, opts) {
    opts = opts || {};
    const t0 = (typeof performance !== 'undefined' ? performance.now() : Date.now());
    const m = Math.min(W, H);
    ctx.save();
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.globalCompositeOperation = 'source-over';
    ctx.clearRect(0, 0, W, H);
    if (!opts.transparent) { ctx.fillStyle = style.bg; ctx.fillRect(0, 0, W, H); }
    if (!scene || !scene.lines) { ctx.restore(); return { ms: 0 }; }

    const k = fitScale(scene, W, H) * view.zoom;
    const cx = W / 2 + view.px * m, cy = H / 2 + view.py * m;
    const lw = m / 900;                       // one "design pixel"
    const darkBg = opts.transparent ? true : luminance(style.bg) < 0.55;
    const inkRgb = darkBg ? '255,255,255' : '20,20,30';

    function strokePoly(pts, rgba, width) {
      ctx.beginPath();
      for (let i = 0; i < pts.length; i += 2) {
        const x = cx + pts[i] * k, y = cy - pts[i + 1] * k;
        if (i === 0) ctx.moveTo(x, y); else ctx.lineTo(x, y);
      }
      ctx.strokeStyle = rgba; ctx.lineWidth = width; ctx.stroke();
    }

    // orbit tracks
    if (style.showOrbits) {
      strokePoly(scene.orbitA, 'rgba(' + inkRgb + ',0.16)', lw * 1.1);
      strokePoly(scene.orbitB, 'rgba(' + inkRgb + ',0.16)', lw * 1.1);
    }

    // connecting lines, bucketed by colour (one stroked path per bucket)
    const L = scene.lines, N = L.N;
    const K = Math.max(1, Math.min(style.colorMode === 'single' ? 1 : 48, N - 1));
    const alpha = style.opacityAuto ? autoOpacity(N, scene.peak) : style.opacity;
    let stops = null;
    if (style.colorMode !== 'single') {
      stops = style.palette === 'bodies' ? [scene.A.color, scene.B.color]
            : (palettes[style.palette] || palettes.aurora).stops;
    }
    const additive = style.additive && darkBg;
    ctx.globalCompositeOperation = additive ? 'lighter' : 'source-over';
    ctx.lineWidth = Math.max(0.25, lw * style.thickness);
    ctx.lineCap = 'round';
    const segs = N; // N lines -> N segments
    for (let b = 0; b < K; b++) {
      const i0 = Math.floor(b * segs / K), i1 = Math.floor((b + 1) * segs / K);
      if (i1 <= i0) continue;
      const rgb = style.colorMode === 'single' ? hexToRgb(style.lineColor)
                                               : stopColor(stops, K === 1 ? 0 : b / (K - 1));
      ctx.strokeStyle = 'rgba(' + (rgb[0] | 0) + ',' + (rgb[1] | 0) + ',' + (rgb[2] | 0) + ',' + alpha + ')';
      ctx.beginPath();
      for (let i = i0; i < i1; i++) {
        ctx.moveTo(cx + L.ax[i] * k, cy - L.ay[i] * k);
        ctx.lineTo(cx + L.bx[i] * k, cy - L.by[i] * k);
      }
      ctx.stroke();
    }
    ctx.globalCompositeOperation = 'source-over';

    // centre body
    if (style.showCenter) {
      ctx.fillStyle = scene.centerColor || '#ffd36b';
      ctx.beginPath(); ctx.arc(cx, cy, Math.max(2, lw * 4), 0, Math.PI * 2); ctx.fill();
    }

    // start / end markers
    if (style.showMarkers) {
      const r = Math.max(2.5, lw * 5);
      [[scene.A, scene.startA, scene.endA], [scene.B, scene.startB, scene.endB]].forEach(function (e) {
        const body = e[0], s = e[1], en = e[2];
        ctx.strokeStyle = body.color; ctx.fillStyle = body.color; ctx.lineWidth = lw * 1.6;
        ctx.beginPath(); ctx.arc(cx + s[0] * k, cy - s[1] * k, r * 1.5, 0, Math.PI * 2); ctx.stroke();
        ctx.beginPath(); ctx.arc(cx + en[0] * k, cy - en[1] * k, r, 0, Math.PI * 2); ctx.fill();
        ctx.font = (lw * 13) + 'px system-ui, sans-serif';
        ctx.fillStyle = 'rgba(' + inkRgb + ',0.8)';
        ctx.fillText(body.name, cx + s[0] * k + r * 2.2, cy - s[1] * k - r * 1.2);
      });
    }

    // export labels
    if (opts.labels && scene.title) {
      const pad = m * 0.04;
      ctx.fillStyle = 'rgba(' + inkRgb + ',0.92)';
      ctx.font = '600 ' + (m * 0.032) + 'px system-ui, sans-serif';
      ctx.textBaseline = 'alphabetic';
      ctx.fillText(scene.title, pad, H - pad - m * 0.04);
      ctx.fillStyle = 'rgba(' + inkRgb + ',0.6)';
      ctx.font = (m * 0.019) + 'px system-ui, sans-serif';
      ctx.fillText(scene.subtitle || '', pad, H - pad);
    }
    ctx.restore();
    return { ms: (typeof performance !== 'undefined' ? performance.now() : Date.now()) - t0 };
  }

  ORG.render = { render: render, palettes: palettes, autoOpacity: autoOpacity, estimatePeak: estimatePeak, fitScale: fitScale, hexToRgb: hexToRgb, luminance: luminance };
})(typeof window !== 'undefined' ? window : globalThis);
