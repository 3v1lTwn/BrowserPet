import { findAdjacentBrowserWindow } from './shared/windowRouter.js';

const api = typeof browser !== 'undefined' ? browser : chrome;

let activeOwnerWindowId = null;

function isInjectableUrl(url) {
  return typeof url === 'string' && (url.startsWith('http://') || url.startsWith('https://'));
}

async function injectIntoTab(tab) {
  if (!tab || !tab.id || !isInjectableUrl(tab.url)) return false;
  try {
    await api.scripting.executeScript({
      target: { tabId: tab.id },
      files: ['shared/engine.js', 'content.js']
    });
    return true;
  } catch {
    return false;
  }
}

async function injectAllOpenTabs() {
  try {
    const tabs = await api.tabs.query({});
    for (const tab of tabs) {
      if (isInjectableUrl(tab.url)) {
        await injectIntoTab(tab);
      }
    }
  } catch {
    // ignore
  }
}

async function findBestOwnerWindow() {
  try {
    const wins = await api.windows.getAll({ populate: true, windowTypes: ['normal'] });
    const focused = wins.find(w => w.focused);
    if (focused && (focused.tabs || []).some(t => t.active && isInjectableUrl(t.url))) {
      return focused.id;
    }
    const anyInjectable = wins.find(w => (w.tabs || []).some(t => t.active && isInjectableUrl(t.url)));
    if (anyInjectable) return anyInjectable.id;
  } catch {
    // ignore
  }
  return null;
}

async function ensureActiveOwnerWindow() {
  if (activeOwnerWindowId !== null) {
    try {
      const win = await api.windows.get(activeOwnerWindowId, { populate: true });
      const activeTab = (win.tabs || []).find(t => t.active);
      if (activeTab && isInjectableUrl(activeTab.url)) {
        return activeOwnerWindowId;
      }
    } catch {
      activeOwnerWindowId = null;
    }
  }
  activeOwnerWindowId = await findBestOwnerWindow();
  return activeOwnerWindowId;
}

async function notifyWindowActiveTab(windowId, message) {
  try {
    const tabs = await api.tabs.query({ windowId, active: true });
    if (tabs && tabs[0] && tabs[0].id && isInjectableUrl(tabs[0].url)) {
      try {
        await api.tabs.sendMessage(tabs[0].id, message);
      } catch {
        await injectIntoTab(tabs[0]);
        await api.tabs.sendMessage(tabs[0].id, message).catch(() => {});
      }
    }
  } catch {
    // ignore
  }
}

async function broadcastToAllActiveTabs(message) {
  try {
    const wins = await api.windows.getAll({ populate: true, windowTypes: ['normal'] });
    for (const w of wins) {
      const activeTab = (w.tabs || []).find(t => t.active && isInjectableUrl(t.url));
      if (activeTab && activeTab.id) {
        api.tabs.sendMessage(activeTab.id, message).catch(async () => {
          await injectIntoTab(activeTab);
          api.tabs.sendMessage(activeTab.id, message).catch(() => {});
        });
      }
    }
  } catch {
    // ignore
  }
}

api.runtime.onInstalled.addListener(() => {
  injectAllOpenTabs();
});

api.runtime.onStartup.addListener(() => {
  injectAllOpenTabs();
});

api.windows.onFocusChanged.addListener(async (winId) => {
  if (winId === api.windows.WINDOW_ID_NONE) return;
  try {
    const win = await api.windows.get(winId, { populate: true });
    const activeTab = (win.tabs || []).find(t => t.active);
    if (!activeTab || !isInjectableUrl(activeTab.url)) return;

    // If no valid owner exists yet, claim this window automatically
    const currentOwner = await ensureActiveOwnerWindow();
    if (currentOwner === null) {
      activeOwnerWindowId = winId;
      await notifyWindowActiveTab(winId, { type: 'PET_OWNERSHIP_CHANGED', isOwner: true });
    }
  } catch {
    // ignore
  }
});

api.windows.onRemoved.addListener(async (removedId) => {
  if (removedId === activeOwnerWindowId) {
    activeOwnerWindowId = null;
    const nextId = await ensureActiveOwnerWindow();
    if (nextId !== null) {
      await notifyWindowActiveTab(nextId, { type: 'PET_OWNERSHIP_CHANGED', isOwner: true });
    }
  }
});

api.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  (async () => {
    const senderWindowId = sender?.tab?.windowId ?? null;

    if (msg.type === 'PET_QUERY_OWNERSHIP') {
      const ownerId = await ensureActiveOwnerWindow();
      if (ownerId === null && senderWindowId !== null) {
        activeOwnerWindowId = senderWindowId;
      }
      const isOwner = activeOwnerWindowId === null || senderWindowId === activeOwnerWindowId;
      sendResponse({ isOwner, ownerWindowId: activeOwnerWindowId });
      return;
    }

    if (msg.type === 'PET_EDGE_CROSS' && senderWindowId !== null) {
      const allWindows = await api.windows.getAll({ populate: true, windowTypes: ['normal'] });
      const sourceWin = allWindows.find(w => w.id === senderWindowId);
      const targetWin = findAdjacentBrowserWindow(sourceWin, allWindows, msg.side);

      if (!targetWin) {
        sendResponse({ transferred: false });
        return;
      }

      const targetTab = (targetWin.tabs || []).find(t => t.active);
      if (!targetTab || !targetTab.id || !isInjectableUrl(targetTab.url)) {
        sendResponse({ transferred: false });
        return;
      }

      const enterMsg = {
        type: 'PET_ENTER_FROM_EDGE',
        enterSide: msg.side === 'right' ? 'left' : 'right',
        yFromBottom: msg.yFromBottom ?? 0,
        vx: msg.vx ?? 150
      };

      try {
        await api.tabs.sendMessage(targetTab.id, enterMsg);
        activeOwnerWindowId = targetWin.id;
        sendResponse({ transferred: true, targetWindowId: targetWin.id });
      } catch {
        // Inject into target tab if it wasn't injected yet, then retry handoff!
        const injected = await injectIntoTab(targetTab);
        if (injected) {
          try {
            await api.tabs.sendMessage(targetTab.id, enterMsg);
            activeOwnerWindowId = targetWin.id;
            sendResponse({ transferred: true, targetWindowId: targetWin.id });
            return;
          } catch {
            // fall through
          }
        }
        sendResponse({ transferred: false });
      }
      return;
    }

    if (msg.type === 'SPAWN_TOY') {
      const ownerId = await ensureActiveOwnerWindow();
      if (ownerId !== null) {
        await notifyWindowActiveTab(ownerId, { type: 'SPAWN_TOY', kind: msg.kind });
      }
      sendResponse({ ok: true });
      return;
    }

    if (msg.type === 'SETTINGS_UPDATED') {
      await ensureActiveOwnerWindow();
      await broadcastToAllActiveTabs({ type: 'SETTINGS_UPDATED' });
      sendResponse({ ok: true });
      return;
    }

    sendResponse({ ok: false });
  })();
  return true;
});
