const MENU_ID = "word-book-capture";
chrome.runtime.onInstalled.addListener(() => chrome.contextMenus.create({ id: MENU_ID, title: "收录到 Word Book：%s", contexts: ["selection"] }));
chrome.contextMenus.onClicked.addListener(async (info) => {
  if (info.menuItemId !== MENU_ID) return;
  const word = info.selectionText?.trim().replace(/\s+/g, " ");
  if (!word || !/^[a-z][a-z' -]*$/i.test(word)) return;
  const { baseUrl = "http://127.0.0.1:3000", apiKey = "" } = await chrome.storage.local.get(["baseUrl", "apiKey"]);
  try {
    const response = await fetch(`${baseUrl.replace(/\/$/, "")}/api/v1/words`, { method: "POST", headers: { "content-type": "application/json", "idempotency-key": crypto.randomUUID(), ...(apiKey ? { authorization: `Bearer ${apiKey}` } : {}) }, body: JSON.stringify({ original: word }) });
    if (!response.ok) throw new Error(await response.text());
    chrome.action.setBadgeText({ text: "OK" }); setTimeout(() => chrome.action.setBadgeText({ text: "" }), 1500);
  } catch { chrome.action.setBadgeText({ text: "!" }); chrome.action.setBadgeBackgroundColor({ color: "#c64932" }); }
});
