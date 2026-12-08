// 字幕复制 - 页面脚本：框选字幕区域、显示识别结果、复制到剪贴板
(() => {
  'use strict';

  const alive = () => { try { return !!chrome.runtime?.id; } catch { return false; } };
  // 扩展更新后，旧脚本会失效；这时允许新脚本接管
  if (window.__subCopier && window.__subCopier.alive()) return;
  if (window.__subCopier) { try { window.__subCopier.destroy(); } catch {} }

  /* ---------- 状态 ---------- */
  const rects = { normal: null, fullscreen: null }; // 上次框选的区域，按视口比例保存
  let lang = 'chi_sim';
  let mode = 'idle'; // idle | select | busy | result
  let lastPxRect = null;
  let runId = 0;
  let dismissAfterOcr = false; // 识别期间视频已恢复播放：识别完只复制，不再弹气泡
  try { chrome.storage.local.get('lang').then((r) => { if (r?.lang) { lang = r.lang; langSel.value = lang; } }); } catch {}

  /* ---------- UI（Shadow DOM，避免和网页样式互相影响） ---------- */
  const host = document.createElement('div');
  host.id = '__subtitle_copier__';
  host.style.cssText = 'all:initial;position:fixed;inset:0;z-index:2147483647;pointer-events:none;';
  const root = host.attachShadow({ mode: 'open' });
  root.innerHTML = `
    <style>
      [hidden]{display:none !important}
      *{box-sizing:border-box;font-family:system-ui,-apple-system,"Segoe UI","PingFang SC","Microsoft YaHei",sans-serif}
      .mask{position:fixed;inset:0;background:rgba(0,0,0,.28);cursor:crosshair;pointer-events:auto;touch-action:none}
      .hint{position:fixed;top:16px;left:50%;transform:translateX(-50%);background:rgba(20,20,24,.92);color:#fff;
        font-size:13px;padding:7px 14px;border-radius:999px;pointer-events:none;white-space:nowrap}
      .box{position:fixed;border:2px solid #4da3ff;background:rgba(77,163,255,.16);pointer-events:none}
      .box.done{background:transparent;border-style:dashed;border-color:rgba(77,163,255,.9)}
      .bubble{position:fixed;width:min(440px,92vw);background:#1e1f24;color:#f2f2f2;border-radius:12px;padding:10px;
        box-shadow:0 8px 30px rgba(0,0,0,.45);pointer-events:auto;display:flex;flex-direction:column;gap:8px}
      textarea{width:100%;min-height:64px;resize:vertical;background:#2a2c33;color:#f5f5f5;border:1px solid #444850;
        border-radius:8px;padding:8px 10px;font-size:15px;line-height:1.55;outline:none}
      textarea:focus{border-color:#4da3ff}
      .status{font-size:12px;color:#a9afbb;min-height:16px}
      .status.ok{color:#6fd08c}.status.err{color:#ff8a80}
      .row{display:flex;gap:6px;align-items:center;flex-wrap:wrap}
      button,select{font-size:13px;border-radius:7px;border:1px solid #4a4d57;background:#2f323a;color:#f2f2f2;padding:5px 10px;cursor:pointer}
      button:hover,select:hover{background:#3a3e48}
      button.primary{background:#2c78f0;border-color:#2c78f0}
      button.primary:hover{background:#3b86ff}
      .grow{flex:1}
      .x{padding:5px 9px}
    </style>
    <div class="mask" hidden></div>
    <div class="hint" hidden>拖动鼠标框住字幕　·　Esc 取消</div>
    <div class="box" hidden></div>
    <div class="bubble" hidden>
      <textarea spellcheck="false" placeholder="识别结果会显示在这里"></textarea>
      <div class="status"></div>
      <div class="row">
        <button class="primary" data-a="copy" title="复制选中的文字；没有选中则复制全部">复制</button>
        <button data-a="again" title="对同一区域再识别一次（等下一句字幕出现后点）">再识别</button>
        <button data-a="reselect">重选区域</button>
        <span class="grow"></span>
        <select title="识别语言">
          <option value="chi_sim">中文（含英文字母）</option>
          <option value="eng">English</option>
        </select>
        <button class="x" data-a="close" title="关闭 (Esc)">✕</button>
      </div>
    </div>`;
  const $ = (s) => root.querySelector(s);
  const mask = $('.mask'), hint = $('.hint'), box = $('.box'), bubble = $('.bubble');
  const ta = $('textarea'), status = $('.status'), langSel = $('select');
  langSel.value = lang;

  // 在气泡里打字时，别让网页的快捷键（空格暂停、F 全屏…）抢走按键
  ['keydown', 'keyup', 'keypress'].forEach((t) => host.addEventListener(t, (e) => {
    if (e.key === 'Escape' && t === 'keydown') return; // Esc 交给下面的处理
    e.stopPropagation();
  }));

  function mount() {
    const fs = document.fullscreenElement;
    const parent = fs && fs.tagName !== 'VIDEO' ? fs : document.documentElement;
    if (host.parentNode !== parent) parent.appendChild(host);
  }
  const onFsChange = () => mount();
  document.addEventListener('fullscreenchange', onFsChange);

  /* ---------- 框选 ---------- */
  let drag = null;
  function setBox(x1, y1, x2, y2) {
    const l = Math.min(x1, x2), t = Math.min(y1, y2);
    Object.assign(box.style, { left: l + 'px', top: t + 'px', width: Math.abs(x2 - x1) + 'px', height: Math.abs(y2 - y1) + 'px' });
  }
  mask.addEventListener('pointerdown', (e) => {
    if (e.button !== 0) return;
    e.preventDefault(); e.stopPropagation();
    mask.setPointerCapture(e.pointerId);
    drag = { x: e.clientX, y: e.clientY };
    box.className = 'box'; box.hidden = false;
    setBox(drag.x, drag.y, drag.x, drag.y);
  });
  mask.addEventListener('pointermove', (e) => { if (drag) setBox(drag.x, drag.y, e.clientX, e.clientY); });
  mask.addEventListener('pointerup', (e) => {
    if (!drag) return;
    const x1 = Math.min(drag.x, e.clientX), y1 = Math.min(drag.y, e.clientY);
    const w = Math.abs(e.clientX - drag.x), h = Math.abs(e.clientY - drag.y);
    drag = null;
    if (w < 12 || h < 8) { box.hidden = true; return; } // 太小，当作误触，继续等待框选
    runOcr({ x: x1, y: y1, w, h });
  });

  function startSelect() {
    mount();
    hideBubble();
    mode = 'select';
    mask.hidden = false; hint.hidden = false; box.hidden = true;
  }
  function endSelect() {
    mask.hidden = true; hint.hidden = true; box.hidden = true; drag = null;
  }

  /* ---------- 识别 ---------- */
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const frame = () => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
  const fsKey = () => (document.fullscreenElement ? 'fullscreen' : 'normal');

  function remember(rect) {
    rects[fsKey()] = { x: rect.x / innerWidth, y: rect.y / innerHeight, w: rect.w / innerWidth, h: rect.h / innerHeight };
  }
  function recall() {
    const f = rects[fsKey()];
    return f && { x: f.x * innerWidth, y: f.y * innerHeight, w: f.w * innerWidth, h: f.h * innerHeight };
  }

  async function runOcr(rect) {
    const id = ++runId;
    dismissAfterOcr = false;
    lastPxRect = rect;
    remember(rect);
    mode = 'busy';
    endSelect();
    hideBubble();
    // 等界面真正消失，截图里才不会带上我们自己的遮罩
    await frame(); await sleep(60);
    let res;
    try {
      res = await chrome.runtime.sendMessage({ type: 'ocr-request', rect, vp: { w: innerWidth, h: innerHeight }, lang });
    } catch (e) {
      res = { ok: false, error: alive() ? String(e?.message || e) : '扩展已更新，请刷新本页面后再用' };
    }
    if (id !== runId) return; // 期间用户又发起了新的识别
    showResult(res);
  }

  // 后台通知"截图已完成"：现在可以显示识别中的气泡了
  function onCaptured() {
    if (mode !== 'busy' || dismissAfterOcr) return;
    ta.value = '';
    setStatus('识别中…（首次使用需要几秒钟初始化）');
    showBubble();
  }

  function showResult(res) {
    if (dismissAfterOcr) {
      // 识别过程中视频已经继续播放：把文字复制好就收起，不再弹出气泡
      dismissAfterOcr = false;
      mode = 'idle';
      hideBubble();
      if (res && res.ok && res.text) copyText(res.text);
      return;
    }
    mode = 'result';
    showBubble();
    if (!res || !res.ok) {
      ta.value = '';
      setStatus('识别失败：' + (res?.error || '未知错误'), 'err');
      return;
    }
    if (!res.text) {
      ta.value = '';
      setStatus('没识别到文字。试试只框住字幕那一行，或换一下语言。', 'err');
      return;
    }
    ta.value = res.text;
    copyText(res.text).then((ok) =>
      setStatus(ok ? '已复制 ✓　可在上面修改，或选中一部分再点"复制"' : '识别完成，请点"复制"（浏览器没有允许自动复制）', ok ? 'ok' : '')
    );
  }

  /* ---------- 气泡 ---------- */
  function setStatus(t, cls = '') { status.textContent = t; status.className = 'status ' + cls; }

  function showBubble() {
    mount();
    bubble.hidden = false;
    if (lastPxRect) {
      box.className = 'box done'; box.hidden = false;
      setBox(lastPxRect.x, lastPxRect.y, lastPxRect.x + lastPxRect.w, lastPxRect.y + lastPxRect.h);
    }
    placeBubble();
  }
  function placeBubble() {
    const r = lastPxRect;
    const bw = bubble.offsetWidth, bh = bubble.offsetHeight;
    let left = 12, top = 12;
    if (r) {
      left = Math.min(Math.max(12, r.x + r.w / 2 - bw / 2), innerWidth - bw - 12);
      const below = r.y + r.h + 10;
      top = below + bh + 12 < innerHeight ? below : Math.max(12, r.y - bh - 10);
    }
    bubble.style.left = left + 'px';
    bubble.style.top = top + 'px';
  }
  function hideBubble() { bubble.hidden = true; box.hidden = true; }
  function closeAll() { runId++; dismissAfterOcr = false; endSelect(); hideBubble(); mode = 'idle'; }

  async function copyText(t) {
    try { await navigator.clipboard.writeText(t); return true; } catch {}
    try {
      const tmp = document.createElement('textarea');
      tmp.value = t;
      tmp.style.cssText = 'position:fixed;left:0;top:0;opacity:0';
      root.appendChild(tmp);
      tmp.select();
      const ok = document.execCommand('copy');
      tmp.remove();
      return ok;
    } catch { return false; }
  }

  bubble.addEventListener('click', async (e) => {
    const a = e.target.closest('button')?.dataset.a;
    if (!a) return;
    if (a === 'close') closeAll();
    else if (a === 'reselect') startSelect();
    else if (a === 'again') again();
    else if (a === 'copy') {
      const sel = ta.value.slice(ta.selectionStart, ta.selectionEnd);
      const text = sel || ta.value;
      if (!text) return;
      const ok = await copyText(text);
      setStatus(ok ? (sel ? '已复制选中部分 ✓' : '已复制 ✓') : '复制失败，请手动选中后按 Ctrl/⌘+C', ok ? 'ok' : 'err');
    }
  });
  langSel.addEventListener('change', () => {
    lang = langSel.value;
    try { chrome.storage.local.set({ lang }); } catch {}
    if (lastPxRect) runOcr(lastPxRect);
  });

  // Esc：关闭框选或气泡
  window.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && mode !== 'idle') { e.stopPropagation(); closeAll(); }
  }, true);

  /* ---------- 视频恢复播放时，自动收起框选区域和气泡 ---------- */
  // 媒体事件不会冒泡，所以在捕获阶段监听；只关心 <video> 从暂停变为播放
  function onMediaPlay(e) {
    if (e.target?.tagName !== 'VIDEO') return;
    if (mode === 'result') {
      closeAll();
    } else if (mode === 'busy') {
      dismissAfterOcr = true;
      hideBubble();
    }
  }
  document.addEventListener('play', onMediaPlay, true);

  /* ---------- 对外入口 ---------- */
  function again() {
    const r = recall();
    if (r) runOcr(r); else startSelect();
  }

  chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
    if (msg?.type === 'start') {
      if (msg.action === 'again') again(); else startSelect();
      sendResponse({ ok: true });
    } else if (msg?.type === 'captured') {
      onCaptured();
    }
  });

  window.__subCopier = {
    alive,
    destroy() {
      document.removeEventListener('fullscreenchange', onFsChange);
      document.removeEventListener('play', onMediaPlay, true);
      host.remove();
    },
  };
})();
