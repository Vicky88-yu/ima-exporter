chrome.action.onClicked.addListener(tab => {
  const here = tab.url && /^https:\/\/ima\.qq\.com\/wikis(?:[/?#]|$)/.test(tab.url);
  // Only the transient tab number crosses the launch boundary.
  const fragment = here ? '#' + tab.id : '';
  chrome.tabs.create({url: chrome.runtime.getURL('export.html') + fragment, windowId: tab.windowId});
});
