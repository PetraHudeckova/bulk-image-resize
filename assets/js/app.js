/*
 * app.js — UI wiring: file intake, settings, batch processing, downloads.
 */
(function () {
  'use strict';

  var $ = function (id) { return document.getElementById(id); };
  var SETTINGS_KEY = 'bir.settings.v1';
  var THEME_KEY = 'bir.theme';

  var state = {
    items: [],
    seq: 0,
    running: false,
    packing: false
  };

  var els = {
    dropzone: $('dropzone'),
    fileInput: $('fileInput'),
    fileBox: $('fileBox'),
    fileList: $('fileList'),
    fileSummary: $('fileSummary'),
    blankslate: $('blankslate'),
    tabCounter: $('tabCounter'),
    selectAll: $('selectAll'),
    removeSelected: $('removeSelected'),
    clearAll: $('clearAll'),
    processBtn: $('processBtn'),
    resetBtn: $('resetBtn'),
    downloadZip: $('downloadZip'),
    resultFooter: $('resultFooter'),
    resultSummary: $('resultSummary'),
    progressWrap: $('progressWrap'),
    progressBar: $('progressBar'),
    progressText: $('progressText'),
    toast: $('toast'),
    presetList: $('presetList'),
    statCount: $('statCount'),
    statSource: $('statSource'),
    statOutput: $('statOutput'),
    statSaved: $('statSaved')
  };

  var settingIds = ['mode', 'width', 'height', 'scale', 'longest', 'noUpscale',
    'format', 'quality', 'bgColor', 'pattern', 'zipName'];
  var DEFAULTS = {};
  var ZIP_BUTTON_HTML = els.downloadZip.innerHTML;

  /* ------------------------------------------------------------ helpers -- */

  function formatBytes(bytes) {
    if (bytes === 0) { return '0 B'; }
    if (!bytes && bytes !== 0) { return '—'; }
    var units = ['B', 'KB', 'MB', 'GB'];
    var i = Math.min(units.length - 1, Math.floor(Math.log(bytes) / Math.log(1024)));
    var value = bytes / Math.pow(1024, i);
    return (value >= 100 || i === 0 ? Math.round(value) : value.toFixed(1)) + ' ' + units[i];
  }

  function baseName(name) {
    return name.replace(/\.[^./\\]+$/, '');
  }

  /* Strip characters that are illegal in filenames on Windows/macOS/Linux. */
  function sanitise(name) {
    return name
      .replace(/[\\/:*?"<>|]/g, '_')
      .replace(/[\u0000-\u001f]/g, '')
      .replace(/^\.+/, '')
      .trim() || 'image';
  }

  var toastTimer;
  function toast(message) {
    els.toast.textContent = message;
    els.toast.hidden = false;
    clearTimeout(toastTimer);
    toastTimer = setTimeout(function () { els.toast.hidden = true; }, 3200);
  }

  /* ------------------------------------------------------------ settings -- */

  function readSettings() {
    var format = $('format').value;
    return {
      mode: $('mode').value,
      width: parseInt($('width').value, 10) || 0,
      height: parseInt($('height').value, 10) || 0,
      scale: parseInt($('scale').value, 10) || 100,
      longest: parseInt($('longest').value, 10) || 0,
      noUpscale: $('noUpscale').checked,
      format: format,
      quality: (parseInt($('quality').value, 10) || 82) / 100,
      background: $('bgColor').value,
      pattern: $('pattern').value || '{name}-{width}x{height}',
      zipName: sanitise($('zipName').value || 'resized-images')
    };
  }

  function captureDefaults() {
    settingIds.forEach(function (id) {
      var el = $(id);
      DEFAULTS[id] = el.type === 'checkbox' ? el.checked : el.value;
    });
  }

  function applySettings(values) {
    settingIds.forEach(function (id) {
      if (!(id in values)) { return; }
      var el = $(id);
      if (el.type === 'checkbox') { el.checked = !!values[id]; }
      else { el.value = values[id]; }
    });
  }

  function persistSettings() {
    var values = {};
    settingIds.forEach(function (id) {
      var el = $(id);
      values[id] = el.type === 'checkbox' ? el.checked : el.value;
    });
    try { localStorage.setItem(SETTINGS_KEY, JSON.stringify(values)); } catch (e) { /* private mode */ }
  }

  function restoreSettings() {
    try {
      var raw = localStorage.getItem(SETTINGS_KEY);
      if (raw) { applySettings(JSON.parse(raw)); }
    } catch (e) { /* ignore malformed storage */ }
  }

  /* Show only the inputs that matter for the selected mode. */
  function syncSettingVisibility() {
    var mode = $('mode').value;
    document.querySelectorAll('[data-when]').forEach(function (el) {
      el.hidden = el.getAttribute('data-when').split(' ').indexOf(mode) === -1;
    });

    var format = $('format').value;
    var lossy = format === 'image/jpeg' || format === 'image/webp' || format === 'keep';
    $('qualityGroup').hidden = !lossy;
    $('bgGroup').hidden = format !== 'image/jpeg';

    $('scaleOut').textContent = $('scale').value + '%';
    $('qualityOut').textContent = $('quality').value + '%';
  }

  /* --------------------------------------------------------------- intake -- */

  function addFiles(fileList) {
    var accepted = 0;
    Array.prototype.forEach.call(fileList, function (file) {
      if (!/^image\//.test(file.type) && !/\.(jpe?g|png|gif|webp|bmp|svg|avif)$/i.test(file.name)) {
        return;
      }
      var item = {
        id: ++state.seq,
        file: file,
        name: file.name,
        size: file.size,
        width: null,
        height: null,
        selected: true,
        status: 'queued',
        error: null,
        result: null,
        url: URL.createObjectURL(file)
      };
      state.items.push(item);
      accepted++;
    });

    if (!accepted) {
      toast('No supported image files found');
      return;
    }
    render();
    toast(accepted + ' image' + (accepted === 1 ? '' : 's') + ' added');
  }

  function removeItem(id) {
    var index = state.items.findIndex(function (i) { return i.id === id; });
    if (index === -1) { return; }
    releaseItem(state.items[index]);
    state.items.splice(index, 1);
    render();
  }

  function releaseItem(item) {
    if (item.url) { URL.revokeObjectURL(item.url); }
    if (item.resultUrl) { URL.revokeObjectURL(item.resultUrl); }
  }

  function clearAll() {
    state.items.forEach(releaseItem);
    state.items = [];
    render();
  }

  /* -------------------------------------------------------------- render -- */

  function statusLabel(item) {
    switch (item.status) {
      case 'working': return '<span class="State State--working">Resizing…</span>';
      case 'done': return '<span class="State State--done">Done</span>';
      case 'error': return '<span class="State State--error">Failed</span>';
      default: return '<span class="State State--queued">Queued</span>';
    }
  }

  function metaLine(item) {
    var source = (item.width ? item.width + '×' + item.height + ' · ' : '') + formatBytes(item.size);
    if (item.status === 'error') {
      return source + ' <span class="err">· ' + escapeHtml(item.error || 'failed') + '</span>';
    }
    if (item.result) {
      var delta = item.size ? Math.round((1 - item.result.blob.size / item.size) * 100) : 0;
      return source +
        '<span class="arrow">→</span>' +
        '<span class="out">' + item.result.width + '×' + item.result.height +
        ' · ' + formatBytes(item.result.blob.size) +
        (delta > 0 ? ' (−' + delta + '%)' : '') + '</span>';
    }
    return source;
  }

  function escapeHtml(text) {
    return String(text).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }

  function render() {
    var count = state.items.length;
    els.fileBox.hidden = count === 0;
    els.blankslate.hidden = count > 0;
    els.tabCounter.textContent = count;

    var selected = state.items.filter(function (i) { return i.selected; });
    els.fileSummary.textContent = count + ' image' + (count === 1 ? '' : 's') +
      (selected.length !== count ? ' · ' + selected.length + ' selected' : '');
    els.selectAll.checked = count > 0 && selected.length === count;
    els.selectAll.indeterminate = selected.length > 0 && selected.length < count;
    els.processBtn.disabled = state.running || selected.length === 0;

    els.fileList.innerHTML = state.items.map(rowHtml).join('');

    renderStats();
  }

  var ICON_DOWNLOAD = '<svg viewBox="0 0 16 16" width="16" height="16"><path d="M2.75 14A1.75 1.75 0 0 1 1 12.25v-2.5a.75.75 0 0 1 1.5 0v2.5c0 .138.112.25.25.25h10.5a.25.25 0 0 0 .25-.25v-2.5a.75.75 0 0 1 1.5 0v2.5A1.75 1.75 0 0 1 13.25 14Z"/><path d="M7.25 7.689V2a.75.75 0 0 1 1.5 0v5.689l1.97-1.969a.749.749 0 1 1 1.06 1.06l-3.25 3.25a.749.749 0 0 1-1.06 0L4.22 6.78a.749.749 0 1 1 1.06-1.06Z"/></svg>';
  var ICON_REMOVE = '<svg viewBox="0 0 16 16" width="16" height="16"><path d="M2.343 13.657A8 8 0 1 1 13.658 2.343 8 8 0 0 1 2.343 13.657ZM6.03 4.97a.751.751 0 0 0-1.042.018.751.751 0 0 0-.018 1.042L6.94 8 4.97 9.97a.749.749 0 0 0 .326 1.275.749.749 0 0 0 .734-.215L8 9.06l1.97 1.97a.749.749 0 0 0 1.275-.326.749.749 0 0 0-.215-.734L9.06 8l1.97-1.97a.749.749 0 0 0-.326-1.275.749.749 0 0 0-.734.215L8 6.94Z"/></svg>';

  function rowInner(item) {
    return '' +
      '<input type="checkbox" data-action="select"' + (item.selected ? ' checked' : '') +
        ' aria-label="Select ' + escapeHtml(item.name) + '">' +
      '<img class="FileRow-thumb" src="' + (item.resultUrl || item.url) + '" alt="" loading="lazy">' +
      '<div>' +
        '<div class="FileRow-name" title="' + escapeHtml(item.name) + '">' + escapeHtml(item.name) + '</div>' +
        '<div class="FileRow-meta">' + metaLine(item) + '</div>' +
      '</div>' +
      '<div class="FileRow-status">' + statusLabel(item) + '</div>' +
      '<div class="FileRow-actions">' +
        (item.result
          ? '<button class="btn btn-icon" data-action="download" title="Download">' + ICON_DOWNLOAD + '</button>'
          : '') +
        '<button class="btn btn-icon" data-action="remove" title="Remove">' + ICON_REMOVE + '</button>' +
      '</div>';
  }

  function rowHtml(item) {
    return '<li class="FileRow' + (item.status === 'error' ? ' is-error' : '') +
      '" data-id="' + item.id + '">' + rowInner(item) + '</li>';
  }

  /*
   * Patch a single row. Rebuilding the whole list on every completed file
   * makes a 200-image batch quadratic and reloads every thumbnail.
   */
  function updateRow(item) {
    var row = els.fileList.querySelector('.FileRow[data-id="' + item.id + '"]');
    if (!row) { return; }
    row.classList.toggle('is-error', item.status === 'error');
    row.innerHTML = rowInner(item);
  }

  function renderStats() {
    var items = state.items;
    var sourceBytes = items.reduce(function (sum, i) { return sum + i.size; }, 0);
    var done = items.filter(function (i) { return i.result; });
    var outBytes = done.reduce(function (sum, i) { return sum + i.result.blob.size; }, 0);

    els.statCount.textContent = items.length;
    els.statSource.textContent = formatBytes(sourceBytes);

    if (!done.length) {
      els.statOutput.textContent = '—';
      els.statSaved.textContent = '—';
      els.resultFooter.hidden = true;
      els.downloadZip.disabled = true;
      return;
    }


    var doneSource = done.reduce(function (sum, i) { return sum + i.size; }, 0);
    var saved = doneSource - outBytes;
    els.statOutput.textContent = formatBytes(outBytes);
    els.statSaved.textContent = (saved >= 0 ? '' : '+') + formatBytes(Math.abs(saved)) +
      (doneSource ? ' (' + Math.round(Math.abs(saved) / doneSource * 100) + '%)' : '');

    els.resultFooter.hidden = false;
    els.downloadZip.disabled = !!state.packing;
    els.resultSummary.textContent = done.length + ' of ' + items.length + ' ready · ' +
      formatBytes(outBytes) + ' total';
  }

  /* ------------------------------------------------------------ processing -- */

  function outputName(item, index, opts, result, used) {
    var name = opts.pattern
      .replace(/\{name\}/g, baseName(item.name))
      .replace(/\{width\}/g, result.width)
      .replace(/\{height\}/g, result.height)
      .replace(/\{index\}/g, String(index + 1).padStart(3, '0'))
      .replace(/\{ext\}/g, result.ext);

    name = sanitise(name);
    if (!new RegExp('\\.' + result.ext + '$', 'i').test(name)) {
      name += '.' + result.ext;
    }

    // Two source files can collapse onto one output name; keep both.
    if (used) {
      var candidate = name;
      var n = 2;
      while (used.has(candidate.toLowerCase())) {
        candidate = name.replace(/(\.[^.]+)$/, '-' + n + '$1');
        n++;
      }
      used.add(candidate.toLowerCase());
      name = candidate;
    }
    return name;
  }

  function processAll() {
    if (state.running) { return; }
    var opts = readSettings();
    var queue = state.items.filter(function (i) { return i.selected; });
    if (!queue.length) { return; }

    state.running = true;
    els.processBtn.disabled = true;
    els.progressWrap.hidden = false;
    setProgress(0, queue.length);

    queue.forEach(function (item) {
      item.status = 'queued';
      item.error = null;
      if (item.resultUrl) { URL.revokeObjectURL(item.resultUrl); }
      item.resultUrl = null;
      item.result = null;
    });
    render();

    var used = new Set();
    var cursor = 0;
    var finished = 0;
    var lanes = Math.min(queue.length, Math.max(1, (navigator.hardwareConcurrency || 4) - 1));

    function next() {
      if (cursor >= queue.length) { return Promise.resolve(); }
      var index = cursor++;
      var item = queue[index];
      item.status = 'working';
      updateRow(item);

      return window.BIRResizer.resize(item.file, opts).then(function (result) {
        item.result = result;
        item.outputName = outputName(item, index, opts, result, used);
        item.resultUrl = URL.createObjectURL(result.blob);
        item.status = 'done';
      }).catch(function (err) {
        item.status = 'error';
        item.error = err && err.message ? err.message : 'Could not process this file';
      }).then(function () {
        finished++;
        setProgress(finished, queue.length);
        updateRow(item);
        renderStats();
        return next();
      });
    }

    var runners = [];
    for (var i = 0; i < lanes; i++) { runners.push(next()); }

    Promise.all(runners).then(function () {
      state.running = false;
      els.progressWrap.hidden = true;
      var failed = queue.filter(function (i) { return i.status === 'error'; }).length;
      render();
      toast(failed
        ? (queue.length - failed) + ' resized, ' + failed + ' failed'
        : 'Resized ' + queue.length + ' image' + (queue.length === 1 ? '' : 's'));
    });
  }

  function setProgress(done, total) {
    var pct = total ? Math.round(done / total * 100) : 0;
    els.progressBar.style.width = pct + '%';
    els.progressText.textContent = done + ' / ' + total;
  }

  /* ------------------------------------------------------------ downloads -- */

  function saveBlob(blob, filename) {
    var url = URL.createObjectURL(blob);
    var a = document.createElement('a');
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(function () { URL.revokeObjectURL(url); }, 1000);
  }

  function downloadZip() {
    var done = state.items.filter(function (i) { return i.result; });
    if (!done.length) { return; }

    state.packing = true;
    els.downloadZip.disabled = true;
    els.downloadZip.textContent = 'Packing…';

    Promise.all(done.map(function (item) {
      return item.result.blob.arrayBuffer().then(function (buffer) {
        return { name: item.outputName, data: new Uint8Array(buffer), date: new Date() };
      });
    })).then(function (entries) {
      var blob = window.BIRZip.createZip(entries);
      saveBlob(blob, readSettings().zipName + '.zip');
      toast('Archive ready · ' + formatBytes(blob.size));
    }).catch(function (err) {
      toast('Could not build the archive: ' + (err.message || err));
    }).then(function () {
      state.packing = false;
      els.downloadZip.innerHTML = ZIP_BUTTON_HTML;
      renderStats();
    });
  }

  /* -------------------------------------------------------------- presets -- */

  var PRESETS = [
    { title: 'Web full width', desc: 'Fit within 1920 × 1080, JPEG 82%', values: { mode: 'contain', width: 1920, height: 1080, format: 'image/jpeg', quality: 82, noUpscale: true } },
    { title: 'Blog body image', desc: 'Longest edge 1200 px, WebP 80%', values: { mode: 'longest', longest: 1200, format: 'image/webp', quality: 80, noUpscale: true } },
    { title: 'Thumbnail grid', desc: 'Square 400 × 400, cropped, JPEG 78%', values: { mode: 'cover', width: 400, height: 400, format: 'image/jpeg', quality: 78 } },
    { title: 'Avatar', desc: 'Square 256 × 256, cropped, PNG', values: { mode: 'cover', width: 256, height: 256, format: 'image/png' } },
    { title: 'Email attachment', desc: 'Longest edge 1024 px, JPEG 75%', values: { mode: 'longest', longest: 1024, format: 'image/jpeg', quality: 75, noUpscale: true } },
    { title: 'Half size', desc: 'Scale everything to 50%, keep format', values: { mode: 'scale', scale: 50, format: 'keep', quality: 85 } },
    { title: 'Open Graph card', desc: 'Exactly 1200 × 630, cropped, JPEG 85%', values: { mode: 'cover', width: 1200, height: 630, format: 'image/jpeg', quality: 85 } }
  ];

  function renderPresets() {
    els.presetList.innerHTML = PRESETS.map(function (preset, index) {
      return '<li>' +
        '<div><strong>' + escapeHtml(preset.title) + '</strong>' +
        '<span class="desc">' + escapeHtml(preset.desc) + '</span></div>' +
        '<button class="btn btn-sm" data-preset="' + index + '">Use preset</button>' +
        '</li>';
    }).join('');
  }

  function applyPreset(index) {
    var preset = PRESETS[index];
    if (!preset) { return; }
    applySettings(preset.values);
    syncSettingVisibility();
    persistSettings();
    selectTab('resize');
    toast('Applied preset: ' + preset.title);
  }

  /* ----------------------------------------------------------------- tabs -- */

  function selectTab(name) {
    document.querySelectorAll('.UnderlineNav-item').forEach(function (btn) {
      var active = btn.getAttribute('data-tab') === name;
      btn.classList.toggle('is-selected', active);
      if (active) { btn.setAttribute('aria-current', 'page'); }
      else { btn.removeAttribute('aria-current'); }
    });
    document.querySelectorAll('.tab-panel').forEach(function (panel) {
      panel.classList.toggle('is-active', panel.id === 'panel-' + name);
    });
  }

  /* ---------------------------------------------------------------- theme -- */

  function initTheme() {
    var stored = null;
    try { stored = localStorage.getItem(THEME_KEY); } catch (e) { /* ignore */ }
    document.documentElement.setAttribute('data-color-mode', stored || 'auto');

    $('themeToggle').addEventListener('click', function () {
      var current = document.documentElement.getAttribute('data-color-mode');
      var isDark = current === 'dark' ||
        (current === 'auto' && window.matchMedia('(prefers-color-scheme: dark)').matches);
      var next = isDark ? 'light' : 'dark';
      document.documentElement.setAttribute('data-color-mode', next);
      try { localStorage.setItem(THEME_KEY, next); } catch (e) { /* ignore */ }
    });
  }

  /* ----------------------------------------------------------------- wire -- */

  function init() {
    captureDefaults();
    restoreSettings();
    syncSettingVisibility();
    renderPresets();
    render();
    initTheme();

    // Drop zone
    els.dropzone.addEventListener('click', function () { els.fileInput.click(); });
    els.dropzone.addEventListener('keydown', function (event) {
      if (event.key === 'Enter' || event.key === ' ') {
        event.preventDefault();
        els.fileInput.click();
      }
    });
    els.fileInput.addEventListener('change', function () {
      addFiles(els.fileInput.files);
      els.fileInput.value = '';
    });

    ['dragenter', 'dragover'].forEach(function (type) {
      els.dropzone.addEventListener(type, function (event) {
        event.preventDefault();
        els.dropzone.classList.add('is-dragover');
      });
    });
    ['dragleave', 'drop'].forEach(function (type) {
      els.dropzone.addEventListener(type, function () {
        els.dropzone.classList.remove('is-dragover');
      });
    });
    els.dropzone.addEventListener('drop', function (event) {
      event.preventDefault();
      if (event.dataTransfer && event.dataTransfer.files.length) {
        addFiles(event.dataTransfer.files);
      }
    });

    // Dropping anywhere else should not navigate away from the page.
    window.addEventListener('dragover', function (e) { e.preventDefault(); });
    window.addEventListener('drop', function (e) { e.preventDefault(); });

    document.addEventListener('paste', function (event) {
      if (event.clipboardData && event.clipboardData.files.length) {
        addFiles(event.clipboardData.files);
      }
    });

    // Capture intrinsic dimensions as thumbnails decode.
    els.fileList.addEventListener('load', function (event) {
      var img = event.target;
      if (!img.classList.contains('FileRow-thumb')) { return; }
      var row = img.closest('.FileRow');
      var item = state.items.find(function (i) { return i.id === Number(row.dataset.id); });
      if (item && !item.width && img.naturalWidth) {
        item.width = img.naturalWidth;
        item.height = img.naturalHeight;
        row.querySelector('.FileRow-meta').innerHTML = metaLine(item);
      }
    }, true);

    // Row actions
    els.fileList.addEventListener('click', function (event) {
      var button = event.target.closest('[data-action]');
      if (!button) { return; }
      var id = Number(button.closest('.FileRow').dataset.id);
      var item = state.items.find(function (i) { return i.id === id; });
      if (!item) { return; }

      var action = button.getAttribute('data-action');
      if (action === 'remove') { removeItem(id); }
      if (action === 'download' && item.result) { saveBlob(item.result.blob, item.outputName); }
    });

    els.fileList.addEventListener('change', function (event) {
      var box = event.target.closest('[data-action="select"]');
      if (!box) { return; }
      var id = Number(box.closest('.FileRow').dataset.id);
      var item = state.items.find(function (i) { return i.id === id; });
      if (item) { item.selected = box.checked; }
      render();
    });

    els.selectAll.addEventListener('change', function () {
      state.items.forEach(function (item) { item.selected = els.selectAll.checked; });
      render();
    });

    els.removeSelected.addEventListener('click', function () {
      state.items.filter(function (i) { return i.selected; }).forEach(releaseItem);
      state.items = state.items.filter(function (i) { return !i.selected; });
      render();
    });

    els.clearAll.addEventListener('click', clearAll);
    els.processBtn.addEventListener('click', processAll);
    els.downloadZip.addEventListener('click', downloadZip);

    els.resetBtn.addEventListener('click', function () {
      applySettings(DEFAULTS);
      syncSettingVisibility();
      persistSettings();
      toast('Settings reset');
    });

    settingIds.forEach(function (id) {
      $(id).addEventListener('input', function () {
        syncSettingVisibility();
        persistSettings();
      });
    });

    document.querySelectorAll('.UnderlineNav-item').forEach(function (btn) {
      btn.addEventListener('click', function () { selectTab(btn.getAttribute('data-tab')); });
    });

    els.presetList.addEventListener('click', function (event) {
      var button = event.target.closest('[data-preset]');
      if (button) { applyPreset(Number(button.getAttribute('data-preset'))); }
    });
  }

  document.addEventListener('DOMContentLoaded', init);
})();
