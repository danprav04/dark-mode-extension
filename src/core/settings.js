/**
 * Settings schema, hostname normalization, exception/force-dark matching, and validation.
 * Dual-mode: works in Chrome extension scripts and Node.js tests.
 */
(function initAutoDarkSettings(root) {
  'use strict';

  const DEFAULT_SETTINGS = Object.freeze({
    enabled: true,
    exceptions: Object.freeze([]),
    forceDark: Object.freeze([]),
    brightness: 100,
    contrast: 100,
    warmth: 0,
  });

  const LIMITS = Object.freeze({
    brightness: Object.freeze({ min: 80, max: 115 }),
    contrast: Object.freeze({ min: 85, max: 115 }),
    warmth: Object.freeze({ min: 0, max: 40 }),
  });

  const UNSUPPORTED_HOSTS = new Set([
    'chromewebstore.google.com',
  ]);
  const IPV4_RE = /^\d{1,3}(?:\.\d{1,3}){3}$/;
  const PROBE_CACHE_TTL_MS = 7 * 24 * 60 * 60 * 1000;

  function clampNumber(value, min, max, fallback) {
    const n = Number(value);
    if (!Number.isFinite(n)) return fallback;
    return Math.round(Math.min(max, Math.max(min, n)));
  }

  function stripLeadingWww(host) {
    if (host.startsWith('www.') && host.length > 4) {
      const rest = host.slice(4);
      // Avoid turning "www.com" into "com".
      if (rest.includes('.')) return rest;
    }
    return host;
  }

  function isValidIpv4OrHost(host) {
    if (host.startsWith('[') && host.endsWith(']')) {
      const inner = host.slice(1, -1);
      return /^[0-9a-f:]+$/.test(inner) && inner.includes(':');
    }
    if (host.includes(':') || host.includes('[') || host.includes(']')) return false;
    if (!/^[a-z0-9.-]+$/.test(host)) return false;
    if (host.startsWith('.') || host.endsWith('.') || host.includes('..')) return false;
    const labels = host.split('.');
    return labels.every(
      (label) => label.length > 0 && label.length <= 63 && !label.startsWith('-') && !label.endsWith('-'),
    );
  }

  /**
   * Normalizes a hostname, wildcard (`*.example.com`), IDN domain, or full URL into a canonical pattern.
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
      if (!raw || raw.includes('://') || raw.includes('*')) return null;
    }

    let parsedHost = null;
    if (raw.includes('://')) {
      try {
        const parsed = new URL(raw);
        if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return null;
        parsedHost = parsed.hostname.toLowerCase();
      } catch {
        return null;
      }
    } else {
      const hostAndPort = raw.split(/[/?#]/)[0];
      if (!hostAndPort) return null;
      // Validate explicit port strictly numeric when present.
      if (hostAndPort.startsWith('[')) {
        const closeIdx = hostAndPort.indexOf(']');
        if (closeIdx === -1) return null;
        const afterBracket = hostAndPort.slice(closeIdx + 1);
        if (afterBracket && !/^:\d{1,5}$/.test(afterBracket)) return null;
        parsedHost = hostAndPort.slice(0, closeIdx + 1);
      } else {
        const colonIdx = hostAndPort.indexOf(':');
        if (colonIdx !== -1) {
          const portPart = hostAndPort.slice(colonIdx + 1);
          if (!/^\d{1,5}$/.test(portPart)) return null;
        }
        const rawHost = colonIdx !== -1 ? hostAndPort.slice(0, colonIdx) : hostAndPort;
        // Leverage URL parser to convert IDN Unicode domains to canonical punycode.
        try {
          parsedHost = new URL(`https://${rawHost}`).hostname.toLowerCase();
        } catch {
          return null;
        }
      }
    }

    parsedHost = parsedHost.replace(/\.+$/, '');
    if (!parsedHost || !isValidIpv4OrHost(parsedHost)) return null;

    const clean = stripLeadingWww(parsedHost);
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

  function hasValidImportShape(obj) {
    if (!obj || typeof obj !== 'object' || Array.isArray(obj)) return false;
    const allowedKeys = new Set(Object.keys(DEFAULT_SETTINGS));
    const keys = Object.keys(obj);
    return keys.length > 0 && keys.some((k) => allowedKeys.has(k));
  }

  /**
   * Converts a normalized AutoDark host or wildcard rule into Chrome MV3 match patterns.
   * Returns [] for unsupported targets (such as IPv6 literals).
   */
  function hostPatternToMatchPatterns(input) {
    const normalized = normalizeHostname(input, { allowWildcard: true });
    if (!normalized) return [];
    const isWildcard = normalized.startsWith('*.');
    const base = isWildcard ? normalized.slice(2) : normalized;
    if (!base || base.startsWith('[') || base.includes(':')) return [];
    if (IPV4_RE.test(base)) {
      return [`*://${base}/*`];
    }
    if (isWildcard) {
      return [`*://*.${base}/*`];
    }
    if (!base.includes('.')) {
      return [`*://${base}/*`];
    }
    return [`*://${base}/*`, `*://www.${base}/*`];
  }

  /**
   * Computes sorted, deduplicated excludeMatches for the browser-level anti-flash CSS script.
   * Excludes explicit user exceptions and non-expired cached native-dark sites (unless forced dark).
   */
  function buildAntiFlashExcludeMatches(settings, probeCache = {}, now = Date.now()) {
    const clean = sanitizeSettings(settings);
    const seen = new Set();
    const out = [];

    const add = (hostOrPattern) => {
      for (const pat of hostPatternToMatchPatterns(hostOrPattern)) {
        if (!seen.has(pat)) {
          seen.add(pat);
          out.push(pat);
        }
      }
    };

    for (const exc of clean.exceptions) {
      add(exc);
    }

    if (probeCache && typeof probeCache === 'object') {
      for (const [host, entry] of Object.entries(probeCache)) {
        if (!entry || entry.isDark !== true) continue;
        if (typeof entry.ts === 'number' && now - entry.ts > PROBE_CACHE_TTL_MS) continue;
        const cleanHost = normalizeHostname(host, { allowWildcard: false });
        if (!cleanHost) continue;
        if (getSiteMode(clean, cleanHost) !== 'auto') continue;
        add(cleanHost);
      }
    }

    return out.sort((a, b) => a.localeCompare(b));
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
    hasValidImportShape,
    hostPatternToMatchPatterns,
    buildAntiFlashExcludeMatches,
  };

  root.AutoDarkSettings = api;
  if (typeof module !== 'undefined' && module.exports) {
    module.exports = api;
  }
})(typeof globalThis !== 'undefined' ? globalThis : this);
