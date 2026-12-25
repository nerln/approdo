// Optional improvement of the month calendar: shift-click ticks a range of days, the weekday boxes tick straight away and the count of
// ticked days is live. Without this file everything works the same: the ticks go to the server in one form and the weekday boxes are a
// GET form that comes back with those days already ticked.
// On a narrow screen the panel of the day is far below the calendar: after a tap on a day the page goes there. Not when there is a message
// to read at the top, nor when the address asks for a place of its own.
(function () {
  var q = new URLSearchParams(location.search);
  var title = document.getElementById("day-title"), cal = document.getElementById("cal-form");
  if (!title || !cal || !q.get("day") || q.get("m") || location.hash) return;
  if (title.getBoundingClientRect().top > cal.getBoundingClientRect().bottom) title.scrollIntoView();
})();
(function () {
  var form = document.getElementById("cal-form");
  if (!form) return;
  var boxes = Array.prototype.slice.call(form.querySelectorAll("input[name=d]"));
  var out = document.getElementById("bulk-count");
  var last = -1;

  function count() {
    if (!out) return;
    var n = boxes.filter(function (b) { return b.checked; }).length;
    var t = n === 0 ? form.getAttribute("data-none") : n === 1 ? form.getAttribute("data-one") : form.getAttribute("data-many").replace("{n}", String(n));
    out.textContent = t;
  }

  form.addEventListener("click", function (e) {
    var i = boxes.indexOf(e.target);
    if (i < 0) return;
    if (e.shiftKey && last >= 0) {
      var from = Math.min(i, last), to = Math.max(i, last);
      for (var k = from; k <= to; k++) boxes[k].checked = e.target.checked;
    }
    last = i;
    count();
  });
  form.addEventListener("change", count);

  var pattern = document.querySelector("form.pattern-form");
  if (pattern) {
    pattern.addEventListener("submit", function (e) {
      var days = Array.prototype.slice.call(pattern.querySelectorAll("input[name=wd]:checked")).map(function (b) { return Number(b.value); });
      if (!days.length) return; // nothing chosen: let the form go to the server, as it does without this script
      e.preventDefault();
      boxes.forEach(function (b) {
        var d = new Date(b.value + "T00:00:00Z").getUTCDay();
        if (days.indexOf(d) >= 0) b.checked = true;
      });
      count();
    });
  }
  count();
})();
