/**
 * Settings schema, hostname normalization, exception/force-dark matching, and validation.
 * Dual-mode: works in Chrome extension scripts and Node.js tests.
 */
(function initAutoDarkSettings(root) {
  'use strict';

  const DEFAULT_SETTINGS = Object.freeze({
    enabled: true,
    exceptions: [],
    forceDark: [],
    brightness: 100,
    contrast: 100,
    warmth: 0,
  });

  const LIMITS = Object.freeze({
    brightness: { min: 80, max: 115 },
    contrast: { min: 85, max: 115 },
    warmth: { min: 0, max: 40 },
  });

  const UNSUPPORTED_HOSTS = new Set([
    'chromewebstore.google.com',
  ]);

  function clampNumber(value, min, max, fallback) {
    const n = Number(value);
    if (!Number.isFinite(n)) return fallback;
    return Math.round(Math.min(max, Math.max(min, n)));
  }

  function stripLeadingWww(host) {
    return host.startsWith('www.') && host.length > 4 ? host.slice(4) : host;
  }

  /**
   * Normalizes a hostname, wildcard (`*.example.com`), or full URL into a canonical pattern.
   * Returns null if invalid or unsupported.
   */
  function normalizeHostname(input, { allowWildcard = true } = {}) {
    if (!input || typeof input !== 'string') return null;
    let raw = input.trim().toLowerCase();
    if (!raw || /\s/.test(raw)) return null;

    let isWildcard = false;
    if (raw.startsWith('*.')) {
      if (!allowWildcard) return null;
      isWildcard = true;
      raw = raw.slice(2);
    }

    if (raw.includes('://')) {
      try {
        const parsed = new URL(raw);
        if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return null;
        raw = parsed.hostname.toLowerCase();
      } catch {
        return null;
      }
    } else {
      // Drop any trailing path/query/hash
      raw = raw.split(/[/?#]/)[0];
      // Strip port for non-IPv6 or bracketed IPv6
      if (raw.startsWith('[')) {
        const closeIdx = raw.indexOf(']');
        if (closeIdx === -1) return null;
        raw = raw.slice(0, closeIdx + 1);
      } else {
        const colonIdx = raw.lastIndexOf(':');
        if (colonIdx !== -1 && raw.indexOf(':') === colonIdx) {
          raw = raw.slice(0, colonIdx);
        }
      }
    }

    raw = raw.replace(/\.+$/, '');
    if (!raw) return null;

    // Basic character validation (letters, digits, hyphens, dots, IPv6 brackets/colons)
    if (!/^[a-z0-9.\-:\[\]]+$/.test(raw)) return null;
    if (raw.startsWith('.') || raw.startsWith('-') || raw.includes('..')) return null;

    const clean = stripLeadingWww(raw);
    if (!clean || clean === '*') return null;

    return isWildcard ? `*.${clean}` : clean;
  }

  /** Extracts a normalized site hostname from an http/https tab URL, or null for special pages. */
  function extractSiteHost(urlString) {
    if (!urlString || typeof urlString !== 'string') return null;
    let parsed;
    try {
      parsed = new URL(urlString);
    } catch {
      return null;
    }
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return null;
    const rawHost = parsed.hostname.toLowerCase().replace(/\.+$/, '');
    if (!rawHost) return null;

    // Chrome Web Store blocks content script injection.
    if (UNSUPPORTED_HOSTS.has(rawHost)) return null;
    if (rawHost === 'chrome.google.com' && parsed.pathname.startsWith('/webstore')) {
      return null;
    }

    return stripLeadingWww(rawHost);
  }

  function validatePattern(input) {
    if (!input || typeof input !== 'string' || !input.trim()) {
      return { ok: false, error: 'Enter a domain such as example.com or *.example.com.' };
    }
    const pattern = normalizeHostname(input, { allowWildcard: true });
    if (!pattern) {
      return { ok: false, error: 'Invalid domain. Use a hostname like example.com or *.example.com.' };
    }
    return { ok: true, pattern };
  }

  function matchesPattern(host, pattern) {
    if (!host || !pattern) return false;
    const cleanHost = stripLeadingWww(host.toLowerCase().replace(/\.+$/, ''));
    const cleanPattern = pattern.toLowerCase().replace(/\.+$/, '');
    if (cleanPattern.startsWith('*.')) {
      const base = stripLeadingWww(cleanPattern.slice(2));
      return cleanHost === base || cleanHost.endsWith(`.${base}`);
    }
    return cleanHost === stripLeadingWww(cleanPattern);
  }

  function findMatchingPattern(host, list) {
    if (!host || !Array.isArray(list)) return null;
    for (const pattern of list) {
      if (matchesPattern(host, pattern)) return pattern;
    }
    return null;
  }

  function normalizeList(rawList) {
    if (!Array.isArray(rawList)) return [];
    const seen = new Set();
    const out = [];
    for (const item of rawList) {
      const normalized = normalizeHostname(item, { allowWildcard: true });
      if (normalized && !seen.has(normalized)) {
        seen.add(normalized);
        out.push(normalized);
      }
    }
    return out.sort((a, b) => a.localeCompare(b));
  }

  function sanitizeSettings(raw) {
    const src = raw && typeof raw === 'object' ? raw : {};
    return {
      enabled: typeof src.enabled === 'boolean' ? src.enabled : DEFAULT_SETTINGS.enabled,
      exceptions: normalizeList(src.exceptions),
      forceDark: normalizeList(src.forceDark),
      brightness: clampNumber(
        src.brightness,
        LIMITS.brightness.min,
        LIMITS.brightness.max,
        DEFAULT_SETTINGS.brightness,
      ),
      contrast: clampNumber(
        src.contrast,
        LIMITS.contrast.min,
        LIMITS.contrast.max,
        DEFAULT_SETTINGS.contrast,
      ),
      warmth: clampNumber(
        src.warmth,
        LIMITS.warmth.min,
        LIMITS.warmth.max,
        DEFAULT_SETTINGS.warmth,
      ),
    };
  }

  /** Returns 'light' (exception), 'dark' (force dark), or 'auto'. */
  function getSiteMode(settings, host) {
    if (!host) return 'auto';
    if (findMatchingPattern(host, settings.exceptions)) return 'light';
    if (findMatchingPattern(host, settings.forceDark)) return 'dark';
    return 'auto';
  }

  /**
   * Returns a new settings object with the given host moved to 'auto' | 'dark' | 'light'.
   * When switching away from a rule, removes exact host or matching pattern so the UI action takes effect.
   */
  function setSiteMode(settings, host, mode) {
    const base = sanitizeSettings(settings);
    const cleanHost = normalizeHostname(host, { allowWildcard: false });
    if (!cleanHost) return base;

    const exceptions = base.exceptions.filter((p) => !matchesPattern(cleanHost, p));
    const forceDark = base.forceDark.filter((p) => !matchesPattern(cleanHost, p));

    if (mode === 'light') {
      exceptions.push(cleanHost);
    } else if (mode === 'dark') {
      forceDark.push(cleanHost);
    }

    return sanitizeSettings({
      ...base,
      exceptions,
      forceDark,
    });
  }

  /** Toggles a host between exception ('light') and 'auto'. */
  function toggleSiteException(settings, host) {
    const current = getSiteMode(settings, host);
    return setSiteMode(settings, host, current === 'light' ? 'auto' : 'light');
  }

  const api = {
    DEFAULT_SETTINGS,
    LIMITS,
    normalizeHostname,
    extractSiteHost,
    validatePattern,
    matchesPattern,
    findMatchingPattern,
    sanitizeSettings,
    getSiteMode,
    setSiteMode,
    toggleSiteException,
  };

  root.AutoDarkSettings = api;
  if (typeof module !== 'undefined' && module.exports) {
    module.exports = api;
  }
})(typeof globalThis !== 'undefined' ? globalThis : this);
