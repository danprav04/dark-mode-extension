/**
 * AutoDark content script controller.
 * Probes each website first (with bounded local verdict cache to eliminate repeat flashes),
 * reacts to SPA navigation, late CSS, Shadow DOM, bfcache, print events, and storage sync.
 */
(function initAutoDarkContent() {
  'use strict';

  // Run only in top-level frames so embedded iframes inherit the parent page cleanly.
  if (window !== window.top) return;

  const settingsApi = globalThis.AutoDarkSettings;
  const probeApi = globalThis.AutoDarkProbe;
  const themeApi = globalThis.AutoDarkTheme;
  if (!settingsApi || !probeApi || !themeApi) return;

  const UNSUPPORTED_MIME_RE =
    /^(?:image|video|audio)\/|^application\/(?:xml|rss\+xml|atom\+xml)|^text\/xml/i;
  const PDF_MIME_RE = /^application\/pdf$/i;
  const PROBE_CACHE_KEY = 'autodark:probeCache';
  const PROBE_CACHE_MAX = 200;
  const PROBE_CACHE_TTL_MS = 7 * 24 * 60 * 60 * 1000;
  const PROBE_CACHE_REFRESH_MS = 6 * 60 * 60 * 1000;
  const VEIL_FAILSAFE_MS = 450;
  const VEIL_HARD_CAP_MS = 900;
  const MICROTASK_BATCH_LIMIT = 600;
  const MICROTASK_MIN_INTERVAL_MS = 14;
  const THEME_ATTRS = probeApi.THEME_ATTR_NAMES || [
    'data-theme',
    'data-color-mode',
    'data-bs-theme',
  ];
  const WATCHED_ROOT_ATTRS = ['class', 'style', ...THEME_ATTRS];
  const MODAL_CLASS_RE =
    /\b(?:modal|dialog|drawer|sheet|popover|overlay|backdrop|cookie|consent|banner|toast|dropdown|tooltip)\b/i;
  const MODAL_ROLES = new Set(['dialog', 'alertdialog', 'menu', 'listbox']);
  const URGENT_STYLE_PROPS = new Set([
    'display', 'visibility', 'opacity', 'background', 'background-color', 'background-image', 'color',
  ]);

  const state = {
    settings: settingsApi.sanitizeSettings(settingsApi.DEFAULT_SETTINGS),
    host: settingsApi.extractSiteHost(location.href),
    siteMode: 'auto',
    applied: false,
    status: 'pending',
    probe: null,
  };

  let settingsVersion = 0;
  let themeObserver = null;
  let observedBody = false;
  let headObserver = null;
  let bgObserver = null;
  const shadowObservers = new Map();
  let reprobeTimer = null;
  let settledTimer = null;
  let bgThrottleTimer = null;
  let bgRafId = null;
  let bgMicrotaskQueued = false;
  let bgTimerDelay = Infinity;
  let lastMicrotaskFlushTs = 0;
  let isApplyingDynamic = false;
  let headRestyleQueued = false;
  let pendingPriorityElements = new Set();
  let pendingLiveElements = new Set();
  let pendingInitialElements = new Set();
  let pendingImgElements = new Set();
  let domReadyHooked = false;
  let loadHooked = false;
  let storageReady = false;
  let earlyRevealed = false;
  let veilFailsafeTimer = null;
  let veilHardCapTimer = null;
  let cachedVerdict = null;
  let lastRootStyleSnap = '';
  let printing = false;
  let interactionHooked = false;
  let lastHoverEl = null;
  let hoverLeaveTimer = null;
  const pendingLeaveElements = new Set();
  let fullScanDone = false;
  let lastFillRootBg = null;

  function clearVeilTimers() {
    if (veilFailsafeTimer) {
      clearTimeout(veilFailsafeTimer);
      veilFailsafeTimer = null;
    }
    if (veilHardCapTimer) {
      clearTimeout(veilHardCapTimer);
      veilHardCapTimer = null;
    }
  }

  function finishReveal(status) {
    clearVeilTimers();
    themeApi.setReadyState(document, status);
  }

  function isModalOrOverlay(el) {
    if (!el || el.nodeType !== 1) return false;
    const tag = el.tagName ? el.tagName.toUpperCase() : '';
    if (tag === 'DIALOG') return true;
    if (typeof el.getAttribute === 'function') {
      const role = (el.getAttribute('role') || '').toLowerCase();
      if (MODAL_ROLES.has(role)) return true;
      if (el.hasAttribute('aria-modal') || el.hasAttribute('popover')) return true;
    }
    const cls = typeof el.className === 'string' ? el.className : '';
    return cls.length > 0 && MODAL_CLASS_RE.test(cls);
  }

  function extractUrgentStyleMap(styleStr) {
    const out = new Map();
    if (!styleStr || typeof styleStr !== 'string') return out;
    const parts = styleStr.split(';');
    for (let i = 0; i < parts.length; i++) {
      const colon = parts[i].indexOf(':');
      if (colon === -1) continue;
      const prop = parts[i].slice(0, colon).trim().toLowerCase();
      if (URGENT_STYLE_PROPS.has(prop)) {
        out.set(prop, parts[i].slice(colon + 1).trim());
      }
    }
    return out;
  }

  function styleDiffIsUrgent(oldVal, newVal) {
    const oldMap = extractUrgentStyleMap(oldVal || '');
    const newMap = extractUrgentStyleMap(newVal || '');
    if (oldMap.size !== newMap.size) return true;
    for (const [prop, val] of newMap.entries()) {
      if (oldMap.get(prop) !== val) return true;
    }
    return false;
  }

  function isPdfDocument() {
    return Boolean(document.contentType && PDF_MIME_RE.test(document.contentType));
  }

  function isUnsupportedDocument() {
    if (document.contentType && UNSUPPORTED_MIME_RE.test(document.contentType)) {
      return true;
    }
    const rootTag = document.documentElement && document.documentElement.tagName;
    if (rootTag && rootTag.toUpperCase() === 'SVG') return true;
    return false;
  }

  function safeSendRuntimeMessage(payload) {
    try {
      if (!chrome?.runtime?.id) return;
      chrome.runtime.sendMessage(payload, () => {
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
      isPdf: isPdfDocument(),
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

  function persistProbeCache(host, verdict) {
    if (!host || !verdict || verdict.confidence === 'low') return;
    try {
      chrome.storage.local.get({ [PROBE_CACHE_KEY]: {} }, (raw) => {
        if (chrome.runtime.lastError) return;
        const map = raw && typeof raw[PROBE_CACHE_KEY] === 'object' ? { ...raw[PROBE_CACHE_KEY] } : {};
        const now = Date.now();
        const existing = map[host];
        const nextIsDark = Boolean(verdict.isDark);
        const nextTransparent = Boolean(verdict.rootIsTransparent);
        if (
          existing &&
          existing.isDark === nextIsDark &&
          Boolean(existing.rootIsTransparent) === nextTransparent &&
          typeof existing.ts === 'number' &&
          now - existing.ts < PROBE_CACHE_REFRESH_MS
        ) {
          return;
        }
        map[host] = {
          isDark: nextIsDark,
          rootIsTransparent: nextTransparent,
          ts: now,
        };
        const entries = Object.entries(map)
          .filter(([, v]) => v && typeof v.ts === 'number' && now - v.ts < PROBE_CACHE_TTL_MS)
          .sort((a, b) => b[1].ts - a[1].ts)
          .slice(0, PROBE_CACHE_MAX);
        const trimmed = Object.fromEntries(entries);
        chrome.storage.local.set({ [PROBE_CACHE_KEY]: trimmed }, () => void chrome.runtime.lastError);
      });
    } catch {
      // Cache is purely opportunistic.
    }
  }

  function clearSettledTimer() {
    if (settledTimer) {
      clearTimeout(settledTimer);
      settledTimer = null;
    }
  }

  function stopBgObserver() {
    if (bgObserver) {
      bgObserver.disconnect();
      bgObserver = null;
    }
    for (const obs of shadowObservers.values()) {
      obs.disconnect();
    }
    shadowObservers.clear();
    if (bgThrottleTimer) {
      clearTimeout(bgThrottleTimer);
      bgThrottleTimer = null;
      bgTimerDelay = Infinity;
    }
    if (bgRafId !== null && typeof cancelAnimationFrame === 'function') {
      cancelAnimationFrame(bgRafId);
      bgRafId = null;
    }
    bgMicrotaskQueued = false;
    pendingPriorityElements.clear();
    pendingLiveElements.clear();
    pendingInitialElements.clear();
    pendingImgElements.clear();
    if (hoverLeaveTimer) {
      clearTimeout(hoverLeaveTimer);
      hoverLeaveTimer = null;
    }
    pendingLeaveElements.clear();
    lastHoverEl = null;
  }

  function drainPendingSet(targetSet, limit) {
    const picked = [];
    for (const el of targetSet) {
      targetSet.delete(el);
      picked.push(el);
      if (picked.length >= limit) break;
    }
    return picked;
  }

  function runDynamicBatch(elList, imgList = null) {
    if (!state.applied || !document.body) return;
    isApplyingDynamic = true;
    try {
      if (elList && elList.length > 0) {
        themeApi.applyDynamicStyles(window, document, elList);
        // Discard synchronous style mutations generated by inline !important overrides.
        if (bgObserver) bgObserver.takeRecords();
        for (const obs of shadowObservers.values()) obs.takeRecords();
      }
      if (imgList && imgList.length > 0) {
        themeApi.markMonochromeLogos(window, document, imgList);
      }
    } finally {
      isApplyingDynamic = false;
    }
  }

  function scheduleNextFrameFlush() {
    if (!state.applied) return;
    if (typeof requestAnimationFrame === 'function' && !document.hidden) {
      if (bgRafId !== null) return;
      bgRafId = requestAnimationFrame(() => {
        bgRafId = null;
        flushAssetEnhancements({ fromMicrotask: false });
      });
      return;
    }
    scheduleAssetTimer(16);
  }

  function scheduleAssetTimer(delay = 16) {
    if (!state.applied) return;
    if (bgThrottleTimer) {
      if (delay >= bgTimerDelay) return;
      clearTimeout(bgThrottleTimer);
    }
    bgTimerDelay = delay;
    bgThrottleTimer = setTimeout(() => {
      bgThrottleTimer = null;
      bgTimerDelay = Infinity;
      flushAssetEnhancements({ fromMicrotask: false });
    }, delay);
  }

  function flushAssetEnhancements({ fromMicrotask = false } = {}) {
    if (fromMicrotask) {
      bgMicrotaskQueued = false;
      lastMicrotaskFlushTs = typeof performance !== 'undefined' ? performance.now() : Date.now();
    }
    if (!state.applied || !document.body) return;

    // Drain priority overlays/modals first, then live mutations, then initial background backlog.
    const batchLimit = fromMicrotask ? MICROTASK_BATCH_LIMIT : 2000;
    let elList = null;
    if (pendingPriorityElements.size > 0) {
      elList = drainPendingSet(pendingPriorityElements, batchLimit);
    } else if (pendingLiveElements.size > 0) {
      elList = drainPendingSet(pendingLiveElements, batchLimit);
    } else if (pendingInitialElements.size > 0) {
      elList = drainPendingSet(pendingInitialElements, batchLimit);
    }

    const imgList = pendingImgElements.size > 0 ? Array.from(pendingImgElements) : null;
    pendingImgElements.clear();

    runDynamicBatch(elList, imgList);

    if (pendingPriorityElements.size > 0 || pendingLiveElements.size > 0) {
      scheduleNextFrameFlush();
    } else if (pendingInitialElements.size > 0) {
      scheduleAssetTimer(12);
    }
  }

  function scheduleAssetFlush(delay = 120) {
    if (!state.applied) return;
    if (delay === 0) {
      const now = typeof performance !== 'undefined' ? performance.now() : Date.now();
      if (typeof queueMicrotask === 'function' && now - lastMicrotaskFlushTs >= MICROTASK_MIN_INTERVAL_MS) {
        if (bgMicrotaskQueued) return;
        bgMicrotaskQueued = true;
        queueMicrotask(() => flushAssetEnhancements({ fromMicrotask: true }));
        return;
      }
      scheduleNextFrameFlush();
      return;
    }
    scheduleAssetTimer(delay);
  }

  function collectSubtreeCandidates(node, maxDescendants = 2000, targetSet = pendingLiveElements) {
    if (!node || node.nodeType !== 1) return;
    targetSet.add(node);
    if (node.tagName === 'IMG') {
      pendingImgElements.add(node);
      if (!node.complete) {
        node.addEventListener('load', () => {
          pendingImgElements.add(node);
          scheduleAssetFlush(16);
        }, { once: true });
      }
    }

    if (typeof node.querySelectorAll !== 'function') return;
    const descendants = node.querySelectorAll('*');
    const limit = Math.min(descendants.length, maxDescendants);
    for (let i = 0; i < limit; i++) {
      const child = descendants[i];
      targetSet.add(child);
      if (child.tagName === 'IMG') pendingImgElements.add(child);
    }
  }

  const WATCHED_DYNAMIC_ATTRS = [
    'style', 'class', 'hidden', 'open', 'aria-expanded', 'aria-hidden',
    'data-state', 'data-open', 'data-visible', 'data-active', 'inert',
  ];
  const FULL_SUBTREE_ATTRS = new Set(['hidden', 'open', 'aria-hidden', 'inert']);

  function observeRootMutations(rootNode) {
    const observer = new MutationObserver((mutations) => {
      if (!state.applied || isApplyingDynamic) return;
      let sawImmediate = false;
      for (const m of mutations) {
        if (m.type === 'childList') {
          for (const added of m.addedNodes) {
            if (!added || added.nodeType !== 1) continue;
            const isOverlay = isModalOrOverlay(added);
            const targetSet = isOverlay ? pendingPriorityElements : pendingLiveElements;
            collectSubtreeCandidates(added, isOverlay ? 600 : 2000, targetSet);
            sawImmediate = true;
          }
        } else if (m.type === 'attributes' && m.target && m.target.nodeType === 1) {
          const isOverlay = isModalOrOverlay(m.target);
          const descCap = FULL_SUBTREE_ATTRS.has(m.attributeName) ? 2000 : 600;
          const targetSet = isOverlay ? pendingPriorityElements : pendingLiveElements;
          collectSubtreeCandidates(m.target, descCap, targetSet);
          if (m.attributeName === 'style') {
            if (isOverlay || styleDiffIsUrgent(m.oldValue, m.target.getAttribute('style'))) {
              sawImmediate = true;
            }
          } else {
            sawImmediate = true;
          }
        }
      }
      scheduleAssetFlush(sawImmediate ? 0 : 60);
    });
    observer.observe(rootNode, {
      childList: true,
      subtree: true,
      attributes: true,
      attributeFilter: WATCHED_DYNAMIC_ATTRS,
      attributeOldValue: true,
    });
    return observer;
  }

  function observeShadowRoot(sr) {
    if (!sr || shadowObservers.has(sr) || typeof MutationObserver === 'undefined') return;
    shadowObservers.set(sr, observeRootMutations(sr));
  }

  function collectInteractionChain(startNode, maxDepth = 6) {
    const chain = [];
    let curr = startNode;
    for (let i = 0; i < maxDepth && curr; i++) {
      if (curr.nodeType === 1 && curr !== document.documentElement && curr !== document.body) {
        chain.push(curr);
      }
      if (curr.parentElement) {
        curr = curr.parentElement;
      } else if (typeof curr.getRootNode === 'function') {
        const rn = curr.getRootNode();
        curr = rn && rn.host ? rn.host : null;
      } else {
        curr = null;
      }
    }
    return chain;
  }

  const MENU_CONTAINER_RE = /\b(?:menu|nav|drop|cat|header|mega|toolbar|tab)\b/i;
  const MENU_SUBTREE_SELECTOR =
    '[role="menu"],[role="listbox"],[role="dialog"],[popover],[class*="menu" i],[class*="drop" i],[class*="sub" i],[class*="pop" i],[class*="tooltip" i]';

  function addSubtreeBounded(rootEl, outSet, imgList, maxNodes = 400) {
    if (!rootEl || rootEl.nodeType !== 1 || outSet.size >= maxNodes) return;
    if (!outSet.has(rootEl)) {
      outSet.add(rootEl);
      if (rootEl.tagName === 'IMG') imgList.push(rootEl);
    }
    if (typeof rootEl.querySelectorAll !== 'function') return;
    const desc = rootEl.querySelectorAll('*');
    for (let i = 0; i < desc.length && outSet.size < maxNodes; i++) {
      const ch = desc[i];
      if (!outSet.has(ch)) {
        outSet.add(ch);
        if (ch.tagName === 'IMG') imgList.push(ch);
      }
    }
  }

  function collectInteractionTargets(startNode, includeSubtrees = false) {
    const chain = collectInteractionChain(startNode, 6);
    if (!includeSubtrees) return { elements: chain, images: [] };

    const outSet = new Set(chain);
    const imgList = [];
    const maxNodes = 450;

    // Follow aria-controls / aria-owns / popovertarget links to popovers or dropdown menus.
    for (let i = 0; i < Math.min(chain.length, 3) && outSet.size < maxNodes; i++) {
      const el = chain[i];
      if (el.tagName === 'IMG') imgList.push(el);
      if (typeof el.getAttribute === 'function') {
        for (const refAttr of ['aria-controls', 'aria-owns', 'popovertarget']) {
          const id = el.getAttribute(refAttr);
          if (!id) continue;
          const refEl = document.getElementById(id.trim());
          if (refEl) addSubtreeBounded(refEl, outSet, imgList, maxNodes);
        }
      }
    }

    // Also inspect small hovered wrappers (e.g. li:hover > .dropdown) and visible submenu descendants.
    for (let i = 0; i < Math.min(chain.length, 3) && outSet.size < maxNodes; i++) {
      const el = chain[i];
      if (el.tagName === 'MAIN') continue;
      if (el.childElementCount <= 80 && el.querySelectorAll) {
        const descCount = el.querySelectorAll('*').length;
        if (descCount > 0 && descCount <= 400) {
          addSubtreeBounded(el, outSet, imgList, maxNodes);
          continue;
        }
      }
      const cls = typeof el.className === 'string' ? el.className : '';
      if (el.querySelectorAll && (el.tagName === 'LI' || el.tagName === 'NAV' || el.tagName === 'HEADER' || MENU_CONTAINER_RE.test(cls))) {
        const menus = el.querySelectorAll(MENU_SUBTREE_SELECTOR);
        for (let j = 0; j < menus.length && outSet.size < maxNodes; j++) {
          const m = menus[j];
          if (window.getComputedStyle(m).display !== 'none') {
            addSubtreeBounded(m, outSet, imgList, maxNodes);
          }
        }
      }
    }

    return { elements: Array.from(outSet), images: imgList };
  }

  function restyleInteractionElements(elements, images = null) {
    if (!state.applied || !document.body || !elements || elements.length === 0) return;
    runDynamicBatch(elements, images);
  }

  function scheduleLeaveRestyle(elements) {
    for (const el of elements) pendingLeaveElements.add(el);
    if (hoverLeaveTimer) return;
    hoverLeaveTimer = setTimeout(() => {
      hoverLeaveTimer = null;
      if (!state.applied || pendingLeaveElements.size === 0) {
        pendingLeaveElements.clear();
        return;
      }
      const list = Array.from(pendingLeaveElements);
      pendingLeaveElements.clear();
      restyleInteractionElements(list);
    }, 80);
  }

  // Catch cross-origin :hover / :focus / :focus-within / popover / CSS-hover dropdown menus immediately.
  function hookInteractionRestyle() {
    if (interactionHooked) return;
    interactionHooked = true;
    const INTERACTION_PROPS = new Set(['background-color', 'background-image', 'box-shadow', 'border-color']);

    document.addEventListener('pointerover', (e) => {
      if (!state.applied || !e.target || e.target.nodeType !== 1) return;
      const target = typeof e.composedPath === 'function' && e.composedPath()[0]?.nodeType === 1
        ? e.composedPath()[0]
        : e.target;
      if (target === lastHoverEl) return;
      lastHoverEl = target;
      const { elements, images } = collectInteractionTargets(target, true);
      restyleInteractionElements(elements, images);
    }, { capture: true, passive: true });

    document.addEventListener('pointerout', (e) => {
      if (!state.applied || !e.target || e.target.nodeType !== 1) return;
      const target = typeof e.composedPath === 'function' && e.composedPath()[0]?.nodeType === 1
        ? e.composedPath()[0]
        : e.target;
      scheduleLeaveRestyle(collectInteractionChain(target, 6));
    }, { capture: true, passive: true });

    document.addEventListener('focusin', (e) => {
      if (!state.applied || !e.target || e.target.nodeType !== 1) return;
      const target = typeof e.composedPath === 'function' && e.composedPath()[0]?.nodeType === 1
        ? e.composedPath()[0]
        : e.target;
      const { elements, images } = collectInteractionTargets(target, true);
      restyleInteractionElements(elements, images);
    }, { capture: true, passive: true });

    document.addEventListener('focusout', (e) => {
      if (!state.applied || !e.target || e.target.nodeType !== 1) return;
      const target = typeof e.composedPath === 'function' && e.composedPath()[0]?.nodeType === 1
        ? e.composedPath()[0]
        : e.target;
      scheduleLeaveRestyle(collectInteractionChain(target, 6));
    }, { capture: true, passive: true });

    document.addEventListener('toggle', (e) => {
      if (!state.applied || !e.target || e.target.nodeType !== 1) return;
      const outSet = new Set();
      const imgList = [];
      addSubtreeBounded(e.target, outSet, imgList, 600);
      restyleInteractionElements(Array.from(outSet), imgList);
    }, { capture: true, passive: true });

    document.addEventListener('transitionend', (e) => {
      if (!state.applied || !e.target || e.target.nodeType !== 1) return;
      if (e.propertyName && !INTERACTION_PROPS.has(e.propertyName)) return;
      // Ignore background startup/page animations; only react to hovered/focused elements.
      try {
        if (!e.target.matches(':hover, :focus, :focus-within')) return;
      } catch {
        return;
      }
      restyleInteractionElements([e.target]);
    }, { capture: true, passive: true });
  }

  function startBgObserver() {
    if (bgObserver || !document.body || typeof MutationObserver === 'undefined') return;
    bgObserver = observeRootMutations(document.body);
  }

  function hookLateLogos() {
    if (!document.body || typeof document.querySelectorAll !== 'function') return;
    const imgs = document.body.querySelectorAll('img');
    const limit = Math.min(imgs.length, 40);
    for (let i = 0; i < limit; i++) {
      const img = imgs[i];
      if (!img.complete) {
        img.addEventListener('load', () => {
          if (state.applied) {
            pendingImgElements.add(img);
            scheduleAssetFlush(120);
          }
        }, { once: true });
      }
    }
  }

  function disableTheme(status) {
    clearSettledTimer();
    stopBgObserver();
    fullScanDone = false;
    lastFillRootBg = null;
    if (state.applied) {
      themeApi.removeTheme(document);
      state.applied = false;
    }
    state.status = status;
    finishReveal(status);
    notifyBackground();
  }

  function enableTheme(status, { fillRootBg = false, reveal = Boolean(document.body) } = {}) {
    if (!document.documentElement) return;
    if (state.applied && fullScanDone && state.status === status && lastFillRootBg === fillRootBg) {
      themeApi.rewriteAccessibleStylesheets(document);
      if (reveal) finishReveal(status);
      return;
    }
    themeApi.setShadowRootListener(observeShadowRoot);
    themeApi.applyTheme(document, state.settings, { fillRootBg });
    state.applied = true;
    state.status = status;
    lastFillRootBg = fillRootBg;
    if (document.body) {
      fullScanDone = true;
      isApplyingDynamic = true;
      try {
        themeApi.applyDynamicStyles(window, document, null, (remaining) => {
          for (let i = 0; i < remaining.length; i++) {
            pendingInitialElements.add(remaining[i]);
          }
          scheduleAssetTimer(12);
        });
        themeApi.markMonochromeLogos(window, document);
      } finally {
        isApplyingDynamic = false;
      }
      hookLateLogos();
      startBgObserver();
      hookInteractionRestyle();
      if (reveal) finishReveal(status);
    }
    notifyBackground();
  }

  function scheduleMicrotaskFullRestyle() {
    if (headRestyleQueued || !state.applied || !document.body) return;
    headRestyleQueued = true;
    const run = () => {
      headRestyleQueued = false;
      if (!state.applied || !document.body) return;
      isApplyingDynamic = true;
      try {
        themeApi.rewriteAccessibleStylesheets(document);
        themeApi.applyDynamicStyles(window, document, null, (remaining) => {
          for (let i = 0; i < remaining.length; i++) {
            pendingInitialElements.add(remaining[i]);
          }
          scheduleAssetTimer(12);
        });
        if (bgObserver) bgObserver.takeRecords();
        for (const obs of shadowObservers.values()) obs.takeRecords();
      } finally {
        isApplyingDynamic = false;
      }
    };
    if (typeof queueMicrotask === 'function') queueMicrotask(run);
    else setTimeout(run, 0);
  }

  function captureRootStyleSnapshot() {
    const html = document.documentElement;
    if (!html || !window.getComputedStyle) return '';
    const prevRoot = html.getAttribute(probeApi.PROBE_ROOT_ATTR);
    const prevReady = html.getAttribute(themeApi.READY_ATTR);
    const hadFill = html.hasAttribute(probeApi.PROBE_FILL_ATTR);
    const hadFreeze = html.hasAttribute(themeApi.FREEZE_ATTR);
    const needsFreeze = prevRoot !== null || prevReady === null;
    if (needsFreeze && !hadFreeze) html.setAttribute(themeApi.FREEZE_ATTR, '1');
    if (prevRoot !== null) html.removeAttribute(probeApi.PROBE_ROOT_ATTR);
    if (hadFill) html.removeAttribute(probeApi.PROBE_FILL_ATTR);
    if (prevReady === null) html.setAttribute(themeApi.READY_ATTR, 'probing');
    try {
      const h = window.getComputedStyle(html);
      const b = document.body ? window.getComputedStyle(document.body) : null;
      return `${h.backgroundColor}|${h.colorScheme}|${b ? b.backgroundColor : ''}|${b ? b.color : ''}`;
    } finally {
      if (prevRoot !== null) html.setAttribute(probeApi.PROBE_ROOT_ATTR, prevRoot);
      if (hadFill) html.setAttribute(probeApi.PROBE_FILL_ATTR, '1');
      if (prevReady === null) html.removeAttribute(themeApi.READY_ATTR);
      if (needsFreeze && !hadFreeze) {
        if (document.body) void window.getComputedStyle(document.body).backgroundColor;
        html.removeAttribute(themeApi.FREEZE_ATTR);
      }
    }
  }

  function runProbe() {
    if (isPdfDocument()) return state.probe;
    if (!document.documentElement || !document.body) return null;
    const verdict = probeApi.probeDocument(window, document);
    state.probe = verdict;
    lastRootStyleSnap = captureRootStyleSnapshot();
    return verdict;
  }

  function evaluate({ fromCache = false } = {}) {
    if (printing) return;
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

    // Built-in Chrome PDF viewer: outer wrapper body is dark gray, so skip HTML probing
    // and apply the toolbar-safe backdrop-filter overlay directly.
    if (isPdfDocument()) {
      state.probe = {
        isDark: false,
        confidence: 'high',
        score: -1,
        reason: 'PDF document (backdrop overlay)',
        bgHex: '#ffffff',
        textHex: '#000000',
        darkRatio: 0,
        samples: 0,
        isPdf: true,
      };
      themeApi.applyPdfTheme(document, state.settings);
      state.applied = true;
      state.status = state.siteMode === 'dark' ? 'forced-dark' : 'darkened';
      finishReveal('pdf');
      notifyBackground();
      return;
    }

    if (state.siteMode === 'dark') {
      const fillRootBg = document.body
        ? Boolean((runProbe() || state.probe)?.rootIsTransparent)
        : true;
      enableTheme('forced-dark', { fillRootBg, reveal: Boolean(document.body) });
      return;
    }

    // Opportunistic zero-flash apply from local cache ONLY while body isn't ready yet.
    if (!document.body) {
      if (fromCache && cachedVerdict && cachedVerdict.isDark === false) {
        enableTheme('darkened', { fillRootBg: cachedVerdict.rootIsTransparent, reveal: false });
      } else {
        state.status = 'pending';
      }
      ensureDomReadyHooks();
      return;
    }

    const verdict = runProbe();
    if (!verdict) return;

    // Never let a dark modal/lightbox/file-preview overlay (e.g. OneDrive PDF viewer)
    // flip a light website back to native-dark or poison the host cache.
    const modalProtected =
      verdict.isDark &&
      verdict.hasModalOverlay &&
      verdict.themeAttr !== 'dark' &&
      verdict.colorScheme !== 'dark';

    if (modalProtected) {
      if (state.applied && state.status === 'darkened') {
        finishReveal('darkened');
        return;
      }
      if (typeof verdict.rootBgLum === 'number' && verdict.rootBgLum > 0.5) {
        enableTheme('darkened', { fillRootBg: verdict.rootIsTransparent });
        return;
      }
      disableTheme('native-dark');
      return;
    }

    persistProbeCache(state.host, verdict);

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
      if (printing) return;
      if (state.settings.enabled && state.siteMode === 'auto') {
        evaluate();
      } else if (state.siteMode === 'dark' && document.body && state.applied) {
        const verdict = runProbe();
        if (verdict) {
          themeApi.applyTheme(document, state.settings, { fillRootBg: verdict.rootIsTransparent });
        }
      }
    }, delay);
  }

  function attachBodyToThemeObserver() {
    if (!themeObserver || observedBody || !document.body) return;
    themeObserver.observe(document.body, {
      attributes: true,
      attributeFilter: WATCHED_ROOT_ATTRS,
    });
    observedBody = true;
  }

  function startThemeObserver() {
    if (typeof MutationObserver === 'undefined') return;
    if (!themeObserver && document.documentElement) {
      themeObserver = new MutationObserver((mutations) => {
        if (!state.settings.enabled || state.siteMode !== 'auto') return;
        let hasThemeAttr = false;
        let hasStyleOnly = false;
        for (const m of mutations) {
          if (m.type !== 'attributes') continue;
          if (m.attributeName === 'style') {
            hasStyleOnly = true;
          } else if (WATCHED_ROOT_ATTRS.includes(m.attributeName)) {
            hasThemeAttr = true;
          }
        }
        if (hasThemeAttr) {
          scheduleReprobe(160);
        } else if (hasStyleOnly) {
          // Ignore scroll-linked CSS variable updates that don't affect root colors.
          const snap = captureRootStyleSnapshot();
          if (snap !== lastRootStyleSnap) {
            lastRootStyleSnap = snap;
            scheduleReprobe(180);
          }
        }
      });

      themeObserver.observe(document.documentElement, {
        attributes: true,
        attributeFilter: WATCHED_ROOT_ATTRS,
      });
    }
    attachBodyToThemeObserver();
  }

  function startHeadObserver() {
    if (headObserver || !document.head || typeof MutationObserver === 'undefined') return;
    headObserver = new MutationObserver((mutations) => {
      let cssAdded = false;
      for (const m of mutations) {
        for (const node of m.addedNodes) {
          if (!node || node.nodeType !== 1) continue;
          const tag = node.tagName.toUpperCase();
          if (tag === 'STYLE' && !node.hasAttribute('data-autodark-injected')) {
            cssAdded = true;
          } else if (tag === 'LINK' && /stylesheet/i.test(node.getAttribute('rel') || '')) {
            cssAdded = true;
            node.addEventListener('load', () => {
              fullScanDone = false;
              if (state.applied && state.settings.enabled && state.siteMode !== 'light') {
                scheduleMicrotaskFullRestyle();
              }
              if (state.siteMode === 'auto' && state.settings.enabled) {
                scheduleReprobe(120);
              }
            }, { once: true });
          } else if (tag === 'META' && (node.getAttribute('name') || '').toLowerCase() === 'theme-color') {
            if (state.applied && !node.hasAttribute('data-autodark-meta')) {
              themeApi.syncThemeColorMeta(document, true);
            }
          }
        }
      }
      if (cssAdded && state.settings.enabled && state.siteMode !== 'light') {
        if (state.applied) scheduleMicrotaskFullRestyle();
        if (state.siteMode === 'auto') scheduleReprobe(140);
      }
    });
    headObserver.observe(document.head, { childList: true });
  }

  function watchNavigationAndPrint() {
    const onRouteChange = () => {
      if (state.settings.enabled && state.siteMode === 'auto') {
        scheduleReprobe(240);
      }
    };

    window.addEventListener('popstate', onRouteChange);
    window.addEventListener('hashchange', onRouteChange);
    if (window.navigation && typeof window.navigation.addEventListener === 'function') {
      window.navigation.addEventListener('navigatesuccess', onRouteChange);
    }

    // bfcache restore: refresh settings and tab icon/badge immediately.
    window.addEventListener('pageshow', (event) => {
      if (!event.persisted) return;
      const versionAtStart = settingsVersion;
      chrome.storage.sync.get(settingsApi.DEFAULT_SETTINGS, (raw) => {
        if (chrome.runtime.lastError || settingsVersion !== versionAtStart) return;
        state.settings = settingsApi.sanitizeSettings(raw);
        evaluate();
      });
    });

    // Print safety: restore original theme-color/styles cleanly while printing or saving as PDF.
    window.addEventListener('beforeprint', () => {
      printing = true;
      if (state.applied) {
        themeApi.syncThemeColorMeta(document, false);
      }
    });
    window.addEventListener('afterprint', () => {
      printing = false;
      if (state.applied) {
        themeApi.syncThemeColorMeta(document, true);
      }
    });
  }

  function ensureDomReadyHooks() {
    if (!domReadyHooked) {
      domReadyHooked = true;
      const onReady = () => {
        themeApi.ensureStyleInHead(document);
        startHeadObserver();
        if (!storageReady) return;
        if (earlyRevealed) {
          earlyRevealed = false;
          fullScanDone = false;
        }
        startThemeObserver();
        evaluate();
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
        themeApi.ensureStyleInHead(document);
        startHeadObserver();
        attachBodyToThemeObserver();
        scheduleReprobe(80);
        clearSettledTimer();
        settledTimer = setTimeout(() => {
          settledTimer = null;
          if (state.settings.enabled && state.siteMode === 'auto') {
            scheduleReprobe(0);
          }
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
    if (typeof mq.addEventListener === 'function') {
      mq.addEventListener('change', () => scheduleReprobe(120));
    }
  }

  function initStorageListeners() {
    chrome.storage.onChanged.addListener((changes, areaName) => {
      if (areaName !== 'sync') return;
      settingsVersion++;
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
          if (isPdfDocument()) themeApi.updatePdfTheme(document, state.settings);
          else themeApi.updateThemeCss(document, state.settings);
        }
        return;
      }

      evaluate();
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
        evaluate();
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
          if (isPdfDocument()) themeApi.updatePdfTheme(document, previewSettings);
          else themeApi.updateThemeCss(document, previewSettings);
        }
        sendResponse({ ok: true });
        return false;
      }

      return false;
    });
  }

  function armVeilFailsafes() {
    if (isPdfDocument()) return;
    veilFailsafeTimer = setTimeout(() => {
      veilFailsafeTimer = null;
      if (!document.documentElement || document.documentElement.hasAttribute(themeApi.READY_ATTR)) return;
      if (storageReady && document.body) {
        if (document.readyState === 'loading') earlyRevealed = true;
        evaluate();
      }
    }, VEIL_FAILSAFE_MS);

    veilHardCapTimer = setTimeout(() => {
      veilHardCapTimer = null;
      if (!document.documentElement || document.documentElement.hasAttribute(themeApi.READY_ATTR)) return;
      if (storageReady && document.body) {
        if (document.readyState === 'loading') earlyRevealed = true;
        evaluate();
      }
      if (!document.documentElement.hasAttribute(themeApi.READY_ATTR)) {
        themeApi.setReadyState(document, 'timeout');
      }
    }, VEIL_HARD_CAP_MS);
  }

  function bootstrap() {
    // Always register message listener first so popup can display "Unsupported" accurately.
    initMessageListener();

    if (isUnsupportedDocument()) {
      state.status = 'unsupported';
      finishReveal('unsupported');
      notifyBackground();
      return;
    }

    armVeilFailsafes();
    initStorageListeners();
    watchColorSchemeMedia();
    watchNavigationAndPrint();
    if (document.head) startHeadObserver();

    const startVersion = settingsVersion;
    const host = settingsApi.extractSiteHost(location.href);

    const syncRead = new Promise((resolve) => {
      chrome.storage.sync.get(settingsApi.DEFAULT_SETTINGS, (raw) => {
        if (chrome.runtime.lastError) return resolve(null);
        resolve(raw);
      });
    });

    const cacheRead = host
      ? new Promise((resolve) => {
          chrome.storage.local.get({ [PROBE_CACHE_KEY]: {} }, (raw) => {
            if (chrome.runtime.lastError) return resolve(null);
            const entry = raw && raw[PROBE_CACHE_KEY] && raw[PROBE_CACHE_KEY][host];
            if (!entry || typeof entry.ts !== 'number') return resolve(null);
            if (Date.now() - entry.ts > PROBE_CACHE_TTL_MS) return resolve(null);
            resolve(entry);
          });
        })
      : Promise.resolve(null);

    Promise.all([syncRead, cacheRead]).then(([rawSettings, cached]) => {
      if (settingsVersion === startVersion) {
        state.settings = settingsApi.sanitizeSettings(rawSettings || settingsApi.DEFAULT_SETTINGS);
      }
      cachedVerdict = cached;
      storageReady = true;
      evaluate({ fromCache: true });
      if (!isPdfDocument()) {
        ensureDomReadyHooks();
      } else if (document.readyState === 'loading') {
        document.addEventListener('DOMContentLoaded', () => evaluate(), { once: true });
      }
    });
  }

  bootstrap();
})();
