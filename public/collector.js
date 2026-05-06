(function () {
  "use strict";

  // Konfiguration – wird vom serverseitig ausgelieferten Script-Setup überschrieben
  var endpoint =
    document.currentScript?.getAttribute("data-endpoint") ||
    window.HEATMAP_ENDPOINT ||
    "/click-data";

  var batchInterval =
    parseInt(
      document.currentScript?.getAttribute("data-batch-interval") ||
        window.HEATMAP_BATCH_INTERVAL,
      10
    ) || 500;

  // Session-ID (bleibt über Reloads erhalten)
  var sessionId = sessionStorage.getItem("_hm_sid");
  if (!sessionId) {
    sessionId =
      crypto.randomUUID?.() ||
      "s" + Date.now().toString(36) + Math.random().toString(36).slice(2, 10);
    sessionStorage.setItem("_hm_sid", sessionId);
  }

  var buffer = [];

  function flush() {
    if (buffer.length === 0) return;
    var batch = buffer.splice(0, buffer.length);
    fetch(endpoint, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(batch),
    }).catch(function (err) {
      // silently ignore network errors in production
      console.warn("[heatmap] send failed:", err.message);
    });
  }

  function collect(event) {
    buffer.push({
      url: window.location.href,
      x: event.pageX,
      y: event.pageY,
      pageWidth: document.documentElement.scrollWidth,
      pageHeight: document.documentElement.scrollHeight,
      viewportWidth: window.innerWidth,
      viewportHeight: window.innerHeight,
      sessionId: sessionId,
      timestamp: new Date().toISOString(),
    });
  }

  document.addEventListener("click", collect, { passive: true });
  setInterval(flush, batchInterval);

  // Bei Seitenverlassen sofort flushen
  window.addEventListener("beforeunload", flush);
  // Auch bei visibilitychange, da beforeunload nicht immer feuert
  document.addEventListener("visibilitychange", function () {
    if (document.visibilityState === "hidden") flush();
  });
})();