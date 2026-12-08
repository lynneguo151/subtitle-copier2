# 字幕复制 Subtitle Copier

**English:** A Chrome/Edge extension that lets you drag a box around the subtitles in any video, runs OCR locally (Tesseract.js, fully offline), and copies the text to your clipboard. Works with burned-in (hard) subtitles as well as platform-provided ones.

看视频时，框选画面里的字幕 → 本地识别文字 → 自动复制到剪贴板。
不管字幕是平台提供的，还是烧在画面里的（抖音、视频号等），都能用。所有识别在本机完成，不上传任何内容。

## 功能
- 框选字幕区域，自动识别并复制；识别结果可在气泡里修改，选中一部分再点「复制」只复制选中的部分
- 记住上次框选的区域，下一句字幕出来后一个快捷键再抓一次
- 暂停视频后框选，视频继续播放时，框选区域和气泡自动消失
- 内置中文、英文识别模型，完全离线，不联网、不上传

## 安装（Chrome / Edge，Mac 和 Windows 通用）
1. 点本页面右上角绿色的 **Code → Download ZIP**，下载后解压（也可以 `git clone` 本仓库）。解压后的文件夹里能看到 `manifest.json`。
2. 地址栏打开 `chrome://extensions`（Edge 用 `edge://extensions`）。
3. 打开右上角「开发者模式」。
4. 点「加载已解压的扩展程序」，选择上一步的文件夹。装好后不要删除或移动这个文件夹。
5. 点浏览器右上角的拼图图标，把「字幕复制」固定到工具栏（可选）。

## 使用
推荐流程：**暂停视频 → 框选字幕 → 自动复制 → 继续播放**（框选区域自动消失）。

| 操作 | Windows | Mac |
|---|---|---|
| 框选字幕并识别复制 | Alt+Shift+S（或点工具栏图标） | Option+Shift+S（或点工具栏图标） |
| 对上次框选的区域再识别一次 | Alt+Shift+D | Option+Shift+D |
| 关闭气泡 | Esc | Esc |

快捷键冲突时，到 `chrome://extensions/shortcuts` 修改。

## 提高识别率的小技巧
- 只框住字幕那一两行，框得越紧越准。
- 白色或黄色字幕（带黑边）效果最好。
- 纯英文视频，在气泡右下角把语言切到 English。
- 首次识别需要几秒钟初始化，之后基本是 1 秒以内。

## 限制
- 不能用于 chrome:// 页面、应用商店等浏览器内部页面。
- 带 DRM 保护的视频截图是黑屏，识别不了。
- 字幕恰好叠在很亮的画面上时，识别会变差；`AI` 偶尔会被识别成 `Al`。
- 视频嵌在 iframe 里时，播放后气泡不会自动消失，按 Esc 或点 ✕ 关闭。

## 目录说明
- `manifest.json` 扩展配置（Manifest V3）
- `background.js` 快捷键、截图，并把截图交给离屏页面
- `content.js` 页面里的框选和结果气泡
- `offscreen.js` / `offscreen.html` 裁剪、预处理（提取亮色文字）与 OCR
- `lib/` 内置的 Tesseract.js、WebAssembly 核心与中英文语言包

## 隐私
扩展只在你触发快捷键或点击图标时，对当前标签页截一张图，裁剪出你框选的区域并在本机识别。识别用的程序和语言包都内置在扩展里，不依赖任何外部服务器，不收集、不上传任何数据。

## 许可证
本项目代码使用 MIT 许可证（见 `LICENSE`）。内置的第三方组件见 `THIRD_PARTY_NOTICES.md`。
