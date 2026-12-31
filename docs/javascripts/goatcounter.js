// Counts page views and clicks on links to other sites with our own
// GoatCounter: no cookies, no third party.
(function () {
  "use strict";
  // Not in a local preview or a fork.
  if (window.location.hostname !== "docs.herro.me") return;

  var base = "https://gc.herro.me";
  var firstPage = true;
  window.goatcounter = { no_onload: true, endpoint: base + "/count" };

  function countPage() {
    window.goatcounter.count({
      path: window.location.pathname,
      referrer: firstPage ? document.referrer : "",
    });
    firstPage = false;
  }

  // One listener on the document also covers links that instant navigation adds
  // later. The query and fragment are dropped, so one target is one row.
  function countClick(event) {
    if (event.type === "auxclick" && event.button !== 1) return;
    var link = event.target.closest && event.target.closest("a[href]");
    if (!link || !/^https?:$/.test(link.protocol)) return;
    if (link.hostname === window.location.hostname) return;
    window.goatcounter.count({
      event: true,
      path: "click: " + link.hostname + link.pathname.replace(/\/$/, ""),
      title: link.textContent.trim().slice(0, 100) || link.hostname,
    });
  }

  var script = document.createElement("script");
  script.async = true;
  script.src = base + "/count.js";
  script.addEventListener("load", function () {
    // Instant navigation swaps pages without a load event. document$ emits for
    // the first page and for every page after it. The standalone lesson pages
    // are plain HTML and do not have it.
    if (window.document$) window.document$.subscribe(countPage);
    else countPage();
    document.addEventListener("click", countClick, true);
    document.addEventListener("auxclick", countClick, true);
  });
  document.head.appendChild(script);
})();
