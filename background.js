// 字幕复制 - 后台脚本：接收快捷键、截图、把图片交给离屏页面做 OCR
const OFFSCREEN_URL = 'offscreen.html';

/* ---------- 触发：快捷键 / 点击工具栏图标 ---------- */
chrome.commands.onCommand.addListener(async (command, tab) => {
  tab = tab || (await chrome.tabs.query({ active: true, currentWindow: true }))[0];
  if (!tab?.id) return;
  trigger(tab.id, command === 'recapture' ? 'again' : 'select');
});

chrome.action.onClicked.addListener((tab) => {
  if (tab?.id) trigger(tab.id, 'select');
});

async function trigger(tabId, action) {
  const msg = { type: 'start', action };
  try {
    await chrome.tabs.sendMessage(tabId, msg, { frameId: 0 });
  } catch {
    // 页面里还没有注入脚本（或扩展刚更新过）：注入后重试
    try {
      await chrome.scripting.executeScript({ target: { tabId }, files: ['content.js'] });
      await chrome.tabs.sendMessage(tabId, msg, { frameId: 0 });
    } catch (e) {
      // chrome:// 页面、应用商店等受限页面无法使用
      chrome.action.setBadgeBackgroundColor({ tabId, color: '#d93025' });
      chrome.action.setBadgeText({ tabId, text: '×' });
      setTimeout(() => chrome.action.setBadgeText({ tabId, text: '' }), 2500);
    }
  }
}

/* ---------- 离屏页面（Service Worker 不能开 Worker，所以 OCR 放在这里跑） ---------- */
let creating = null;
async function ensureOffscreen() {
  const ctx = await chrome.runtime.getContexts({ contextTypes: ['OFFSCREEN_DOCUMENT'] });
  if (ctx.length) return;
  if (!creating) {
    creating = chrome.offscreen
      .createDocument({
        url: OFFSCREEN_URL,
        reasons: ['WORKERS'],
        justification: '在本地用 WebAssembly 运行 OCR，识别字幕截图中的文字',
      })
      .finally(() => { creating = null; });
  }
  await creating;
}

/* ---------- 处理来自页面脚本的识别请求 ---------- */
chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  if (msg?.type !== 'ocr-request') return; // 其余消息不归这里管
  handleOcr(msg, sender).then(sendResponse, (e) =>
    sendResponse({ ok: false, error: String(e?.message || e) })
  );
  return true; // 异步响应
});

async function handleOcr(msg, sender) {
  const tab = sender.tab;
  if (!tab) throw new Error('找不到来源标签页');

  let dataUrl;
  try {
    dataUrl = await chrome.tabs.captureVisibleTab(tab.windowId, { format: 'png' });
  } catch (e) {
    throw new Error('截图失败：请再按一次快捷键（或点击工具栏图标）重新授权。' + (e?.message ? ' (' + e.message + ')' : ''));
  }

  // 截图已完成，通知页面可以显示"识别中"气泡了（否则气泡会被拍进截图里）
  chrome.tabs.sendMessage(tab.id, { type: 'captured' }, { frameId: 0 }).catch(() => {});

  await ensureOffscreen();
  const res = await chrome.runtime.sendMessage({
    target: 'offscreen',
    type: 'ocr-run',
    dataUrl,
    rect: msg.rect,
    vp: msg.vp,
    lang: msg.lang,
  });
  if (!res) throw new Error('识别模块没有响应，请重试');
  return res;
}
