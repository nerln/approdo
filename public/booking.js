// Optional enhancement of the booking form: a month calendar for choosing the day, the chosen slot shown above the button, the page
// moved to the step that still needs the person, and the texts of the chosen study when several studies are open.
// Without this file the form works the same: the list of the days is shown and every step is reached by scrolling.
(function () {
  // ---- Decision logic: pure functions, no DOM, tested with node:test (test-generic/booking_steps.test.mjs). ----
  var OFFSET = 12; // px kept free above a step that the page is scrolled to
  var TOLERANCE = 8; // px: a step this close to its place is in place, and a scroll that ends this close to its target has arrived
  var CONFIRM_MS = 700; // where there is no scrollend event: when to check that the page arrived
  var BUTTON_MARGIN = 24; // px kept free below the button when the page is scrolled down to it

  var filled = function (s) { return String(s || "").replace(/\s+/g, "") !== ""; };

  // f: { slot: bool, name: string, emailValid: bool, checks: [bool, ...] (the required boxes) }
  // The first step that is not complete once a slot is chosen: "s2" (name and e-mail), "s3" (a required box), else "submit".
  function firstIncomplete(f) {
    if (!filled(f.name) || !f.emailValid) return "s2";
    var checks = f.checks || [];
    for (var i = 0; i < checks.length; i++) if (!checks[i]) return "s3";
    return "submit";
  }

  // Slot, name, valid e-mail and every required box.
  function isComplete(f) {
    return !!f.slot && firstIncomplete(f) === "submit";
  }

  // What a change in the form asks for, as the step to bring into view ("" for none).
  // ev: { kind: "slot" | "study" | "check" | "other", arrow: bool (the change came from an arrow key), checked: bool (for a box) }
  // f: the state of the form after the change.
  //  - a slot chosen by tap, click, Space or Enter: the first step that is not complete, every time (R1);
  //  - arrow keys moving through the slots: nothing (R2);
  //  - the last required box ticked, the form complete: the button (R3);
  //  - a change of the name or the e-mail: nothing (R4);
  //  - the choice of the study, while no slot is chosen: the slots.
  function plan(ev, f) {
    if (!ev || ev.arrow) return "";
    if (ev.kind === "slot") return f.slot ? firstIncomplete(f) : "";
    if (ev.kind === "study") return f.slot ? "" : "s1";
    if (ev.kind === "check") return ev.checked && isComplete(f) ? "submit" : "";
    return "";
  }

  // The visible area, view: { top, height } in the coordinates of getBoundingClientRect. sticky: height of a header that stays on top.
  // A step is in place when its title sits between the top edge (after the offset) and the first quarter of the visible area;
  // the button is in place when it is fully visible. kind: "step" | "button"; rect: { top, bottom } of the title or of the button.
  function inPlace(kind, rect, view, sticky) {
    var top = view.top + (sticky || 0);
    if (kind === "button") return rect.top >= top && rect.bottom <= view.top + view.height;
    return rect.top >= top + OFFSET - TOLERANCE && rect.top <= view.top + view.height / 4;
  }

  // The absolute scroll position that puts a step title at the offset from the top edge, or that shows the button, kept between 0
  // and max (the end of the page). A button below the visible area ends with a margin under it and no further, so that the chosen
  // slot and the boxes above it stay on the screen; a button above the visible area ends at the offset from the top edge.
  // rect: { top, height } now; scrollY: the position now.
  function targetY(kind, rect, scrollY, view, sticky, max) {
    var top = view.top + (sticky || 0) + OFFSET;
    var y = scrollY + rect.top - top;
    if (kind === "button" && rect.top >= top) y = scrollY + rect.top + rect.height - (view.top + view.height - BUTTON_MARGIN);
    return Math.round(Math.max(0, Math.min(max, y)));
  }

  // The scroll has arrived when the page is within the tolerance of its target (the target is already kept inside the page, so a
  // target near the end of the page is reached by the page being at its end).
  function arrived(current, target) {
    return Math.abs(current - target) <= TOLERANCE;
  }

  // How far to scroll down so that the bottom of the slots of the chosen day is visible (with the margin of the offset), and no further.
  // When the calendar and the slots fit on the screen together this never pushes the top of the calendar out of it: the bottom of the
  // slots comes into view before the top of the calendar leaves. When they do not fit, the slots win. c: { slotsBottom, view }.
  function slotsDelta(c) {
    var need = c.slotsBottom - (c.view.top + c.view.height - OFFSET);
    return need > 0 ? Math.round(need) : 0;
  }

  // Keys that scroll the page by hand. Arrows and space inside a form control do something else (choose a slot, tick a box).
  function isScrollKey(key, tag) {
    if (key === "PageUp" || key === "PageDown" || key === "Home" || key === "End") return true;
    var control = /^(INPUT|SELECT|TEXTAREA|BUTTON)$/i.test(tag || "");
    return !control && (key === "ArrowUp" || key === "ArrowDown" || key === " " || key === "Spacebar");
  }

  // The name field is focused after a slot is chosen with a mouse on a device with a fine pointer, while the name is empty.
  // c: { kind, arrow, pointerType ("mouse", "touch", "pen" of a pointer press just before the change, "" when none), finePointer, nameEmpty }
  function shouldFocusName(c) {
    return c.kind === "slot" && !c.arrow && c.pointerType === "mouse" && !!c.finePointer && !!c.nameEmpty;
  }

  // The day the calendar starts on: the day of the slot that is already chosen, else the first day with slots.
  function pickDay(dates, slotValue) {
    var d = slotValue ? String(slotValue).slice(0, 10) : "";
    for (var i = 0; i < dates.length; i++) if (dates[i] === d) return d;
    return dates.length ? dates[0] : "";
  }
  var monthOf = function (date) { return String(date).slice(0, 7); };
  // The day to show when the person moves to another month: the day of the chosen slot when it is in that month, else the first day
  // with slots of that month ("" when the month has none).
  function dayInMonth(dates, month, slotValue) {
    var d = slotValue ? String(slotValue).slice(0, 10) : "";
    var first = "";
    for (var i = 0; i < dates.length; i++) {
      if (monthOf(dates[i]) !== month) continue;
      if (dates[i] === d) return d;
      if (!first) first = dates[i];
    }
    return first;
  }
  // The month before (step -1) or after (step 1) the current one in the list of months, or "" at an end.
  function neighbourMonth(months, current, step) {
    var i = months.indexOf(current);
    return i < 0 || !months[i + step] ? "" : months[i + step];
  }

  var api = {
    firstIncomplete: firstIncomplete, isComplete: isComplete, plan: plan, inPlace: inPlace, targetY: targetY, arrived: arrived,
    slotsDelta: slotsDelta, isScrollKey: isScrollKey, shouldFocusName: shouldFocusName, pickDay: pickDay, monthOf: monthOf,
    neighbourMonth: neighbourMonth, dayInMonth: dayInMonth, BUTTON_MARGIN: BUTTON_MARGIN, OFFSET: OFFSET, TOLERANCE: TOLERANCE, CONFIRM_MS: CONFIRM_MS
  };
  if (typeof module === "object" && module && module.exports) module.exports = api;
  if (typeof document === "undefined") return;

  // ---- Page behaviour. ----
  var form = document.getElementById("book-form");
  var box = document.getElementById("summary");
  var out = document.getElementById("summary-text");
  if (!form || !box || !out) return;
  function update() {
    var r = form.querySelector("input[name=slot]:checked");
    if (!r) return;
    out.textContent = r.getAttribute("data-label") || r.value;
    box.hidden = false;
  }

  // ---- What is visible, and the mechanics of a scroll. ----
  function reduced() {
    try { return !!(window.matchMedia && window.matchMedia("(prefers-reduced-motion: reduce)").matches); } catch (e) { return false; }
  }
  function finePointer() {
    try { return !!(window.matchMedia && window.matchMedia("(pointer: fine)").matches); } catch (e) { return false; }
  }
  // The area the person sees, in the coordinates of getBoundingClientRect: the visual viewport where there is one (an open
  // on-screen keyboard or a pinch zoom make it smaller than the window), else the window.
  function view() {
    var vv = window.visualViewport;
    if (vv && vv.height) return { top: vv.offsetTop || 0, height: vv.height };
    return { top: 0, height: window.innerHeight || document.documentElement.clientHeight };
  }
  // The height of a header that stays on top of the screen (none in the shipped pages).
  function sticky() {
    try {
      var h = document.querySelector("header");
      if (!h) return 0;
      var p = window.getComputedStyle(h).position;
      var r = h.getBoundingClientRect();
      return (p === "fixed" || p === "sticky") && r.top <= 1 ? Math.max(0, r.bottom) : 0;
    } catch (e) { return 0; }
  }
  function maxY() {
    var de = document.documentElement;
    var h = Math.max(de.scrollHeight, document.body ? document.body.scrollHeight : 0);
    // The layout viewport: window.innerHeight shrinks with a pinch zoom, which would put the end of the page too far down.
    return Math.max(0, h - (de.clientHeight || window.innerHeight));
  }
  function afterLayout(fn) {
    if (!window.requestAnimationFrame) { setTimeout(fn, 32); return; }
    window.requestAnimationFrame(function () { window.requestAnimationFrame(fn); });
  }

  var run = 0; // the number of the latest scroll: an older one stops checking when a newer starts
  var stopWatching = null;
  // Scrolls to the position that compute() gives (it is called again at the end, with the layout as it is then). Smooth, instant with
  // reduced motion. At the end of the movement (scrollend, else after CONFIRM_MS) the page is checked: more than TOLERANCE px away from
  // the target, and no touch, wheel or scroll key since the scroll started, then one jump with behavior "auto".
  function scrollToY(compute) {
    if (stopWatching) stopWatching();
    var id = ++run;
    var y = compute();
    if (Math.abs(y - window.pageYOffset) <= 1) return;
    var touched = false, finished = false, timer = 0;
    var hand = function (e) {
      if (e.type === "keydown" && !isScrollKey(e.key, e.target && e.target.tagName)) return;
      touched = true;
    };
    var onEnd = function () { finish(); };
    function cleanup() {
      finished = true;
      clearTimeout(timer);
      window.removeEventListener("touchstart", hand);
      window.removeEventListener("wheel", hand);
      window.removeEventListener("keydown", hand);
      window.removeEventListener("scrollend", onEnd);
      if (stopWatching === cleanup) stopWatching = null;
    }
    function finish() {
      if (finished) return;
      cleanup();
      if (id !== run || touched) return;
      var again = compute();
      if (!arrived(window.pageYOffset, again)) window.scrollTo({ top: again, behavior: "auto" });
    }
    stopWatching = cleanup;
    window.addEventListener("touchstart", hand, { passive: true });
    window.addEventListener("wheel", hand, { passive: true });
    window.addEventListener("keydown", hand);
    var hasEnd = "onscrollend" in window;
    if (hasEnd) window.addEventListener("scrollend", onEnd);
    // With scrollend the timer is only a safety net (no event comes when the page did not move).
    timer = setTimeout(finish, hasEnd ? 1500 : CONFIRM_MS);
    try { window.scrollTo({ top: y, behavior: reduced() ? "auto" : "smooth" }); } catch (e) { window.scrollTo(0, y); }
  }

  // ---- The reactions to the form. ----
  var arrowHeld = false; // an arrow key is down: a change of a slot radio at that moment comes from it
  var lastPointer = { at: -Infinity, type: "" };
  document.addEventListener("keydown", function (e) {
    if (/^Arrow(Up|Down|Left|Right)$/.test(e.key)) arrowHeld = true;
  }, true);
  document.addEventListener("keyup", function () { arrowHeld = false; }, true);
  window.addEventListener("blur", function () { arrowHeld = false; });
  document.addEventListener("pointerdown", function (e) { lastPointer = { at: Date.now(), type: e.pointerType || "" }; }, true);

  function formState() {
    var email = document.getElementById("email");
    var name = document.getElementById("name");
    var checks = [];
    var boxes = form.querySelectorAll("input[type=checkbox][required]:not(:disabled)");
    for (var i = 0; i < boxes.length; i++) checks.push(boxes[i].checked);
    return {
      slot: !!form.querySelector("input[name=slot]:checked"),
      name: name ? name.value : "",
      emailValid: !!email && email.value !== "" && (email.checkValidity ? email.checkValidity() : true),
      checks: checks
    };
  }

  function targetElement(step) {
    return step === "submit" ? form.querySelector("button[type=submit]") : document.getElementById(step);
  }
  function stepY(step) {
    var el = targetElement(step);
    if (!el) return window.pageYOffset;
    var r = el.getBoundingClientRect();
    return targetY(step === "submit" ? "button" : "step", { top: r.top, height: r.height }, window.pageYOffset, view(), sticky(), maxY());
  }

  // ev: see plan(). The decision is taken when the layout has settled (two frames after the change).
  function react(ev) {
    var pointerType = Date.now() - lastPointer.at < 1000 ? lastPointer.type : "";
    afterLayout(function () {
      var f = formState();
      var nameField = document.getElementById("name");
      // A text field is never focused on a touch screen: it would open the on-screen keyboard.
      if (shouldFocusName({ kind: ev.kind, arrow: ev.arrow, pointerType: pointerType, finePointer: finePointer(), nameEmpty: !!nameField && !nameField.value })) {
        try { nameField.focus({ preventScroll: true }); } catch (e) { nameField.focus(); }
      }
      var step = plan(ev, f);
      var el = step && targetElement(step);
      if (!el) return;
      var kind = step === "submit" ? "button" : "step";
      var r = el.getBoundingClientRect();
      if (inPlace(kind, { top: r.top, bottom: r.bottom }, view(), sticky())) return;
      scrollToY(function () { return stepY(step); });
    });
  }

  // Several studies are open: the page carries the texts of each one (data-alt, data-alt-list) and the declarations of each one
  // (.decl-pane), and the choice switches them without a reload. Without this script the link beside each choice does it on the server.
  // The days are the same for every study, so the calendar is not touched.
  function showStudy(id) {
    // The language links carry the study chosen now, not the one the page was opened with.
    var langs = document.querySelectorAll('a[hreflang][href*="study="]');
    for (var g = 0; g < langs.length; g++) langs[g].setAttribute("href", langs[g].getAttribute("href").replace(/([?&]study=)[^&#]*/, "$1" + encodeURIComponent(id)));
    var alts = document.querySelectorAll("[data-alt]");
    for (var i = 0; i < alts.length; i++) {
      try { var m = JSON.parse(alts[i].getAttribute("data-alt")); if (typeof m[id] === "string") alts[i].textContent = m[id]; } catch (e) { /* keep the text */ }
    }
    var lists = document.querySelectorAll("[data-alt-list]");
    for (var j = 0; j < lists.length; j++) {
      try {
        var arr = JSON.parse(lists[j].getAttribute("data-alt-list"))[id] || [];
        while (lists[j].firstChild) lists[j].removeChild(lists[j].firstChild);
        for (var k = 0; k < arr.length; k++) { var li = document.createElement("li"); li.textContent = arr[k]; lists[j].appendChild(li); }
        var blk = lists[j].parentNode;
        if (blk) blk.hidden = arr.length === 0;
      } catch (e) { /* keep the list */ }
    }
    var panes = form.querySelectorAll(".decl-pane");
    for (var p = 0; p < panes.length; p++) {
      var on = panes[p].getAttribute("data-study") === id;
      panes[p].hidden = !on;
      var ins = panes[p].querySelectorAll("input");
      for (var q = 0; q < ins.length; q++) ins[q].disabled = !on;
    }
  }

  // ---- The month calendar: shows only the slots of the chosen day. ----
  var cal = document.getElementById("cal");
  var dayButtons = cal ? cal.querySelectorAll("button.cal-day") : [];
  var dayLists = form.querySelectorAll("fieldset.day[data-date]");
  var views = cal ? cal.querySelectorAll(".cal-month") : [];
  var months = [], dates = [], labels = [];
  var selected = "";
  var shownMonth = "";
  if (cal && dayButtons.length && dayLists.length && views.length) {
    for (var v = 0; v < views.length; v++) months.push(views[v].getAttribute("data-month"));
    for (var b = 0; b < dayButtons.length; b++) { dates.push(dayButtons[b].getAttribute("data-date")); labels.push(dayButtons[b].getAttribute("aria-label") || ""); }
  } else cal = null;

  function chosenValue() {
    var r = form.querySelector("input[name=slot]:checked");
    return r ? r.value : "";
  }
  function showMonth(m) {
    shownMonth = m;
    for (var i = 0; i < views.length; i++) views[i].hidden = views[i].getAttribute("data-month") !== m;
  }
  // The day that holds the chosen slot carries a mark of its own (class has-choice), also in the name read aloud.
  function markChoice() {
    var day = chosenValue().slice(0, 10);
    var text = cal.getAttribute("data-chosen") || "";
    for (var i = 0; i < dayButtons.length; i++) {
      var on = !!day && dates[i] === day;
      if (dayButtons[i].classList) dayButtons[i].classList.toggle("has-choice", on);
      dayButtons[i].setAttribute("aria-label", on && text ? labels[i] + ", " + text : labels[i]);
    }
    // When the chosen slot is in another month, the button that leads there carries the same mark.
    var month = monthOf(day);
    for (var j = 0; j < views.length; j++) {
      var prev = views[j].querySelector(".cal-prev"), next = views[j].querySelector(".cal-next");
      if (prev) prev.classList.toggle("has-choice", !!day && month < months[j]);
      if (next) next.classList.toggle("has-choice", !!day && month > months[j]);
    }
  }
  // The polite live region of the calendar: the new month, or the day whose slots are now listed below the calendar.
  function announce(text) {
    var live = document.getElementById("cal-live");
    if (live) live.textContent = text;
  }
  function selectDay(date) {
    selected = date;
    for (var i = 0; i < dayLists.length; i++) dayLists[i].hidden = dayLists[i].getAttribute("data-date") !== date;
    for (var j = 0; j < dayButtons.length; j++) dayButtons[j].setAttribute("aria-pressed", dates[j] === date ? "true" : "false");
    if (monthOf(date) !== shownMonth) showMonth(monthOf(date));
  }
  // After a day is tapped: the page moves just far enough to show the bottom of its slots.
  function showSlots() {
    afterLayout(function () {
      var list = null;
      for (var i = 0; i < dayLists.length; i++) if (!dayLists[i].hidden) list = dayLists[i];
      if (!list) return;
      var compute = function () {
        var d = slotsDelta({ slotsBottom: list.getBoundingClientRect().bottom, view: view() });
        return Math.max(0, Math.min(maxY(), window.pageYOffset + d));
      };
      if (compute() - window.pageYOffset > 1) scrollToY(compute);
    });
  }
  if (cal) {
    selectDay(pickDay(dates, chosenValue()));
    markChoice();
    form.classList.add("has-cal");
    cal.hidden = false;
    cal.addEventListener("click", function (e) {
      var t = e.target && e.target.closest ? e.target.closest("button") : null;
      if (!t || !cal.contains(t) || t.disabled) return;
      if (t.classList.contains("cal-day")) {
        selectDay(t.getAttribute("data-date"));
        announce(labels[dates.indexOf(selected)] + ", " + (cal.getAttribute("data-shown") || ""));
        showSlots();
        return;
      }
      var next = neighbourMonth(months, shownMonth, t.classList.contains("cal-next") ? 1 : -1);
      if (!next) return;
      showMonth(next);
      // The slots listed below follow the month: the day of the chosen slot when it is there, else the first day with slots.
      var day = dayInMonth(dates, next, chosenValue());
      if (day) selectDay(day);
      // The button that was pressed is hidden with its month: the focus goes to the same button of the new month, or to the other one at an end.
      var now = cal.querySelector('.cal-month[data-month="' + next + '"]');
      var same = now && now.querySelector(t.classList.contains("cal-next") ? ".cal-next" : ".cal-prev");
      var other = now && now.querySelector(t.classList.contains("cal-next") ? ".cal-prev" : ".cal-next");
      var to = same && !same.disabled ? same : other;
      if (to) { try { to.focus({ preventScroll: true }); } catch (err) { to.focus(); } }
      var cap = now && now.querySelector("caption");
      if (cap) announce(cap.textContent);
    });
  }

  form.addEventListener("change", function (e) {
    var t = e && e.target;
    if (!t) return;
    if (t.name === "study") showStudy(t.value);
    update();
    if (cal && t.name === "slot") markChoice();
    var ev = { kind: "other", arrow: false, checked: false };
    if (t.type === "radio" && (t.name === "slot" || t.name === "study")) { ev.kind = t.name; ev.arrow = arrowHeld; }
    else if (t.type === "checkbox" && t.required && !t.disabled) { ev.kind = "check"; ev.checked = !!t.checked; }
    if (ev.kind !== "other") react(ev);
  });
  // A tap on the slot that is already chosen changes nothing in the form, so no change event comes: the person who scrolled back
  // up and taps it again is taken to the step that still needs them all the same. The click comes before the change, so the
  // check waits one turn and reacts only when no change of a slot followed.
  var slotChanges = 0;
  form.addEventListener("change", function (e) { if (e && e.target && e.target.name === "slot") slotChanges++; }, true);
  form.addEventListener("click", function (e) {
    var t = e && e.target;
    if (!t || t.name !== "slot" || t.type !== "radio" || !t.checked) return;
    var seen = slotChanges, arrow = arrowHeld;
    setTimeout(function () { if (slotChanges === seen) react({ kind: "slot", arrow: arrow, checked: false }); }, 0);
  });
  // With this script the declarations of the chosen study are switched in the page, so the server needs no "show this study" step:
  // the field that asks for it (no-script participants only) is not sent.
  var shown = form.querySelector("input[name=shown]");
  if (shown) shown.disabled = true;
  // A second tap while the first request is on its way would replace the page of the booking with an error.
  var sending = false, sendTimer = 0;
  var release = function () { sending = false; clearTimeout(sendTimer); };
  form.addEventListener("submit", function (e) {
    if (sending) { e.preventDefault(); return; }
    sending = true;
    sendTimer = setTimeout(release, 20000); // the network failed, or the person stopped the page: let them try again
  });
  if (window.addEventListener) window.addEventListener("pageshow", release);
  update();
})();
