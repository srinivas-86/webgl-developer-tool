// MV3 content script — runs in the isolated world.
// Listens for messages from the background service worker.
// The actual inspector code runs in MAIN world via injected.js.

chrome.runtime.onMessage.addListener((msg) => {
  if (msg.type === 'gli-toggle-ui') {
    // Forward to the page world
    window.postMessage({ type: 'gli-toggle-ui' }, '*');
  }
});

// Listen for messages from the page world
window.addEventListener('message', (e) => {
  if (e.data?.type === 'gli-status') {
    // Could forward status to popup/badge in the future
    console.log('[gli-content]', e.data);
  }
});
