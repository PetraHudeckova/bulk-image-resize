/*
 * resizer.js — decoding, geometry and re-encoding. No DOM knowledge here.
 */
(function (global) {
  'use strict';

  var CANVAS_FORMATS = ['image/jpeg', 'image/png', 'image/webp'];

  /* Formats the canvas cannot re-encode are normalised to PNG. */
  function normaliseFormat(sourceType, requested) {
    if (requested && requested !== 'keep') { return requested; }
    return CANVAS_FORMATS.indexOf(sourceType) !== -1 ? sourceType : 'image/png';
  }

  function extensionFor(mime) {
    switch (mime) {
      case 'image/jpeg': return 'jpg';
      case 'image/png': return 'png';
      case 'image/webp': return 'webp';
      default: return (mime.split('/')[1] || 'img').replace(/[^a-z0-9]/gi, '');
    }
  }

  /**
   * Decode a file into an ImageBitmap, honouring EXIF orientation where the
   * browser supports it. Falls back to an <img> element for SVG and for
   * browsers without createImageBitmap file support.
   */
  function decode(file) {
    if (global.createImageBitmap) {
      return createImageBitmap(file, { imageOrientation: 'from-image' })
        .catch(function () { return decodeViaElement(file); });
    }
    return decodeViaElement(file);
  }

  function decodeViaElement(file) {
    return new Promise(function (resolve, reject) {
      var url = URL.createObjectURL(file);
      var img = new Image();
      img.onload = function () {
        URL.revokeObjectURL(url);
        // SVGs may report 0×0 when they carry no intrinsic size.
        var width = img.naturalWidth || 1000;
        var height = img.naturalHeight || 1000;
        resolve({ source: img, width: width, height: height, close: function () {} });
      };
      img.onerror = function () {
        URL.revokeObjectURL(url);
        reject(new Error('Unsupported or corrupt image'));
      };
      img.src = url;
    });
  }

  function asSource(decoded) {
    if (decoded && decoded.source) { return decoded; }
    return {
      source: decoded,
      width: decoded.width,
      height: decoded.height,
      close: function () { if (decoded.close) { decoded.close(); } }
    };
  }

  /**
   * Work out target canvas size and the source rectangle to sample from.
   * @returns {{width: number, height: number, sx: number, sy: number, sw: number, sh: number}}
   */
  function computeGeometry(srcW, srcH, opts) {
    var boxW = opts.width > 0 ? opts.width : 0;
    var boxH = opts.height > 0 ? opts.height : 0;
    var full = { sx: 0, sy: 0, sw: srcW, sh: srcH };
    var ratio;

    switch (opts.mode) {
      case 'scale': {
        var factor = Math.max(0.01, (opts.scale || 100) / 100);
        return Object.assign({
          width: Math.max(1, Math.round(srcW * factor)),
          height: Math.max(1, Math.round(srcH * factor))
        }, full);
      }

      case 'longest': {
        var limit = opts.longest > 0 ? opts.longest : Math.max(srcW, srcH);
        ratio = limit / Math.max(srcW, srcH);
        if (opts.noUpscale) { ratio = Math.min(ratio, 1); }
        return Object.assign({
          width: Math.max(1, Math.round(srcW * ratio)),
          height: Math.max(1, Math.round(srcH * ratio))
        }, full);
      }

      case 'stretch': {
        return Object.assign({
          width: Math.max(1, boxW || srcW),
          height: Math.max(1, boxH || srcH)
        }, full);
      }

      case 'cover': {
        var tw = boxW || srcW;
        var th = boxH || srcH;
        var cover = Math.max(tw / srcW, th / srcH);
        // Sample the largest centred rectangle with the target aspect ratio.
        var sw = Math.min(srcW, Math.round(tw / cover));
        var sh = Math.min(srcH, Math.round(th / cover));
        return {
          width: Math.max(1, tw),
          height: Math.max(1, th),
          sx: Math.max(0, Math.round((srcW - sw) / 2)),
          sy: Math.max(0, Math.round((srcH - sh) / 2)),
          sw: Math.max(1, sw),
          sh: Math.max(1, sh)
        };
      }

      case 'contain':
      default: {
        var rw = boxW ? boxW / srcW : Infinity;
        var rh = boxH ? boxH / srcH : Infinity;
        ratio = Math.min(rw, rh);
        if (!isFinite(ratio)) { ratio = 1; }
        if (opts.noUpscale) { ratio = Math.min(ratio, 1); }
        return Object.assign({
          width: Math.max(1, Math.round(srcW * ratio)),
          height: Math.max(1, Math.round(srcH * ratio))
        }, full);
      }
    }
  }

  function makeCanvas(width, height) {
    if (global.OffscreenCanvas) { return new OffscreenCanvas(width, height); }
    var canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    return canvas;
  }

  function context(canvas) {
    var ctx = canvas.getContext('2d');
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = 'high';
    return ctx;
  }

  /**
   * Draw src → target size. Large reductions are done in halving steps because
   * a single big downscale samples too few source pixels and looks aliased.
   */
  function drawScaled(source, geo, targetCanvas) {
    var stepW = geo.sw;
    var stepH = geo.sh;
    var current = source;
    var sx = geo.sx, sy = geo.sy, sw = geo.sw, sh = geo.sh;

    while (stepW > geo.width * 2 && stepH > geo.height * 2) {
      stepW = Math.max(geo.width, Math.floor(stepW / 2));
      stepH = Math.max(geo.height, Math.floor(stepH / 2));
      var step = makeCanvas(stepW, stepH);
      context(step).drawImage(current, sx, sy, sw, sh, 0, 0, stepW, stepH);
      current = step;
      sx = 0; sy = 0; sw = stepW; sh = stepH;
    }

    context(targetCanvas).drawImage(current, sx, sy, sw, sh, 0, 0, geo.width, geo.height);
  }

  function toBlob(canvas, type, quality) {
    if (canvas.convertToBlob) {
      return canvas.convertToBlob({ type: type, quality: quality });
    }
    return new Promise(function (resolve, reject) {
      canvas.toBlob(function (blob) {
        blob ? resolve(blob) : reject(new Error('Encoding to ' + type + ' failed'));
      }, type, quality);
    });
  }

  /**
   * Resize one file.
   * @param {File} file
   * @param {object} opts mode, width, height, scale, longest, noUpscale,
   *                      format, quality (0–1), background
   * @returns {Promise<{blob: Blob, width: number, height: number, type: string, ext: string}>}
   */
  function resize(file, opts) {
    return decode(file).then(function (raw) {
      var decoded = asSource(raw);
      try {
        var geo = computeGeometry(decoded.width, decoded.height, opts);
        var type = normaliseFormat(file.type, opts.format);
        var canvas = makeCanvas(geo.width, geo.height);

        // JPEG has no alpha channel: paint a background so transparency does
        // not come out as black.
        if (type === 'image/jpeg') {
          var ctx = context(canvas);
          ctx.fillStyle = opts.background || '#ffffff';
          ctx.fillRect(0, 0, geo.width, geo.height);
        }

        drawScaled(decoded.source, geo, canvas);

        var quality = type === 'image/png' ? undefined : opts.quality;
        return toBlob(canvas, type, quality).then(function (blob) {
          // Some browsers silently fall back to PNG for unsupported types.
          var actual = blob.type || type;
          return {
            blob: blob,
            width: geo.width,
            height: geo.height,
            type: actual,
            ext: extensionFor(actual)
          };
        });
      } finally {
        decoded.close();
      }
    });
  }

  global.BIRResizer = {
    resize: resize,
    decode: decode,
    computeGeometry: computeGeometry,
    extensionFor: extensionFor,
    normaliseFormat: normaliseFormat
  };
})(window);
