/* popup.js
   - On load, ask the active tab's content script for state (via chrome.tabs.sendMessage)
   - Update slider UI and send setWidth messages when user adjusts slider or presses Apply
*/

const MIN = 100;
const MAX = 200;
const DEFAULT = 100;

const $info = document.getElementById('info');
const $range = document.getElementById('range');
const $value = document.getElementById('value');
const $apply = document.getElementById('apply');
const $reset = document.getElementById('reset');

$range.min = String(MIN);
$range.max = String(MAX);
$range.value = String(DEFAULT);
$value.textContent = `${DEFAULT}%`;

// helper to send message to active tab
function sendToActiveTab(message, cb) {
  chrome.tabs.query({ active: true, currentWindow: true }, (tabs) => {
    if (!tabs || !tabs.length) {
      $info.textContent = 'No active tab found.';
      if (cb) cb(null);
      return;
    }
    const tabId = tabs[0].id;
    if (!tabId) {
      $info.textContent = 'Invalid tab id.';
      if (cb) cb(null);
      return;
    }
    chrome.tabs.sendMessage(tabId, message, (resp) => {
      // chrome.runtime.lastError can indicate that content script isn't injected on that page
      if (chrome.runtime.lastError) {
        $info.textContent = 'No content script in this page (or page blocked).';
        if (cb) cb(null);
        return;
      }
      if (cb) cb(resp);
    });
  });
}

// initialize: get state from content script
function init() {
  sendToActiveTab({ action: 'getState' }, (resp) => {
    if (!resp) {
      $info.textContent = 'Target not detected on this page.';
      return;
    }
    if (resp.count === 0) {
      $info.textContent = 'No .model-response-text[_ngcontent-*] found on this page.';
    } else {
      $info.textContent = `Detected ${resp.count} element(s).`;
    }
    const first = resp.firstWidth ?? DEFAULT;
    $range.value = String(first);
    $value.textContent = `${first}%`;
  });

  // in case content script didn't run, try to read last stored width to prefill slider
  chrome.storage.local.get(['lastWidth'], (items) => {
    if (items && items.lastWidth) {
      $range.value = String(items.lastWidth);
      $value.textContent = `${items.lastWidth}%`;
    }
  });
}

$range.addEventListener('input', (e) => {
  const v = e.target.value;
  $value.textContent = `${v}%`;
  // send live update to page
  sendToActiveTab({ action: 'setWidth', value: Number(v) }, (resp) => {
    // ignore response
  });
});

$apply.addEventListener('click', () => {
  const v = Number($range.value);
  sendToActiveTab({ action: 'setWidth', value: v }, (resp) => {
    if (!resp) {
      $info.textContent = 'Failed to apply (no content script).';
      return;
    }
    $info.textContent = `Applied ${v}% to ${resp.appliedTo} elements.`;
  });
});

$reset.addEventListener('click', () => {
  $range.value = String(DEFAULT);
  $value.textContent = `${DEFAULT}%`;
  sendToActiveTab({ action: 'setWidth', value: DEFAULT }, (resp) => {
    if (resp) $info.textContent = `Reset ${resp.appliedTo} elements to ${DEFAULT}%.`;
  });
});

document.addEventListener('DOMContentLoaded', init);
