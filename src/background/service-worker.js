/**
 * AutoDark MV3 service worker.
 * Syncs toolbar icon/badge state per tab + globally, handles serialized keyboard shortcuts,
 * and checks chrome.runtime.lastError safely on all storage operations.
 */
'use strict';

importScripts('../core/settings.js');

const settingsApi = globalThis.AutoDarkSettings;

const ACTIVE_ICONS = {
  16: '/icons/icon-16.png',
  32: '/icons/icon-32.png',
  48: '/icons/icon-48.png',
};

const OFF_ICONS = {
  16: '/icons/icon-off-16.png',
  32: '/icons/icon-off-32.png',
  48: '/icons/icon-off-48.png',
};

const ANTI_FLASH_SCRIPT_ID = 'autodark-anti-flash';
const ANTI_FLASH_CSS_PATH = 'src/content/anti-flash.css';
const ANTI_FLASH_MATCHES = ['http://*/*', 'https://*/*'];
const PROBE_CACHE_KEY = 'autodark:probeCache';

let commandQueue = Promise.resolve();
let scriptSyncQueue = Promise.resolve();
let cacheSyncTimer = null;

function applyActionVisuals(target, { icons, title, badgeText, badgeColor }) {
  const iconArgs = target ? { tabId: target, path: icons } : { path: icons };
  const titleArgs = target ? { tabId: target, title } : { title };
  const badgeArgs = target ? { tabId: target, text: badgeText } : { text: badgeText };

  chrome.action.setIcon(iconArgs, () => void chrome.runtime.lastError);
  chrome.action.setTitle(titleArgs, () => void chrome.runtime.lastError);
  chrome.action.setBadgeText(badgeArgs, () => void chrome.runtime.lastError);

  if (badgeText) {
    const bgArgs = target ? { tabId: target, color: badgeColor } : { color: badgeColor };
    chrome.action.setBadgeBackgroundColor(bgArgs, () => void chrome.runtime.lastError);
    if (typeof chrome.action.setBadgeTextColor === 'function') {
      const fgArgs = target ? { tabId: target, color: '#f4f4f5' } : { color: '#f4f4f5' };
      chrome.action.setBadgeTextColor(fgArgs, () => void chrome.runtime.lastError);
    }
  }
}

function updateTabIndicator(tabId, tabState) {
  if (typeof tabId !== 'number' || tabId < 0 || !tabState) return;
  const { host, status } = tabState;
  const label = host || 'this page';

  const isOff = status === 'excluded' || status === 'paused' || status === 'unsupported';
  const icons = isOff ? OFF_ICONS : ACTIVE_ICONS;

  let badgeText = '';
  let badgeColor = '#3f3f46';
  let title = 'AutoDark';

  switch (status) {
    case 'darkened':
      title = `AutoDark — Darkened ${label}`;
      break;
    case 'forced-dark':
      title = `AutoDark — Forced dark on ${label}`;
      break;
    case 'native-dark':
      title = `AutoDark — Already dark (${label})`;
      break;
    case 'excluded':
      badgeText = 'OFF';
      title = `AutoDark — Exception (${label})`;
      break;
    case 'paused':
      badgeText = 'OFF';
      title = 'AutoDark — Paused globally';
      break;
    case 'unsupported':
      title = 'AutoDark — Unavailable on this page';
      break;
    default:
      title = `AutoDark — Checking ${label}`;
      break;
  }

  applyActionVisuals(tabId, { icons, title, badgeText, badgeColor });
}

function syncGlobalActionVisuals(enabled) {
  applyActionVisuals(null, {
    icons: enabled ? ACTIVE_ICONS : OFF_ICONS,
    title: enabled ? 'AutoDark' : 'AutoDark — Paused globally',
    badgeText: enabled ? '' : 'OFF',
    badgeColor: '#3f3f46',
  });
}

