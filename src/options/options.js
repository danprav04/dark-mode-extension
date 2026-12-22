/**
 * AutoDark options page controller.
 * Manages exception lists, forced-dark overrides, display tuning, shortcuts, and JSON backup.
 */
(function initOptions() {
  'use strict';

  const settingsApi = globalThis.AutoDarkSettings;

  const els = {
    globalToggle: document.getElementById('global-toggle'),
    globalLabel: document.getElementById('global-label'),
    excCount: document.getElementById('exc-count'),
    excForm: document.getElementById('exc-form'),
    excInput: document.getElementById('exc-input'),
    excError: document.getElementById('exc-error'),
    excFilterWrap: document.getElementById('exc-filter-wrap'),
    excFilter: document.getElementById('exc-filter'),
    excList: document.getElementById('exc-list'),
    darkCount: document.getElementById('dark-count'),
    darkForm: document.getElementById('dark-form'),
    darkInput: document.getElementById('dark-input'),
    darkError: document.getElementById('dark-error'),
    darkList: document.getElementById('dark-list'),
    brightnessSlider: document.getElementById('brightness-slider'),
    brightnessVal: document.getElementById('brightness-val'),
    contrastSlider: document.getElementById('contrast-slider'),
    contrastVal: document.getElementById('contrast-val'),
    warmthSlider: document.getElementById('warmth-slider'),
    warmthVal: document.getElementById('warmth-val'),
    resetTuningBtn: document.getElementById('reset-tuning-btn'),
    shortcutsBtn: document.getElementById('shortcuts-btn'),
    exportBtn: document.getElementById('export-btn'),
    importInput: document.getElementById('import-input'),
    toast: document.getElementById('toast'),
  };

  let settings = settingsApi.sanitizeSettings(settingsApi.DEFAULT_SETTINGS);
  let toastTimer = null;

  function showToast(msg) {
    if (toastTimer) clearTimeout(toastTimer);
    els.toast.textContent = msg;
    els.toast.hidden = false;
    toastTimer = setTimeout(() => {
      els.toast.hidden = true;
    }, 2200);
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

  function setError(el, message) {
    if (!message) {
      el.hidden = true;
      el.textContent = '';
    } else {
      el.hidden = false;
      el.textContent = message;
    }
  }

  function renderDomainList(listEl, items, emptyText, onRemove) {
    listEl.textContent = '';
    if (items.length === 0) {
      const li = document.createElement('li');
      li.className = 'domain-empty';
      li.textContent = emptyText;
      listEl.appendChild(li);
      return;
    }

    for (const domain of items) {
      const li = document.createElement('li');
      li.className = 'domain-item';

      const name = document.createElement('span');
      name.className = 'domain-name';
      name.textContent = domain;

      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'remove-btn';
      btn.textContent = 'Remove';
      btn.setAttribute('aria-label', `Remove ${domain}`);
      btn.addEventListener('click', () => onRemove(domain));

      li.appendChild(name);
      li.appendChild(btn);
      listEl.appendChild(li);
    }
  }

  function render() {
    els.globalToggle.checked = settings.enabled;
    els.globalLabel.textContent = settings.enabled ? 'On' : 'Paused';

    els.excCount.textContent = String(settings.exceptions.length);
    els.excFilterWrap.hidden = settings.exceptions.length < 5;
    const query = (els.excFilter.value || '').trim().toLowerCase();
    const filteredExc = query
      ? settings.exceptions.filter((d) => d.includes(query))
      : settings.exceptions;

    renderDomainList(
      els.excList,
      filteredExc,
      query ? `No exceptions match "${query}".` : 'No exceptions yet. Sites are auto-probed and darkened if light.',
      async (domain) => {
        await storageSet({
          ...settings,
          exceptions: settings.exceptions.filter((d) => d !== domain),
        });
        render();
        showToast(`Removed ${domain}`);
      },
    );

    els.darkCount.textContent = String(settings.forceDark.length);
    renderDomainList(
      els.darkList,
      settings.forceDark,
      'No forced-dark sites yet.',
      async (domain) => {
        await storageSet({
          ...settings,
          forceDark: settings.forceDark.filter((d) => d !== domain),
        });
        render();
        showToast(`Removed ${domain}`);
      },
    );

    els.brightnessSlider.value = String(settings.brightness);
    els.brightnessVal.textContent = `${settings.brightness}%`;
    els.contrastSlider.value = String(settings.contrast);
    els.contrastVal.textContent = `${settings.contrast}%`;
    els.warmthSlider.value = String(settings.warmth);
    els.warmthVal.textContent = `${settings.warmth}%`;
  }

  async function handleAdd(inputEl, errorEl, targetKey, oppositeKey) {
    const check = settingsApi.validatePattern(inputEl.value);
    if (!check.ok) {
      setError(errorEl, check.error);
      inputEl.focus();
      return;
    }

    const pattern = check.pattern;
    if (settings[targetKey].includes(pattern)) {
      setError(errorEl, `${pattern} is already in this list.`);
      return;
    }

    setError(errorEl, '');
    inputEl.value = '';
    await storageSet({
      ...settings,
      [targetKey]: [...settings[targetKey], pattern],
      [oppositeKey]: settings[oppositeKey].filter((p) => p !== pattern),
    });
    render();
    showToast(`Added ${pattern}`);
  }

  function bindEvents() {
    els.globalToggle.addEventListener('change', async () => {
      await storageSet({ ...settings, enabled: els.globalToggle.checked });
      render();
      showToast(settings.enabled ? 'AutoDark resumed' : 'AutoDark paused');
    });

    els.excForm.addEventListener('submit', (e) => {
      e.preventDefault();
      handleAdd(els.excInput, els.excError, 'exceptions', 'forceDark');
    });

    els.darkForm.addEventListener('submit', (e) => {
      e.preventDefault();
      handleAdd(els.darkInput, els.darkError, 'forceDark', 'exceptions');
    });

    els.excFilter.addEventListener('input', render);

    const sliders = [
      [els.brightnessSlider, els.brightnessVal],
      [els.contrastSlider, els.contrastVal],
      [els.warmthSlider, els.warmthVal],
    ];
    for (const [slider, valEl] of sliders) {
      slider.addEventListener('input', () => {
        valEl.textContent = `${slider.value}%`;
      });
      slider.addEventListener('change', async () => {
        await storageSet({
          ...settings,
          brightness: Number(els.brightnessSlider.value),
          contrast: Number(els.contrastSlider.value),
          warmth: Number(els.warmthSlider.value),
        });
        showToast('Display settings saved');
      });
    }

    els.resetTuningBtn.addEventListener('click', async () => {
      await storageSet({
        ...settings,
        brightness: settingsApi.DEFAULT_SETTINGS.brightness,
        contrast: settingsApi.DEFAULT_SETTINGS.contrast,
        warmth: settingsApi.DEFAULT_SETTINGS.warmth,
      });
      render();
      showToast('Display defaults restored');
    });

    els.shortcutsBtn.addEventListener('click', () => {
      chrome.tabs.create({ url: 'chrome://extensions/shortcuts' });
    });

    els.exportBtn.addEventListener('click', () => {
      const payload = JSON.stringify(settings, null, 2);
      const blob = new Blob([payload], { type: 'application/json' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = 'autodark-settings.json';
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(url);
      showToast('Exported autodark-settings.json');
    });

    els.importInput.addEventListener('change', async () => {
      const file = els.importInput.files && els.importInput.files[0];
      els.importInput.value = '';
      if (!file) return;
      try {
        const text = await file.text();
        const parsed = JSON.parse(text);
        if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
          throw new Error('Invalid JSON structure');
        }
        await storageSet({ ...settingsApi.DEFAULT_SETTINGS, ...parsed });
        render();
        showToast('Settings imported');
      } catch {
        showToast('Could not import — invalid JSON file');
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
    });
  }

  async function init() {
    bindEvents();
    settings = await storageGet();
    render();
  }

  init();
})();
