# 剥茧自学台（高中物理剥茧式自学平台）

纯前端、零后端依赖、全端响应式的高中物理自学 Web 应用，严格遵循 `APP_SPEC.md` 暖纸质深松绿教研美学，完整覆盖：
- **教我做题**：API 直传（多题 OCR 识别排队生成 + 参考答案图暗校验 + 本地知识库 RAG 自动召回与引用胶囊）与免 API 粘贴双模式；PDF.js 选页、矩形框选裁题、Canvas 自动压缩（最长边 1600px / JPEG 0.85）；
- **深度精析**：计算大题五步互动引擎（动态审题白板 + 审题 4 步与病理级错因纠偏 + 分模块建模 + 三档变焦 + 常驻方程头标 + 逐项公式批注开关 + 淡琥珀临界检验卡）与选择/填空五段式精讲引擎；8 类参数化 Canvas 动图模板 + 滑块定格 + 实时字幕 + 沙箱降级 + 局部重绘；
- **定向修订 & 苏格拉底追问**：原地局部修订（可撤销至上一版本）与右下角悬浮「卡壳追问」多轮启发式对话；
- **帮我梳理四大闭环**：我的题库与原件留档、5 轮间隔过关复习（无剧透重测）、认知自测本、我的知识库（`.md`/`.txt`/`.pdf`）及全站 JSON 备份；
- **打印与离线导出**：A4 空白重做版（零剧透 + 可选 5mm 点阵留白）/ 含解答复盘版 / 认知自测清单版，以及单题一键导出离线单文件 HTML。

---

## 一键本地预览运行

因页面采用原生 ES Modules，请通过本地静态服务运行（勿直接双击 `file://` 打开主站；但「导出离线 HTML」生成的单文件可直接双击离线打开）：

```powershell
cd C:\Users\z\.gemini\antigravity\scratch\bojian-physics
python -m http.server 8080 --bind 127.0.0.1
```

在浏览器打开：
- 主站：`http://127.0.0.1:8080/`
- 8 类参数化动图自检页：`http://127.0.0.1:8080/dev/visual-gallery.html`

> 提示：你也可以直接在项目目录右键用 VS Code `Live Server` 或任意静态服务器（`npx serve`、`caddy file-server` 等）启动。

---

## 一键部署至 GitHub Pages（零构建）

本项目为纯静态产物且使用 Hash 路由（`#/`、`#/upload`、`#/learn/:id`、`#/library/*`），无需 Node.js 编译、无需服务端路由重写：

1. 在 GitHub 新建一个仓库（例如 `bojian-physics`），将本目录全部文件推送到 `main` 分支：
   ```bash
   cd C:\Users\z\.gemini\antigravity\scratch\bojian-physics
   git init
   git add .
   git commit -m "Initial release: 剥茧自学台"
   git branch -M main
   git remote add origin https://github.com/<你的用户名>/bojian-physics.git
   git push -u origin main
   ```
2. 进入 GitHub 仓库 → **Settings → Pages**：
   - **Source** 选择 `Deploy from a branch`
   - **Branch** 选择 `main`，目录选择 `/ (root)`，点击 **Save**
3. 等待约 1 分钟，访问 `https://<你的用户名>.github.io/bojian-physics/` 即可在手机与电脑永久免费使用（所有个人题库与 API Key 仅保存在用户本机浏览器中，源码零硬编码密钥）。
