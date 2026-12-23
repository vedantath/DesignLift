/** Side panel: inspect state, output viewer, clipboard and capture history. */
'use strict';

const HISTORY_KEY = 'history';
const PREFS_KEY = 'prefs';
const HISTORY_LIMIT = 10;
const HIGHLIGHT_LIMIT = 100_000;

const $ = (id) => document.getElementById(id);
const els = {
  inspect: $('inspect'), notice: $('notice'), tabTailwind: $('tab-tailwind'), tabCss: $('tab-css'),
  jsx: $('jsx'), jsxOption: $('jsx-option'), meta: $('meta'), copy: $('copy'), code: $('code'),
  history: $('history'), count: $('count'), clear: $('clear'),
};

const state = {
  inspecting: false,
  starting: false,
  tabId: null,
  windowId: null,
  mode: 'tailwind',
  jsx: false,
  history: [],
  current: null,
};

// ------------------------------------------------------------------ inspecting

let port = null;

/** Lets the worker know when the panel closes. Reconnects if the worker restarts. */
function connect() {
  if (port || state.windowId === null) return;
  port = chrome.runtime.connect({ name: `panel:${state.windowId}` });
  port.onDisconnect.addListener(() => {
    port = null;
    if (state.inspecting) connect();
  });
}

function setInspecting(on, tabId = null) {
  state.inspecting = on;
  state.tabId = on ? tabId : null;
  els.inspect.textContent = on ? 'Cancel (Esc)' : 'Inspect Element';
  els.inspect.setAttribute('aria-pressed', String(on));
}

function showError(message) {
  els.notice.textContent = message || '';
  els.notice.hidden = !message;
}

async function startInspect() {
  if (state.starting) return;
  state.starting = true;
  showError('');
  connect();
  setInspecting(true);
  try {
    const response = await chrome.runtime.sendMessage({ type: 'START_INSPECT' });
    if (!response?.ok) {
      setInspecting(false);
      showError(response?.error || "Couldn't start the inspector.");
    } else if (state.inspecting) {
      state.tabId = response.tabId;
    }
  } catch (error) {
    setInspecting(false);
    showError(`Couldn't start the inspector: ${error.message}`);
  } finally {
    state.starting = false;
  }
}

function stopInspect() {
  setInspecting(false);
  chrome.runtime.sendMessage({ type: 'STOP_INSPECT' }).catch(() => {});
}

els.inspect.addEventListener('click', () => (state.inspecting ? stopInspect() : startInspect()));

// Focus is usually still in the panel right after pressing Inspect.
document.addEventListener('keydown', (e) => {
  if (!state.inspecting) return;
  if (e.key === 'Escape') stopInspect();
  else if ((e.key === 'ArrowUp' || e.key === 'ArrowDown') && state.tabId !== null) {
    e.preventDefault();
    const direction = e.key === 'ArrowUp' ? 'up' : 'down';
    chrome.tabs.sendMessage(state.tabId, { type: 'MOVE_SELECTION', direction }).catch(() => {});
  }
});

chrome.runtime.onMessage.addListener((message, sender) => {
  // Each window has its own panel; ignore captures from other windows.
  if (!sender.tab || sender.tab.windowId !== state.windowId) return;
  if (message?.type === 'ELEMENT_CAPTURED') addCapture(message.data);
  else if (message?.type === 'INSPECT_EXITED') setInspecting(false);
});

chrome.tabs.onActivated.addListener(({ tabId, windowId }) => {
  if (state.inspecting && windowId === state.windowId && tabId !== state.tabId) stopInspect();
});
chrome.tabs.onUpdated.addListener((tabId, info) => {
  if (state.inspecting && tabId === state.tabId && info.status === 'loading') stopInspect();
});

// --------------------------------------------------------------------- history

async function addCapture(data) {
  state.current = data;
  state.history = [data, ...state.history.filter((item) => item.id !== data.id)].slice(0, HISTORY_LIMIT);
  showError('');
  renderViewer();
  renderHistory();
  try {
    await chrome.storage.local.set({ [HISTORY_KEY]: state.history });
  } catch (error) {
    showError(`Captured, but history couldn't be saved: ${error.message}`);
  }
}

function domainOf(url) {
  try {
    const u = new URL(url);
    return u.hostname || u.protocol.replace(':', '');
  } catch {
    return 'unknown';
  }
}

function relativeTime(timestamp) {
  const s = Math.max(0, Math.round((Date.now() - timestamp) / 1000));
  if (s < 60) return 'just now';
  if (s < 3600) return `${Math.floor(s / 60)}m ago`;
  if (s < 86400) return `${Math.floor(s / 3600)}h ago`;
  return `${Math.floor(s / 86400)}d ago`;
}

const sizeOf = (item) => `${item.dimensions.width}×${item.dimensions.height}`;

function span(className, text) {
  const node = document.createElement('span');
  node.className = className;
  node.textContent = text;
  return node;
}