function isRestrictedUrl(url) {
  if (!url || typeof url !== 'string') return false;
  if (url.startsWith('http://') || url.startsWith('https://')) {
    return settingsApi.extractSiteHost(url) === null;
  }
  return !url.startsWith('file://');
}

function getSettings() {
  return new Promise((resolve) => {
    chrome.storage.sync.get(settingsApi.DEFAULT_SETTINGS, (raw) => {
      if (chrome.runtime.lastError) return resolve({ ok: false, settings: settingsApi.sanitizeSettings(settingsApi.DEFAULT_SETTINGS) });
      resolve({ ok: true, settings: settingsApi.sanitizeSettings(raw) });
    });
  });
}

function saveSettings(next) {
  const clean = settingsApi.sanitizeSettings(next);
  return new Promise((resolve) => {
    chrome.storage.sync.set(clean, () => {
      resolve({ ok: !chrome.runtime.lastError, settings: clean });
    });
  });
}

function getProbeCache() {
  return new Promise((resolve) => {
    chrome.storage.local.get({ [PROBE_CACHE_KEY]: {} }, (raw) => {
      if (chrome.runtime.lastError || !raw || typeof raw[PROBE_CACHE_KEY] !== 'object') {
        return resolve({});
      }
      resolve(raw[PROBE_CACHE_KEY]);
    });
  });
}

function enqueueScriptSync(fn) {
  scriptSyncQueue = scriptSyncQueue.then(fn, fn);
  return scriptSyncQueue;
}

function arraysEqual(a = [], b = []) {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) {
    if (a[i] !== b[i]) return false;
  }
  return true;
}

async function syncAntiFlashScriptsImpl() {
  if (!chrome.scripting || typeof chrome.scripting.registerContentScripts !== 'function') return;

  const res = await getSettings();
  if (!res.ok) return;

  let existing = [];
  try {
    existing = await chrome.scripting.getRegisteredContentScripts({ ids: [ANTI_FLASH_SCRIPT_ID] });
  } catch {
    existing = [];
  }
  const current = existing && existing.length > 0 ? existing[0] : null;

  if (!res.settings.enabled) {
    if (current) {
      try {
        await chrome.scripting.unregisterContentScripts({ ids: [ANTI_FLASH_SCRIPT_ID] });
      } catch {
        // Ignore if already unregistered.
      }
    }
    return;
  }

  const probeCache = await getProbeCache();
  const excludeMatches = settingsApi.buildAntiFlashExcludeMatches(res.settings, probeCache);

  if (current) {
    const curMatches = Array.isArray(current.matches) ? [...current.matches].sort() : [];
    const curExclude = Array.isArray(current.excludeMatches) ? [...current.excludeMatches].sort() : [];
    const curCss = Array.isArray(current.css) ? current.css : [];
    const wantMatches = [...ANTI_FLASH_MATCHES].sort();
    if (
      arraysEqual(curMatches, wantMatches) &&
      arraysEqual(curExclude, excludeMatches) &&
      arraysEqual(curCss, [ANTI_FLASH_CSS_PATH]) &&
      current.runAt === 'document_start' &&
      current.allFrames === false &&
      current.persistAcrossSessions === true
    ) {
      return;
    }
  }

  const scriptDef = {
    id: ANTI_FLASH_SCRIPT_ID,
    matches: ANTI_FLASH_MATCHES,
    css: [ANTI_FLASH_CSS_PATH],
    runAt: 'document_start',
    allFrames: false,
    persistAcrossSessions: true,
  };
  if (excludeMatches.length > 0) {
    scriptDef.excludeMatches = excludeMatches;
  }

  try {
    if (current) {
      await chrome.scripting.unregisterContentScripts({ ids: [ANTI_FLASH_SCRIPT_ID] });
    }
    await chrome.scripting.registerContentScripts([scriptDef]);
  } catch {
    // Fallback without dynamic excludeMatches would veil exceptions; never break SW on registration quirks.
  }
}

