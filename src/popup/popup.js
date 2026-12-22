/**
 * AutoDark popup controller.
 * Reads live state from the active tab's content script and persists rules in chrome.storage.sync.
 */
(function initPopup() {
  'use strict';

  const settingsApi = globalThis.AutoDarkSettings;

  const els = {
    globalToggle: document.getElementById('global-toggle'),
    siteHost: document.getElementById('site-host'),
    siteRule: document.getElementById('site-rule'),
    statusPill: document.getElementById('status-pill'),
    statusLabel: document.getElementById('status-label'),
    probeMetrics: document.getElementById('probe-metrics'),
    reprobeBtn: document.getElementById('reprobe-btn'),
    exceptionBtn: document.getElementById('exception-btn'),
    exceptionLabel: document.getElementById('exception-label'),
    exceptionKbd: document.querySelector('#exception-btn .kbd'),
    modeButtons: Array.from(document.querySelectorAll('#mode-group .seg-btn')),
    brightnessSlider: document.getElementById('brightness-slider'),
    brightnessVal: document.getElementById('brightness-val'),
    contrastSlider: document.getElementById('contrast-slider'),
    contrastVal: document.getElementById('contrast-val'),
    warmthSlider: document.getElementById('warmth-slider'),
    warmthVal: document.getElementById('warmth-val'),
    resetTuningBtn: document.getElementById('reset-tuning-btn'),
    openOptionsBtn: document.getElementById('open-options-btn'),
    exceptionsCount: document.getElementById('exceptions-count'),
    feedbackMsg: document.getElementById('feedback-msg'),
  };

  let activeTab = null;
  let currentHost = null;
  let isLocalFile = false;
  let canMessageTab = false;
  let settings = settingsApi.sanitizeSettings(settingsApi.DEFAULT_SETTINGS);
  let tabState = null;
  let feedbackTimer = null;
  let refreshTimer = null;
  let previewRafId = null;

  function showFeedback(text) {
    if (feedbackTimer) clearTimeout(feedbackTimer);
    els.feedbackMsg.textContent = text;
    if (text) {
      feedbackTimer = setTimeout(() => {
        els.feedbackMsg.textContent = '';
      }, 1800);
    }
  }

  function storageGet() {
    return new Promise((resolve) => {
      chrome.storage.sync.get(settingsApi.DEFAULT_SETTINGS, (raw) => {
        if (chrome.runtime.lastError) {
          return resolve(settingsApi.sanitizeSettings(settingsApi.DEFAULT_SETTINGS));
        }
        resolve(settingsApi.sanitizeSettings(raw));
      });
    });
  }

  function storageSet(next) {
    const clean = settingsApi.sanitizeSettings(next);
    return new Promise((resolve) => {
      chrome.storage.sync.set(clean, () => {
        if (chrome.runtime.lastError) {
          showFeedback('Save failed (storage full?)');
          return resolve({ ok: false, settings });
        }
        settings = clean;
        resolve({ ok: true, settings: clean });
      });
    });
  }

  function sendTabMessage(tabId, message) {
    return new Promise((resolve) => {
      chrome.tabs.sendMessage(tabId, message, (resp) => {
        if (chrome.runtime.lastError || !resp) return resolve(null);
        resolve(resp);
      });
    });
  }

  function deriveStatus() {
    if (!settings.enabled) {
      return { label: 'Paused', tone: 'muted' };
    }
    if (!currentHost && !isLocalFile) {
      return { label: 'Unavailable', tone: 'muted' };
    }
    if (tabState && tabState.status === 'unsupported') {
      return { label: 'Unsupported', tone: 'muted' };
    }
    const mode = settingsApi.getSiteMode(settings, currentHost);
    if (mode === 'light') {
      return { label: 'Excluded', tone: 'amber' };
    }
    if (mode === 'dark') {
      return { label: 'Forced dark', tone: 'indigo' };
    }
    if (tabState && tabState.status === 'native-dark') {
      return { label: 'Already dark', tone: 'emerald' };
    }
    if (tabState && tabState.status === 'darkened') {
      return { label: 'Darkened', tone: 'indigo' };
    }
    if (!canMessageTab) {
      return { label: 'Reload tab', tone: 'muted' };
    }
    return { label: 'Checking', tone: 'muted' };
  }

  function createSwatch(hex, suffix) {
    const wrap = document.createElement('span');
    wrap.className = 'swatch';
    const box = document.createElement('span');
    box.className = 'swatch-box';
    box.style.backgroundColor = hex;
    const text = document.createElement('span');
    text.textContent = `${hex}${suffix ? ` ${suffix}` : ''}`;
    wrap.appendChild(box);
    wrap.appendChild(text);
    return wrap;
  }

  function renderProbeRow() {
    els.probeMetrics.textContent = '';

    if (!currentHost && !isLocalFile) {
      const msg = document.createElement('span');
      msg.className = 'probe-text';
      msg.textContent = 'Browser pages cannot be modified.';
      els.probeMetrics.appendChild(msg);
      return;
    }

    if (tabState && tabState.status === 'unsupported') {
      const msg = document.createElement('span');
      msg.className = 'probe-text';
      msg.textContent = 'Media and XML tabs are left untouched.';
      els.probeMetrics.appendChild(msg);
      return;
    }

    if (!canMessageTab) {
      const msg = document.createElement('span');
      msg.className = 'probe-text';
      const isLocalPdf = isLocalFile && Boolean(activeTab && activeTab.url && /\.pdf(?:[?#]|$)/i.test(activeTab.url));
      msg.textContent = isLocalPdf
        ? 'Enable "Allow access to file URLs" in chrome://extensions.'
        : 'Reload this tab to run the dark-mode probe.';
      els.probeMetrics.appendChild(msg);
      return;
    }

    if (tabState && tabState.isPdf) {
      const msg = document.createElement('span');
      msg.className = 'probe-text';
      msg.textContent = 'Chrome PDF viewer · hue-preserving overlay';
      els.probeMetrics.appendChild(msg);
      return;
    }

    const probe = tabState && tabState.probe;
    if (!probe) {
      const msg = document.createElement('span');
      msg.className = 'probe-text';
      msg.textContent = settings.enabled ? 'Probe pending on page load.' : 'Paused globally.';
      els.probeMetrics.appendChild(msg);
      return;
    }

    els.probeMetrics.appendChild(createSwatch(probe.bgHex, 'bg'));

    if (probe.textHex) {
      const sep1 = document.createElement('span');
      sep1.className = 'sep';
      sep1.textContent = '·';
      els.probeMetrics.appendChild(sep1);
      els.probeMetrics.appendChild(createSwatch(probe.textHex, 'text'));
    }

    const sep2 = document.createElement('span');
    sep2.className = 'sep';
    sep2.textContent = '·';
    els.probeMetrics.appendChild(sep2);

    const pct = document.createElement('span');
    const ratioPct = Math.round((probe.darkRatio || 0) * 100);
    pct.textContent = `${ratioPct}% dark`;
    els.probeMetrics.appendChild(pct);
  }

  function render() {
    els.globalToggle.checked = settings.enabled;
    els.exceptionsCount.textContent = String(settings.exceptions.length);

    const isUnsupportedTab = Boolean(tabState && tabState.status === 'unsupported');
    const siteConfigurable = Boolean(currentHost) && !isUnsupportedTab;
    const mode = settingsApi.getSiteMode(settings, currentHost);

    // Only surface the wildcard rule that actually governs the current effective mode.
    const activeMatchedPattern = currentHost
      ? (mode === 'light'
          ? settingsApi.findMatchingPattern(currentHost, settings.exceptions)
          : mode === 'dark'
            ? settingsApi.findMatchingPattern(currentHost, settings.forceDark)
            : null)
      : null;

    if (currentHost) {
      els.siteHost.textContent = currentHost;
    } else if (isLocalFile) {
      const isLocalPdf = Boolean((tabState && tabState.isPdf) || (activeTab && activeTab.url && /\.pdf(?:[?#]|$)/i.test(activeTab.url)));
      els.siteHost.textContent = isLocalPdf ? 'Local PDF' : 'Local file';
    } else {
      els.siteHost.textContent = 'Browser page';
    }

    if (activeMatchedPattern && activeMatchedPattern.startsWith('*.')) {
      els.siteRule.hidden = false;
      els.siteRule.textContent = `via rule ${activeMatchedPattern}`;
    } else {
      els.siteRule.hidden = true;
      els.siteRule.textContent = '';
    }

    const { label, tone } = deriveStatus();
    els.statusPill.setAttribute('data-tone', tone);
    els.statusLabel.textContent = label;

    renderProbeRow();

    const isPdfTab = Boolean(tabState && tabState.isPdf);
    els.reprobeBtn.disabled = !canMessageTab || !settings.enabled || mode !== 'auto' || isUnsupportedTab || isPdfTab;

    els.exceptionBtn.disabled = !siteConfigurable;
    const isExcluded = mode === 'light';
    els.exceptionBtn.setAttribute('data-excluded', isExcluded ? 'true' : 'false');
    if (!siteConfigurable) {
      els.exceptionLabel.textContent = 'Exclude unavailable here';
    } else if (isExcluded) {
      els.exceptionLabel.textContent = `Remove ${activeMatchedPattern || currentHost} exception`;
    } else {
      els.exceptionLabel.textContent = `Exclude ${currentHost}`;
    }

    for (const btn of els.modeButtons) {
      btn.disabled = !siteConfigurable;
      btn.setAttribute('aria-checked', btn.dataset.mode === mode ? 'true' : 'false');
    }

    els.brightnessSlider.value = String(settings.brightness);
    els.brightnessVal.textContent = `${settings.brightness}%`;
    els.contrastSlider.value = String(settings.contrast);
    els.contrastVal.textContent = `${settings.contrast}%`;
    els.warmthSlider.value = String(settings.warmth);
    els.warmthVal.textContent = `${settings.warmth}%`;

    const isDefaultTuning =
      settings.brightness === settingsApi.DEFAULT_SETTINGS.brightness &&
      settings.contrast === settingsApi.DEFAULT_SETTINGS.contrast &&
      settings.warmth === settingsApi.DEFAULT_SETTINGS.warmth;
    els.resetTuningBtn.disabled = isDefaultTuning;
  }

  async function refreshTabState({ reprobe = false } = {}) {
    if (!activeTab || typeof activeTab.id !== 'number') return;
    const msgType = reprobe ? 'autodark:reprobe' : 'autodark:getState';
    const resp = await sendTabMessage(activeTab.id, { type: msgType });
    if (resp) {
      canMessageTab = true;
      tabState = resp;
      if (resp.host && !currentHost) currentHost = resp.host;
      if (resp.isLocalFile) isLocalFile = true;
    }
    render();
  }

  function scheduleRefreshAfterWrite() {
    if (refreshTimer) clearTimeout(refreshTimer);
    refreshTimer = setTimeout(() => {
      refreshTimer = null;
      refreshTabState({ reprobe: false });
    }, 120);
  }

  function sendLivePreview() {
    if (!activeTab || typeof activeTab.id !== 'number' || !canMessageTab) return;
    if (previewRafId !== null) return;
    previewRafId = requestAnimationFrame(() => {
      previewRafId = null;
      sendTabMessage(activeTab.id, {
        type: 'autodark:previewTuning',
        tuning: {
          brightness: Number(els.brightnessSlider.value),
          contrast: Number(els.contrastSlider.value),
          warmth: Number(els.warmthSlider.value),
        },
      });
    });
  }

  async function commitTuning() {
    const next = {
      ...settings,
      brightness: Number(els.brightnessSlider.value),
      contrast: Number(els.contrastSlider.value),
      warmth: Number(els.warmthSlider.value),
    };
    const res = await storageSet(next);
    if (!res.ok) render();
    else render();
  }

  function syncShortcutLabel() {
    if (!chrome.commands || typeof chrome.commands.getAll !== 'function' || !els.exceptionKbd) return;
    chrome.commands.getAll((commands) => {
      if (chrome.runtime.lastError || !Array.isArray(commands)) return;
      const cmd = commands.find((c) => c.name === 'toggle-site-exception');
      if (cmd && cmd.shortcut) {
        els.exceptionKbd.hidden = false;
        els.exceptionKbd.textContent = cmd.shortcut;
      } else if (cmd) {
        els.exceptionKbd.hidden = true;
      }
    });
  }

  function bindEvents() {
    els.globalToggle.addEventListener('change', async () => {
      const enabled = els.globalToggle.checked;
      const prev = settings;
      settings = { ...settings, enabled };
      render();
      const res = await storageSet(settings);
      if (!res.ok) {
        settings = prev;
        render();
        return;
      }
      showFeedback(enabled ? 'Resumed' : 'Paused');
      scheduleRefreshAfterWrite();
    });

    els.exceptionBtn.addEventListener('click', async () => {
      if (!currentHost) return;
      const prev = settings;
      const wasExcluded = settingsApi.getSiteMode(settings, currentHost) === 'light';
      settings = settingsApi.toggleSiteException(settings, currentHost);
      render();
      const res = await storageSet(settings);
      if (!res.ok) {
        settings = prev;
        render();
        return;
      }
      showFeedback(wasExcluded ? 'Exception removed' : 'Added to exceptions');
      scheduleRefreshAfterWrite();
    });

    for (const btn of els.modeButtons) {
      btn.addEventListener('click', async () => {
        if (!currentHost) return;
        const prev = settings;
        const targetMode = btn.dataset.mode;
        settings = settingsApi.setSiteMode(settings, currentHost, targetMode);
        render();
        const res = await storageSet(settings);
        if (!res.ok) {
          settings = prev;
          render();
          return;
        }
        const labelMap = { auto: 'Auto mode', dark: 'Forced dark', light: 'Always light' };
        showFeedback(labelMap[targetMode] || 'Saved');
        scheduleRefreshAfterWrite();
      });
    }

    els.reprobeBtn.addEventListener('click', async () => {
      await refreshTabState({ reprobe: true });
      showFeedback('Re-probed');
    });

    const sliderPairs = [
      [els.brightnessSlider, els.brightnessVal],
      [els.contrastSlider, els.contrastVal],
      [els.warmthSlider, els.warmthVal],
    ];
    for (const [slider, valEl] of sliderPairs) {
      slider.addEventListener('input', () => {
        valEl.textContent = `${slider.value}%`;
        els.resetTuningBtn.disabled = false;
        sendLivePreview();
      });
      slider.addEventListener('change', commitTuning);
    }

    els.resetTuningBtn.addEventListener('click', async () => {
      const prev = settings;
      settings = {
        ...settings,
        brightness: settingsApi.DEFAULT_SETTINGS.brightness,
        contrast: settingsApi.DEFAULT_SETTINGS.contrast,
        warmth: settingsApi.DEFAULT_SETTINGS.warmth,
      };
      render();
      const res = await storageSet(settings);
      if (!res.ok) {
        settings = prev;
        render();
        return;
      }
      showFeedback('Display reset');
    });

    els.openOptionsBtn.addEventListener('click', () => {
      if (typeof chrome.runtime.openOptionsPage === 'function') {
        chrome.runtime.openOptionsPage();
      }
    });

    chrome.storage.onChanged.addListener((changes, areaName) => {
      if (areaName !== 'sync') return;
      const merged = { ...settings };
      for (const [key, change] of Object.entries(changes)) {
        merged[key] = change.newValue;
      }
      settings = settingsApi.sanitizeSettings(merged);
      render();
      scheduleRefreshAfterWrite();
    });
  }

  async function init() {
    bindEvents();
    syncShortcutLabel();
    settings = await storageGet();

    const tabs = await new Promise((resolve) => {
      chrome.tabs.query({ active: true, currentWindow: true }, (res) => resolve(res || []));
    });
    activeTab = tabs[0] || null;
    if (activeTab && activeTab.url) {
      currentHost = settingsApi.extractSiteHost(activeTab.url);
      isLocalFile = activeTab.url.startsWith('file://');
    }

    render();
    await refreshTabState({ reprobe: false });
  }

  init();
})();
