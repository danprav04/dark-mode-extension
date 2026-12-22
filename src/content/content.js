/**
 * AutoDark content script controller.
 * Probes each website first; leaves natively dark and excluded sites completely untouched.
 */
(function initAutoDarkContent() {
  'use strict';

  // Run only in top-level frames so embedded iframes inherit the parent page cleanly.
  if (window !== window.top) return;

  const settingsApi = globalThis.AutoDarkSettings;
  const probeApi = globalThis.AutoDarkProbe;
  const themeApi = globalThis.AutoDarkTheme;
  if (!settingsApi || !probeApi || !themeApi) return;

  const UNSUPPORTED_MIME_RE = /^(?:image|video|audio)\/|^application\/pdf/i;
  const THEME_MUTATION_ATTRS = [
    'class',
    'style',
    'data-theme',
    'data-color-mode',
    'data-bs-theme',
    'data-mode',
    'data-ui-theme',
    'data-appearance',
    'data-scheme',
    'theme',
  ];

  const state = {
    settings: settingsApi.sanitizeSettings(settingsApi.DEFAULT_SETTINGS),
    host: settingsApi.extractSiteHost(location.href),
    siteMode: 'auto',
    applied: false,
    status: 'pending',
    probe: null,
  };

  let themeObserver = null;
  let bgObserver = null;
  let reprobeTimer = null;
  let bgScanTimer = null;
  let settledTimer = null;
  let domReadyHooked = false;
  let loadHooked = false;

  function isUnsupportedDocument() {
    if (document.contentType && UNSUPPORTED_MIME_RE.test(document.contentType)) {
      return true;
    }
    if (!document.documentElement) return false;
    return false;
  }

  function safeSendRuntimeMessage(payload) {
    try {
      if (!chrome?.runtime?.id) return;
      chrome.runtime.sendMessage(payload, () => {
        // Silence closed-channel errors when no listener is active.
        void chrome.runtime.lastError;
      });
    } catch {
      // Extension context may be invalidated after reload.
    }
  }

  function buildPublicState() {
    return {
      host: state.host,
      isLocalFile: location.protocol === 'file:',
      siteMode: state.siteMode,
      applied: state.applied,
      status: state.status,
      probe: state.probe,
      settings: state.settings,
    };
  }

  function notifyBackground() {
    safeSendRuntimeMessage({
      type: 'autodark:stateUpdate',
      state: {
        host: state.host,
        status: state.status,
        siteMode: state.siteMode,
        applied: state.applied,
      },
    });
  }

  function stopBgObserver() {
    if (bgObserver) {
      bgObserver.disconnect();
      bgObserver = null;
    }
    if (bgScanTimer) {
      clearTimeout(bgScanTimer);
      bgScanTimer = null;
    }
  }

  function scheduleBgScan(delay = 220) {
    if (!state.applied) return;
    if (bgScanTimer) clearTimeout(bgScanTimer);
    bgScanTimer = setTimeout(() => {
      bgScanTimer = null;
      if (state.applied && document.body) {
        themeApi.markRasterBackgrounds(window, document);
      }
    }, delay);
  }

  function startBgObserver() {
    if (bgObserver || !document.body || typeof MutationObserver === 'undefined') return;
    bgObserver = new MutationObserver(() => scheduleBgScan(280));
    bgObserver.observe(document.body, {
      childList: true,
      subtree: true,
    });
  }

  function disableTheme(status) {
    stopBgObserver();
    if (state.applied) {
      themeApi.removeTheme(document);
      state.applied = false;
    }
    state.status = status;
    notifyBackground();
  }

  function enableTheme(status, { fillRootBg = false } = {}) {
    if (!document.documentElement) return;
    themeApi.applyTheme(document, state.settings, { fillRootBg });
    state.applied = true;
    state.status = status;
    if (document.body) {
      themeApi.markRasterBackgrounds(window, document);
      startBgObserver();
    }
    notifyBackground();
  }

  function runProbe() {
    if (!document.documentElement || !document.body) return null;
    const verdict = probeApi.probeDocument(window, document);
    state.probe = verdict;
    return verdict;
  }

  function evaluate({ forceReprobe = false } = {}) {
    if (isUnsupportedDocument()) {
      state.probe = null;
      disableTheme('unsupported');
      return;
    }

    state.host = settingsApi.extractSiteHost(location.href);
    state.siteMode = settingsApi.getSiteMode(state.settings, state.host);

    if (!state.settings.enabled) {
      disableTheme('paused');
      return;
    }

    if (state.siteMode === 'light') {
      disableTheme('excluded');
      return;
    }

    if (state.siteMode === 'dark') {
      // Force dark immediately without waiting for DOM ready to prevent flash.
      const fillRootBg = document.body
        ? Boolean((forceReprobe ? runProbe() : state.probe || runProbe())?.rootIsTransparent)
        : true;
      enableTheme('forced-dark', { fillRootBg });
      return;
    }

    // Auto mode: always probe the actual website before darkening.
    if (!document.body) {
      state.status = 'pending';
      ensureDomReadyHooks();
      return;
    }

    const verdict = runProbe();
    if (!verdict) return;

    if (verdict.isDark) {
      disableTheme('native-dark');
    } else {
      enableTheme('darkened', { fillRootBg: verdict.rootIsTransparent });
    }
  }

  function scheduleReprobe(delay = 180) {
    if (reprobeTimer) clearTimeout(reprobeTimer);
    reprobeTimer = setTimeout(() => {
      reprobeTimer = null;
      if (state.settings.enabled && state.siteMode === 'auto') {
        evaluate({ forceReprobe: true });
      } else if (state.siteMode === 'dark' && document.body && state.applied) {
        // Keep root transparent fill and probe summary accurate for Force Dark sites too.
        const verdict = runProbe();
        if (verdict) {
          themeApi.applyTheme(document, state.settings, { fillRootBg: verdict.rootIsTransparent });
        }
      }
    }, delay);
  }

  function startThemeObserver() {
    if (themeObserver || typeof MutationObserver === 'undefined') return;
    const html = document.documentElement;
    if (!html) return;

    themeObserver = new MutationObserver((mutations) => {
      const relevant = mutations.some(
        (m) => m.type === 'attributes' && THEME_MUTATION_ATTRS.includes(m.attributeName),
      );
      if (relevant) {
        scheduleReprobe(160);
      }
    });

    themeObserver.observe(html, {
      attributes: true,
      attributeFilter: THEME_MUTATION_ATTRS,
    });
    if (document.body) {
      themeObserver.observe(document.body, {
        attributes: true,
        attributeFilter: THEME_MUTATION_ATTRS,
      });
    }
  }

  function ensureDomReadyHooks() {
    if (!domReadyHooked) {
      domReadyHooked = true;
      const onReady = () => {
        // Wait one animation frame after DOMContentLoaded so stylesheets apply before probing.
        requestAnimationFrame(() => {
          startThemeObserver();
          evaluate({ forceReprobe: true });
        });
      };
      if (document.readyState === 'loading') {
        document.addEventListener('DOMContentLoaded', onReady, { once: true });
      } else {
        onReady();
      }
    }

    if (!loadHooked) {
      loadHooked = true;
      const onLoad = () => {
        scheduleReprobe(80);
        // Second settled pass catches late-hydrating SPAs (React/Next/Vue) and async CSS.
        if (settledTimer) clearTimeout(settledTimer);
        settledTimer = setTimeout(() => {
          settledTimer = null;
          scheduleReprobe(0);
        }, 650);
      };
      if (document.readyState === 'complete') {
        onLoad();
      } else {
        window.addEventListener('load', onLoad, { once: true });
      }
    }
  }

  function watchColorSchemeMedia() {
    if (!window.matchMedia) return;
    const mq = window.matchMedia('(prefers-color-scheme: dark)');
    const handler = () => scheduleReprobe(120);
    if (typeof mq.addEventListener === 'function') {
      mq.addEventListener('change', handler);
    }
  }

  function initStorageListeners() {
    chrome.storage.onChanged.addListener((changes, areaName) => {
      if (areaName !== 'sync') return;
      const prev = state.settings;
      const nextRaw = { ...prev };
      for (const [key, change] of Object.entries(changes)) {
        nextRaw[key] = change.newValue;
      }
      state.settings = settingsApi.sanitizeSettings(nextRaw);

      const onlyTuningChanged =
        prev.enabled === state.settings.enabled &&
        JSON.stringify(prev.exceptions) === JSON.stringify(state.settings.exceptions) &&
        JSON.stringify(prev.forceDark) === JSON.stringify(state.settings.forceDark);

      if (onlyTuningChanged) {
        if (state.applied) {
          themeApi.updateThemeCss(document, state.settings);
        }
        return;
      }

      evaluate({ forceReprobe: true });
    });
  }

  function initMessageListener() {
    chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
      if (!message || typeof message.type !== 'string') return false;

      if (message.type === 'autodark:getState') {
        if (document.body && !state.probe && state.status !== 'unsupported') {
          runProbe();
        }
        sendResponse(buildPublicState());
        return false;
      }

      if (message.type === 'autodark:reprobe') {
        evaluate({ forceReprobe: true });
        sendResponse(buildPublicState());
        return false;
      }

      if (message.type === 'autodark:previewTuning') {
        if (state.applied && message.tuning) {
          const previewSettings = settingsApi.sanitizeSettings({
            ...state.settings,
            brightness: message.tuning.brightness,
            contrast: message.tuning.contrast,
            warmth: message.tuning.warmth,
          });
          themeApi.updateThemeCss(document, previewSettings);
        }
        sendResponse({ ok: true });
        return false;
      }

      return false;
    });
  }

  function bootstrap() {
    if (isUnsupportedDocument()) {
      state.status = 'unsupported';
      notifyBackground();
      return;
    }

    initStorageListeners();
    initMessageListener();
    watchColorSchemeMedia();

    chrome.storage.sync.get(settingsApi.DEFAULT_SETTINGS, (raw) => {
      if (chrome.runtime.lastError) {
        state.settings = settingsApi.sanitizeSettings(settingsApi.DEFAULT_SETTINGS);
      } else {
        state.settings = settingsApi.sanitizeSettings(raw);
      }

      evaluate();
      ensureDomReadyHooks();
    });
  }

  bootstrap();
})();
