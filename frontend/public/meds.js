/* CardioOS — medication reminders (site layer). Loaded after the app bundle. */
(function () {
  "use strict";
  var API = "/api/meds";
  var state = { user: null, patientId: null, meds: [], logs: [], today: null, adherence: null, view: "list", draft: { name: "", dose: "", times: [] }, doctorRows: null, doctorPatient: null };
  var root = null, panel = null, fab = null, timer = null, notified = {};

  function el(tag, cls, html) {
    var n = document.createElement(tag);
    if (cls) n.className = cls;
    if (html !== undefined) n.innerHTML = html;
    return n;
  }
  function api(path, opts) {
    opts = opts || {};
    opts.credentials = "same-origin";
    opts.headers = Object.assign({ "Content-Type": "application/json" }, opts.headers || {});
    return fetch(path, opts).then(function (r) {
      return r.json().catch(function () { return {}; }).then(function (body) {
        if (!r.ok) throw new Error(body.detail || ("HTTP " + r.status));
        return body;
      });
    });
  }
  function todayKey() {
    var d = new Date();
    return d.getFullYear() + "-" + String(d.getMonth() + 1).padStart(2, "0") + "-" + String(d.getDate()).padStart(2, "0");
  }
  function nowHM() {
    var d = new Date();
    return String(d.getHours()).padStart(2, "0") + ":" + String(d.getMinutes()).padStart(2, "0");
  }
  function fmtTime(t) {
    var parts = t.split(":"), h = parseInt(parts[0], 10), m = parts[1];
    var suffix = h < 12 ? "ص" : "م";
    var hh = h % 12; if (hh === 0) hh = 12;
    return hh + ":" + m + " " + suffix;
  }
  function toast(msg) {
    var t = el("div", "cmed-toast", msg);
    document.body.appendChild(t);
    setTimeout(function () { t.classList.add("is-out"); }, 2200);
    setTimeout(function () { if (t.parentNode) t.parentNode.removeChild(t); }, 2800);
  }
  function haptic() { try { if (navigator.vibrate) navigator.vibrate(12); } catch (e) {} }

  /* ---------- data ---------- */
  function load() {
    return api(API, { method: "GET" }).then(function (data) {
      if (data.role === "doctor") { state.doctorRows = data.patients || []; }
      else {
        state.patientId = data.patient_id;
        state.meds = data.meds || [];
        state.logs = data.logs || [];
        state.today = data.today || todayKey();
        state.adherence = data.adherence || null;
      }
      pushToApp();
      render();
      return data;
    });
  }
  function pushToApp() {
    try {
      if (window.CardioOSNative && window.CardioOSNative.scheduleAll) {
        var payload = state.meds.filter(function (m) { return m.active; }).map(function (m) {
          return { id: m.id, name: m.name, dose: m.dose || "", times: m.times };
        });
        window.CardioOSNative.scheduleAll(JSON.stringify(payload));
      }
    } catch (e) {}
  }

  /* ---------- reminders while the page is open ---------- */
  function tick() {
    if (!state.meds.length) return;
    if (typeof Notification === "undefined" || Notification.permission !== "granted") return;
    var hm = nowHM(), day = todayKey();
    state.meds.forEach(function (m) {
      if (!m.active) return;
      m.times.forEach(function (t) {
        if (t !== hm) return;
        var key = m.id + "|" + day + "|" + t;
        if (notified[key]) return;
        var done = state.logs.some(function (l) { return l.medication_id === m.id && l.date === day && l.slot === t; });
        if (done) return;
        notified[key] = true;
        try {
          new Notification("وقت دوا " + m.name, { body: (m.dose ? m.dose + " — " : "") + fmtTime(t), tag: key, icon: "/patient_icon.jpg" });
        } catch (e) {}
      });
    });
  }
  function askPermission() {
    try {
      if (typeof Notification !== "undefined" && Notification.permission === "default") Notification.requestPermission();
    } catch (e) {}
  }

  /* ---------- rendering ---------- */
  function mount() {
    if (document.querySelector(".cmed-fab")) { fab = document.querySelector(".cmed-fab"); return; }
    fab = el("button", "cmed-fab");
    fab.setAttribute("aria-label", "الأدوية");
    fab.innerHTML = '<span class="cmed-fab-ico">💊</span><span class="cmed-fab-txt">الأدوية</span>';
    fab.addEventListener("click", function () { haptic(); openSheet(); });
    document.body.appendChild(fab);
  }
  function unmount() {
    if (fab && fab.parentNode) fab.parentNode.removeChild(fab);
    fab = null;
    closeSheet();
  }
  function openSheet() {
    closeSheet();
    state.view = "list";
    if (state.user && state.user.role === "doctor") {
      if (!state.doctorRows) { api(API).then(function (d) { state.doctorRows = d.patients || []; render(); }).catch(function (e) { toast(e.message); }); }
    }
    panel = el("div", "cmed-wrap");
    var sheet = el("div", "cmed-sheet");
    sheet.setAttribute("role", "dialog");
    panel.appendChild(el("div", "cmed-scrim"));
    panel.appendChild(sheet);
    panel.querySelector(".cmed-scrim").addEventListener("click", closeSheet);
    document.body.appendChild(panel);
    requestAnimationFrame(function () { panel.classList.add("is-open"); });
    render();
  }
  function closeSheet() {
    if (panel && panel.parentNode) panel.parentNode.removeChild(panel);
    panel = null;
  }
  function sheetEl() { return panel ? panel.querySelector(".cmed-sheet") : null; }

  function render() {
    var s = sheetEl();
    if (!s) return;
    s.innerHTML = "";
    var head = el("div", "cmed-head");
    var isDoc = state.user && state.user.role === "doctor";
    var title = state.view === "add" ? "دوا جديد" : state.view === "times" ? "المواعيد" : state.view === "patient" ? "أدوية المريض" : isDoc ? "متابعة الأدوية" : "أدويتي";
    var back = state.view === "times" ? "add" : state.view === "patient" ? "list" : null;
    var h = el("div", "cmed-head-row");
    if (back) {
      var b = el("button", "cmed-icon-btn", "‹");
      b.setAttribute("aria-label", "رجوع");
      b.addEventListener("click", function () { state.view = back; render(); });
      h.appendChild(b);
    } else {
      h.appendChild(el("span", "cmed-head-spacer"));
    }
    h.appendChild(el("h2", "cmed-title", title));
    var x = el("button", "cmed-icon-btn", "×");
    x.setAttribute("aria-label", "إغلاق");
    x.addEventListener("click", closeSheet);
    h.appendChild(x);
    head.appendChild(h);
    s.appendChild(head);
    var body = el("div", "cmed-body");
    s.appendChild(body);
    if (state.view === "add") return renderAdd(body);
    if (state.view === "times") return renderTimes(body);
    if (state.view === "patient") return renderPatient(body);
    return isDoc ? renderDoctor(body) : renderPatientHome(body);
  }

  function renderPatientHome(body) {
    var today = state.today || todayKey();
    var doses = [];
    state.meds.forEach(function (m) {
      if (!m.active) return;
      m.times.forEach(function (t) {
        var log = state.logs.filter(function (l) { return l.medication_id === m.id && l.date === today && l.slot === t; })[0];
        doses.push({ med: m, slot: t, status: log ? log.status : null });
      });
    });
    doses.sort(function (a, b) { return a.slot < b.slot ? -1 : 1; });

    if (state.adherence && state.adherence.pct !== null) {
      var strip = el("div", "cmed-strip");
      strip.innerHTML = '<span class="cmed-strip-num">' + state.adherence.pct + "%</span>" +
        '<span class="cmed-strip-lbl">التزامك آخر ٧ أيام — ' + state.adherence.taken + " من " + state.adherence.scheduled + " جرعة</span>";
      body.appendChild(strip);
    }

    if (!doses.length) {
      body.appendChild(el("div", "cmed-empty", '<div class="cmed-empty-ico">💊</div><p>لسه مفيش أدوية مضافة.</p><p class="cmed-muted">ضيف دوا ومواعيده في خطوتين وهنفكرك.</p>'));
    } else {
      var list = el("div", "cmed-list");
      doses.forEach(function (d) {
        var row = el("div", "cmed-dose" + (d.status === "taken" ? " is-done" : ""));
        row.innerHTML = '<div class="cmed-dose-time">' + fmtTime(d.slot) + "</div>" +
          '<div class="cmed-dose-main"><div class="cmed-dose-name">' + esc(d.med.name) + "</div>" +
          '<div class="cmed-muted">' + (d.med.dose ? esc(d.med.dose) : "بدون جرعة محددة") + "</div></div>";
        var btn = el("button", "cmed-take" + (d.status === "taken" ? " is-done" : ""), d.status === "taken" ? "✓ أخدته" : "أخدته");
        btn.addEventListener("click", function () {
          if (d.status === "taken") return;
          haptic();
          btn.textContent = "✓ أخدته";
          btn.classList.add("is-done");
          row.classList.add("is-done");
          logDose(d.med.id, d.slot, "taken");
        });
        row.appendChild(btn);
        list.appendChild(row);
      });
      body.appendChild(list);
      var all = el("div", "cmed-meds");
      all.appendChild(el("h3", "cmed-sub", "كل الأدوية"));
      state.meds.forEach(function (m) {
        var card = el("div", "cmed-med");
        card.innerHTML = '<div class="cmed-med-name">' + esc(m.name) + (m.dose ? ' <span class="cmed-muted">· ' + esc(m.dose) + "</span>" : "") + "</div>" +
          '<div class="cmed-chips">' + m.times.map(function (t) { return '<span class="cmed-chip">' + fmtTime(t) + "</span>"; }).join("") + "</div>";
        var del = el("button", "cmed-del", "حذف");
        del.addEventListener("click", function () {
          if (!confirm("تحذف " + m.name + "؟")) return;
          api(API + "/" + encodeURIComponent(m.id), { method: "DELETE" }).then(function () { toast("اتحذف"); return load(); }).catch(function (e) { toast(e.message); });
        });
        card.appendChild(del);
        all.appendChild(card);
      });
      body.appendChild(all);
    }
    var add = el("button", "cmed-primary", "＋ ضيف دوا");
    add.addEventListener("click", function () {
      haptic();
      askPermission();
      state.draft = { name: "", dose: "", times: [] };
      state.view = "add";
      render();
      setTimeout(function () { var i = document.querySelector(".cmed-input"); if (i) i.focus(); }, 60);
    });
    body.appendChild(add);
  }

  function renderAdd(body) {
    var wrap = el("div", "cmed-form");
    wrap.appendChild(el("label", "cmed-label", "اسم الدوا"));
    var inp = el("input", "cmed-input");
    inp.type = "text";
    inp.placeholder = "مثال: كونكور ٥";
    inp.value = state.draft.name;
    inp.addEventListener("input", function () { state.draft.name = inp.value; });
    wrap.appendChild(inp);
    var quick = el("div", "cmed-chips cmed-chips-quick");
    ["كونكور ٥", "أسبيرين ٨١", "ميتفورمين ٥٠٠", "أتورفاستاتين"].forEach(function (n) {
      var c = el("button", "cmed-chip cmed-chip-btn", n);
      c.addEventListener("click", function () { inp.value = n; state.draft.name = n; });
      quick.appendChild(c);
    });
    wrap.appendChild(quick);
    wrap.appendChild(el("label", "cmed-label", "الجرعة (اختياري)"));
    var dose = el("input", "cmed-input");
    dose.type = "text";
    dose.placeholder = "قرص واحد / ٥ مجم";
    dose.value = state.draft.dose;
    dose.addEventListener("input", function () { state.draft.dose = dose.value; });
    wrap.appendChild(dose);
    body.appendChild(wrap);
    var next = el("button", "cmed-primary", "التالي");
    next.addEventListener("click", function () {
      if (!state.draft.name.trim()) { toast("اكتب اسم الدوا"); inp.focus(); return; }
      haptic();
      state.view = "times";
      render();
    });
    body.appendChild(next);
    body.appendChild(el("p", "cmed-hint", "خطوتين بس: الاسم، وبعدها المواعيد."));
  }

  function renderTimes(body) {
    body.appendChild(el("p", "cmed-lead", esc(state.draft.name) + " — امتى بتاخده؟"));
    var presets = [
      { label: "مرة يومياً", times: ["08:00"] },
      { label: "مرتين", times: ["08:00", "20:00"] },
      { label: "٣ مرات", times: ["08:00", "14:00", "20:00"] }
    ];
    var box = el("div", "cmed-presets");
    presets.forEach(function (p) {
      var same = JSON.stringify(p.times) === JSON.stringify(state.draft.times.slice().sort());
      var b = el("button", "cmed-preset" + (same ? " is-on" : ""), p.label + '<span class="cmed-preset-times">' + p.times.map(fmtTime).join(" · ") + "</span>");
      b.addEventListener("click", function () {
        haptic();
        state.draft.times = p.times.slice();
        render();
      });
      box.appendChild(b);
    });
    body.appendChild(box);

    var chips = el("div", "cmed-chips");
    if (state.draft.times.length) {
      state.draft.times.forEach(function (t) {
        var c = el("span", "cmed-chip cmed-chip-on", fmtTime(t) + ' <button class="cmed-chip-x" aria-label="شيل">×</button>');
        c.querySelector("button").addEventListener("click", function () {
          state.draft.times = state.draft.times.filter(function (x) { return x !== t; });
          render();
        });
        chips.appendChild(c);
      });
    } else {
      chips.appendChild(el("span", "cmed-muted", "اختار موعد من اللي فوق أو ضيف وقت."));
    }
    body.appendChild(chips);

    var custom = el("div", "cmed-custom");
    var time = el("input", "cmed-input cmed-input-time");
    time.type = "time";
    time.value = "12:00";
    var addBtn = el("button", "cmed-secondary", "أضف وقت");
    addBtn.addEventListener("click", function () {
      var v = time.value;
      if (!v) return;
      if (state.draft.times.indexOf(v) === -1) state.draft.times.push(v);
      state.draft.times.sort();
      render();
    });
    custom.appendChild(time);
    custom.appendChild(addBtn);
    body.appendChild(custom);

    var save = el("button", "cmed-primary", "حفظ ومتابعة");
    save.addEventListener("click", function () {
      if (!state.draft.times.length) { toast("اختار موعد واحد على الأقل"); return; }
      save.disabled = true;
      save.textContent = "بيتحفظ...";
      api(API, { method: "POST", body: JSON.stringify({ name: state.draft.name.trim(), dose: state.draft.dose.trim(), times: state.draft.times }) })
        .then(function () { askPermission(); toast("تمام، هنفكرك في المواعيد ✓"); state.view = "list"; return load(); })
        .catch(function (e) { toast(e.message); save.disabled = false; save.textContent = "حفظ ومتابعة"; });
    });
    body.appendChild(save);
  }

  function renderDoctor(body) {
    var rows = state.doctorRows || [];
    if (!rows.length) {
      body.appendChild(el("div", "cmed-empty", '<div class="cmed-empty-ico">👩‍⚕️</div><p>مفيش مرضى مرتبطين بحسابك لسه.</p>'));
      return;
    }
    var list = el("div", "cmed-list");
    rows.forEach(function (r) {
      var card = el("button", "cmed-docrow");
      var pct = r.pct === null || r.pct === undefined ? null : r.pct;
      card.innerHTML = '<div class="cmed-docrow-top"><span class="cmed-dose-name">' + esc(r.display_name) + "</span>" +
        '<span class="cmed-docrow-pct' + (pct !== null && pct < 50 ? " is-low" : "") + '">' + (pct === null ? "—" : pct + "%") + "</span></div>" +
        '<div class="cmed-bar"><i style="width:' + (pct === null ? 0 : Math.max(3, pct)) + '%"></i></div>' +
        '<div class="cmed-muted">' + r.taken + " من " + r.scheduled + " جرعة آخر ٧ أيام · " + r.meds + " دوا</div>";
      card.addEventListener("click", function () {
        haptic();
        state.doctorPatient = r;
        state.view = "patient";
        render();
        api(API + "/patient/" + encodeURIComponent(r.patient_id) + "?days=7").then(function (d) {
          state.doctorDetail = d;
          if (state.view === "patient") render();
        }).catch(function (e) { toast(e.message); });
      });
      list.appendChild(card);
    });
    body.appendChild(list);
  }

  function renderPatient(body) {
    var r = state.doctorPatient || {};
    var d = state.doctorDetail;
    body.appendChild(el("h3", "cmed-sub", esc(r.display_name || "المريض")));
    if (!d) { body.appendChild(el("p", "cmed-muted", "بيتحمّل...")); return; }
    var ad = d.adherence || {};
    body.appendChild(el("div", "cmed-strip", '<span class="cmed-strip-num">' + (ad.pct === null || ad.pct === undefined ? "—" : ad.pct + "%") + "</span><span class=\"cmed-strip-lbl\">" + ad.taken + " من " + ad.scheduled + " جرعة آخر " + ad.days + " أيام</span>"));
    if (!d.meds || !d.meds.length) {
      body.appendChild(el("p", "cmed-muted", "المريض مضافش أدوية لسه."));
      return;
    }
    var list = el("div", "cmed-list");
    d.meds.forEach(function (m) {
      var card = el("div", "cmed-med");
      card.innerHTML = '<div class="cmed-med-name">' + esc(m.name) + (m.dose ? ' <span class="cmed-muted">· ' + esc(m.dose) + "</span>" : "") + (m.active ? "" : ' <span class="cmed-chip">متوقف</span>') + "</div>" +
        '<div class="cmed-chips">' + m.times.map(function (t) { return '<span class="cmed-chip">' + fmtTime(t) + "</span>"; }).join("") + "</div>";
      list.appendChild(card);
    });
    body.appendChild(list);
    var logs = d.logs || [];
    if (logs.length) {
      body.appendChild(el("h3", "cmed-sub", "آخر الجرعات"));
      var lg = el("div", "cmed-loglist");
      logs.slice(0, 12).forEach(function (l) {
        var med = d.meds.filter(function (m) { return m.id === l.medication_id; })[0];
        lg.appendChild(el("div", "cmed-logrow", '<span>' + esc(med ? med.name : "دوا") + "</span><span class=\"cmed-muted\">" + l.date + " · " + fmtTime(l.slot) + '</span><span class="cmed-logstatus is-' + l.status + '">' + (l.status === "taken" ? "أخده" : "فوّت") + "</span>"));
      });
      body.appendChild(lg);
    }
  }

  function logDose(medId, slot, status) {
    api(API + "/" + encodeURIComponent(medId) + "/log", { method: "POST", body: JSON.stringify({ date: state.today || todayKey(), slot: slot, status: status }) })
      .then(function (d) { if (d.adherence) { state.adherence = d.adherence; } return load(); })
      .catch(function (e) { toast(e.message); });
  }

  function esc(s) {
    return String(s === undefined || s === null ? "" : s).replace(/[&<>"']/g, function (c) {
      return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c];
    });
  }

  /* ---------- bootstrap ---------- */
  function routeCheck() {
    var p = location.pathname.replace(/\/+$/, "") || "/";
    var publicRoutes = ["/", "/login", "/signup", "/join", "/forgot", "/reset"];
    if (publicRoutes.indexOf(p) !== -1) { unmount(); return; }
    api("/api/auth/me").then(function (d) {
      if (!d || !d.user) { unmount(); return; }
      state.user = d.user;
      if (d.patient_id) state.patientId = d.patient_id;
      mount();
      if (!timer) timer = setInterval(tick, 30000);
      load().catch(function () {});
    }).catch(function () { unmount(); });
  }
  var lastPath = location.pathname;
  function watchRoute() {
    if (location.pathname !== lastPath) { lastPath = location.pathname; routeCheck(); }
  }
  function start() {
    routeCheck();
    setInterval(watchRoute, 1200);
    window.addEventListener("popstate", watchRoute);
  }
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", start);
  else start();
})();
