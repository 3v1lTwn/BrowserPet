import { findAdjacentBrowserWindow } from './shared/windowRouter.js';

const api = typeof browser !== 'undefined' ? browser : chrome;

let activeOwnerWindowId = null;

async function ensureActiveOwnerWindow() {
  if (activeOwnerWindowId !== null) return activeOwnerWindowId;
  try {
    const win = await api.windows.getLastFocused({ windowTypes: ['normal'] });
    if (win && win.id) activeOwnerWindowId = win.id;
  } catch {
    // ignore
  }
  return activeOwnerWindowId;
}

async function notifyWindowActiveTab(windowId, message) {
  try {
    const tabs = await api.tabs.query({ windowId, active: true });
    if (tabs && tabs[0] && tabs[0].id) {
      await api.tabs.sendMessage(tabs[0].id, message);
    }
  } catch {
    // Content script may not be injected on chrome:// or restricted pages
  }
}

async function broadcastToAllActiveTabs(message) {
  try {
    const wins = await api.windows.getAll({ populate: true, windowTypes: ['normal'] });
    for (const w of wins) {
      const activeTab = (w.tabs || []).find(t => t.active);
      if (activeTab && activeTab.id) {
        api.tabs.sendMessage(activeTab.id, message).catch(() => {});
      }
    }
  } catch {
    // ignore
  }
}

api.windows.onRemoved.addListener(async (removedId) => {
  if (removedId === activeOwnerWindowId) {
    activeOwnerWindowId = null;
    const nextId = await ensureActiveOwnerWindow();
    if (nextId !== null) {
      await notifyWindowActiveTab(nextId, {
        type: 'PET_OWNERSHIP_CHANGED',
        isOwner: true
      });
    }
  }
});

api.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  (async () => {
    const senderWindowId = sender?.tab?.windowId ?? null;

    if (msg.type === 'PET_QUERY_OWNERSHIP') {
      const ownerId = await ensureActiveOwnerWindow();
      const isOwner = ownerId === null || senderWindowId === ownerId;
      if (ownerId === null && senderWindowId !== null) {
        activeOwnerWindowId = senderWindowId;
      }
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
      if (!targetTab || !targetTab.id) {
        sendResponse({ transferred: false });
        return;
      }

      try {
        // Attempt handoff to the adjacent browser window's active tab!
        await api.tabs.sendMessage(targetTab.id, {
          type: 'PET_ENTER_FROM_EDGE',
          enterSide: msg.side === 'right' ? 'left' : 'right',
          yFromBottom: msg.yFromBottom ?? 0,
          vx: msg.vx ?? 150
        });

        activeOwnerWindowId = targetWin.id;
        sendResponse({ transferred: true, targetWindowId: targetWin.id });
      } catch {
        // Target tab is a restricted page (e.g. chrome://newtab), keep pet in current window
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
      await broadcastToAllActiveTabs({ type: 'SETTINGS_UPDATED' });
      sendResponse({ ok: true });
      return;
    }

    sendResponse({ ok: false });
  })();
  return true;
});
