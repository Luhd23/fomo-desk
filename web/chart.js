/* Hand-drawn canvas charts: Home LIVE line, Coin 1m candles + volume + Risk trailing stop, Analyst score ring. */
(function () {
  var C = { green: "#00d35a", red: "#ff453a", orange: "#ff9f0a", cyan: "#64d2ff", dim: "rgba(255,255,255,.35)", grid: "rgba(255,255,255,.08)", fg: "#fff" };

  function setup(canvas, h) {
    var dpr = window.devicePixelRatio || 1;
    var w = canvas.clientWidth || canvas.parentNode.clientWidth || 390;
    h = h || canvas.clientHeight || parseInt(canvas.getAttribute("height"), 10) || 200;
    canvas.width = Math.round(w * dpr); canvas.height = Math.round(h * dpr);
    canvas.style.height = h + "px";
    var ctx = canvas.getContext("2d");
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, w, h);
    return { ctx: ctx, w: w, h: h };
  }

  function line(canvas, points, startValue, marks) {
    var s = setup(canvas, 220), ctx = s.ctx, w = s.w, h = s.h, pad = 14;
    if (!points || points.length < 2) {
      // Empty state: draw dashed start line across the middle
      var midY = Math.round(h * 0.58);
      ctx.setLineDash([5, 5]); ctx.strokeStyle = C.dim; ctx.lineWidth = 1.25;
      ctx.beginPath(); ctx.moveTo(pad, midY); ctx.lineTo(w - pad, midY); ctx.stroke(); ctx.setLineDash([]);
      return false;
    }
    var xs = points.map(function (p) { return p[0]; }), ys = points.map(function (p) { return p[1]; });
    var minX = xs[0], maxX = xs[xs.length - 1];
    var minY = Math.min.apply(null, ys.concat([startValue])), maxY = Math.max.apply(null, ys.concat([startValue]));
    if (maxY === minY) { maxY += 1; minY -= 1; }
    var span = maxY - minY; minY -= span * 0.12; maxY += span * 0.12;
    function X(t) { return pad + (w - 2 * pad) * (t - minX) / ((maxX - minX) || 1); }
    function Y(v) { return pad + (h - 2 * pad - 18) * (1 - (v - minY) / (maxY - minY)); }
    var up = ys[ys.length - 1] >= startValue, col = up ? C.green : C.red;
    // dashed start line
    ctx.setLineDash([4, 4]); ctx.strokeStyle = C.dim; ctx.lineWidth = 1;
    ctx.beginPath(); ctx.moveTo(pad, Y(startValue)); ctx.lineTo(w - pad, Y(startValue)); ctx.stroke(); ctx.setLineDash([]);
    // gradient fill
    var g = ctx.createLinearGradient(0, 0, 0, h);
    g.addColorStop(0, up ? "rgba(0,211,90,.32)" : "rgba(255,69,58,.32)"); g.addColorStop(1, "rgba(0,0,0,0)");
    ctx.beginPath(); ctx.moveTo(X(xs[0]), Y(ys[0]));
    for (var i = 1; i < points.length; i++) ctx.lineTo(X(xs[i]), Y(ys[i]));
    ctx.lineTo(X(maxX), h - 18); ctx.lineTo(X(minX), h - 18); ctx.closePath(); ctx.fillStyle = g; ctx.fill();
    ctx.beginPath(); ctx.moveTo(X(xs[0]), Y(ys[0]));
    for (i = 1; i < points.length; i++) ctx.lineTo(X(xs[i]), Y(ys[i]));
    ctx.strokeStyle = col; ctx.lineWidth = 2; ctx.lineJoin = "round"; ctx.stroke();
    // end dot
    ctx.beginPath(); ctx.arc(X(maxX), Y(ys[ys.length - 1]), 4, 0, 7); ctx.fillStyle = col; ctx.fill();
    // non-overlapping trade marks along the bottom rail
    var lastX = -99, row = 0;
    (marks || []).forEach(function (m) {
      if (m.ts < minX || m.ts > maxX) return;
      var x = X(m.ts);
      row = (x - lastX < 14) ? row + 1 : 0; if (row > 2) row = 0;
      lastX = x;
      var y = h - 8 - row * 10;
      ctx.beginPath(); ctx.arc(x, y, 4, 0, 7);
      ctx.fillStyle = m.kind === "buy" ? C.cyan : (m.kind === "stop" ? C.red : C.green); ctx.fill();
    });
    return true;
  }

  function candles(canvas, rows, exitLine, entry) {
    var s = setup(canvas, 260), ctx = s.ctx, w = s.w, h = s.h, pad = 10, volH = 50;
    if (!rows || !rows.length) return false;
    var lo = Math.min.apply(null, rows.map(function (r) { return r[3]; })), hi = Math.max.apply(null, rows.map(function (r) { return r[2]; }));
    if (exitLine) { lo = Math.min(lo, exitLine); hi = Math.max(hi, exitLine); }
    if (entry) { lo = Math.min(lo, entry); hi = Math.max(hi, entry); }
    if (hi === lo) { hi *= 1.01; lo *= 0.99; }
    var vmax = Math.max.apply(null, rows.map(function (r) { return r[5] || 0; })) || 1;
    var n = rows.length, cw = Math.max(3, Math.min(10, (w - 2 * pad) / n * 0.7)), step = (w - 2 * pad) / Math.max(n, 1);
    function Y(v) { return pad + (h - volH - 2 * pad) * (1 - (v - lo) / (hi - lo)); }
    ctx.strokeStyle = C.grid; ctx.lineWidth = 1;
    for (var gi = 1; gi < 4; gi++) { var gy = pad + (h - volH - 2 * pad) * gi / 4; ctx.beginPath(); ctx.moveTo(0, gy); ctx.lineTo(w, gy); ctx.stroke(); }
    rows.forEach(function (r, i) {
      var x = pad + step * i + step / 2, upc = r[4] >= r[1], col = upc ? C.green : C.red;
      ctx.strokeStyle = col; ctx.beginPath(); ctx.moveTo(x, Y(r[2])); ctx.lineTo(x, Y(r[3])); ctx.stroke();
      var y1 = Y(Math.max(r[1], r[4])), y2 = Y(Math.min(r[1], r[4]));
      ctx.fillStyle = col; ctx.fillRect(x - cw / 2, y1, cw, Math.max(2, y2 - y1));
      var vh = (volH - 8) * (r[5] || 0) / vmax;
      ctx.globalAlpha = 0.45; ctx.fillRect(x - cw / 2, h - vh, cw, vh); ctx.globalAlpha = 1;
    });
    if (exitLine) {
      ctx.setLineDash([6, 4]); ctx.strokeStyle = C.orange; ctx.lineWidth = 1.5;
      ctx.beginPath(); ctx.moveTo(0, Y(exitLine)); ctx.lineTo(w, Y(exitLine)); ctx.stroke(); ctx.setLineDash([]);
      ctx.fillStyle = C.orange; ctx.font = "600 11px -apple-system, sans-serif"; ctx.fillText("Risk trailing stop", 8, Math.max(14, Y(exitLine) - 5));
    }
    if (entry) {
      ctx.setLineDash([2, 3]); ctx.strokeStyle = C.dim; ctx.beginPath(); ctx.moveTo(0, Y(entry)); ctx.lineTo(w, Y(entry)); ctx.stroke(); ctx.setLineDash([]);
    }
    return true;
  }

  function ring(canvas, score, threshold) {
    var size = 120, s = setup(canvas, size), ctx = s.ctx, cx = s.w / 2, cy = size / 2, r = 46;
    ctx.lineWidth = 10; ctx.lineCap = "round";
    ctx.strokeStyle = "#2c2c2e"; ctx.beginPath(); ctx.arc(cx, cy, r, 0, Math.PI * 2); ctx.stroke();
    var v = Math.max(0, Math.min(100, score || 0));
    ctx.strokeStyle = v >= (threshold || 70) ? C.green : (v >= 50 ? C.orange : C.red);
    ctx.beginPath(); ctx.arc(cx, cy, r, -Math.PI / 2, -Math.PI / 2 + Math.PI * 2 * v / 100); ctx.stroke();
    ctx.fillStyle = C.fg; ctx.font = "700 30px -apple-system, sans-serif"; ctx.textAlign = "center"; ctx.textBaseline = "middle";
    ctx.fillText(String(Math.round(v)), cx, cy);
    return true;
  }

  window.DeskChart = { line: line, candles: candles, ring: ring };
})();
