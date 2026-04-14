chrome.runtime.onInstalled.addListener(() => {
  console.log('TabManage 扩展已安装');
});

// 打开 Dashboard
chrome.action.onClicked.addListener(() => {
  const dashboardUrl = chrome.runtime.getURL('dashboard.html');
  chrome.tabs.query({ url: dashboardUrl }, (tabs) => {
    if (tabs.length > 0) {
      chrome.tabs.update(tabs[0].id, { active: true });
      chrome.windows.update(tabs[0].windowId, { focused: true });
    } else {
      chrome.tabs.create({ url: dashboardUrl });
    }
  });
});
