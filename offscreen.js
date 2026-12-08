// 字幕复制 - 离屏页面：裁剪截图 → 预处理 → Tesseract OCR（全部在本地完成，不联网）
'use strict';

/* ---------- OCR worker（同一时间只保留一种语言，切换语言时重建） ---------- */
let worker = null;
let workerLang = null;
let loading = null;
let queue = Promise.resolve();

async function getWorker(lang) {
  if (loading) { try { await loading; } catch {} }
  if (worker && workerLang === lang) return worker;
  loading = (async () => {
    if (worker) { try { await worker.terminate(); } catch {} worker = null; workerLang = null; }
    const w = await Tesseract.createWorker(lang, 1, {
      workerPath: chrome.runtime.getURL('lib/worker.min.js'),
      corePath: chrome.runtime.getURL('lib/core'),
      langPath: chrome.runtime.getURL('lib/lang'),
      workerBlobURL: false, // 扩展页面的 CSP 不允许 blob: Worker，必须直接用文件地址
      gzip: true,
      cacheMethod: 'none',
    });
    // PSM 6：把框选区域当作一整块文字（兼容单行和折行字幕）
    await w.setParameters({ tessedit_pageseg_mode: '6', preserve_interword_spaces: '1' });
    worker = w;
    workerLang = lang;
    return w;
  })();
  try { return await loading; } finally { loading = null; }
}

/* ---------- 图像处理 ---------- */
const PAD = 14;

async function cropToCanvas(dataUrl, rect, vp) {
  const blob = await (await fetch(dataUrl)).blob();
  const bmp = await createImageBitmap(blob);
  // 截图是物理像素，框选坐标是 CSS 像素：用实际比例换算（同时兼容浏览器缩放）
  const sx = bmp.width / vp.w;
  const sy = bmp.height / vp.h;
  const x = Math.max(0, Math.floor(rect.x * sx));
  const y = Math.max(0, Math.floor(rect.y * sy));
  const w = Math.min(bmp.width - x, Math.ceil(rect.w * sx));
  const h = Math.min(bmp.height - y, Math.ceil(rect.h * sy));
  if (w < 4 || h < 4) throw new Error('框选区域太小');
  // 字幕区域较小时放大，识别更准
  const up = h < 120 ? 3 : h < 300 ? 2 : 1;
  const c = document.createElement('canvas');
  c.width = w * up;
  c.height = h * up;
  const ctx = c.getContext('2d', { willReadFrequently: true });
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(bmp, x, y, w, h, 0, 0, c.width, c.height);
  bmp.close();
  return c;
}

// 亮度数组
function luminance(canvas) {
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  const { data } = ctx.getImageData(0, 0, canvas.width, canvas.height);
  const lum = new Uint8ClampedArray(canvas.width * canvas.height);
  for (let i = 0, j = 0; i < data.length; i += 4, j++) {
    lum[j] = 0.299 * data[i] + 0.587 * data[i + 1] + 0.114 * data[i + 2];
  }
  return lum;
}

// 生成带白边的候选图。threshold 为数字：只保留比它更亮的像素（白/黄字幕），输出"白底黑字"；
// threshold 为 null：只做灰度化
function makeCandidate(lum, w, h, threshold) {
  const c = document.createElement('canvas');
  c.width = w + PAD * 2;
  c.height = h + PAD * 2;
  const ctx = c.getContext('2d');
  ctx.fillStyle = '#fff';
  ctx.fillRect(0, 0, c.width, c.height);
  const img = ctx.getImageData(PAD, PAD, w, h);
  const d = img.data;
  for (let j = 0, i = 0; j < lum.length; j++, i += 4) {
    const v = threshold == null ? lum[j] : lum[j] > threshold ? 0 : 255;
    d[i] = d[i + 1] = d[i + 2] = v;
    d[i + 3] = 255;
  }
  ctx.putImageData(img, PAD, PAD);
  return c;
}

const toBlob = (canvas) => new Promise((r) => canvas.toBlob(r, 'image/png'));

/* ---------- 文字整理 ---------- */
const CJK = '\\u3000-\\u303f\\u3400-\\u9fff\\uff00-\\uffef';
const RE_CJK_GAP = new RegExp(`([${CJK}])[ \\t]+(?=[${CJK}])`, 'g');

function tidy(raw) {
  const lines = String(raw || '')
    .split(/\r?\n/)
    .map((s) => s.trim())
    .filter(Boolean);
  let out = '';
  for (const line of lines) {
    if (!out) { out = line; continue; }
    // 折行字幕合并成一句：两边都是英文/数字时补空格，否则直接相连
    out += /[A-Za-z0-9]$/.test(out) && /^[A-Za-z0-9]/.test(line) ? ' ' + line : line;
  }
  // OCR 常在汉字之间插入多余空格
  return out.replace(RE_CJK_GAP, '$1').trim();
}

/* ---------- 识别主流程 ---------- */
async function recognize(msg) {
  const lang = msg.lang === 'eng' ? 'eng' : 'chi_sim';
  const canvas = await cropToCanvas(msg.dataUrl, msg.rect, msg.vp);
  const lum = luminance(canvas);
  const w = await getWorker(lang);

  // 依次尝试：亮字提取(严) → 亮字提取(宽) → 普通灰度；置信度够高就提前结束
  const plans = [
    { name: 'bright-215', t: 215 },
    { name: 'bright-180', t: 180 },
    { name: 'gray', t: null },
  ];
  let best = null;
  for (const p of plans) {
    const blob = await toBlob(makeCandidate(lum, canvas.width, canvas.height, p.t));
    const { data } = await w.recognize(blob);
    const text = tidy(data.text);
    const conf = text ? data.confidence : 0;
    if (!best || conf > best.conf) best = { text, conf, mode: p.name };
    if (best.conf >= 85 && best.text.length >= 2) break;
  }
  return { ok: true, text: best.text, conf: Math.round(best.conf), mode: best.mode };
}

chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  if (msg?.target !== 'offscreen' || msg.type !== 'ocr-run') return;
  // 串行处理，避免同时多次识别
  queue = queue
    .then(() => recognize(msg))
    .then(sendResponse, (e) => sendResponse({ ok: false, error: String(e?.message || e) }));
  return true;
});
