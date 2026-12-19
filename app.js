/* Desk app: plain JS, no framework, no build step. Supports Plan A (#t=APP_TOKEN + SSE) and Plan B (#d=DATA_PATH + 15s polling). FOMO links only ever come from the server (links.py). */
(function () {
  "use strict";
  var TOKEN_KEY = "desk_token";
  var DATA_KEY = "desk_data_path";

  // 1) Extract #t= (Plan A) or #d= (Plan B) into memory (+ localStorage when available), then strip hash immediately.
  //    In-memory copies are kept as a fallback: on iOS Private Browsing / strict webviews localStorage may throw.
  var hashData = null, hashToken = null;
  function safeDecode(v) { try { return decodeURIComponent(v); } catch (e) { return v; } }
  (function () {
    var h = location.hash || "";
    var md = /[#&]d=([^&]+)/.exec(h);
    var mt = /[#&]t=([^&]+)/.exec(h);
    if (md) {
      hashData = safeDecode(md[1]).trim() || null;
      try { localStorage.setItem(DATA_KEY, hashData); localStorage.removeItem(TOKEN_KEY); } catch (e) {}
      try { history.replaceState(null, "", location.pathname + location.search); } catch (e) {}
    } else if (mt) {
      hashToken = safeDecode(mt[1]).trim() || null;
      try { localStorage.setItem(TOKEN_KEY, hashToken); localStorage.removeItem(DATA_KEY); } catch (e) {}
      try { history.replaceState(null, "", location.pathname + location.search); } catch (e) {}
    }
  })();

  var token = null, dataPath = null;
  try { token = localStorage.getItem(TOKEN_KEY); dataPath = localStorage.getItem(DATA_KEY); } catch (e) {}
  if (hashData) { dataPath = hashData; token = null; }
  else if (hashToken) { token = hashToken; dataPath = null; }
  var isPlanB = !!dataPath;

  var $ = function (id) { return document.getElementById(id); };
  var reduced = window.matchMedia && window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  var S = { state: null, settings: null, account: null, range: "LIVE", view: "home", audit: {}, activityNext: null, lastGoodAt: null, retryIn: 0, retryTimer: null };

  function esc(s) { return String(s == null ? "" : s).replace(/[&<>"']/g, function (c) { return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]; }); }
  function money(v, signed) { if (v == null || isNaN(v)) return "$0.00"; var s = Math.abs(v).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 }); return (v < 0 ? "-" : (signed ? "+" : "")) + "$" + s; }
  function compactUsd(v) { if (v == null || isNaN(v)) return "—"; if (v >= 1e6) return "$" + (v / 1e6).toFixed(2) + "M"; if (v >= 1e3) return "$" + (v / 1e3).toFixed(1) + "K"; return money(v); }
  function pct(v) { return (v >= 0 ? "+" : "") + Number(v || 0).toFixed(2) + "%"; }
  function shortMint(m) { return m ? m.slice(0, 4) + "..." + m.slice(-3) : ""; }
  function timeAgo(ts) { var d = Date.now() / 1000 - ts; if (d < 60) return "now"; if (d < 3600) return Math.floor(d / 60) + "m"; if (d < 86400) return Math.floor(d / 3600) + "h"; return Math.floor(d / 86400) + "d"; }
  function fmtClock(d) { return d.toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit", second: "2-digit" }); }
  function toast(msg) { var t = $("toast"); t.textContent = msg; t.classList.remove("hidden"); clearTimeout(toast._t); toast._t = setTimeout(function () { t.classList.add("hidden"); }, 2600); }

  // ---------- Offline error banner (keeps last good numbers on screen) ----------
  function showOffline(seconds) {
    S.retryIn = seconds || 15;
    var el = $("errBanner");
    function paint() {
      var last = S.lastGoodAt ? fmtClock(S.lastGoodAt) : "never";
      el.textContent = "Desk offline · retrying in " + S.retryIn + "s · last update " + last;
      el.classList.remove("hidden");
    }
    paint();
    clearInterval(S.retryTimer);
    S.retryTimer = setInterval(function () {
      S.retryIn -= 1;
      if (S.retryIn <= 0) {
        clearInterval(S.retryTimer); S.retryTimer = null;
        loadState();
      } else { paint(); }
    }, 1000);
  }
  function clearOffline() {
    S.lastGoodAt = new Date();
    clearInterval(S.retryTimer); S.retryTimer = null;
    $("errBanner").classList.add("hidden");
  }

  // ---------- API / Plan B static fetch ----------
  function staticUrl(path) {
    var base = "./d/" + encodeURIComponent(dataPath) + "/";
    if (path === "/api/state") return base + "state.json";
    if (path.indexOf("/api/chart") === 0) {
      var rm = /range=([A-Z0-9]+)/i.exec(path);
      return base + "chart_" + (rm ? rm[1].toUpperCase() : "LIVE") + ".json";
    }
    if (path.indexOf("/api/activity") === 0) return base + "activity.json";
    if (path === "/api/account") return base + "account.json";
    if (path === "/api/settings") return base + "settings.json";
    var am = /^\/api\/agents\/([^/]+)\/decisions$/.exec(path);
    if (am) return base + "agents/" + encodeURIComponent(am[1]) + ".json";
    var cm = /^\/api\/coin\/([^?]+)/.exec(path);
    if (cm) return base + "coin/" + cm[1] + ".json";
    var um = /^\/api\/audit\/([^?]+)/.exec(path);
    if (um) return base + "audit/" + um[1] + ".json";
    return null;
  }

  function api(path, opts) {
    opts = opts || {};
    if (isPlanB) {
      if (opts.body !== undefined || (opts.method && opts.method !== "GET")) {
        return Promise.reject(new Error("Read-only on Plan B. Use desk commands."));
      }
      var u = staticUrl(path);
      if (!u) return Promise.reject(new Error("Unavailable on Plan B"));
      return fetch(u + "?_=" + Date.now(), { cache: "no-store" }).then(function (r) {
        if (!r.ok) throw new Error("HTTP " + r.status);
        return r.json();
      });
    }
    var headers = { "Authorization": "Bearer " + token };
    if (opts.body !== undefined) headers["Content-Type"] = "application/json";
    return fetch(path.replace(/^\//, "./"), { method: opts.method || (opts.body !== undefined ? "POST" : "GET"), headers: headers, body: opts.body !== undefined ? JSON.stringify(opts.body) : undefined })
      .then(function (r) {
        if (r.status === 401) { showGate(); throw new Error("unauthorized"); }
        return r.json().then(function (j) { if (!r.ok) { var e = new Error((j && (j.error || j.detail)) || ("HTTP " + r.status)); e.body = j; throw e; } return j; });
      });
  }
  function showGate() { $("gate").classList.remove("hidden"); }

  // ---------- odometer: digits roll 600ms with 30ms stagger ----------
  function odometer(el, text) {
    if (reduced || el.dataset.v === undefined) { el.textContent = text; el.dataset.v = text; if (!reduced) build(); return; }
    if (el.dataset.v === text) return;
    if (el.children.length !== text.length) build();
    el.dataset.v = text;
    var i = 0;
    Array.prototype.forEach.call(el.children, function (node, idx) {
      var ch = text[idx];
      if (/\d/.test(ch) && node.classList.contains("d")) {
        var col = node.firstChild;
        col.style.transitionDelay = (i++ * 30) + "ms";
        col.style.transform = "translateY(" + (-52 * parseInt(ch, 10)) + "px)";
      } else { node.textContent = ch; }
    });
    function build() {
      el.innerHTML = "";
      text.split("").forEach(function (ch) {
        if (/\d/.test(ch)) {
          var d = document.createElement("span"); d.className = "d";
          var col = document.createElement("span"); col.className = "col";
          for (var k = 0; k < 10; k++) { var s = document.createElement("span"); s.textContent = k; col.appendChild(s); }
          col.style.transform = "translateY(" + (-52 * parseInt(ch, 10)) + "px)";
          d.appendChild(col); el.appendChild(d);
        } else { var s2 = document.createElement("span"); s2.className = "s"; s2.textContent = ch; el.appendChild(s2); }
      });
      el.dataset.v = text;
    }
  }

  // ---------- views ----------
  var TITLES = { home: "Home", flow: "Flow", agents: "Agents", activity: "Activity", account: "Account" };
  function go(v) {
    S.view = v;
    document.querySelectorAll(".view").forEach(function (s) { s.classList.toggle("active", s.id === "view-" + v); });
    document.querySelectorAll("#tabs button").forEach(function (b) { b.classList.toggle("on", b.dataset.v === v); });
    $("viewTitle").textContent = TITLES[v];
    window.scrollTo(0, 0);
    if (v === "agents") renderAgents();
    if (v === "activity") loadActivity(false);
    if (v === "account") renderAccount();
    if (v === "home") { loadChart(); }
  }
  document.querySelectorAll("#tabs button").forEach(function (b) { b.addEventListener("click", function () { go(b.dataset.v); }); });
  $("bell").addEventListener("click", function () { go("activity"); });

  // ---------- state / home ----------
  function loadState() {
    return api("/api/state").then(function (st) {
      S.state = st;
      clearOffline();
      var badge = $("modeBadge"); badge.textContent = st.mode; badge.className = "badge " + (st.mode === "LIVE" ? "live" : "paper");
      odometer($("balance"), money(st.equity));
      var p = $("pnl"); p.textContent = money(st.pnl, true) + " (" + pct(st.pnlPct) + ") since start";
      p.className = "pnl " + (st.pnl >= 0 ? "up" : "down");
      $("unreadDot").classList.toggle("hidden", !st.unread);
      var w = $("ticketWarn"); w.textContent = st.ticketWarning || ""; w.classList.toggle("hidden", !st.ticketWarning);
      renderCarousel();
    }).catch(function (e) {
      if (e.message === "unauthorized") return;
      showOffline(15);
      if (!S.state) $("homeActivity").innerHTML = '<div class="error">Could not reach the desk. Retrying...</div>';
    });
  }

  function stateLabel(a) { if (!a) return '<span class="state">offline</span>'; if (a.paused) return '<span class="state paused">paused</span>'; return '<span class="state on">' + esc(a.state) + "</span>"; }

  function discs(layers, cls) {
    var out = "";
    for (var n = 1; n <= 8; n++) {
      var l = (layers || {})[n] || {}, c = l.status === "running" ? "run" : (l.pass === true ? "ok" : (l.pass === false ? "bad" : (l.status === "skipped" ? "skip" : "")));
      out += '<div class="' + cls + " " + c + '" title="' + esc(l.name || "") + '">' + (l.pass === true ? "✓" : (l.pass === false ? "✕" : n)) + "</div>";
    }
    return out;
  }

  function renderCarousel() {
    var st = S.state; if (!st) return;
    var c = st.cards, a = st.agents;
    var lastAudit = S.audit.mint ? S.audit : null;
    if (!lastAudit && c.auditor.last) { lastAudit = { mint: c.auditor.last.mint, layers: {} }; c.auditor.last.layers.forEach(function (l) { lastAudit.layers[l.n] = { name: l.name, pass: l.pass, status: l.pass == null ? "skipped" : "done" }; }); lastAudit.done = c.auditor.last; }
    var auditLine = !lastAudit ? "No coin taken apart yet" : (lastAudit.done ? (lastAudit.done.passed ? "8/8 → Analyst" : esc(lastAudit.done.reason)) : "taking apart...");
    var sc = c.analyst.last ? c.analyst.last.score : null;
    var ex = c.executor.last;
    var scanSub = c.scanner.pools === 0 ? "Listening for graduations" : (c.scanner.room + " in room · " + c.scanner.passed + " passed · " + c.scanner.killed + " killed");
    var html = "";
    html += card("scanner", "Scanner", '<div class="big">' + c.scanner.pools + ' pools</div><div class="sub">' + scanSub + "</div>");
    html += card("auditor", "Auditor", '<div class="big">' + c.auditor.taken + ' taken apart</div><div class="sub">' + auditLine + (c.auditor.taken ? " · " + c.auditor.rejected + " rejected" : "") + '</div><div class="strips">' + discs(lastAudit && lastAudit.layers, "disc") + "</div>");
    html += card("analyst", "Analyst" + (c.analyst.mode === "rules" ? " (rules)" : ""), '<div style="display:flex;gap:12px;align-items:center"><canvas id="ringCanvas" style="width:120px"></canvas><div><div class="sub">Scoring</div><div class="sub">' + (c.analyst.last ? (c.analyst.last.passed ? "→ Executor" : esc((c.analyst.last.failed || [])[0] || "")) : "no coin yet") + "</div></div></div>");
    html += card("executor", "Executor", '<div class="big">' + c.executor.trades + ' trades</div><div class="sub">' + (ex && ex.sizeUsd ? money(ex.sizeUsd) + " · " + ex.stackPct + "% of stack" : "no signal yet") + '</div><div class="bar"><i id="execBar" style="width:' + (ex && ex.status === "bought" ? 100 : 0) + '%"></i></div><div class="sub" id="execLabel">' + (ex ? (ex.status === "bought" ? "✓ Filled" : esc(ex.status + (ex.reason ? " · " + ex.reason : ""))) : "") + "</div>");
    html += card("risk", "Risk", '<div class="big">' + (c.risk.open ? "Guarding" : (c.risk.lastExit || "Idle")) + '</div><div class="sub">' + c.risk.open + ' open</div><div class="pills"><span class="pill red">stop -' + c.risk.stopPct + '%</span><span class="pill green">trail ' + c.risk.trailPct + "%</span></div>");
    $("carousel").innerHTML = html;
    var rc = $("ringCanvas"); if (rc) DeskChart.ring(rc, sc || 0, (S.settings && S.settings.values.analyst.min_score) || 70);
    function card(key, title, body) { return '<div class="card" data-agent="' + key + '"><h3>' + title + stateLabel(a[key]) + "</h3>" + body + "</div>"; }
  }
  $("carousel").addEventListener("click", function (e) {
    var c = e.target.closest(".card"); if (!c) return;
    if (c.dataset.agent === "auditor") {
      var last = S.state && S.state.cards.auditor.last;
      openAudit(last ? last.mint : null);
      return;
    }
    go("agents");
  });

  function loadChart() {
    return api("/api/chart?range=" + S.range).then(function (d) {
      var ok = DeskChart.line($("homeChart"), d.points, d.start, d.marks);
      $("chartEmpty").textContent = "Waiting for the first trade";
      $("chartEmpty").classList.toggle("hidden", ok);
    }).catch(function () {
      if (!S.state) { $("chartEmpty").classList.remove("hidden"); $("chartEmpty").textContent = "Chart unavailable."; }
    });
  }
  document.querySelectorAll("#ranges button").forEach(function (b) {
    b.addEventListener("click", function () { S.range = b.dataset.r; document.querySelectorAll("#ranges button").forEach(function (x) { x.classList.toggle("on", x === b); }); loadChart(); });
  });

  // ---------- activity ----------
  function itemHtml(r) {
    var ic = r.kind === "buy" ? "B" : r.kind === "sell" ? "S" : r.kind === "stop" ? "!" : r.kind === "reject" ? "✕" : "·";
    var colorCls = r.color === "green" ? "green" : r.color === "red" ? "red" : "grey";
    var rv = r.right_value || "";
    var rvCls = /^\+/.test(rv) ? "green-t" : /^-/.test(rv) ? "red-t" : "";
    return '<div class="item' + (r.kind === "reject" || r.kind === "skip" ? " killed" : "") + '" data-mint="' + esc(r.mint || "") + '" data-agent="' + esc(r.agent) + '">' +
      '<div class="ic ' + colorCls + '">' + ic + '</div><div class="mid"><div class="t">' + esc(r.title) + '</div><div class="s">' + esc(r.detail) + " · " + timeAgo(r.ts) + "</div></div>" +
      '<div class="right"><span class="' + rvCls + '">' + esc(rv) + "</span><small>" + esc(r.right_sub || "") + "</small></div></div>";
  }
  function loadActivity(more) {
    var list = $("activityList");
    if (!more) list.innerHTML = '<div class="skeleton"></div><div class="skeleton"></div><div class="skeleton"></div>';
    var q = "/api/activity" + (more && S.activityNext ? "?before=" + S.activityNext : "");
    return api(q).then(function (d) {
      var html = d.items.map(itemHtml).join("");
      if (!more) list.innerHTML = html || '<div class="empty">Nothing yet tonight</div>';
      else list.insertAdjacentHTML("beforeend", html);
      S.activityNext = isPlanB ? null : d.next; $("moreActivity").classList.toggle("hidden", !S.activityNext);
      $("unreadDot").classList.add("hidden");
    }).catch(function (e) { list.innerHTML = '<div class="error">' + esc(e.message) + "</div>"; });
  }
  function loadHomeActivity() {
    return api("/api/activity?limit=5").then(function (d) {
      var items = (d.items || []).slice(0, 5);
      $("homeActivity").innerHTML = items.map(itemHtml).join("") || '<div class="empty">Nothing yet tonight</div>';
    }).catch(function () {});
  }
  $("moreActivity").addEventListener("click", function () { loadActivity(true); });
  function onItemTap(e) {
    var it = e.target.closest(".item"); if (!it || !it.dataset.mint) return;
    if (it.dataset.agent === "auditor") openAudit(it.dataset.mint); else openCoin(it.dataset.mint);
  }
  $("activityList").addEventListener("click", onItemTap);
  $("homeActivity").addEventListener("click", onItemTap);

  // ---------- sheets: Coin & Auditor ----------
  function openSheet(title, html) { $("sheetTitle").textContent = title; $("sheetBody").innerHTML = html; $("sheet").classList.remove("hidden"); $("sheet").scrollTop = 0; }
  $("sheetBack").addEventListener("click", function () { $("sheet").classList.add("hidden"); S.openMint = null; });

  function openCoin(mint) {
    S.openMint = mint;
    openSheet("Coin", '<div class="skeleton" style="height:260px"></div>');
    api("/api/coin/" + encodeURIComponent(mint)).then(function (d) {
      var c = d.coin, p = d.position;
      var lastPrice = (p && p.last_price) || c.last_price;
      var html = '<h2 style="margin:12px 0 2px">' + esc(c.name || shortMint(mint)) + ' <span class="sub" style="color:var(--dim);font-size:15px">' + esc(c.symbol || "") + "</span></h2>" +
        '<div class="sub" style="color:var(--dim)">' + esc(shortMint(mint)) + (lastPrice ? " · $" + Number(lastPrice).toPrecision(4) : "") + "</div>" +
        '<div class="chart-wrap" style="margin-top:10px"><canvas id="coinChart" height="260"></canvas><div id="coinEmpty" class="empty hidden">No price samples yet.</div></div>';
      html += '<div class="stat-grid">' +
        '<div class="stat-box"><div class="k">Liquidity</div><div class="v">' + compactUsd(c.last_liq) + '</div></div>' +
        '<div class="stat-box"><div class="k">Holders</div><div class="v">' + (d.holders != null ? Number(d.holders).toLocaleString() : "—") + '</div></div>' +
        '<div class="stat-box"><div class="k">Score</div><div class="v">' + (d.verdict ? d.verdict.score + "/100" : "—") + '</div></div>' +
        '<div class="stat-box"><div class="k">Status</div><div class="v">' + esc(c.status || "—") + '</div></div>' +
        "</div>";
      if (p) {
        var openPnl = (p.status === "open" && p.last_price && p.entry_price) ? p.size_usd * (p.last_price / p.entry_price - 1) : p.pnl_usd;
        var openPct = (p.status === "open" && p.last_price && p.entry_price) ? 100 * (p.last_price / p.entry_price - 1) : p.pct;
        html += '<div class="pos-card"><h3><span>Your position</span><span class="' + (openPnl >= 0 ? "green-t" : "red-t") + '">' + (openPnl != null ? money(openPnl, true) + " (" + Number(openPct || 0).toFixed(1) + "%)" : esc(p.status)) + '</span></h3>' +
          '<div class="kv"><span>Size</span><span>' + money(p.size_usd) + "</span></div>" +
          '<div class="kv"><span>Entry</span><span>$' + Number(p.entry_price).toPrecision(4) + "</span></div>" +
          '<div class="kv"><span>Peak</span><span>$' + Number(p.peak || p.entry_price).toPrecision(4) + "</span></div>" +
          '<div class="kv"><span>Risk exit</span><span class="orange-t">' + (p.trail_active ? "Trailing -" + p.trail_pct + "%" : "Stop -" + p.stop_pct + "%") + (d.exitLine ? " ($" + Number(d.exitLine).toPrecision(4) + ")" : "") + "</span></div>" +
          "</div>";
      }
      html += '<h3 style="margin-top:16px;font-size:15px">Desk decision</h3><div class="pos-card">' + d.why.map(function (w) { return '<div class="kv"><span>' + esc(w) + "</span></div>"; }).join("") + "</div>";
      if (d.audit) html += '<button class="pill" id="toAudit" style="margin-top:6px">Auditor 8-layer detail</button>';
      var isOpen = p && p.status !== "closed";
      html += '<a class="btn-big' + (isOpen ? " sell" : "") + '" href="' + esc(d.link) + '" target="_blank" rel="noopener">' + (isOpen ? "Sell on FOMO" : "Open on FOMO") + "</a>";
      $("sheetBody").innerHTML = html;
      var ok = DeskChart.candles($("coinChart"), d.candles, d.exitLine, p ? p.entry_price : null);
      $("coinEmpty").classList.toggle("hidden", ok);
      var ta = $("toAudit"); if (ta) ta.addEventListener("click", function () { openAudit(mint); });
    }).catch(function (e) { $("sheetBody").innerHTML = '<div class="error">' + esc(e.message) + "</div>"; });
  }

  function openAudit(mint) {
    S.openMint = mint;
    if (!mint) {
      openSheet("Auditor", '<div class="discs8">' + discs({}, "disc8") + '</div><div class="empty">No coin taken apart yet</div>');
      return;
    }
    openSheet("Auditor", '<div class="skeleton" style="height:200px"></div>');
    api("/api/audit/" + encodeURIComponent(mint)).then(function (a) { renderAudit(a); })
      .catch(function (e) { $("sheetBody").innerHTML = '<div class="error">' + esc(e.message) + "</div>"; });
  }
  function renderAudit(a) {
    var layers = {};
    (a.layers || []).forEach(function (l) {
      layers[l.n] = { name: l.name, pass: l.pass, status: l.status || (l.pass == null ? "skipped" : "done") };
    });
    var title = (a.name ? esc(a.name) + (a.symbol ? ' <span style="color:var(--dim);font-size:15px">' + esc(a.symbol) + "</span>" : "") : esc(shortMint(a.mint)));
    var html = '<h2 style="margin:12px 0 4px">' + title + "</h2>" +
      '<div class="sub" style="color:var(--dim)">' + (a.passed ? "8/8 → Analyst" : (a.reason ? "Rejected · " + esc(a.reason) : "Taking apart...")) + (a.holders != null ? " · " + Number(a.holders).toLocaleString() + " holders" : "") + "</div>" +
      '<div class="discs8" id="discs8">' + discs(layers, "disc8") + "</div>" +
      '<div class="pos-card">' + (a.layers || []).map(function (l) {
        var cls = l.status === "running" ? "orange-t" : (l.pass === true ? "green-t" : (l.pass === false ? "red-t" : ""));
        return '<div class="kv"><span>' + l.n + " · " + esc(l.name) + '</span><span class="' + cls + '">' + esc(l.value) + "</span></div>";
      }).join("") + "</div>";
    if (a.link) html += '<a class="btn-big" href="' + esc(a.link) + '" target="_blank" rel="noopener">Open on FOMO</a>';
    $("sheetBody").innerHTML = html;
  }

  // ---------- agents tab ----------
  var AG = ["scanner", "auditor", "analyst", "executor", "risk"];
  function decisionRow(name, r) {
    var j = r.json || {};
    if (name === "scanner") return { t: (j.name || shortMint(r.mint)), s: r.verdict === "pass" ? "liq " + compactUsd(j.liquidityUsd) + " · → auditor" : r.reason, k: r.verdict !== "pass" };
    if (name === "auditor") return { t: (j.name || shortMint(r.mint)), s: r.passed ? "8/8 → Analyst" : r.reason, k: !r.passed };
    if (name === "analyst") return { t: shortMint(r.mint) + " · score " + r.score, s: r.passed ? "→ Executor" : (JSON.parse(r.failed || "[]")[0] || ""), k: !r.passed };
    if (name === "executor") return { t: shortMint(r.mint), s: r.status + (r.size_usd ? " · " + money(r.size_usd) : "") + (r.reason ? " · " + r.reason : ""), k: r.status === "skipped" };
    return { t: r.name, s: (r.exit_reason || "") + " · " + money(r.pnl_usd || 0, true), k: false };
  }
  function renderAgents() {
    $("agentsPlanBNote").classList.toggle("hidden", !isPlanB);
    var box = $("agentsList"); var st = S.state;
    var ro = isPlanB ? " disabled" : "";
    box.innerHTML = AG.map(function (n, idx) {
      var a = st && st.agents[n];
      var sub = (a && a.detail) ? '<div class="sub-line">' + esc(a.detail) + "</div>" : "";
      return '<div class="agent-block" data-a="' + n + '"><div class="head"><h3>' + (idx + 1) + " · " + n.charAt(0).toUpperCase() + n.slice(1) + " " + stateLabel(a) + '</h3><button class="pill" data-act="' + (a && a.paused ? "resume" : "pause") + '"' + ro + ">" + (a && a.paused ? "Resume" : "Pause") + "</button></div>" + sub + '<div class="list" id="dec-' + n + '"><div class="skeleton"></div></div></div>';
    }).join("");
    AG.forEach(function (n) {
      api("/api/agents/" + n + "/decisions").then(function (d) {
        $("dec-" + n).innerHTML = d.items.slice(0, 5).map(function (r) { var x = decisionRow(n, r); return '<div class="item' + (x.k ? " killed" : "") + '" data-mint="' + esc(r.mint) + '" data-agent="' + n + '"><div class="mid"><div class="t">' + esc(x.t) + '</div><div class="s">' + esc(x.s) + "</div></div></div>"; }).join("") || '<div class="empty">No decisions yet.</div>';
      }).catch(function (e) { $("dec-" + n).innerHTML = '<div class="error">' + esc(e.message) + "</div>"; });
    });
  }
  $("agentsList").addEventListener("click", function (e) {
    var b = e.target.closest("button[data-act]");
    if (b) {
      if (isPlanB) return toast("Read-only on Plan B · use desk commands");
      var n = b.closest(".agent-block").dataset.a;
      api("/api/agents/" + n + "/" + b.dataset.act, { body: {} }).then(function () { return loadState(); }).then(renderAgents).catch(function (er) { toast(er.message); });
      return;
    }
    onItemTap(e);
  });

  // ---------- account ----------
  var LABELS = { min_liquidity_usd: "Min liquidity $", max_top10_pct: "Max top 10 %", max_h1_change_pct: "Max 1h change %", poll_s: "Poll every s", min_pool_age_min: "Min pool age min", max_wait_min: "Max wait min", runner_h24_pct: "Runner 24h %", enabled: "Enabled", max_dev_pct: "Max dev %", min_lp_locked_pct: "Min LP locked %", max_bundled: "Max bundled", max_delegated_accounts: "Max delegated accts", retries: "Retries", mode: "Mode", min_alive_6h: "Min alive_6h", min_organic: "Min organic", max_chase: "Max chase", min_score: "Min score", timeout_s: "Timeout s", alive_volume_h1: "alive: volume 1h $", organic_buys_h1: "organic: buys 1h", bundled_penalty: "Bundled penalty x", bundled_penalty_min: "Penalty from N bundled", flush_drop_m5_pct: "Flush drop 5m %", chase_h1_pct: "Chase 1h %", stack_pct: "Size % of stack", max_pool_pct: "Max % of pool", min_ticket_usd: "Min ticket $", below_min: "Below min", recheck_liq_drop_pct: "Re-check liq drop %", recheck_price_up_pct: "Re-check price up %", confirm_window_min: "Tap window min", stop_pct: "Stop %", trail_start_pct: "Trail starts at +%", trail_pct: "Trail %", timeout_h: "Timeout h", timeout_min_gain_pct: "Timeout min gain %", paper_start_stack: "PAPER start $", live_stack: "LIVE stack $", report_time: "Report time", notifier: "Notifier", rpc_url: "RPC URL", push_rejects: "Push rejects", fees_ref_discount: "Referral fee discount", fomo_handle: "FOMO handle", hosting_mode: "Hosting mode" };
  var SECTION_T = { scanner: "Scanner", auditor: "Auditor", analyst: "Analyst (rules)", executor: "Executor", risk: "Risk", desk: "Desk" };

  function renderAccount() {
    $("accountPlanBNote").classList.toggle("hidden", !isPlanB);
    $("hostingLabel").textContent = isPlanB ? "Plan B · static (15s poll)" : "Plan A · live SSE";
    $("cmdGroup").classList.toggle("hidden", isPlanB);
    Promise.all([api("/api/account"), api("/api/settings")]).then(function (r) {
      var acc = r[0], s = r[1]; S.account = acc; S.settings = s;
      document.querySelectorAll("#modeSeg button").forEach(function (b) { b.classList.toggle("on", b.dataset.m === acc.mode); b.disabled = isPlanB; });
      $("stackInput").value = acc.liveStack;
      $("stackInput").disabled = isPlanB;
      var pl = $("profileLink"); pl.textContent = "@" + acc.handle; pl.href = acc.profileUrl;
      if (isPlanB) {
        $("notifRow").innerHTML = '<span>Notifications</span><span class="sub-val">Unavailable on Plan B</span>';
        $("testPushRow").classList.add("hidden");
        $("notifHint").textContent = "Static hosting has no /api/push endpoint, so Web Push is unavailable on Plan B. Use Telegram or a Discord webhook for phone alerts.";
      } else {
        var standalone = (window.navigator.standalone === true) || (window.matchMedia && window.matchMedia("(display-mode: standalone)").matches);
        $("notifRow").classList.toggle("hidden", !standalone || !("PushManager" in window));
        $("testPushRow").classList.remove("hidden");
        $("notifHint").textContent = !standalone ? "Add to Home Screen (Share → Add to Home Screen) to enable notifications on iPhone." : (acc.pushSubs ? acc.pushSubs + " device(s) subscribed." : "");
      }
      var dis = isPlanB ? " disabled" : "";
      var html = "";
      Object.keys(s.spec).forEach(function (sec) {
        html += '<div class="group"><h4>' + SECTION_T[sec] + "</h4>";
        Object.keys(s.spec[sec]).forEach(function (k) {
          if (sec === "desk" && (k === "mode" || k === "live_stack" || k === "hosting_mode")) return;
          var sp = s.spec[sec][k], v = s.values[sec][k], id = "set-" + sec + "-" + k, ctl;
          if (sp.kind === "bool") ctl = '<input type="checkbox" id="' + id + '"' + (v ? " checked" : "") + dis + ">";
          else if (sp.kind === "enum") ctl = '<select id="' + id + '"' + dis + ">" + sp.choices.map(function (c) { return "<option" + (c === v ? " selected" : "") + ">" + c + "</option>"; }).join("") + "</select>";
          else if (sp.kind === "number") ctl = '<input type="number" inputmode="decimal" id="' + id + '" value="' + v + '" min="' + sp.min + '" max="' + sp.max + '" step="any"' + dis + ">";
          else ctl = '<input type="text" id="' + id + '" value="' + esc(v) + '"' + dis + ' style="background:var(--card2);border:0;color:#fff;border-radius:8px;padding:7px 9px;font-size:16px;width:60%">';
          html += '<div class="setting" data-sec="' + sec + '" data-key="' + k + '"><div class="top-line"><span>' + esc(LABELS[k] || k) + "</span>" + ctl + "</div>";
          if (sp.kind === "number") {
            var stp = (sp.max - sp.min) <= 2 ? 0.01 : ((sp.max - sp.min) <= 200 ? 0.5 : 1);
            var rmax = Math.min(sp.max, Math.max(sp.default * 4, sp.min + 1));
            html += '<input type="range" min="' + sp.min + '" max="' + rmax + '" step="' + stp + '" value="' + v + '" data-for="' + id + '"' + dis + ">";
          }
          html += '<div class="err hidden"></div></div>';
        });
        html += "</div>";
      });
      $("settings").innerHTML = html;
    }).catch(function (e) { $("settings").innerHTML = '<div class="error">' + esc(e.message) + "</div>"; });
  }
  function saveSetting(wrap, value) {
    if (isPlanB) return;
    var err = wrap.querySelector(".err");
    api("/api/settings", { body: { section: wrap.dataset.sec, key: wrap.dataset.key, value: value } }).then(function () {
      err.classList.add("hidden"); toast(wrap.dataset.key + " saved"); loadState();
    }).catch(function (e) { err.textContent = e.message; err.classList.remove("hidden"); });
  }
  $("settings").addEventListener("input", function (e) {
    if (isPlanB) return;
    var t = e.target;
    if (t.type === "range") { var n = $(t.dataset.for); n.value = t.value; }
    if (t.type === "number") { var r = t.closest(".setting").querySelector("input[type=range]"); if (r) r.value = t.value; }
  });
  $("settings").addEventListener("change", function (e) {
    if (isPlanB) return;
    var t = e.target, wrap = t.closest(".setting"); if (!wrap) return;
    var v = t.type === "checkbox" ? t.checked : (t.type === "range" ? $(t.dataset.for).value : t.value);
    saveSetting(wrap, v);
  });
  document.querySelectorAll("#modeSeg button").forEach(function (b) {
    b.addEventListener("click", function () {
      if (isPlanB) return toast("Read-only on Plan B · use desk commands");
      var m = b.dataset.m, body = { mode: m };
      if (m === "LIVE") { var c = prompt("LIVE means you tap Bought/Sold on FOMO for real money. Type LIVE to confirm."); if (c !== "LIVE") return; body.confirm = "LIVE"; }
      api("/api/mode", { body: body }).then(function () { toast(m + " mode"); renderAccount(); loadState(); }).catch(function (e) { toast(e.message); });
    });
  });
  $("stackInput").addEventListener("change", function () {
    if (isPlanB) return;
    api("/api/command", { body: { text: "stack " + $("stackInput").value } }).then(function (r) { toast(r.text.split("\n")[0]); loadState(); }).catch(function (e) { toast(e.message); });
  });
  $("inviteBtn").addEventListener("click", function () {
    var url = S.account && S.account.signupUrl; if (!url) return;
    if (navigator.share) navigator.share({ title: "FOMO", text: "Trade with me on FOMO", url: url }).catch(function () {});
    else if (navigator.clipboard) navigator.clipboard.writeText(url).then(function () { toast("Invite link copied"); });
    else prompt("Copy your invite link", url);
  });
  function b64ToU8(b) { var p = "=".repeat((4 - b.length % 4) % 4), s = atob((b + p).replace(/-/g, "+").replace(/_/g, "/")); var a = new Uint8Array(s.length); for (var i = 0; i < s.length; i++) a[i] = s.charCodeAt(i); return a; }
  $("notifBtn").addEventListener("click", function () {
    if (isPlanB) return;
    if (!("serviceWorker" in navigator)) return toast("No service worker support");
    Notification.requestPermission().then(function (perm) {
      if (perm !== "granted") throw new Error("Permission " + perm);
      return Promise.all([navigator.serviceWorker.ready, api("/api/push/vapid")]);
    }).then(function (r) {
      return r[0].pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: b64ToU8(r[1].publicKey) });
    }).then(function (sub) { return api("/api/push", { body: { subscription: sub.toJSON() } }); })
      .then(function () { toast("Notifications on"); renderAccount(); })
      .catch(function (e) { toast(e.message); });
  });
  $("testPushBtn").addEventListener("click", function () {
    if (isPlanB) return;
    api("/api/notify/test", { body: {} }).then(function (r) { toast(r.ok ? "Test push sent" : "No device received it (" + r.subs + " subscribed)"); }).catch(function (e) { toast(e.message); });
  });
  $("cmdForm").addEventListener("submit", function (e) {
    e.preventDefault(); if (isPlanB) return;
    var t = $("cmdInput").value.trim(); if (!t) return;
    var out = $("cmdOut"); out.classList.remove("hidden"); out.textContent = "...";
    api("/api/command", { body: { text: t } }).then(function (r) {
      out.innerHTML = esc(r.text) + (r.link ? '\n<a href="' + esc(r.link) + '" target="_blank" rel="noopener">Open on FOMO</a>' : "");
      loadState();
    }).catch(function (er) { out.textContent = er.message; });
  });

  // ---------- search ----------
  $("search").addEventListener("keydown", function (e) {
    if (e.key !== "Enter") return;
    var q = e.target.value.trim(); if (!q) return;
    var m = /^[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(q) ? q : null;
    if (m) return openCoin(m);
    if (isPlanB) return toast("Enter a Solana mint address to open its coin sheet");
    api("/api/command", { body: { text: "why " + q } }).then(function (r) {
      if (!r.ok) return toast(r.text);
      openSheet("Search", '<pre class="cmd-out">' + esc(r.text) + "</pre>" + (r.link ? '<a class="btn-big" href="' + esc(r.link) + '" target="_blank" rel="noopener">Open on FOMO</a>' : ""));
    }).catch(function (er) { toast(er.message); });
  });

  // ---------- live stream (Plan A SSE) or 15s polling (Plan B) ----------
  function stream() {
    if (isPlanB) {
      setInterval(function () {
        loadState();
        if (S.view === "home") { loadChart(); loadHomeActivity(); }
        if (S.view === "activity") loadActivity(false);
        if (S.view === "agents") renderAgents();
      }, 15000);
      return;
    }
    var es = new EventSource("./api/stream?token=" + encodeURIComponent(token));
    es.addEventListener("audit_layer", function (e) {
      var d = JSON.parse(e.data);
      if (S.audit.mint !== d.mint) S.audit = { mint: d.mint, layers: {} };
      S.audit.layers[d.n] = { name: d.name, pass: d.pass, status: d.status };
      S.audit.done = null;
      renderCarousel();
      if (S.openMint === d.mint && $("discs8")) $("discs8").innerHTML = discs(S.audit.layers, "disc8");
    });
    es.addEventListener("audit", function (e) { var d = JSON.parse(e.data); if (S.audit.mint === d.mint) S.audit.done = d; loadState(); });
    ["scan", "verdict", "exit", "agent_state"].forEach(function (ev) { es.addEventListener(ev, debounce(loadState, 500)); });
    es.addEventListener("signal", function (e) {
      var d = JSON.parse(e.data); loadState().then(function () {
        var bar = $("execBar"), lab = $("execLabel");
        if (bar && d.status === "sent") { lab.textContent = "Executing... 0%"; bar.style.width = "0"; requestAnimationFrame(function () { bar.style.width = "100%"; }); }
      });
    });
    es.addEventListener("fill", function () { setTimeout(function () { loadState(); var l = $("execLabel"); if (l) l.textContent = "✓ Filled"; }, reduced ? 0 : 1200); });
    es.addEventListener("activity", debounce(function () { loadHomeActivity(); if (S.view === "activity") loadActivity(false); }, 400));
    es.addEventListener("balance", debounce(function () { loadState(); if (S.view === "home") loadChart(); }, 1000));
    es.onerror = function () { showOffline(15); };
  }
  function debounce(fn, ms) { var t; return function () { clearTimeout(t); t = setTimeout(fn, ms); }; }

  // Expose minimal sheet helpers for UI verification
  window.DeskUI = { go: go, openCoin: openCoin, openAudit: openAudit, renderAudit: renderAudit, showOffline: showOffline,
    api: api, S: S, isPlanB: function () { return isPlanB; }, itemHtml: itemHtml, esc: esc, money: money, pct: pct,
    compactUsd: compactUsd, shortMint: shortMint, toast: toast, loadState: loadState, openSheet: openSheet };

  // ---------- gate unlock form (iOS Home Screen icon has its own empty storage) ----------
  function parseKeyInput(raw) {
    var s = String(raw || "").trim().replace(/^["'<]+|["'>]+$/g, "").trim();
    if (!s) return null;
    var md = /[#&?]d=([^&#\s]+)/.exec(s);
    if (md) return { kind: "d", value: safeDecode(md[1]).trim() };
    var mt = /[#&?]t=([^&#\s]+)/.exec(s);
    if (mt) return { kind: "t", value: safeDecode(mt[1]).trim() };
    if (/[\s\/#?=&]/.test(s) || /^https?:/i.test(s)) return null;
    return { kind: "raw", value: s };
  }
  function probePlanB(val) {
    return fetch("./d/" + encodeURIComponent(val) + "/state.json?_=" + Date.now(), { cache: "no-store" })
      .then(function (r) { return r.ok; }).catch(function () { return false; });
  }
  function probePlanA(val) {
    return fetch("./api/state", { headers: { "Authorization": "Bearer " + val }, cache: "no-store" })
      .then(function (r) { return r.status === 200; }).catch(function () { return false; });
  }
  function acceptKey(kind, val) {
    if (kind === "d") {
      dataPath = val; token = null; isPlanB = true;
      try { localStorage.setItem(DATA_KEY, val); localStorage.removeItem(TOKEN_KEY); } catch (e) {}
    } else {
      token = val; dataPath = null; isPlanB = false;
      try { localStorage.setItem(TOKEN_KEY, val); localStorage.removeItem(DATA_KEY); } catch (e) {}
    }
    var err = $("gateErr"); if (err) { err.textContent = ""; err.classList.add("hidden"); }
    $("gate").classList.add("hidden");
    boot();
  }
  var gateBusy = false;
  function gateError(msg) {
    var err = $("gateErr"); if (!err) return;
    err.textContent = msg; err.classList.remove("hidden");
  }
  function submitGate(e) {
    if (e) e.preventDefault();
    if (gateBusy) return;
    var inp = $("gateInput");
    var parsed = parseKeyInput(inp ? inp.value : "");
    if (!parsed || !parsed.value) { gateError("Paste your private link (with #d= or #t=) or your key."); return; }
    gateBusy = true;
    var btn = $("gateBtn"); if (btn) { btn.disabled = true; btn.textContent = "Checking..."; }
    gateError(""); if ($("gateErr")) $("gateErr").classList.add("hidden");
    var val = parsed.value;
    var done = function () { gateBusy = false; if (btn) { btn.disabled = false; btn.textContent = "Open Desk"; } };
    var fail = function () { done(); gateError("That link or key didn't work. Copy the full private link and try again."); };
    if (parsed.kind === "t") {
      probePlanA(val).then(function (ok) { if (ok) { done(); acceptKey("t", val); } else fail(); }, fail);
    } else if (parsed.kind === "d") {
      probePlanB(val).then(function (ok) { if (ok) { done(); acceptKey("d", val); } else fail(); }, fail);
    } else {
      // Raw key/token: try Plan B static data first, then Plan A API
      probePlanB(val).then(function (okB) {
        if (okB) { done(); acceptKey("d", val); return; }
        return probePlanA(val).then(function (okA) { if (okA) { done(); acceptKey("t", val); } else fail(); });
      }, fail);
    }
  }
  (function wireGate() {
    var f = $("gateForm");
    if (f) f.addEventListener("submit", submitGate);
  })();

  // ---------- boot ----------
  var booted = false;
  function boot() {
    if (booted) return;
    booted = true;
    if ("serviceWorker" in navigator && !isPlanB) navigator.serviceWorker.register("./sw.js").catch(function () {});
    api("/api/settings").then(function (s) { S.settings = s; }).catch(function () {});
    loadState().then(function () { loadChart(); loadHomeActivity(); stream(); });
    if (!isPlanB) setInterval(loadState, 30000);
    window.addEventListener("resize", debounce(function () { if (S.view === "home") loadChart(); renderCarousel(); }, 200));
  }
  if (!token && !dataPath) { showGate(); }
  else { boot(); }
})();