function renderHistory() {
  els.count.textContent = state.history.length ? `(${state.history.length})` : '';
  els.clear.hidden = !state.history.length;
  els.history.replaceChildren(...state.history.map((item) => {
    const li = document.createElement('li');
    const button = document.createElement('button');
    button.type = 'button';
    button.setAttribute('aria-current', String(item.id === state.current?.id));
    button.title = item.pageUrl;
    button.append(
      span('tag', item.tagName),
      span('size', sizeOf(item)),
      span('domain', domainOf(item.pageUrl)),
      span('time', relativeTime(item.timestamp)),
    );
    button.addEventListener('click', () => {
      state.current = item;
      renderViewer();
      renderHistory();
    });
    li.append(button);
    return li;
  }));
  if (!state.history.length) {
    const li = document.createElement('li');
    li.className = 'empty';
    li.textContent = 'Captured snippets appear here.';
    els.history.append(li);
  }
}

els.clear.addEventListener('click', async () => {
  state.history = [];
  state.current = null;
  renderViewer();
  renderHistory();
  await chrome.storage.local.remove(HISTORY_KEY);
});

chrome.storage.onChanged.addListener((changes, area) => {
  if (area !== 'local' || !changes[HISTORY_KEY]) return;
  state.history = changes[HISTORY_KEY].newValue || [];
  renderHistory();
});

// ---------------------------------------------------------------------- viewer

function outputText() {
  const item = state.current;
  if (!item) return '';
  if (state.mode === 'css') {
    return item.rawCss ? `<style>\n${item.rawCss}\n</style>\n\n${item.htmlRaw}` : item.htmlRaw;
  }
  return state.jsx ? item.jsxTailwind : item.htmlTailwind;
}

/** Tokenise with one regex whose named groups are the CSS class suffixes. */
function highlight(text, pattern, into) {
  let last = 0;
  for (const match of text.matchAll(pattern)) {
    const [type, value] = Object.entries(match.groups).find(([, v]) => v !== undefined);
    into.append(text.slice(last, match.index), span(`t-${type}`, value));
    last = match.index + match[0].length;
  }
  into.append(text.slice(last));
}

const MARKUP = /(?<comment><!--[\s\S]*?-->|\{\/\*[\s\S]*?\*\/\})|(?<tag><\/?[a-zA-Z][\w:-]*)|(?<attr>(?<=\s)[a-zA-Z_:][\w:.-]*(?==["{]))|(?<str>(?<==)"[^"]*")|(?<punct>\/?>)/g;
const CSS = /(?<tag><\/?style>)|(?<sel>^\.[\w-]+)|(?<prop>(?<=^ {2})[\w-]+(?=:))|(?<val>(?<=: )[^;\n]+(?=;))|(?<punct>[{};])/gm;

function renderViewer() {
  const text = outputText();
  els.code.replaceChildren();
  if (!text) {
    els.code.textContent = 'Press "Inspect Element", then click anything on the page.';
  } else if (text.length > HIGHLIGHT_LIMIT) {
    els.code.textContent = text;
  } else if (state.mode === 'css' && text.startsWith('<style>')) {
    const split = text.indexOf('</style>') + '</style>'.length;
    highlight(text.slice(0, split), CSS, els.code);
    highlight(text.slice(split), MARKUP, els.code);
  } else {
    highlight(text, MARKUP, els.code);
  }
  const item = state.current;
  els.meta.textContent = item ? `${item.tagName} · ${sizeOf(item)}` : 'Nothing captured yet';
  els.copy.disabled = !item;
}

function savePrefs() {
  chrome.storage.local.set({ [PREFS_KEY]: { mode: state.mode, jsx: state.jsx } }).catch(() => {});
}

function renderControls() {
  els.tabTailwind.setAttribute('aria-selected', String(state.mode === 'tailwind'));
  els.tabCss.setAttribute('aria-selected', String(state.mode === 'css'));
  els.jsxOption.hidden = state.mode !== 'tailwind';
  els.jsx.checked = state.jsx;
}

function setMode(mode) {
  state.mode = mode;
  renderControls();
  renderViewer();
  savePrefs();
}

els.tabTailwind.addEventListener('click', () => setMode('tailwind'));
els.tabCss.addEventListener('click', () => setMode('css'));
els.jsx.addEventListener('change', () => {
  state.jsx = els.jsx.checked;
  renderViewer();
  savePrefs();
});

let copyTimer = 0;
els.copy.addEventListener('click', async () => {
  try {
    await navigator.clipboard.writeText(outputText());
    els.copy.textContent = 'Copied!';
  } catch {
    els.copy.textContent = 'Copy failed';
  }
  clearTimeout(copyTimer);
  copyTimer = setTimeout(() => { els.copy.textContent = 'Copy Code'; }, 1500);
});

// ------------------------------------------------------------------------ init

async function init() {
  renderControls();
  renderViewer();
  const [win, stored] = await Promise.all([
    chrome.windows.getCurrent(),
    chrome.storage.local.get([HISTORY_KEY, PREFS_KEY]),
  ]);
  state.windowId = win.id;
  state.history = stored[HISTORY_KEY] || [];
  state.current = state.history[0] || null;
  Object.assign(state, stored[PREFS_KEY] || {});
  connect();
  renderControls();
  renderViewer();
  renderHistory();
  setInterval(renderHistory, 60_000); // keep relative times fresh
}

init();
