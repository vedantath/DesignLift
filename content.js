/** Isolated-world inspector: hover overlay, click trap and DOM/style reader. */
(() => {
  'use strict';

  // Re-injection: reuse the existing instance instead of stacking listeners.
  if (window.__DESIGNLIFT_INITIALIZED__) {
    window.__DESIGNLIFT_ACTIVATE__();
    return;
  }
  window.__DESIGNLIFT_INITIALIZED__ = true;
  window.__DESIGNLIFT_ACTIVE__ = false;

  const Mapper = globalThis.DesignLiftMapper;
  const OVERLAY_ID = '__designlift-overlay__';
  const MAX_NODES = 1500; // keeps huge lists from freezing the tab or filling storage
  const MAX_READ_DEPTH = 40;
  const SVG_NS = 'http://www.w3.org/2000/svg';

  let overlay = null;
  let label = null;
  let current = null;
  let trail = []; // elements stepped up from, so ArrowDown can return

  // ------------------------------------------------------------------ overlay

  function createOverlay() {
    document.getElementById(OVERLAY_ID)?.remove();
    overlay = document.createElement('div');
    overlay.id = OVERLAY_ID;
    overlay.style.cssText = 'all:initial;position:fixed;pointer-events:none;z-index:2147483647;box-sizing:border-box;'
      + 'border:2px solid #6366f1;background:rgba(99,102,241,0.12);transition:all 60ms ease-out;display:none;';
    label = document.createElement('div');
    label.style.cssText = 'all:initial;position:absolute;left:-2px;white-space:nowrap;pointer-events:none;'
      + 'background:#6366f1;color:#fff;font:600 11px/16px ui-monospace,Consolas,monospace;'
      + 'padding:2px 8px;border-radius:9999px;max-width:70vw;overflow:hidden;text-overflow:ellipsis;';
    overlay.appendChild(label);
    document.documentElement.appendChild(overlay);
  }

  function describe(el) {
    const cls = typeof el.className === 'string' ? el.className.trim().split(/\s+/)[0] : el.classList[0];
    return el.localName + (cls ? `.${cls}` : '');
  }

  function positionOverlay() {
    if (!overlay) return;
    if (!current || !current.isConnected) {
      overlay.style.display = 'none';
      return;
    }
    const r = current.getBoundingClientRect();
    Object.assign(overlay.style, {
      display: 'block',
      top: `${r.top}px`,
      left: `${r.left}px`,
      width: `${r.width}px`,
      height: `${r.height}px`,
    });
    label.textContent = `${describe(current)} (${Math.round(r.width)}×${Math.round(r.height)}) ↑↓`;
    // Pill sits above the box, or inside it when there is no room.
    label.style.top = r.top >= 24 ? '-24px' : `${Math.max(0, -r.top)}px`;
  }

  function targetOf(event) {
    const el = event.composedPath()[0];
    if (!(el instanceof Element)) return null;
    if (el === document.documentElement || el === document.body) return null;
    if (el.closest(`#${OVERLAY_ID}`)) return null;
    return el;
  }

  const parentOf = (el) => el.parentElement || el.getRootNode().host || null;

  /** contains() that also crosses shadow roots. */
  function holds(ancestor, el) {
    for (let node = el; node; node = parentOf(node)) if (node === ancestor) return true;
    return false;
  }

  function moveSelection(direction) {
    if (!current) return;
    if (direction === 'up') {
      const parent = parentOf(current);
      if (!parent || parent === document.body || parent === document.documentElement) return;
      trail.push(current);
      current = parent;
    } else if (trail.length) {
      current = trail.pop();
    }
    positionOverlay();
  }

  // ------------------------------------------------------------------- capture

  function readStyle(el) {
    const computed = getComputedStyle(el);
    const style = {};
    for (const prop of Mapper.STYLE_PROPS) style[prop] = computed.getPropertyValue(prop);
    // getComputedStyle resolves sizes and auto margins to pixels; the typed OM keeps what was authored.
    const map = el.computedStyleMap?.();
    for (const prop of Mapper.AUTHORED_PROPS) {
      const value = map?.get(prop)?.toString();
      if (prop.startsWith('margin')) {
        if (value === 'auto') style[prop] = 'auto';
      } else {
        style[prop] = value || '';
      }
    }
    return style;
  }

  function readAttrs(el, svg) {
    const attrs = {};
    for (const { name, value } of el.attributes) attrs[name] = value;
    // Make relative URLs usable outside the page.
    for (const name of ['href', 'src', 'poster']) {
      if (attrs[name] && !attrs[name].startsWith('#')) {
        try {
          attrs[name] = new URL(attrs[name], document.baseURI).href;
        } catch { /* leave malformed URLs as written */ }
      }
    }
    if (el instanceof HTMLImageElement && el.currentSrc) attrs.src = el.currentSrc;
    if (el.localName === 'img' || (svg && el.localName === 'svg')) {
      const r = el.getBoundingClientRect();
      if (r.width && r.height) {
        attrs.width = String(Math.round(r.width));
        attrs.height = String(Math.round(r.height));
      }
    }
    if (svg) applySvgPaint(el, attrs);
    return attrs;
  }

  /** SVG colours usually come from page CSS, which the snippet leaves behind. */
  function applySvgPaint(el, attrs) {
    const own = getComputedStyle(el);
    const parent = el.localName === 'svg' ? null : getComputedStyle(el.parentElement);
    for (const prop of ['fill', 'stroke', 'stroke-width']) {
      const value = own.getPropertyValue(prop);
      if (prop === 'stroke-width' && own.stroke === 'none') continue;
      const inherited = parent && parent.getPropertyValue(prop) === value;
      const initial = !parent && ((prop === 'fill' && value === 'rgb(0, 0, 0)') || (prop === 'stroke' && value === 'none'));
      if (inherited || initial || !value) continue;
      const color = Mapper.parseColor(value);
      attrs[prop] = color && color.alpha === 1 ? color.hex : value.replace(/^url\("?.*?(#[^")]+)"?\)$/, 'url($1)');
    }
  }

  function childNodesOf(el) {
    if (el.localName === 'slot' && el.assignedNodes().length) return el.assignedNodes();
    return (el.shadowRoot || el).childNodes;
  }

  /** DOM -> plain tree for the mapper, bounded in depth and size. */
  function readTree(el, depth, budget) {
    const svg = el.namespaceURI === SVG_NS;
    const node = { tag: el.localName, svg, attrs: readAttrs(el, svg), style: readStyle(el), children: [] };
    if (el.localName === 'textarea') {
      node.children.push(el.defaultValue);
      return node;
    }
    for (const child of childNodesOf(el)) {
      if (child.nodeType === Node.TEXT_NODE) {
        node.children.push(child.textContent);
      } else if (child.nodeType === Node.ELEMENT_NODE) {
        if (child.id === OVERLAY_ID || /^(script|style|noscript|template|link|meta)$/.test(child.localName)) continue;
        if (depth >= MAX_READ_DEPTH || budget.left <= 0) {
          node.truncated = true;
          continue;
        }
        budget.left -= 1;
        node.children.push(readTree(child, depth + 1, budget));
      }
    }
    return node;
  }

  function capture(el) {
    const rect = el.getBoundingClientRect();
    const tree = readTree(el, 0, { left: MAX_NODES });
    tree.rect = { width: rect.width, height: rect.height };
    return {
      id: crypto.randomUUID ? crypto.randomUUID() : `${Date.now()}-${Math.random().toString(36).slice(2)}`,
      timestamp: Date.now(),
      pageUrl: location.href,
      tagName: el.localName,
      dimensions: { width: Math.round(rect.width), height: Math.round(rect.height) },
      ...Mapper.buildSnippet(tree),
    };
  }

  // -------------------------------------------------------------------- events

  function send(message) {
    try {
      chrome.runtime.sendMessage(message).catch(() => {}); // panel may be closed
    } catch { /* extension was reloaded */ }
  }

  /** After an extension reload this script is orphaned; stop trapping the page. */
  function orphaned() {
    if (chrome.runtime?.id) return false;
    deactivate();
    return true;
  }

  function swallow(e) {
    e.preventDefault();
    e.stopPropagation();
    e.stopImmediatePropagation();
  }

  function onMouseMove(e) {
    if (orphaned() || !e.isTrusted) return;
    const hit = targetOf(e);
    // A parent chosen with the arrows stays selected while the pointer is inside it.
    if (trail.length && hit && holds(current, hit)) return;
    trail = [];
    current = hit;
    positionOverlay();
  }

  function onClick(e) {
    if (orphaned() || !e.isTrusted) return;
    swallow(e);
    const hit = targetOf(e);
    const el = trail.length && hit && holds(current, hit) ? current : hit;
    if (!el) return; // html/body: stay in inspect mode
    try {
      // Remove the overlay first so it can never end up in the capture.
      deactivate();
      send({ type: 'ELEMENT_CAPTURED', data: capture(el) });
    } finally {
      send({ type: 'INSPECT_EXITED' });
    }
  }

  function onKeyDown(e) {
    if (orphaned() || !e.isTrusted) return;
    if (e.key === 'ArrowUp' || e.key === 'ArrowDown') {
      swallow(e);
      moveSelection(e.key === 'ArrowUp' ? 'up' : 'down');
      return;
    }
    if (e.key !== 'Escape') return;
    swallow(e);
    deactivate();
    send({ type: 'INSPECT_EXITED' });
  }

  // Many sites act before "click", so block the rest of the press sequence too.
  function onPress(e) {
    if (orphaned() || !e.isTrusted) return;
    if (e.type.startsWith('pointer')) {
      e.stopImmediatePropagation();
    } else {
      swallow(e);
    }
  }

  const listeners = [
    ['mousemove', onMouseMove],
    ['click', onClick],
    ['keydown', onKeyDown],
    ...['pointerdown', 'pointerup', 'mousedown', 'mouseup', 'dblclick', 'auxclick', 'contextmenu'].map((t) => [t, onPress]),
    ['scroll', positionOverlay],
    ['resize', positionOverlay],
  ];

  function activate() {
    if (window.__DESIGNLIFT_ACTIVE__) return;
    window.__DESIGNLIFT_ACTIVE__ = true;
    createOverlay();
    for (const [type, fn] of listeners) window.addEventListener(type, fn, { capture: true });
  }

  function deactivate() {
    for (const [type, fn] of listeners) window.removeEventListener(type, fn, { capture: true });
    overlay?.remove();
    overlay = label = current = null;
    trail = [];
    window.__DESIGNLIFT_ACTIVE__ = false;
  }

  window.__DESIGNLIFT_ACTIVATE__ = activate;

  chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
    if (message?.type === 'ACTIVATE_INSPECTOR') {
      activate();
      sendResponse({ ok: true });
    } else if (message?.type === 'MOVE_SELECTION') {
      moveSelection(message.direction);
      sendResponse({ ok: true });
    } else if (message?.type === 'STOP_INSPECT') {
      deactivate();
      sendResponse({ ok: true });
    }
  });
})();
