// Mejora opcional: muestra el turno elegido encima del botón y lleva la página, con suavidad, al paso siguiente
// cuando se completa el anterior. Sin este archivo el formulario funciona igual.
(function () {
  // ---- Decision logic: pure functions, no DOM, tested with node:test (test-generic/booking_steps.test.mjs). ----
  var ORDER = ["s1", "s2", "s3", "submit"];
  var MANUAL_SCROLL_MS = 1000;
  var KEY_MS = 600;

  // f: { study: bool (only when the form has the first step "Which study?"), slot: bool, name: string, emailValid: bool, checks: [bool, ...] }
  //  ->  which steps are ready to be shown. s1 (the slots) is ready once a study is chosen; the form with one study has no such step.
  function readiness(f) {
    var slot = !!f.slot;
    var data = slot && String(f.name || "").replace(/\s+/g, "") !== "" && !!f.emailValid;
    var checks = f.checks || [];
    var all = checks.length > 0;
    for (var i = 0; i < checks.length; i++) if (!checks[i]) all = false;
    var r = { s2: slot, s3: data, submit: data && all };
    if (typeof f.study === "boolean") r.s1 = f.study;
    return r;
  }

  // The furthest ready step that has not been handled yet, or "" when there is none. Steps behind it are not worth a scroll.
  function nextStep(f, done) {
    var r = readiness(f);
    for (var i = ORDER.length - 1; i >= 0; i--) {
      if (done && done[ORDER[i]]) return "";
      if (r[ORDER[i]]) return ORDER[i];
    }
    return "";
  }

  // Keys that scroll the page by hand. Arrows and space inside a form control do something else (choose a slot, tick a box).
  function isScrollKey(key, tag) {
    if (key === "PageUp" || key === "PageDown" || key === "Home" || key === "End") return true;
    var control = /^(INPUT|SELECT|TEXTAREA|BUTTON)$/i.test(tag || "");
    return !control && (key === "ArrowUp" || key === "ArrowDown" || key === " " || key === "Spacebar");
  }

  // c: { hasError, recentManual (ms since the last manual scroll, or Infinity), keyboardBrowse (an arrow key moved the radio),
  //      top, bottom (of the target block, in the viewport), vh (viewport height), align ("start"|"center") }
  // -> { go: bool, consume: bool }. "consume" marks the step as handled for this page load.
  function decide(c) {
    if (c.hasError) return { go: false, consume: true };
    if (c.keyboardBrowse) return { go: false, consume: false };
    if (c.recentManual < MANUAL_SCROLL_MS) return { go: false, consume: false };
    if (c.top >= 0 && c.bottom <= c.vh) return { go: false, consume: true };
    // Only forward: a block that already sits at (or above) the top edge, or a button above the viewport, is never scrolled back to.
    if (c.align === "start" && c.top <= 8) return { go: false, consume: true };
    if (c.align === "center" && c.top < 0) return { go: false, consume: true };
    return { go: true, consume: true };
  }

  var api = { readiness: readiness, nextStep: nextStep, isScrollKey: isScrollKey, decide: decide, MANUAL_SCROLL_MS: MANUAL_SCROLL_MS };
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

  // The server shows an error box when it re-renders the form after a refusal: then the page stays where the person is.
  var hasError = !!document.getElementById("err");
  var done = {};
  var lastManual = -Infinity;
  var lastKeyAt = -Infinity;
  var lastKey = "";
  var lastPointerAt = -Infinity;
  function now() { return Date.now(); }
  function manual() { lastManual = now(); }
  function touchDevice() {
    try {
      return (window.matchMedia && window.matchMedia("(pointer: coarse)").matches) || (navigator.maxTouchPoints || 0) > 0 || "ontouchstart" in window;
    } catch (e) { return false; }
  }
  function reduced() {
    try { return !!(window.matchMedia && window.matchMedia("(prefers-reduced-motion: reduce)").matches); } catch (e) { return false; }
  }

  window.addEventListener("wheel", manual, { passive: true });
  window.addEventListener("touchmove", manual, { passive: true });
  document.addEventListener("keydown", function (e) {
    lastKeyAt = now();
    lastKey = e.key;
    if (isScrollKey(e.key, e.target && e.target.tagName)) manual();
  });
  document.addEventListener("pointerdown", function () { lastPointerAt = now(); }, true);

  function formState() {
    var email = document.getElementById("email");
    var name = document.getElementById("name");
    var checks = [];
    var boxes = form.querySelectorAll("input[type=checkbox][required]:not(:disabled)");
    for (var i = 0; i < boxes.length; i++) checks.push(boxes[i].checked);
    var studies = form.querySelectorAll("input[name=study]");
    var f = {
      slot: !!form.querySelector("input[name=slot]:checked"),
      name: name ? name.value : "",
      emailValid: !!email && email.value !== "" && (email.checkValidity ? email.checkValidity() : true),
      checks: checks
    };
    if (studies.length) f.study = !!form.querySelector("input[name=study]:checked");
    return f;
  }

  // Several studies are open: the page carries the texts of each one (data-alt, data-alt-list) and the declarations of each one
  // (.decl-pane), and the choice switches them without a reload. Without this script the link beside each choice does it on the server.
  function showStudy(id) {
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

  function go(step) {
    var id = step === "submit" ? "" : step;
    var el = id ? document.getElementById(id) : form.querySelector("button[type=submit]");
    if (!el) return;
    var block = id ? el.closest(".step") || el : el;
    var rect = block.getBoundingClientRect();
    var browse = now() - lastKeyAt < KEY_MS && /^Arrow/.test(lastKey) && document.activeElement && document.activeElement.type === "radio";
    var d = decide({
      hasError: hasError,
      recentManual: now() - lastManual,
      keyboardBrowse: browse,
      top: rect.top,
      bottom: rect.bottom,
      vh: window.innerHeight || document.documentElement.clientHeight,
      align: id ? "start" : "center"
    });
    if (d.consume) for (var i = 0; i < ORDER.length; i++) { done[ORDER[i]] = true; if (ORDER[i] === step) break; }
    if (!d.go) return;
    var behavior = reduced() ? "auto" : "smooth";
    // A text field is focused only after a pointer click on a device with a keyboard: on a phone it would open the screen keyboard.
    if (id === "s2" && !touchDevice() && now() - lastPointerAt < 1000) {
      var n = document.getElementById("name");
      if (n && !n.value) { try { n.focus({ preventScroll: true }); } catch (e) { n.focus(); } }
    }
    try { el.scrollIntoView({ behavior: behavior, block: id ? "start" : "center" }); } catch (e) { el.scrollIntoView(); }
  }

  form.addEventListener("change", function (e) {
    if (e && e.target && e.target.name === "study") showStudy(e.target.value);
    update();
    if (hasError) return;
    var step = nextStep(formState(), done);
    if (step) go(step);
  });
  // With this script the declarations of the chosen study are switched in the page, so the server needs no "show this study" step:
  // the field that asks for it (no-script participants only) is not sent.
  var shown = form.querySelector("input[name=shown]");
  if (shown) shown.disabled = true;
  update();
})();
