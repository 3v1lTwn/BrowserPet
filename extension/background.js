import { findAdjacentBrowserWindows } from './shared/windowRouter.js';

const api = typeof browser !== 'undefined' ? browser : chrome;

let activeOwnerWindowId = null;
let lastEdgeCrossAt = 0;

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

async function sendToTabSafe(tab, message) {
  if (!tab || !tab.id || !isInjectableUrl(tab.url)) return false;
  try {
    await api.tabs.sendMessage(tab.id, message);
    return true;
  } catch {
    const injected = await injectIntoTab(tab);
    if (!injected) return false;
    try {
      await api.tabs.sendMessage(tab.id, message);
      return true;
    } catch {
      return false;
    }
  }
}

async function findTransferTarget(senderWindowId, side) {
  const allWindows = await api.windows.getAll({ populate: true, windowTypes: ['normal'] });
  const sourceWin = allWindows.find(w => w.id === senderWindowId);
  if (!sourceWin) return null;
  const candidates = findAdjacentBrowserWindows(sourceWin, allWindows, side);
  for (const win of candidates) {
    const targetTab = (win.tabs || []).find(t => t.active);
    if (targetTab && isInjectableUrl(targetTab.url)) {
      return { win, tab: targetTab };
    }
  }
  return null;
}

async function claimOwnerWindow(newWindowId, activeTab = null) {
  const prevId = activeOwnerWindowId;
  activeOwnerWindowId = newWindowId;

  if (prevId !== null && prevId !== newWindowId) {
    try {
      const prevTabs = await api.tabs.query({ windowId: prevId, active: true });
      if (prevTabs[0]) {
        api.tabs.sendMessage(prevTabs[0].id, { type: 'PET_OWNERSHIP_CHANGED', isOwner: false }).catch(() => {});
      }
    } catch {
      // ignore
    }
  }

  let targetTab = activeTab;
  if (!targetTab) {
    try {
      const tabs = await api.tabs.query({ windowId: newWindowId, active: true });
      targetTab = tabs[0] || null;
    } catch {
      targetTab = null;
    }
  }
  if (targetTab) {
    await sendToTabSafe(targetTab, { type: 'PET_OWNERSHIP_CHANGED', isOwner: true });
  }
}

