const baseUrl = document.querySelector("#baseUrl"); const apiKey = document.querySelector("#apiKey"); const result = document.querySelector("#result");
chrome.storage.local.get(["baseUrl", "apiKey"], (values) => { baseUrl.value = values.baseUrl ?? "http://127.0.0.1:3000"; apiKey.value = values.apiKey ?? ""; });
document.querySelector("#save").onclick = () => chrome.storage.local.set({ baseUrl: baseUrl.value.trim(), apiKey: apiKey.value }, () => { result.textContent = "已保存"; });
