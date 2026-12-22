/**
 * AutoDark MV3 service worker.
 * Syncs toolbar icon/badge state per tab and handles global keyboard shortcuts.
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

function updateTabIndicator(tabId, tabState) {
  if (typeof tabId !== 'number' || tabId < 0 || !tabState) return;
  const { host, status } = tabState;
  const label = host || 'this page';

  const isOff = status === 'excluded' || status === 'paused' || status === 'unsupported';
  const icons = isOff ? OFF_ICONS : ACTIVE_ICONS;

  let badgeText = '';
  let badgeColor = '#52525b';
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
      badgeColor = '#3f3f46';
      title = `AutoDark — Exception (${label})`;
      break;
    case 'paused':
      badgeText = 'OFF';
      badgeColor = '#3f3f46';
      title = 'AutoDark — Paused globally';
      break;
    case 'unsupported':
      title = 'AutoDark — Unavailable on this page';
      break;
    default:
      title = `AutoDark — Checking ${label}`;
      break;
  }

  chrome.action.setIcon({ tabId, path: icons }, () => void chrome.runtime.lastError);
  chrome.action.setTitle({ tabId, title }, () => void chrome.runtime.lastError);
  chrome.action.setBadgeText({ tabId, text: badgeText }, () => void chrome.runtime.lastError);
  if (badgeText) {
    chrome.action.setBadgeBackgroundColor(
      { tabId, color: badgeColor },
      () => void chrome.runtime.lastError,
    );
    if (typeof chrome.action.setBadgeTextColor === 'function') {
      chrome.action.setBadgeTextColor(
        { tabId, color: '#f4f4f5' },
        () => void chrome.runtime.lastError,
      );
    }
  }
}

function getSettings() {
  return new Promise((resolve) => {
    chrome.storage.sync.get(settingsApi.DEFAULT_SETTINGS, (raw) => {
      resolve(settingsApi.sanitizeSettings(raw));
    });
  });
}

function saveSettings(next) {
  return new Promise((resolve) => {
    chrome.storage.sync.set(settingsApi.sanitizeSettings(next), () => resolve());
  });
}

chrome.runtime.onInstalled.addListener(async () => {
  const existing = await new Promise((resolve) => {
    chrome.storage.sync.get(null, (raw) => resolve(raw || {}));
  });
  const merged = settingsApi.sanitizeSettings({
    ...settingsApi.DEFAULT_SETTINGS,
    ...existing,
  });
  await saveSettings(merged);
});

chrome.runtime.onMessage.addListener((message, sender, _sendResponse) => {
  if (!message || message.type !== 'autodark:stateUpdate') return false;
  if (sender.tab && typeof sender.tab.id === 'number') {
    updateTabIndicator(sender.tab.id, message.state);
  }
  return false;
});

chrome.commands.onCommand.addListener(async (command) => {
  if (command === 'toggle-global') {
    const current = await getSettings();
    await saveSettings({ ...current, enabled: !current.enabled });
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
    const current = await getSettings();
    const next = settingsApi.toggleSiteException(current, host);
    await saveSettings(next);
  }
});