async function broadcastToAllActiveTabs(message) {
  try {
    const wins = await api.windows.getAll({ populate: true, windowTypes: ['normal'] });
    for (const w of wins) {
      const activeTab = (w.tabs || []).find(t => t.active && isInjectableUrl(t.url));
      if (activeTab) {
        await sendToTabSafe(activeTab, message);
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

// Immediately show the pet on whichever tab the user switches to in the owner window (or newly focused window)
api.tabs.onActivated.addListener(async ({ tabId, windowId }) => {
  try {
    const tab = await api.tabs.get(tabId);
    if (!isInjectableUrl(tab.url)) return;
    if (Date.now() - lastEdgeCrossAt < 2000 && activeOwnerWindowId !== null && windowId !== activeOwnerWindowId) {
      return;
    }
    await claimOwnerWindow(windowId, tab);
  } catch {
    // ignore
  }
});

// When a newly opened/navigated active tab finishes loading, ensure pet appears immediately
api.tabs.onUpdated.addListener(async (tabId, changeInfo, tab) => {
  if (changeInfo.status !== 'complete' || !tab.active || !isInjectableUrl(tab.url)) return;
  if (activeOwnerWindowId === null || tab.windowId === activeOwnerWindowId) {
    await claimOwnerWindow(tab.windowId, tab);
  }
});

// When user focuses another browser window, bring the pet there (unless it just crossed side-by-side)
api.windows.onFocusChanged.addListener(async (winId) => {
  if (winId === api.windows.WINDOW_ID_NONE) return;
  if (Date.now() - lastEdgeCrossAt < 5000) return;
  try {
    const win = await api.windows.get(winId, { populate: true });
    const activeTab = (win.tabs || []).find(t => t.active);
    if (!activeTab || !isInjectableUrl(activeTab.url)) return;
    await claimOwnerWindow(winId, activeTab);
  } catch {
    // ignore
  }
});

api.windows.onRemoved.addListener(async (removedId) => {
  if (removedId === activeOwnerWindowId) {
    activeOwnerWindowId = null;
    const nextId = await ensureActiveOwnerWindow();
    if (nextId !== null) {
      await claimOwnerWindow(nextId);
    }
  }
});

api.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  (async () => {
    const senderWindowId = sender?.tab?.windowId ?? null;
    const senderIsActiveTab = sender?.tab?.active !== false;

    if (msg.type === 'GET_NEIGHBOR_WINDOWS' && senderWindowId !== null) {
      try {
        const leftTarget = await findTransferTarget(senderWindowId, 'left');
        const rightTarget = await findTransferTarget(senderWindowId, 'right');
        sendResponse({ hasLeft: Boolean(leftTarget), hasRight: Boolean(rightTarget) });
      } catch {
        sendResponse({ hasLeft: false, hasRight: false });
      }
      return;
    }

    if (msg.type === 'PET_TAB_VISIBLE' && senderWindowId !== null) {
      const ownerId = await ensureActiveOwnerWindow();
      let isFocused = false;
      try {
        const win = await api.windows.get(senderWindowId);
        isFocused = Boolean(win && win.focused);
      } catch {
        isFocused = false;
      }

      if (ownerId === null || (isFocused && Date.now() - lastEdgeCrossAt > 2500)) {
        const prevId = activeOwnerWindowId;
        activeOwnerWindowId = senderWindowId;
        if (prevId !== null && prevId !== senderWindowId) {
          try {
            const prevTabs = await api.tabs.query({ windowId: prevId, active: true });
            if (prevTabs[0]) {
              api.tabs.sendMessage(prevTabs[0].id, { type: 'PET_OWNERSHIP_CHANGED', isOwner: false }).catch(() => {});
            }
          } catch {
            // ignore
          }
        }
      }
      const isOwner = senderIsActiveTab && senderWindowId === activeOwnerWindowId;
      sendResponse({ ok: true, isOwner });
      return;
    }

    if (msg.type === 'PET_QUERY_OWNERSHIP') {
      const ownerId = await ensureActiveOwnerWindow();
      if (ownerId === null && senderWindowId !== null) {
        activeOwnerWindowId = senderWindowId;
      }
      const isOwner = senderIsActiveTab && (activeOwnerWindowId === null || senderWindowId === activeOwnerWindowId);
      sendResponse({ isOwner, ownerWindowId: activeOwnerWindowId });
      return;
    }

    if (msg.type === 'TOY_EDGE_CROSS' && senderWindowId !== null) {
      const target = await findTransferTarget(senderWindowId, msg.side);
      if (!target) {
        sendResponse({ transferred: false });
        return;
      }
      const enterMsg = {
        type: 'TOY_ENTER_FROM_EDGE',
        enterSide: msg.side === 'right' ? 'left' : 'right',
        toy: msg.toy || {}
      };
      const ok = await sendToTabSafe(target.tab, enterMsg);
      if (ok) {
        lastEdgeCrossAt = Date.now();
        sendResponse({ transferred: true, targetWindowId: target.win.id });
      } else {
        sendResponse({ transferred: false });
      }
      return;
    }

    if (msg.type === 'PET_EDGE_CROSS' && senderWindowId !== null) {
      const target = await findTransferTarget(senderWindowId, msg.side);
      if (!target) {
        sendResponse({ transferred: false });
        return;
      }

      const enterMsg = {
        type: 'PET_ENTER_FROM_EDGE',
        enterSide: msg.side === 'right' ? 'left' : 'right',
        yFromBottom: msg.yFromBottom ?? 0,
        vx: msg.vx ?? 150,
        vy: msg.vy ?? 0,
        gaitPhase: msg.gaitPhase ?? 0,
        animationPhase: msg.animationPhase ?? 0
      };

      const ok = await sendToTabSafe(target.tab, enterMsg);
      if (ok) {
        activeOwnerWindowId = target.win.id;
        lastEdgeCrossAt = Date.now();
        sendResponse({ transferred: true, targetWindowId: target.win.id });
      } else {
        sendResponse({ transferred: false });
      }
      return;
    }

    if (msg.type === 'SPAWN_TOY') {
      const ownerId = await ensureActiveOwnerWindow();
      if (ownerId !== null) {
        const tabs = await api.tabs.query({ windowId: ownerId, active: true });
        if (tabs[0]) await sendToTabSafe(tabs[0], { type: 'SPAWN_TOY', kind: msg.kind });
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
