(function () {
  "use strict";

  // Konfiguration – data-endpoint überschreibt window.HEATMAP_ENDPOINT,
  // ansonsten wird der Endpoint vom Script-Ursprung abgeleitet.
  var script = document.currentScript;
  var scriptSrc = script && script.src;
  var configuredEndpoint =
    (script && script.getAttribute("data-endpoint")) || window.HEATMAP_ENDPOINT;

  var endpoint;
  if (configuredEndpoint) {
    endpoint = configuredEndpoint;
  } else if (scriptSrc) {
    try {
      endpoint = new URL("/click-data", scriptSrc).href;
    } catch (e) {
      endpoint = "/click-data";
    }
  } else {
    endpoint = "/click-data";
  }

  var batchInterval =
    parseInt(
      (script && script.getAttribute("data-batch-interval")) ||
        window.HEATMAP_BATCH_INTERVAL,
      10
    ) || 500;

  var MAX_BUFFER_SIZE = 500;

  function generateSessionId() {
    if (window.crypto && typeof window.crypto.randomUUID === "function") {
      return window.crypto.randomUUID();
    }
    return "s" + Date.now().toString(36) + Math.random().toString(36).slice(2, 10);
  }

  // Session-ID (bleibt über Reloads erhalten); Storage-Zugriff kann
  // in iframes / bei blockierten Cookies fehlschlagen
  var memorySessionId = null;
  var sessionId = (function () {
    try {
      var existing = sessionStorage.getItem("_hm_sid");
      if (existing) return existing;
      var id = generateSessionId();
      sessionStorage.setItem("_hm_sid", id);
      return id;
    } catch (e) {
      memorySessionId = generateSessionId();
      return memorySessionId;
    }
  })();

  function requeue(items) {
    // Fehlgeschlagenen (älteren) Batch vor aktuellen Puffer legen, Puffergröße begrenzen
    var merged = items.concat(buffer);
    if (merged.length > MAX_BUFFER_SIZE) {
      merged = merged.slice(merged.length - MAX_BUFFER_SIZE);
    }
    buffer = merged;
  }

  var buffer = [];

  function flush() {
    if (buffer.length === 0) return;
    var batch = buffer;
    buffer = [];
    var body = JSON.stringify(batch);

    fetch(endpoint, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: body,
      // keepalive, damit der Request beim Verlassen der Seite nicht abgebrochen wird
      // (Browser-Limit: ~64 KB Body)
      keepalive: body.length < 60000,
    })
      .then(function (resp) {
        if (!resp.ok) {
          // Bei Rate-Limit oder Serverfehler erneut versuchen; bei 4xx verwerfen
          if (resp.status === 429 || resp.status >= 500) {
            requeue(batch);
          } else {
            console.warn("[heatmap] send failed with status", resp.status);
          }
        }
      })
      .catch(function (err) {
        requeue(batch);
        console.warn("[heatmap] send failed:", err && err.message);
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
    if (buffer.length > MAX_BUFFER_SIZE) {
      buffer.splice(0, buffer.length - MAX_BUFFER_SIZE);
    }
  }

  document.addEventListener("click", collect, { passive: true });
  setInterval(flush, batchInterval);

  // Bei Seitenverlassen sofort flushen
  window.addEventListener("beforeunload", flush);
  window.addEventListener("pagehide", flush);
  // Auch bei visibilitychange, da beforeunload nicht immer feuert
  document.addEventListener("visibilitychange", function () {
    if (document.visibilityState === "hidden") flush();
  });
})();
