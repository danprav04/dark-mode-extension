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
        resolve(settingsApi.sanitizeSettings(raw));
      });
    });
  }

  function storageSet(next) {
    const clean = settingsApi.sanitizeSettings(next);
    settings = clean;
    return new Promise((resolve) => {
      chrome.storage.sync.set(clean, () => resolve(clean));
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
    if (tabState && tabState.status === 'unsupported') {
      return { label: 'Unsupported', tone: 'muted' };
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
      msg.textContent = 'Media and PDF tabs are left untouched.';
      els.probeMetrics.appendChild(msg);
      return;
    }

    if (!canMessageTab) {
      const msg = document.createElement('span');
      msg.className = 'probe-text';
      msg.textContent = 'Reload this tab to run the dark-mode probe.';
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

    const siteConfigurable = Boolean(currentHost);
    const mode = settingsApi.getSiteMode(settings, currentHost);
    const matchedExc = currentHost ? settingsApi.findMatchingPattern(currentHost, settings.exceptions) : null;
    const matchedDark = currentHost ? settingsApi.findMatchingPattern(currentHost, settings.forceDark) : null;

    if (currentHost) {
      els.siteHost.textContent = currentHost;
    } else if (isLocalFile) {
      els.siteHost.textContent = 'Local file';
    } else {
      els.siteHost.textContent = 'Browser page';
    }

    const matchedWildcard =
      (matchedExc && matchedExc.startsWith('*.') && matchedExc) ||
      (matchedDark && matchedDark.startsWith('*.') && matchedDark) ||
      null;
    if (matchedWildcard) {
      els.siteRule.hidden = false;
      els.siteRule.textContent = `via rule ${matchedWildcard}`;
    } else {
      els.siteRule.hidden = true;
      els.siteRule.textContent = '';
    }

    const { label, tone } = deriveStatus();
    els.statusPill.setAttribute('data-tone', tone);
    els.statusLabel.textContent = label;

    renderProbeRow();

    els.reprobeBtn.disabled = !canMessageTab || !settings.enabled || mode !== 'auto';

    els.exceptionBtn.disabled = !siteConfigurable;
    const isExcluded = mode === 'light';
    els.exceptionBtn.setAttribute('data-excluded', isExcluded ? 'true' : 'false');
    if (!siteConfigurable) {
      els.exceptionLabel.textContent = 'Exclude unavailable here';
    } else if (isExcluded) {
      els.exceptionLabel.textContent = `Remove ${matchedExc || currentHost} exception`;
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
    setTimeout(() => refreshTabState({ reprobe: false }), 120);
  }

  function sendLivePreview() {
    if (!activeTab || typeof activeTab.id !== 'number' || !canMessageTab) return;
    sendTabMessage(activeTab.id, {
      type: 'autodark:previewTuning',
      tuning: {
        brightness: Number(els.brightnessSlider.value),
        contrast: Number(els.contrastSlider.value),
        warmth: Number(els.warmthSlider.value),
      },
    });
  }

  async function commitTuning() {
    const next = {
      ...settings,
      brightness: Number(els.brightnessSlider.value),
      contrast: Number(els.contrastSlider.value),
      warmth: Number(els.warmthSlider.value),
    };
    await storageSet(next);
    render();
  }

  function bindEvents() {
    els.globalToggle.addEventListener('change', async () => {
      const enabled = els.globalToggle.checked;
      settings = { ...settings, enabled };
      render();
      await storageSet(settings);
      showFeedback(enabled ? 'Resumed' : 'Paused');
      scheduleRefreshAfterWrite();
    });

    els.exceptionBtn.addEventListener('click', async () => {
      if (!currentHost) return;
      const wasExcluded = settingsApi.getSiteMode(settings, currentHost) === 'light';
      settings = settingsApi.toggleSiteException(settings, currentHost);
      render();
      await storageSet(settings);
      showFeedback(wasExcluded ? 'Exception removed' : 'Added to exceptions');
      scheduleRefreshAfterWrite();
    });

    for (const btn of els.modeButtons) {
      btn.addEventListener('click', async () => {
        if (!currentHost) return;
        const targetMode = btn.dataset.mode;
        settings = settingsApi.setSiteMode(settings, currentHost, targetMode);
        render();
        await storageSet(settings);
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
      settings = {
        ...settings,
        brightness: settingsApi.DEFAULT_SETTINGS.brightness,
        contrast: settingsApi.DEFAULT_SETTINGS.contrast,
        warmth: settingsApi.DEFAULT_SETTINGS.warmth,
      };
      render();
      await storageSet(settings);
      showFeedback('Display reset');
    });

    els.openOptionsBtn.addEventListener('click', () => {
      if (typeof chrome.runtime.openOptionsPage === 'function') {
        chrome.runtime.openOptionsPage();
      }
    });
  }

  async function init() {
    bindEvents();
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
