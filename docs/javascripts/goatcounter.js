// Counts page views with our own GoatCounter: no cookies, no third party.
(function () {
  "use strict";
  // Not in a local preview or a fork.
  if (window.location.hostname !== "docs.herro.me") return;

  var base = "https://gc.herro.me";
  var firstPage = true;
  window.goatcounter = { no_onload: true, endpoint: base + "/count" };

  var script = document.createElement("script");
  script.async = true;
  script.src = base + "/count.js";
  script.addEventListener("load", function () {
    // Instant navigation swaps pages without a load event. document$ emits for
    // the first page and for every page after it.
    document$.subscribe(function () {
      window.goatcounter.count({
        path: window.location.pathname,
        referrer: firstPage ? document.referrer : "",
      });
      firstPage = false;
    });
  });
  document.head.appendChild(script);
})();
