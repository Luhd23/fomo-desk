/* Ghostlabs-inspired layer: Slide-to-buy quick trade drawer, live position / PnL cards, node-based 5-agent Flow tab.
   FOMO links are NEVER built here: every href is the exact link the server produced with links.py (coin JSON "link", activity "link").
   Slide to buy only opens that FOMO page in a new tab; the desk never places orders or touches funds. */
(function () {
  "use strict";
  var UI = window.DeskUI;
  if (!UI) return;
  var S = UI.S, api = UI.api, esc = UI.esc, money = UI.money;
  var $ = function (id) { return document.getElementById(id); };
  var AG = ["scanner", "auditor", "analyst", "executor", "risk"];
  var AGENT_T = { scanner: "Scanner", auditor: "Auditor", analyst: "Analyst", executor: "Executor", risk: "Risk" };
  var AGENT_ICON = { scanner: "◎", auditor: "⛨", analyst: "◈", executor: "⚡", risk: "⛨" };
  var linkCache = {};   // mint -> {link, name, symbol, price, liq, holders, score, position, exitLine}
  var recent = [];      // recent coins with server links
  var posLinks = {};    // mint -> link

  function isFomoLink(u) { return typeof u === "string" && /^https:\/\/fomo\.family\//.test(u) && /[?&]r=savipww(&|$)/.test(u); }
  function priceFmt(v) { if (v == null || isNaN(v)) return "—"; v = Number(v); return "$" + (v >= 1 ? v.toFixed(4) : v.toPrecision(4)); }

  function coinInfo(mint) {
    if (linkCache[mint] && linkCache[mint].full) return Promise.resolve(linkCache[mint]);
    return api("/api/coin/" + encodeURIComponent(mint)).then(function (d) {
      var c = d.coin || {}, p = d.position;
      var info = { mint: mint, link: d.link, name: c.name, symbol: c.symbol, price: (p && p.status === "open" && p.last_price) || c.last_price,
        liq: c.last_liq, holders: d.holders, score: d.verdict ? d.verdict.score : null, status: c.status, position: p, exitLine: d.exitLine, full: true };
      linkCache[mint] = info;
      if (isFomoLink(d.link)) posLinks[mint] = d.link;
      return info;
    });
  }

  // ======================= Live positions / PnL cards =======================
  function renderPositions() {
    var box = $("positions"); if (!box) return;
    var st = S.state; if (!st) return;
    var open = st.open || [];
    if (!open.length) { box.innerHTML = ""; return; }
    box.innerHTML = '<h2 class="section-h">Live positions <span class="live-dot"></span></h2>' + open.map(function (p) {
      var cur = p.last_price, ent = p.entry_price;
      var pnlPct = (cur && ent) ? 100 * (cur / ent - 1) : 0;
      var pnl = (cur && ent) ? p.size_usd * (cur / ent - 1) : 0;
      var stopPx = ent * (1 - (p.stop_pct || 0) / 100);
      var trailPx = p.peak ? p.peak * (1 - trailPctOf(p) / 100) : null;
      var link = posLinks[p.mint];
      var up = pnl >= 0;
      return '<div class="pnl-card ' + (up ? "up" : "down") + '" data-mint="' + esc(p.mint) + '">' +
        '<div class="pnl-top"><div class="pnl-coin"><div class="pnl-name">' + esc(p.name || UI.shortMint(p.mint)) + '</div><div class="pnl-sub">' + esc(UI.shortMint(p.mint)) + " · size " + money(p.size_usd) + (p.mode ? " · " + esc(p.mode) : "") + '</div></div>' +
        '<div class="pnl-live"><span class="live-dot"></span>LIVE</div></div>' +
        '<div class="pnl-big ' + (up ? "green-t" : "red-t") + '">' + money(pnl, true) + '<span class="pnl-pct">' + UI.pct(pnlPct) + "</span></div>" +
        '<div class="pnl-grid">' +
        '<div><div class="k">Entry</div><div class="v">' + priceFmt(ent) + "</div></div>" +
        '<div><div class="k">Now</div><div class="v ' + (up ? "green-t" : "red-t") + '">' + priceFmt(cur) + "</div></div>" +
        '<div><div class="k">Stop -' + esc(p.stop_pct) + '%</div><div class="v orange-t">' + priceFmt(stopPx) + "</div></div>" +
        '<div><div class="k">' + (p.trail_active ? "Trail active" : "Trail from +" + trailStart() + "%") + '</div><div class="v violet-t">' + (p.trail_active && trailPx ? priceFmt(trailPx) : "peak " + priceFmt(p.peak || ent)) + "</div></div>" +
        "</div>" +
        '<div class="pnl-actions">' +
        (link ? '<a class="sell-btn" href="' + esc(link) + '" target="_blank" rel="noopener">Sell on FOMO</a>' : '<button class="sell-btn" data-sellload="' + esc(p.mint) + '">Sell on FOMO</button>') +
        '<button class="trade-btn" data-qt-mint="' + esc(p.mint) + '">Slide to buy</button></div></div>';
    }).join("");
    open.forEach(function (p) { if (!posLinks[p.mint]) coinInfo(p.mint).then(function () { if (posLinks[p.mint]) renderPositions(); }).catch(function () {}); });
  }
  function riskCfg() { return (S.settings && S.settings.values && S.settings.values.risk) || {}; }
  function trailPctOf(p) { return p.trail_pct != null ? p.trail_pct : (riskCfg().trail_pct != null ? riskCfg().trail_pct : 12); }
  function trailStart() { return riskCfg().trail_start_pct != null ? riskCfg().trail_start_pct : 20; }

  $("positions") && $("positions").addEventListener("click", function (e) {
    var q = e.target.closest("[data-qt-mint]");
    if (q) { e.stopPropagation(); openTrade(q.dataset.qtMint); return; }
    if (e.target.closest("a")) return;
    var card = e.target.closest(".pnl-card"); if (card) UI.openCoin(card.dataset.mint);
  });

  // Decorate activity / recent rows with a quick-trade button (links come from the server item.link).
  var origItem = UI.itemHtml;
  function decorate(html, r) {
    if (!r || !r.mint || !isFomoLink(r.link)) return html;
    linkCache[r.mint] = linkCache[r.mint] || { mint: r.mint, link: r.link, name: (r.title || "").replace(/^(Bought|Sold|Stopped|Rejected|Skipped)\s+/, "") };
    if (!linkCache[r.mint].link) linkCache[r.mint].link = r.link;
    return html.replace(/<\/div>$/, '<button class="qt-mini" data-qt-mint="' + esc(r.mint) + '" aria-label="Quick trade">⚡</button></div>');
  }
  function enhanceList(listEl, items) {
    if (!listEl) return;
    var rows = listEl.querySelectorAll(".item");
    // rows map 1:1 to items in order for freshly rendered lists
  }
  function addQuickButtons(container) {
    if (!container) return;
    Array.prototype.forEach.call(container.querySelectorAll(".item[data-mint]"), function (row) {
      var m = row.dataset.mint; if (!m || row.querySelector(".qt-mini")) return;
      var info = linkCache[m];
      if (!info || !isFomoLink(info.link)) return;
      var b = document.createElement("button"); b.className = "qt-mini"; b.dataset.qtMint = m; b.setAttribute("aria-label", "Quick trade"); b.textContent = "⚡";
      row.appendChild(b);
    });
  }
  function refreshRecent() {
    return api("/api/activity?limit=100").then(function (d) {
      var seen = {}; recent = [];
      (d.items || []).forEach(function (r) {
        if (!r.mint || !isFomoLink(r.link)) return;
        if (!linkCache[r.mint] || !linkCache[r.mint].link) linkCache[r.mint] = Object.assign(linkCache[r.mint] || {}, { mint: r.mint, link: r.link });
        if (!seen[r.mint]) { seen[r.mint] = 1; recent.push({ mint: r.mint, link: r.link, title: r.title, kind: r.kind, ts: r.ts }); }
      });
      addQuickButtons($("homeActivity")); addQuickButtons($("activityList")); addQuickButtons($("agentsList"));
    }).catch(function () {});
  }
  document.addEventListener("click", function (e) {
    var b = e.target.closest("[data-qt-mint]");
    if (b && !b.closest("#positions") && !b.closest("#qtDrawer") && !b.closest("#sheet")) { e.stopPropagation(); e.preventDefault(); openTrade(b.dataset.qtMint); }
  }, true);

  // Coin sheet: add Slide to buy next to the existing FOMO button.
  var sheetBody = $("sheetBody");
  if (sheetBody && window.MutationObserver) {
    new MutationObserver(function () {
      var mint = S.openMint; if (!mint || $("sheet").classList.contains("hidden")) return;
      var a = sheetBody.querySelector("a.btn-big"); if (!a || sheetBody.querySelector(".sheet-slide")) return;
      if (isFomoLink(a.getAttribute("href"))) { linkCache[mint] = Object.assign(linkCache[mint] || {}, { mint: mint, link: a.getAttribute("href") }); }
      var b = document.createElement("button"); b.className = "btn-big sheet-slide"; b.textContent = "⚡ Slide to buy";
      b.addEventListener("click", function () { openTrade(mint); });
      a.parentNode.insertBefore(b, a);
    }).observe(sheetBody, { childList: true });
  }

  // ======================= Quick trade drawer =======================
  var T = { mint: null, info: null, amount: "", sell: false };
  function ticketSize() {
    var st = S.state, s = S.settings && S.settings.values;
    var ex = (s && s.executor) || { stack_pct: 8, min_ticket_usd: 47.5, below_min: "bump" };
    var stack = st ? (st.mode === "LIVE" ? st.start : st.start) : 100;
    if (!stack && s && s.desk) stack = s.desk.live_stack;
    var raw = (stack || 0) * ex.stack_pct / 100;
    if (raw < ex.min_ticket_usd && ex.below_min !== "skip") raw = ex.min_ticket_usd;
    return Math.round(raw * 100) / 100;
  }
  function fmtAmount(a) { if (a === "" || a == null || a === "0") return "$0"; if (T.typed && (/\.$/.test(a) || /\.\d$/.test(a))) return "$" + a; var n = Number(a); return isNaN(n) ? "$" + a : "$" + n.toFixed(2); }

  function buildPad() {
    var pad = $("qtPad"); if (pad.childNodes.length) return;
    ["1", "2", "3", "4", "5", "6", "7", "8", "9", ".", "0", "⌫"].forEach(function (k) {
      var b = document.createElement("button"); b.className = "key"; b.textContent = k; b.dataset.k = k; pad.appendChild(b);
    });
    pad.addEventListener("click", function (e) {
      var b = e.target.closest(".key"); if (!b) return;
      var k = b.dataset.k, a = T.amount;
      if (k === "⌫") a = a.slice(0, -1);
      else if (k === ".") { if (a.indexOf(".") === -1) a = (a || "0") + "."; }
      else { if (a.replace(".", "").length >= 7) return; if (a.indexOf(".") !== -1 && a.split(".")[1].length >= 2) return; a = (a === "0" ? "" : a) + k; }
      T.amount = a; T.typed = true; paintAmount();
      if (navigator.vibrate) try { navigator.vibrate(8); } catch (x) {}
    });
  }
  function paintChips() {
    var t = ticketSize();
    var chips = [25, t, 100].filter(function (v, i, arr) { return arr.indexOf(v) === i; });
    $("qtChips").innerHTML = chips.map(function (v) { return '<button class="chip' + (v === t ? " ticket" : "") + '" data-amt="' + v + '">$' + v + (v === t ? " · ticket" : "") + "</button>"; }).join("");
  }
  $("qtChips").addEventListener("click", function (e) { var b = e.target.closest(".chip"); if (!b) return; T.amount = String(b.dataset.amt); T.typed = false; paintAmount(); });
  function paintAmount() {
    $("qtAmount").textContent = fmtAmount(T.amount);
    Array.prototype.forEach.call($("qtChips").children, function (c) { c.classList.toggle("on", String(c.dataset.amt) === T.amount); });
  }

  function paintDrawerCoin() {
    var i = T.info;
    if (!T.mint) {
      $("qtName").textContent = "Pick a coin"; $("qtSub").textContent = "Choose from recent desk coins above";
      $("qtStats").innerHTML = "";
    } else if (!i) {
      $("qtName").textContent = "Loading..."; $("qtSub").textContent = UI.shortMint(T.mint); $("qtStats").innerHTML = "";
    } else {
      $("qtName").textContent = i.name || UI.shortMint(T.mint);
      $("qtSub").textContent = (i.symbol ? i.symbol + " · " : "") + UI.shortMint(T.mint);
      $("qtStats").innerHTML =
        '<div><div class="k">Price</div><div class="v">' + priceFmt(i.price) + "</div></div>" +
        '<div><div class="k">Liquidity</div><div class="v">' + UI.compactUsd(i.liq) + "</div></div>" +
        '<div><div class="k">Holders</div><div class="v">' + (i.holders != null ? Number(i.holders).toLocaleString() : "—") + "</div></div>" +
        '<div><div class="k">Score</div><div class="v">' + (i.score != null ? i.score + "/100" : "—") + "</div></div>";
    }
    var link = i && i.link;
    var fb = $("qtFallback");
    if (isFomoLink(link)) { fb.href = link; } else { fb.removeAttribute("href"); }
    fb.classList.add("hidden");
    $("slideLabel").textContent = T.mint ? (isFomoLink(link) ? "Slide to buy on FOMO ›››" : "Loading FOMO link...") : "Pick a coin first";
    $("slideTrack").classList.toggle("disabled", !(T.mint && isFomoLink(link)));
  }

  function paintPicker() {
    var list = recent.slice(0, 8);
    var open = (S.state && S.state.open) || [];
    open.forEach(function (p) { if (!list.some(function (r) { return r.mint === p.mint; })) list.unshift({ mint: p.mint, title: p.name, kind: "open" }); });
    $("qtPicker").innerHTML = list.map(function (r) {
      var nm = (linkCache[r.mint] && linkCache[r.mint].name) || (r.title || "").replace(/^(Bought|Sold|Stopped|Rejected|Skipped)\s+/, "") || UI.shortMint(r.mint);
      return '<button class="pick' + (r.mint === T.mint ? " on" : "") + '" data-pick="' + esc(r.mint) + '">' + esc(nm) + "</button>";
    }).join("") || '<span class="qt-sub">No recent coins yet</span>';
  }
  $("qtPicker").addEventListener("click", function (e) { var b = e.target.closest("[data-pick]"); if (b) selectCoin(b.dataset.pick); });

  function selectCoin(mint) {
    T.mint = mint; T.info = null;
    paintPicker(); paintDrawerCoin();
    if (!mint) return;
    coinInfo(mint).then(function (i) { if (T.mint === mint) { T.info = i; paintDrawerCoin(); paintPicker(); } })
      .catch(function () {
        var c = linkCache[mint];
        if (T.mint === mint && c) { T.info = c; paintDrawerCoin(); }
      });
  }

  function openTrade(mint) {
    buildPad(); paintChips();
    T.amount = String(ticketSize()); T.typed = false; paintAmount();
    var st = S.state; var mb = $("qtMode"); if (st) { mb.textContent = st.mode; mb.className = "badge " + (st.mode === "LIVE" ? "live" : "paper"); }
    resetSlider();
    $("qtDrawer").classList.remove("hidden"); $("qtBackdrop").classList.remove("hidden");
    document.body.classList.add("qt-open");
    refreshRecent().then(function () {
      if (!mint) { var open = (S.state && S.state.open) || []; mint = open.length ? open[0].mint : (recent[0] && recent[0].mint) || null; }
      paintPicker(); selectCoin(mint || null);
    });
  }
  function closeTrade() { $("qtDrawer").classList.add("hidden"); $("qtBackdrop").classList.add("hidden"); document.body.classList.remove("qt-open"); resetSlider(); }
  $("qtClose").addEventListener("click", closeTrade);
  $("qtBackdrop").addEventListener("click", closeTrade);
  $("quickTrade").addEventListener("click", function () { openTrade(null); });
  $("quickTradeHome").addEventListener("click", function () { openTrade(null); });
  $("openFlowHome").addEventListener("click", function () { UI.go("flow"); });

  // ---- Slide to buy (touch + mouse via pointer events) ----
  var track = $("slideTrack"), knob = $("slideKnob"), fill = $("slideFill");
  var drag = null, prog = 0;
  function setProg(p) {
    prog = Math.max(0, Math.min(1, p));
    var max = track.clientWidth - knob.offsetWidth - 8;
    knob.style.transform = "translateX(" + (prog * max) + "px)";
    fill.style.width = (prog * max + knob.offsetWidth + 4) + "px";
    knob.setAttribute("aria-valuenow", Math.round(prog * 100));
    $("slideLabel").style.opacity = String(1 - prog * 0.9);
  }
  function resetSlider() { track.classList.remove("done"); knob.style.transition = fill.style.transition = "transform .25s ease, width .25s ease"; setProg(0); setTimeout(function () { knob.style.transition = fill.style.transition = ""; }, 260); }
  function completeSlide() {
    var link = T.info && T.info.link;
    if (!isFomoLink(link)) { resetSlider(); UI.toast(T.mint ? "FOMO link not ready yet" : "Pick a coin first"); return; }
    track.classList.add("done"); setProg(1);
    $("slideLabel").textContent = "Opening FOMO..."; $("slideLabel").style.opacity = "1";
    if (navigator.vibrate) try { navigator.vibrate(30); } catch (x) {}
    var w = null;
    try { w = window.open(link, "_blank"); } catch (x) { w = null; }
    if (w) { try { w.opener = null; } catch (x) {} setTimeout(function () { closeTrade(); }, 600); }
    else {
      // Popup blocked (some iOS webviews): show the exact FOMO link as a tap target instead.
      var fb = $("qtFallback"); fb.href = link; fb.classList.remove("hidden");
      $("slideLabel").textContent = "Tap Open on FOMO below";
    }
  }
  knob.style.touchAction = "none"; track.style.touchAction = "none";
  track.addEventListener("pointerdown", function (e) {
    if (track.classList.contains("disabled") || track.classList.contains("done")) return;
    drag = { x: e.clientX, start: prog }; try { track.setPointerCapture(e.pointerId); } catch (x) {}
    e.preventDefault();
  });
  track.addEventListener("pointermove", function (e) {
    if (!drag) return;
    var max = track.clientWidth - knob.offsetWidth - 8;
    setProg(drag.start + (e.clientX - drag.x) / max);
  });
  function endDrag() {
    if (!drag) return; drag = null;
    if (prog >= 0.85) completeSlide(); else resetSlider();
  }
  track.addEventListener("pointerup", endDrag);
  track.addEventListener("pointercancel", function () { if (drag) { drag = null; resetSlider(); } });
  knob.addEventListener("keydown", function (e) { if ((e.key === "Enter" || e.key === " ") && !track.classList.contains("disabled")) { e.preventDefault(); completeSlide(); } });

  // ======================= Flow (node-based 5-agent builder) =======================
  var selected = null, offsets = {};
  function vals() { return (S.settings && S.settings.values) || {}; }
  function nodeMetrics(n) {
    var st = S.state || {}, c = st.cards || {}, v = vals();
    if (n === "scanner") return { big: (c.scanner ? c.scanner.pools : 0) + " pools", sub: c.scanner ? c.scanner.room + " in room · " + c.scanner.passed + " passed · " + c.scanner.killed + " killed" : "", chips: v.scanner ? ["liq ≥ " + UI.compactUsd(v.scanner.min_liquidity_usd), "top10 ≤ " + v.scanner.max_top10_pct + "%"] : [] };
    if (n === "auditor") { var last = c.auditor && c.auditor.last; return { big: (c.auditor ? c.auditor.taken : 0) + " audited", sub: last ? (last.passed ? "last: 8/8 → Analyst" : "last: " + (last.reason || "rejected")) : "8-layer audit", chips: ["8 checks", v.auditor ? "bundled ≤ " + v.auditor.max_bundled : ""] }; }
    if (n === "analyst") { var l = c.analyst && c.analyst.last; return { big: l ? "score " + l.score : "no score yet", sub: l ? (l.passed ? "→ Executor" : ((l.failed && JSON.parse(typeof l.failed === "string" ? l.failed : "[]")[0]) || "below bar")) : "rules scoring", chips: [c.analyst ? c.analyst.mode : "rules", v.analyst ? "min " + v.analyst.min_score : ""] }; }
    if (n === "executor") { var ex = c.executor && c.executor.last; return { big: (st.mode || "") + " · " + money(ticketSize()), sub: "stack " + money(st.start) + " · " + (c.executor ? c.executor.trades : 0) + " trades tonight" + (ex && ex.status ? " · last " + ex.status : ""), chips: [v.executor ? v.executor.stack_pct + "% of stack" : "", "one-tap FOMO"] }; }
    if (n === "risk") return { big: (c.risk ? c.risk.open : 0) + " open", sub: c.risk && c.risk.lastExit ? "last exit: " + c.risk.lastExit : "guarding exits", chips: ["stop -" + (c.risk ? c.risk.stopPct : "?") + "%", "trail " + (c.risk ? c.risk.trailPct : "?") + "%"] };
    return { big: "", sub: "", chips: [] };
  }
  function renderFlow() {
    var st = S.state; if (!st || !$("flowNodes")) return;
    $("flowMode").innerHTML = '<span class="badge ' + (st.mode === "LIVE" ? "live" : "paper") + '">' + esc(st.mode) + "</span> stack " + money(st.start);
    $("flowNodes").innerHTML = AG.map(function (n, i) {
      var a = st.agents[n] || {}, m = nodeMetrics(n);
      var status = a.paused ? "paused" : (a.state || "offline");
      var cls = a.paused ? "paused" : (a.state ? "on" : "off");
      var off = offsets[n] || { x: 0, y: 0 };
      return '<div class="fnode ' + cls + (selected === n ? " sel" : "") + '" data-node="' + n + '" style="--dx:' + off.x + "px;--dy:" + off.y + 'px">' +
        '<div class="fnode-port in"></div><div class="fnode-port out"></div>' +
        '<div class="fnode-h"><span class="fnode-ic">' + (i + 1) + '</span><span class="fnode-t">' + AGENT_T[n] + '</span><span class="fnode-led ' + cls + '"></span></div>' +
        '<div class="fnode-status">' + esc(status) + (a.detail ? " · " + esc(a.detail) : "") + "</div>" +
        '<div class="fnode-big">' + esc(m.big) + '</div><div class="fnode-sub">' + esc(m.sub) + "</div>" +
        '<div class="fnode-chips">' + m.chips.filter(Boolean).map(function (x) { return "<span>" + esc(x) + "</span>"; }).join("") + "</div></div>";
    }).join("");
    requestAnimationFrame(drawEdges);
    if (selected) renderInspector(selected);
  }
  function drawEdges() {
    var svg = $("flowEdges"), canvas = $("flowCanvas"); if (!svg || !canvas) return;
    var cr = canvas.getBoundingClientRect();
    svg.setAttribute("width", canvas.scrollWidth); svg.setAttribute("height", canvas.scrollHeight);
    svg.setAttribute("viewBox", "0 0 " + canvas.scrollWidth + " " + canvas.scrollHeight);
    var nodes = AG.map(function (n) { return canvas.querySelector('[data-node="' + n + '"]'); });
    var horiz = window.matchMedia("(min-width: 900px)").matches;
    var d = '<defs><linearGradient id="edgeGrad" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#8b7cff"/><stop offset="1" stop-color="#2ee6a6"/></linearGradient><filter id="edgeGlow"><feGaussianBlur stdDeviation="3" result="b"/><feMerge><feMergeNode in="b"/><feMergeNode in="SourceGraphic"/></feMerge></filter></defs>';
    for (var i = 0; i < nodes.length - 1; i++) {
      if (!nodes[i] || !nodes[i + 1]) continue;
      var a = nodes[i].getBoundingClientRect(), b = nodes[i + 1].getBoundingClientRect();
      var x1, y1, x2, y2, path;
      if (horiz) {
        x1 = a.right - cr.left + canvas.scrollLeft; y1 = a.top + a.height / 2 - cr.top + canvas.scrollTop;
        x2 = b.left - cr.left + canvas.scrollLeft; y2 = b.top + b.height / 2 - cr.top + canvas.scrollTop;
        var mx = (x1 + x2) / 2; path = "M" + x1 + " " + y1 + " C" + mx + " " + y1 + " " + mx + " " + y2 + " " + x2 + " " + y2;
      } else {
        x1 = a.left + a.width / 2 - cr.left + canvas.scrollLeft; y1 = a.bottom - cr.top + canvas.scrollTop;
        x2 = b.left + b.width / 2 - cr.left + canvas.scrollLeft; y2 = b.top - cr.top + canvas.scrollTop;
        var my = (y1 + y2) / 2; path = "M" + x1 + " " + y1 + " C" + x1 + " " + my + " " + x2 + " " + my + " " + x2 + " " + y2;
      }
      d += '<path class="edge-glow" d="' + path + '"/><path class="edge" d="' + path + '"/><circle class="edge-dot" r="4"><animateMotion dur="2.2s" repeatCount="indefinite" path="' + path + '"/></circle>';
    }
    svg.innerHTML = d;
  }
  window.addEventListener("resize", function () { if (S.view === "flow") drawEdges(); });

  var flowNodes = $("flowNodes");
  var nd = null;
  flowNodes.addEventListener("pointerdown", function (e) {
    var el = e.target.closest(".fnode"); if (!el) return;
    nd = { el: el, n: el.dataset.node, x: e.clientX, y: e.clientY, moved: false, base: offsets[el.dataset.node] || { x: 0, y: 0 } };
  });
  flowNodes.addEventListener("pointermove", function (e) {
    if (!nd || !window.matchMedia("(min-width: 900px)").matches) return;
    var dx = e.clientX - nd.x, dy = e.clientY - nd.y;
    if (Math.abs(dx) + Math.abs(dy) > 6) nd.moved = true;
    if (nd.moved) { offsets[nd.n] = { x: nd.base.x + dx, y: nd.base.y + dy }; nd.el.style.setProperty("--dx", offsets[nd.n].x + "px"); nd.el.style.setProperty("--dy", offsets[nd.n].y + "px"); drawEdges(); }
  });
  function endNode() { if (!nd) return; var n = nd.n, moved = nd.moved; nd = null; if (!moved) { selected = n; renderFlow(); renderInspector(n); } }
  flowNodes.addEventListener("pointerup", endNode);
  flowNodes.addEventListener("pointercancel", function () { nd = null; });

  var NODE_KEYS = {
    scanner: ["min_liquidity_usd", "max_top10_pct", "max_h1_change_pct", "poll_s", "min_pool_age_min", "max_wait_min", "runner_h24_pct"],
    auditor: ["enabled", "max_dev_pct", "max_top10_pct", "min_lp_locked_pct", "min_pool_age_min", "max_bundled", "max_delegated_accounts", "retries"],
    analyst: ["mode", "min_score", "min_alive_6h", "min_organic", "max_chase", "alive_volume_h1", "organic_buys_h1", "bundled_penalty", "flush_drop_m5_pct", "chase_h1_pct", "timeout_s"],
    executor: ["stack_pct", "min_ticket_usd", "below_min", "max_pool_pct", "recheck_liq_drop_pct", "recheck_price_up_pct", "confirm_window_min"],
    risk: ["stop_pct", "trail_start_pct", "trail_pct", "timeout_h", "timeout_min_gain_pct", "poll_s", "confirm_window_min"]
  };
  var NODE_CMDS = {
    scanner: ["pause scanner", "resume scanner", "status"],
    auditor: ["pause auditor", "resume auditor", "status"],
    analyst: ["pause analyst", "resume analyst", "status"],
    executor: ["stack 100", "pause executor", "resume executor"],
    risk: ["set stop to -8%", "pause risk", "resume risk"]
  };
  var RULES = {
    scanner: "Watches new Solana pools (PumpPortal migrations, DexScreener, GeckoTerminal trending) and passes coins with enough liquidity; skips $0 liquidity.",
    auditor: "Runs the 8-layer safety audit (dev, top 10 holders, LP lock, bundled wallets, delegated accounts...). 8/8 goes to Analyst.",
    analyst: "Scores the coin with rules (alive, organic buyers, chase risk). Needs the minimum score to reach Executor.",
    executor: "Sizes the ticket from the stack and sends a one-tap FOMO alert. Never places an order itself.",
    risk: "Guards open positions with the stop-loss, trailing stop and timeout, and alerts the exit on FOMO."
  };
  function renderInspector(n) {
    var box = $("flowInspector"); if (!box) return;
    var st = S.state || {}, a = (st.agents || {})[n] || {}, v = vals()[n] || {}, spec = (S.settings && S.settings.spec && S.settings.spec[n]) || {};
    var planB = UI.isPlanB();
    var rows = (NODE_KEYS[n] || []).map(function (k) {
      if (!(k in v)) return "";
      var sp = spec[k] || {}, val = v[k], ctl;
      if (planB) ctl = '<span class="iv">' + esc(String(val)) + "</span>";
      else if (sp.kind === "bool") ctl = '<input type="checkbox" data-sec="' + n + '" data-key="' + k + '"' + (val ? " checked" : "") + ">";
      else if (sp.kind === "enum") ctl = '<select data-sec="' + n + '" data-key="' + k + '">' + (sp.choices || []).map(function (c) { return "<option" + (c === val ? " selected" : "") + ">" + esc(c) + "</option>"; }).join("") + "</select>";
      else ctl = '<input type="number" step="any" data-sec="' + n + '" data-key="' + k + '" value="' + esc(String(val)) + '">';
      return '<div class="irow"><span>' + esc(k.replace(/_/g, " ")) + "</span>" + ctl + "</div>";
    }).join("");
    if (n === "executor") rows = '<div class="irow"><span>mode</span><span class="iv">' + esc(st.mode) + '</span></div><div class="irow"><span>stack</span><span class="iv">' + money(st.start) + '</span></div><div class="irow"><span>ticket size</span><span class="iv">' + money(ticketSize()) + "</span></div>" + rows;
    box.innerHTML = '<div class="insp-h"><div><div class="label">Node</div><div class="insp-t">' + AGENT_T[n] + ' <span class="fnode-led ' + (a.paused ? "paused" : "on") + '"></span></div></div><button class="icon-btn" id="inspClose" aria-label="Close">×</button></div>' +
      '<div class="insp-status">Status: ' + esc(a.paused ? "paused" : (a.state || "offline")) + (a.detail ? " · " + esc(a.detail) : "") + "</div>" +
      '<p class="insp-rule">' + esc(RULES[n]) + "</p>" +
      '<div class="insp-rows">' + rows + "</div>" +
      (planB ? "" : '<div class="insp-ctl"><button class="pill" data-agent-act="' + (a.paused ? "resume" : "pause") + '" data-agent="' + n + '">' + (a.paused ? "Resume" : "Pause") + " " + AGENT_T[n] + "</button></div>") +
      '<div class="label" style="margin-top:12px">Telegram commands · @Dejain_fomo_desk_bot</div><div class="insp-cmds">' +
      NODE_CMDS[n].map(function (c) { return '<button class="cmd-chip" data-cmd="' + esc(c) + '">' + esc(c) + ' <span>copy</span></button>'; }).join("") + "</div>" +
      (planB ? '<div class="hint" style="padding:8px 0 0">This page is read-only. Send a command above to the Telegram bot to change it.</div>' : '<div class="hint" style="padding:8px 0 0">Edits here save straight to the desk.</div>');
    box.classList.remove("hidden");
    $("inspClose").addEventListener("click", function () { selected = null; box.classList.add("hidden"); renderFlow(); });
  }
  $("flowInspector") && $("flowInspector").addEventListener("change", function (e) {
    var el = e.target; if (!el.dataset || !el.dataset.key || UI.isPlanB()) return;
    var value = el.type === "checkbox" ? el.checked : (el.tagName === "SELECT" ? el.value : Number(el.value));
    api("/api/settings", { body: { section: el.dataset.sec, key: el.dataset.key, value: value } }).then(function () {
      UI.toast("Saved " + el.dataset.key.replace(/_/g, " "));
      return api("/api/settings").then(function (s) { S.settings = s; });
    }).then(function () { loadStateSafe(); }).catch(function (er) { UI.toast(er.message); });
  });
  $("flowInspector") && $("flowInspector").addEventListener("click", function (e) {
    var c = e.target.closest("[data-cmd]");
    if (c) {
      var t = c.dataset.cmd;
      if (navigator.clipboard && navigator.clipboard.writeText) navigator.clipboard.writeText(t).then(function () { UI.toast("Copied: " + t); }, function () { UI.toast(t); });
      else UI.toast(t);
      return;
    }
    var b = e.target.closest("[data-agent-act]");
    if (b && !UI.isPlanB()) api("/api/agents/" + b.dataset.agent + "/" + b.dataset.agentAct, { body: {} }).then(function () { return loadStateSafe(); }).catch(function (er) { UI.toast(er.message); });
  });
  function loadStateSafe() { return UI.loadState().then(function () { tick(); }); }

  // ======================= refresh hooks =======================
  function tick() {
    renderPositions();
    addQuickButtons($("homeActivity")); addQuickButtons($("activityList"));
    if (S.view === "flow") { if (!S.settings) api("/api/settings").then(function (s) { S.settings = s; renderFlow(); }).catch(function () {}); renderFlow(); }
    if (!$("qtDrawer").classList.contains("hidden") && T.mint) coinInfoRefresh();
  }
  function coinInfoRefresh() {
    var mint = T.mint;
    api("/api/coin/" + encodeURIComponent(mint)).then(function (d) {
      if (T.mint !== mint) return;
      var c = d.coin || {}, p = d.position;
      T.info = { mint: mint, link: d.link, name: c.name, symbol: c.symbol, price: (p && p.status === "open" && p.last_price) || c.last_price, liq: c.last_liq, holders: d.holders, score: d.verdict ? d.verdict.score : null, position: p, full: true };
      linkCache[mint] = T.info; paintDrawerCoin();
    }).catch(function () {});
  }
  var lastTick = 0;
  setInterval(function () {
    var u = S.state && S.state.updatedAt;
    if (u !== lastTick) { lastTick = u; tick(); }
    addQuickButtons($("homeActivity")); addQuickButtons($("activityList")); addQuickButtons($("agentsList"));
    if (S.view === "flow" && S.state && !document.querySelector("#flowNodes .fnode")) tick();
  }, 1500);
  document.querySelectorAll("#tabs button, #openFlowHome").forEach(function (b) { b.addEventListener("click", function () { setTimeout(tick, 50); }); });
  var _go = UI.go; UI.go = function (v) { var r = _go.apply(this, arguments); setTimeout(tick, 30); return r; };
  api("/api/settings").then(function (s) { S.settings = s; tick(); }).catch(function () {});
  refreshRecent();
  setInterval(refreshRecent, 30000);
  UI.openTrade = openTrade; UI.renderFlow = renderFlow;
})();
