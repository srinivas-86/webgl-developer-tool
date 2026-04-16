// MV3 background service worker.
// When the user clicks the extension icon, inject the inspector into the active tab.

const enabledTabs = new Set();

chrome.action.onClicked.addListener(async (tab) => {
  if (!tab.id) return;

  if (enabledTabs.has(tab.id)) {
    // Already injected — tell content script to toggle UI
    try {
      await chrome.tabs.sendMessage(tab.id, { type: 'gli-toggle-ui' });
    } catch {
      // Tab may have navigated — remove and re-inject
      enabledTabs.delete(tab.id);
    }
    return;
  }

  try {
    // Inject into the page world so we can hook getContext before page scripts
    await chrome.scripting.executeScript({
      target: { tabId: tab.id },
      files: ['injected.js'],
      world: 'MAIN',
    });

    enabledTabs.add(tab.id);
    console.log(`[gli] Injected into tab ${tab.id}`);
  } catch (e) {
    console.error('[gli] Injection failed:', e);
  }
});

// Clean up when tabs close or navigate
chrome.tabs.onRemoved.addListener((tabId) => {
  enabledTabs.delete(tabId);
});

chrome.tabs.onUpdated.addListener((tabId, changeInfo) => {
  if (changeInfo.status === 'loading') {
    enabledTabs.delete(tabId);
  }
});