function scheduleAntiFlashSync(delay = 0) {
  if (delay <= 0) {
    if (cacheSyncTimer) {
      clearTimeout(cacheSyncTimer);
      cacheSyncTimer = null;
    }
    void enqueueScriptSync(syncAntiFlashScriptsImpl);
    return;
  }
  if (cacheSyncTimer) clearTimeout(cacheSyncTimer);
  cacheSyncTimer = setTimeout(() => {
    cacheSyncTimer = null;
    void enqueueScriptSync(syncAntiFlashScriptsImpl);
  }, delay);
}

function enqueueCommand(fn) {
  commandQueue = commandQueue.then(fn, fn);
  return commandQueue;
}

chrome.runtime.onInstalled.addListener(async () => {
  const existing = await new Promise((resolve) => {
    chrome.storage.sync.get(null, (raw) => {
      if (chrome.runtime.lastError) return resolve(null);
      resolve(raw || {});
    });
  });
  // Never overwrite user data if sync storage temporarily failed to read.
  if (!existing) return;

  const merged = settingsApi.sanitizeSettings({
    ...settingsApi.DEFAULT_SETTINGS,
    ...existing,
  });
  await saveSettings(merged);
  syncGlobalActionVisuals(merged.enabled);
  scheduleAntiFlashSync(0);
});

if (chrome.runtime.onStartup) {
  chrome.runtime.onStartup.addListener(() => {
    scheduleAntiFlashSync(0);
  });
}

chrome.storage.onChanged.addListener((changes, areaName) => {
  if (areaName === 'sync') {
    if (changes.enabled) {
      syncGlobalActionVisuals(Boolean(changes.enabled.newValue));
    }
    if (changes.enabled || changes.exceptions || changes.forceDark) {
      scheduleAntiFlashSync(0);
    }
    return;
  }
  if (areaName === 'local' && changes[PROBE_CACHE_KEY]) {
    scheduleAntiFlashSync(250);
  }
});

chrome.runtime.onMessage.addListener((message, sender, _sendResponse) => {
  if (!message || message.type !== 'autodark:stateUpdate') return false;
  if (sender.tab && typeof sender.tab.id === 'number') {
    updateTabIndicator(sender.tab.id, message.state);
  }
  return false;
});

// Keep restricted tabs visually consistent when URL is accessible (e.g., via activeTab).
function refreshRestrictedTabIndicator(tab) {
  if (!tab || typeof tab.id !== 'number' || !tab.url) return;
  if (isRestrictedUrl(tab.url)) {
    updateTabIndicator(tab.id, { host: null, status: 'unsupported' });
  }
}

if (chrome.tabs && chrome.tabs.onUpdated) {
  chrome.tabs.onUpdated.addListener((_tabId, changeInfo, tab) => {
    if (changeInfo.url || changeInfo.status === 'complete') {
      refreshRestrictedTabIndicator(tab);
    }
  });
}

chrome.commands.onCommand.addListener((command) => {
  enqueueCommand(async () => {
    if (command === 'toggle-global') {
      const res = await getSettings();
      if (!res.ok) return;
      await saveSettings({ ...res.settings, enabled: !res.settings.enabled });
      return;
    }

    if (command === 'toggle-site-exception') {
      const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
      if (!tab) return;
      let host = tab.url ? settingsApi.extractSiteHost(tab.url) : null;
      if (!host && typeof tab.id === 'number') {
        host = await new Promise((resolve) => {
          chrome.tabs.sendMessage(tab.id, { type: 'autodark:getState' }, (resp) => {
            if (chrome.runtime.lastError || !resp) return resolve(null);
            resolve(resp.host || null);
          });
        });
      }
      if (!host) return;
      const res = await getSettings();
      if (!res.ok) return;
      const next = settingsApi.toggleSiteException(res.settings, host);
      await saveSettings(next);
    }
  });
});
