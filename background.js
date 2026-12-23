/** Service worker: opens the side panel and injects the inspector on demand. */
'use strict';

const ACCESS_ERROR = "DesignLift can't access this tab. Click the DesignLift toolbar icon while this tab is open, "
  + 'then press Inspect again.';
const RESTRICTED_ERROR = "This page can't be inspected. Chrome blocks extensions on chrome://, edge:// and "
  + 'Chrome Web Store pages.';

// The panel is opened from onClicked (not openPanelOnActionClick) so that the
// click also grants activeTab for the current tab.
chrome.sidePanel.setPanelBehavior({ openPanelOnActionClick: false }).catch(() => {});

chrome.action.onClicked.addListener((tab) => {
  chrome.sidePanel.open({ windowId: tab.windowId }).catch(() => {});
});

// Which tab is being inspected, per window. Session storage survives worker restarts.
const key = (windowId) => `inspect:${windowId}`;

async function activeTab() {
  const [tab] = await chrome.tabs.query({ active: true, lastFocusedWindow: true });
  return tab;
}

async function stopInspect(windowId) {
  const stored = await chrome.storage.session.get(key(windowId));
  const tabId = stored[key(windowId)];
  if (tabId === undefined) return;
  await chrome.storage.session.remove(key(windowId));
  try {
    await chrome.tabs.sendMessage(tabId, { type: 'STOP_INSPECT' });
  } catch { /* tab closed or navigated; nothing left to tear down */ }
}

function friendlyError(error) {
  const text = String(error?.message || error);
  if (/chrome:\/\/|edge:\/\/|extensions gallery|cannot be scripted|chrome-extension:\/\//i.test(text)) return RESTRICTED_ERROR;
  if (/cannot access|permission/i.test(text)) return `${ACCESS_ERROR} (Browser pages and the Web Store can't be inspected.)`;
  return `Couldn't start the inspector: ${text}`;
}

async function startInspect() {
  const tab = await activeTab();
  if (!tab?.id) return { ok: false, error: 'No active tab found.' };
  await stopInspect(tab.windowId);
  try {
    await chrome.scripting.executeScript({
      target: { tabId: tab.id },
      files: ['tailwind-mapper.js', 'content.js'],
    });
    await chrome.tabs.sendMessage(tab.id, { type: 'ACTIVATE_INSPECTOR' });
  } catch (error) {
    return { ok: false, error: friendlyError(error) };
  }
  await chrome.storage.session.set({ [key(tab.windowId)]: tab.id });
  return { ok: true, tabId: tab.id };
}

chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  if (message?.type === 'START_INSPECT') {
    startInspect().then(sendResponse, (error) => sendResponse({ ok: false, error: friendlyError(error) }));
    return true; // async response
  }
  if (message?.type === 'STOP_INSPECT') {
    activeTab()
      .then((tab) => tab && stopInspect(tab.windowId))
      .then(() => sendResponse({ ok: true }), () => sendResponse({ ok: false }));
    return true;
  }
  return false;
});

// Closing the panel mid-inspect must not leave the page trapping clicks.
chrome.runtime.onConnect.addListener((port) => {
  const match = /^panel:(\d+)$/.exec(port.name);
  if (!match) return;
  port.onDisconnect.addListener(() => stopInspect(Number(match[1])));
});
