// サイドパネル開閉制御のみ。データには一切触れない（最小権限・ローカル完結）。

chrome.runtime.onInstalled.addListener(() => {
  // ツールバーのアイコンクリックでサイドパネルを開く
  chrome.sidePanel
    .setPanelBehavior({ openPanelOnActionClick: true })
    .catch((err) => console.error("setPanelBehavior failed:", err));
});

chrome.commands.onCommand.addListener(async (command) => {
  if (command !== "open-sidepanel") return;
  try {
    const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
    if (tab?.windowId != null) {
      await chrome.sidePanel.open({ windowId: tab.windowId });
    }
  } catch (err) {
    console.error("sidePanel.open failed:", err);
  }
});
