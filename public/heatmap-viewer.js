(function () {
  "use strict";

  // ── DOM references ──────────────────────────────────────────────
  const urlSelect = document.getElementById("url-select");
  const btnLoad = document.getElementById("btn-load");
  const opacitySlider = document.getElementById("opacity");
  const viewer = document.getElementById("viewer");
  const screenshotImg = document.getElementById("screenshot");
  const canvas = document.getElementById("heatmap-canvas");
  const loading = document.getElementById("loading");
  const errorDiv = document.getElementById("error");
  const emptyState = document.getElementById("empty-state");
  const legend = document.getElementById("legend");
  const statsDiv = document.getElementById("stats");

  // ── SimpleHeat implementation (embedded, no external dependency) ─
  function SimpleHeat(canvas) {
    this.canvas = canvas;
    this.ctx = canvas.getContext("2d");
    this.width = canvas.width || 0;
    this.height = canvas.height || 0;
    this.max = 1;
    this.data = [];
    this.radius = 25;
    this.blur = 15;

    this.gradient = {
      0.4: "blue",
      0.6: "cyan",
      0.7: "lime",
      0.8: "yellow",
      1.0: "red",
    };
  }

  SimpleHeat.prototype.setSize = function (w, h) {
    this.canvas.width = w;
    this.canvas.height = h;
    this.width = w;
    this.height = h;
  };

  SimpleHeat.prototype.add = function (x, y) {
    this.data.push({ x: Math.round(x), y: Math.round(y) });
  };

  SimpleHeat.prototype.clear = function () {
    this.data.length = 0;
  };

  SimpleHeat.prototype._drawAlpha = function () {
    var ctx = this.ctx;
    var canvas = this.canvas;
    var data = this.data;
    var radius = this.radius;
    var blur = this.blur;
    var w = this.width;
    var h = this.height;

    // Resetze Canvas
    ctx.clearRect(0, 0, w, h);

    // Zu einem Offscreen-Canvas zeichnen, um die Alpha-Überlagerung zu berechnen
    var offCanvas = document.createElement("canvas");
    offCanvas.width = w;
    offCanvas.height = h;
    var offCtx = offCanvas.getContext("2d");

    // Radialen Gradienten als Punkt malen
    for (var i = 0; i < data.length; i++) {
      var p = data[i];
      var radGrad = offCtx.createRadialGradient(p.x, p.y, 0, p.x, p.y, radius);
      radGrad.addColorStop(0, "rgba(0,0,0,1)");
      radGrad.addColorStop(1, "rgba(0,0,0,0)");
      offCtx.fillStyle = radGrad;
      offCtx.beginPath();
      offCtx.arc(p.x, p.y, radius, 0, 2 * Math.PI);
      offCtx.fill();
    }

    // Blur anwenden über StackBlur-artiges Box-Blur
    // Vereinfacht: Wir nutzen den built-in Filter
    ctx.filter = "blur(" + blur + "px)";
    ctx.drawImage(offCanvas, -blur * 2, -blur * 2, w + blur * 4, h + blur * 4);
    ctx.filter = "none";
  };

  SimpleHeat.prototype._colorize = function (alphaOutput, colorOutput) {
    var alphaCtx = alphaOutput.getContext("2d");
    var colorCtx = colorOutput.getContext("2d");
    var w = this.width;
    var h = this.height;
    var imgData = alphaCtx.getImageData(0, 0, w, h);
    var pixels = imgData.data;
    var max = this.max;

    // Finde tatsächliches Maximum
    if (max === 0) {
      var m = 0;
      for (var i = 3; i < pixels.length; i += 4) {
        m = Math.max(m, pixels[i]);
      }
      max = m > 0 ? m : 1;
      this.max = max;
    }

    // Colorize
    var outData = colorCtx.createImageData(w, h);
    var outPixels = outData.data;

    for (var j = 0; j < pixels.length; j += 4) {
      var alpha = pixels[j + 3] / max;
      var color = this._getColor(alpha);
      outPixels[j] = color[0];
      outPixels[j + 1] = color[1];
      outPixels[j + 2] = color[2];
      outPixels[j + 3] = Math.round(Math.min(alpha, 1) * 255);
    }

    colorCtx.putImageData(outData, 0, 0);
  };

  SimpleHeat.prototype._getColor = function (value) {
    var stops = Object.keys(this.gradient)
      .map(Number)
      .sort(function (a, b) {
        return a - b;
      });

    if (value <= stops[0]) return SimpleHeat._parseColor(this.gradient[stops[0]]);
    if (value >= stops[stops.length - 1])
      return SimpleHeat._parseColor(this.gradient[stops[stops.length - 1]]);

    for (var i = 0; i < stops.length - 1; i++) {
      if (value >= stops[i] && value <= stops[i + 1]) {
        var t = (value - stops[i]) / (stops[i + 1] - stops[i]);
        var c0 = SimpleHeat._parseColor(this.gradient[stops[i]]);
        var c1 = SimpleHeat._parseColor(this.gradient[stops[i + 1]]);
        return [
          Math.round(c0[0] + (c1[0] - c0[0]) * t),
          Math.round(c0[1] + (c1[1] - c0[1]) * t),
          Math.round(c0[2] + (c1[2] - c0[2]) * t),
        ];
      }
    }
    return [0, 0, 0];
  };

  SimpleHeat._parseColor = function (str) {
    var m;
    if ((m = str.match(/^#([0-9a-f]{6})$/i))) {
      return [
        parseInt(m[1].substr(0, 2), 16),
        parseInt(m[1].substr(2, 2), 16),
        parseInt(m[1].substr(4, 2), 16),
      ];
    }
    // Named colors
    var named = {
      blue: [0, 0, 255],
      cyan: [0, 255, 255],
      lime: [0, 255, 0],
      yellow: [255, 255, 0],
      red: [255, 0, 0],
    };
    return named[str.toLowerCase()] || [0, 0, 0];
  };

  SimpleHeat.prototype.draw = function (opacity) {
    var w = this.width;
    var h = this.height;
    if (w === 0 || h === 0 || this.data.length === 0) return;

    // Schritt 1: Alpha-Daten auf temporäres Canvas zeichnen
    var alphaCanvas = document.createElement("canvas");
    alphaCanvas.width = w;
    alphaCanvas.height = h;
    var alphaCtx = alphaCanvas.getContext("2d");
    alphaCtx.globalAlpha = 1;

    // Zeichne jeden Punkt
    for (var i = 0; i < this.data.length; i++) {
      var p = this.data[i];
      var radGrad = alphaCtx.createRadialGradient(p.x, p.y, 0, p.x, p.y, this.radius);
      radGrad.addColorStop(0, "rgba(0,0,0,1)");
      radGrad.addColorStop(1, "rgba(0,0,0,0)");
      alphaCtx.fillStyle = radGrad;
      alphaCtx.beginPath();
      alphaCtx.arc(p.x, p.y, this.radius, 0, 2 * Math.PI);
      alphaCtx.fill();
    }

    // Blur anwenden
    var blurredCanvas = document.createElement("canvas");
    blurredCanvas.width = w;
    blurredCanvas.height = h;
    var blurredCtx = blurredCanvas.getContext("2d");
    blurredCtx.filter = "blur(" + this.blur + "px)";
    blurredCtx.drawImage(alphaCanvas, -this.blur * 2, -this.blur * 2, w + this.blur * 4, h + this.blur * 4);
    blurredCtx.filter = "none";

    // Max berechnen
    var imgData = blurredCtx.getImageData(0, 0, w, h);
    var pixels = imgData.data;
    var max = 1;
    for (var j = 3; j < pixels.length; j += 4) {
      max = Math.max(max, pixels[j]);
    }
    this.max = max;

    // Colorize auf Ziel-Canvas
    var ctx = this.ctx;
    ctx.globalAlpha = opacity != null ? opacity : 0.7;
    ctx.clearRect(0, 0, w, h);

    var outData = ctx.createImageData(w, h);
    var outPixels = outData.data;
    for (var k = 0; k < pixels.length; k += 4) {
      var alpha = pixels[k + 3] / max;
      var color = this._getColor(Math.min(alpha, 1));
      outPixels[k] = color[0];
      outPixels[k + 1] = color[1];
      outPixels[k + 2] = color[2];
      outPixels[k + 3] = Math.round(Math.min(alpha, 1) * 255 * (opacity != null ? opacity : 0.7));
    }
    ctx.putImageData(outData, 0, 0);
    ctx.globalAlpha = 1;
  };

  // ── Application state ───────────────────────────────────────────
  var heat = new SimpleHeat(canvas);

  // ── URL dropdown laden ──────────────────────────────────────────
  async function loadUrls() {
    try {
      var resp = await fetch("/api/urls");
      if (!resp.ok) throw new Error("Server-Fehler");
      var urls = await resp.json();
      var currentValue = urlSelect.value;
      urlSelect.innerHTML = '<option value="">-- Seite wählen --</option>';
      for (var i = 0; i < urls.length; i++) {
        var opt = document.createElement("option");
        opt.value = urls[i].url;
        opt.textContent = urls[i].url + " (" + urls[i].count + " Klicks)";
        urlSelect.appendChild(opt);
      }
      if (currentValue) urlSelect.value = currentValue;
    } catch (err) {
      console.error("❌ URLs laden fehlgeschlagen:", err);
    }
  }

  // ── Heatmap rendern ────────────────────────────────────────────
  async function loadHeatmap() {
    var url = urlSelect.value;
    if (!url) {
      showError("Bitte wähle eine URL aus.");
      return;
    }

    showLoading(true);
    hideError();
    heat.clear();

    try {
      // Screenshot laden
      var ssResp = await fetch("/api/screenshot?url=" + encodeURIComponent(url));
      if (!ssResp.ok) {
        var errText = await ssResp.text();
        throw new Error("Screenshot-Fehler: " + errText);
      }
      var ssData = await ssResp.json();
      screenshotImg.src = ssData.path;
      screenshotImg.style.display = "block";

      // Klickdaten laden
      var clicksResp = await fetch("/api/clicks?url=" + encodeURIComponent(url));
      if (!clicksResp.ok) throw new Error("Klickdaten-Fehler");
      var clicks = await clicksResp.json();

      if (clicks.length === 0) {
        emptyState.style.display = "block";
        legend.style.display = "none";
        statsDiv.style.display = "none";
        showLoading(false);
        return;
      }

      emptyState.style.display = "none";

      // Warte bis das Bild geladen ist
      screenshotImg.onload = function () {
        var imgW = screenshotImg.naturalWidth;
        var imgH = screenshotImg.naturalHeight;

        canvas.width = imgW;
        canvas.height = imgH;
        canvas.style.width = imgW + "px";
        canvas.style.height = imgH + "px";
        heat.setSize(imgW, imgH);

        for (var i = 0; i < clicks.length; i++) {
          heat.add(clicks[i].x, clicks[i].y);
        }

        heat.draw(opacitySlider.value / 100);

        legend.style.display = "flex";
        statsDiv.style.display = "flex";
        statsDiv.innerHTML =
          "<span>Clicks: " +
          clicks.length +
          "</span>" +
          "<span>Seite: " +
          url +
          "</span>" +
          (clicks.length > 0
            ? "<span>Letzter: " + new Date(clicks[0].timestamp).toLocaleString() + "</span>"
            : "");

        showLoading(false);
      };

      // Falls das Bild bereits im Cache geladen ist
      if (screenshotImg.complete) {
        screenshotImg.onload();
      }
    } catch (err) {
      console.error("❌ Heatmap laden fehlgeschlagen:", err);
      showError(err.message);
      showLoading(false);
    }
  }

  // ── UI-Helfer ────────────────────────────────────────────────────
  function showLoading(visible) {
    if (visible) {
      loading.classList.add("visible");
    } else {
      loading.classList.remove("visible");
    }
    btnLoad.disabled = visible;
  }

  function showError(msg) {
    errorDiv.textContent = msg;
    errorDiv.classList.add("visible");
    emptyState.style.display = "none";
  }

  function hideError() {
    errorDiv.classList.remove("visible");
  }

  // ── Event-Listener ───────────────────────────────────────────────
  btnLoad.addEventListener("click", loadHeatmap);

  opacitySlider.addEventListener("input", function () {
    var opacity = parseFloat(opacitySlider.value) / 100;
    heat.draw(opacity);
  });

  // URL-Dropdown bei Focus neu laden
  urlSelect.addEventListener("focus", function () {
    loadUrls();
  });

  // URL-Dropdown bei Seitenladung initial laden
  loadUrls();
})();