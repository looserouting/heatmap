(function () {
  "use strict";

  // ── DOM references ──────────────────────────────────────────────
  const urlSelect = document.getElementById("url-select");
  const btnLoad = document.getElementById("btn-load");
  const opacitySlider = document.getElementById("opacity");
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
    this.width = 0;
    this.height = 0;
    this.max = 1;
    this.data = [];
    this.radius = 25;
    this.blur = 15;
    this._alphaCanvas = null;
    this._alphaCtx = null;
    this._blurCanvas = null;
    this._blurCtx = null;
    this._alphaPixels = null;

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

    var pad = Math.ceil(this.blur * 3);
    this._alphaCanvas = document.createElement("canvas");
    this._alphaCanvas.width = w + pad * 2;
    this._alphaCanvas.height = h + pad * 2;
    this._alphaCtx = this._alphaCanvas.getContext("2d");

    this._blurCanvas = document.createElement("canvas");
    this._blurCanvas.width = w;
    this._blurCanvas.height = h;
    this._blurCtx = this._blurCanvas.getContext("2d");

    this._alphaPixels = null;
  };

  SimpleHeat.prototype.add = function (x, y) {
    if (!Number.isFinite(x) || !Number.isFinite(y)) return;
    this.data.push({ x: Math.round(x), y: Math.round(y) });
  };

  SimpleHeat.prototype.clear = function () {
    this.data.length = 0;
    this._alphaPixels = null;
  };

  SimpleHeat.prototype._renderAlpha = function () {
    var w = this.width;
    var h = this.height;
    var pad = Math.ceil(this.blur * 3);
    var actx = this._alphaCtx;

    actx.setTransform(1, 0, 0, 1, 0, 0);
    actx.clearRect(0, 0, this._alphaCanvas.width, this._alphaCanvas.height);

    // Punkte mit Padding zeichnen, damit der Blur am Rand nicht abgeschnitten wird
    for (var i = 0; i < this.data.length; i++) {
      var p = this.data[i];
      var x = p.x + pad;
      var y = p.y + pad;
      var radGrad = actx.createRadialGradient(x, y, 0, x, y, this.radius);
      radGrad.addColorStop(0, "rgba(0,0,0,1)");
      radGrad.addColorStop(1, "rgba(0,0,0,0)");
      actx.fillStyle = radGrad;
      actx.beginPath();
      actx.arc(x, y, this.radius, 0, 2 * Math.PI);
      actx.fill();
    }

    // 1:1 mit Offset -pad zeichnen (kein Skalieren/Verschieben der Koordinaten)
    var bctx = this._blurCtx;
    bctx.setTransform(1, 0, 0, 1, 0, 0);
    bctx.clearRect(0, 0, w, h);
    bctx.filter = "blur(" + this.blur + "px)";
    bctx.drawImage(this._alphaCanvas, -pad, -pad);
    bctx.filter = "none";

    var imgData = bctx.getImageData(0, 0, w, h);
    var pixels = imgData.data;
    var max = 1;
    for (var j = 3; j < pixels.length; j += 4) {
      if (pixels[j] > max) max = pixels[j];
    }
    this.max = max;
    this._alphaPixels = pixels;
  };

  SimpleHeat.prototype._applyColors = function (opacity) {
    var w = this.width;
    var h = this.height;
    if (w === 0 || h === 0) return;
    var pixels = this._alphaPixels;
    if (!pixels) return;

    var ctx = this.ctx;
    var max = this.max || 1;
    var op = opacity != null ? Math.min(Math.max(opacity, 0), 1) : 0.7;

    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.globalAlpha = 1;
    ctx.clearRect(0, 0, w, h);

    var outData = ctx.createImageData(w, h);
    var outPixels = outData.data;
    for (var k = 0; k < pixels.length; k += 4) {
      var rawAlpha = pixels[k + 3];
      if (rawAlpha === 0) continue;
      var alpha = Math.min(rawAlpha / max, 1);
      var color = this._getColor(alpha);
      outPixels[k] = color[0];
      outPixels[k + 1] = color[1];
      outPixels[k + 2] = color[2];
      outPixels[k + 3] = Math.round(alpha * 255 * op);
    }
    ctx.putImageData(outData, 0, 0);
  };

  SimpleHeat.prototype.draw = function (opacity) {
    if (this.width === 0 || this.height === 0) return;
    if (this.data.length === 0) {
      this.ctx.clearRect(0, 0, this.width, this.height);
      this._alphaPixels = null;
      return;
    }
    this._renderAlpha();
    this._applyColors(opacity);
  };

  // Nur Farben neu auftragen (z.B. Opacity-Slider), ohne Blur neu zu berechnen
  SimpleHeat.prototype.redraw = function (opacity) {
    if (this._alphaPixels) {
      this._applyColors(opacity);
    } else {
      this.draw(opacity);
    }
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
    var named = {
      blue: [0, 0, 255],
      cyan: [0, 255, 255],
      lime: [0, 255, 0],
      yellow: [255, 255, 0],
      red: [255, 0, 0],
    };
    return named[str.toLowerCase()] || [0, 0, 0];
  };

  // ── Application state ───────────────────────────────────────────
  var heat = new SimpleHeat(canvas);
  var loadToken = 0;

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

  function clearCanvas() {
    var ctx = canvas.getContext("2d");
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    heat.clear();
    screenshotImg.style.display = "none";
    legend.style.display = "none";
    statsDiv.style.display = "none";
    statsDiv.textContent = "";
  }

  function loadImageInto(img, src) {
    return new Promise(function (resolve, reject) {
      function cleanup() {
        img.onload = null;
        img.onerror = null;
      }
      img.onload = function () {
        cleanup();
        resolve(img);
      };
      img.onerror = function () {
        cleanup();
        reject(new Error("Screenshot konnte nicht geladen werden"));
      };
      img.src = src;
    });
  }

  function addStat(text) {
    var span = document.createElement("span");
    span.textContent = text;
    statsDiv.appendChild(span);
  }

  // ── Heatmap rendern ────────────────────────────────────────────
  async function loadHeatmap() {
    var url = urlSelect.value;
    if (!url) {
      showError("Bitte wähle eine URL aus.");
      return;
    }

    var token = ++loadToken;
    showLoading(true);
    hideError();
    emptyState.style.display = "none";
    clearCanvas();

    try {
      // Screenshot- und Klickdaten parallel anfordern
      var responses = await Promise.all([
        fetch("/api/screenshot?url=" + encodeURIComponent(url)),
        fetch("/api/clicks?url=" + encodeURIComponent(url)),
      ]);
      if (token !== loadToken) return;

      var ssResp = responses[0];
      var clicksResp = responses[1];

      if (!ssResp.ok) {
        var errText = await ssResp.text();
        throw new Error("Screenshot-Fehler: " + errText);
      }
      if (!clicksResp.ok) throw new Error("Klickdaten-Fehler");

      var ssData = await ssResp.json();
      var clicks = await clicksResp.json();
      if (token !== loadToken) return;

      if (!Array.isArray(clicks) || clicks.length === 0) {
        emptyState.style.display = "block";
        showLoading(false);
        return;
      }

      screenshotImg.style.display = "block";
      await loadImageInto(screenshotImg, ssData.path);
      if (token !== loadToken) return;

      var imgW = screenshotImg.naturalWidth;
      var imgH = screenshotImg.naturalHeight;
      if (!imgW || !imgH) throw new Error("Screenshot ist leer");

      canvas.width = imgW;
      canvas.height = imgH;
      canvas.style.width = imgW + "px";
      canvas.style.height = imgH + "px";
      heat.setSize(imgW, imgH);

      for (var i = 0; i < clicks.length; i++) {
        var c = clicks[i];
        if (!Number.isFinite(c.x) || !Number.isFinite(c.y)) continue;
        var x = c.x;
        var y = c.y;
        // Auf Screenshot-Größe normalisieren (unterschiedliche Viewports/Seitenbreiten)
        if (typeof c.pageWidth === "number" && c.pageWidth > 0) {
          x = (c.x / c.pageWidth) * imgW;
        }
        if (typeof c.pageHeight === "number" && c.pageHeight > 0) {
          y = (c.y / c.pageHeight) * imgH;
        }
        if (x >= 0 && y >= 0 && x <= imgW && y <= imgH) {
          heat.add(x, y);
        }
      }

      heat.draw(opacitySlider.value / 100);

      legend.style.display = "flex";
      statsDiv.style.display = "flex";
      addStat("Clicks: " + clicks.length);
      addStat("Seite: " + url);
      var lastTs = new Date(clicks[0].timestamp);
      if (!isNaN(lastTs.getTime())) {
        addStat("Letzter: " + lastTs.toLocaleString());
      }

      showLoading(false);
    } catch (err) {
      if (token !== loadToken) return;
      console.error("❌ Heatmap laden fehlgeschlagen:", err);
      clearCanvas();
      showError(err && err.message ? err.message : "Unbekannter Fehler");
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
    legend.style.display = "none";
    statsDiv.style.display = "none";
  }

  function hideError() {
    errorDiv.classList.remove("visible");
  }

  // ── Event-Listener ───────────────────────────────────────────────
  btnLoad.addEventListener("click", loadHeatmap);

  opacitySlider.addEventListener("input", function () {
    var opacity = parseFloat(opacitySlider.value) / 100;
    heat.redraw(opacity);
  });

  // URL-Dropdown bei Focus neu laden
  urlSelect.addEventListener("focus", function () {
    loadUrls();
  });

  // URL-Dropdown bei Seitenladung initial laden
  loadUrls();
})();
