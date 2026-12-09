# 剥茧式高中物理自学平台 · 全功能产品与工程规范 (APP_SPEC.md)

## 1. 产品定位、技术栈与全站视觉规范

### 1.1 定位与工程约束
构建一个**纯前端、零后端依赖、全端响应式**的高中物理自学 Web 应用，覆盖「教我做题 → 深度精析 → 错因诊断 → 知识库联动 → 间隔复习与打印导出」全闭环，原生支持**力学综合、带电粒子在电磁场中运动、电磁感应**（并兼容高中数学动态数形结合演示）。
- **技术栈**：原生 HTML5 + CSS3 + Vanilla ES Modules（或极简 Vite 构建静态产物），可直接部署至 GitHub Pages 或本地运行。
- **核心依赖**：`KaTeX`（数学物理公式渲染）、`PDF.js`（浏览器端 PDF 渲染选页）；所有个人数据与图片均持久化至本地 `IndexedDB` 与 `localStorage`，**严禁在源码中硬编码任何 API Key**。

### 1.2 全站统一视觉风格（暖纸质教研风）
全站所有视图统一克制、耐读的纸质讲义美学（无商业登录、无手机号、无积分充值模块）：
- **基础色板**：页面底色 `#F6F5F0`（暖米灰纸感）、卡片 `#FFFFFF`、边框 `1px solid #E8E5DC`、卡片圆角 `16px`；主文字 `#1E2E26`（深松墨绿）、次级文字 `#5E6862`；主按钮与强调色 `#2B6E5B`（悬停 `#215747`）、正确高亮 `#EAF4F0`；错误反馈 `#FDF2F2` / `#C94A4A`；临界检验卡 `#FDF8EE` + 左侧 `3px solid #C88A2B`。
- **物理对象专属色板（按 `meta.domain` 自动切换）**：
  - `mechanics`（力学）：赤陶棕 `#A65233`、石板蓝 `#386B8C`、橄榄绿 `#4A7D58`、辅助线灰 `#7A828A`。
  - `em_field` / `em_induction`（电磁学）：琥珀金 `#B87A28`（电场/电源）、靛灰蓝 `#3F6A8A`（磁场与极淡场区底纹 `rgba(63,106,138,0.06)`）、赤陶红 `#B5493A`（轨迹与感应电流）、深炭灰 `#3B424A`（导轨/极板）。
- **排版与触控**：大标题与一级大纲用衬线体（`"Noto Serif SC", Georgia, serif`），交互控件用无衬线体；按钮热区高度 $\ge 40\text{px}$，手机端（`375px–430px`）零横向溢出。

---

## 2. 顶栏导航、设置抽屉与双模式运行机制

### 2.1 顶部固定栏
左侧展示平台名称（如「剥茧自学台」可点击回首页）与「我的题库」（带已存题数角标）；右侧展示当前模式状态胶囊（`API 直传` / `免 API 粘贴`）与「设置」齿轮按钮。

### 2.2 设置抽屉（持久化至 `localStorage`）
1. **Gemini API Key**：密码框输入（带显隐开关与「测试连接」按钮）。
2. **模型配置**：常用下拉预设 + 允许手动输入任意模型 ID（兼容 Flash 免费档与 Gemini 4 付费旗舰）。
3. **API Base URL（选填）**：默认 `https://generativelanguage.googleapis.com`，支持自定义代理地址。
4. **一键清除本地密钥与缓存**按钮。

### 2.3 双模式运行机制
- **模式一（API 直传·传图即学）**：浏览器直连 Gemini REST API，支持识图切题、自动拆解、原位重绘图形、定向意见修订与多轮追问。
- **模式二（免 API 粘贴·零配置配合 Gemini 网页版）**：页面内置「一键复制完整拆题提示词」按钮（自动附带已命中的本地知识库片段与严格 JSON Schema）；用户将 Gemini 网页版返回的 JSON 粘贴进网页（可选粘入原题图用于展示），即刻渲染出完全一致的互动学习页。

---

## 3. 首页导航枢纽（Landing Hub）
自上而下分为三大清晰区块：
1. **Hero 首屏宣言区**：双行大号粗体主标题 `自学卡住了，\n就来学明白。` + 副文案 `从一道题、一个知识点或一篇文章开始，跟着讲解，看懂每一步的依据。` + 下划线锚点 `先看公开案例 ↓`（平滑滚动至底部案例区）。
2. **三大功能入口卡片**（手机端竖排，桌面端 `>= 900px` 三列等高横排；左 `44×44px` 低饱和圆角图标 + 中标题与 2 行说明 + 右细箭头 `→`）：
   - **`教我做题`**：`拍照或粘贴题目，跟着讲解看懂关键一步。` → 进入上传工作台。
   - **`帮我梳理`**：`把做过的题按知识点和方法串起来，复习有重点。` → 进入题库、复习、认知自测与知识库中心（可显示「今日待复习 N 题」提醒角标）。
   - **`带我精读`**：`逐句读语文、英语真题，回原文找出判断依据。` → 预留拓展位，首版点击弹出清爽的「模块规划中」提示卡。
3. **底部「公开案例」区**（副标 `不用登录，直接看讲解`）：
   - 内置 **2 道零配置完整示范题**（无需 API Key 即可完整体验与验收）：
     1. 一道多过程高中物理**计算大题**（含完整审题 4 步、分模块建模、三档推演、临界检验卡、方程头标与逐项公式批注、认知卡片）；
     2. 一道高中物理或数形结合**选择小题**（含五段式深度精讲、逐选项按需配图与带参数滑块的交互动图、AI 巧妙视角、认知卡片）。

---

## 4. 「教我做题」上传台、PDF 解析与裁题引擎

### 4.1 「上传题目」主卡片（含双模标签切换）
- **Tab 1 · 传图即学（API 模式）**：
  - 标题 `上传题目` + 右上角 `支持多图 / PDF，自动切题归档` + 2 行简明说明。
  - **中央虚线拖放区**：未选图时居中显示松绿色圆角 `+` 图标与提示「把题目图片拖到这里，或直接 Ctrl+V 粘贴截图 / 也可以点击下方按钮拍照或从相册选择」；选图后自动变为缩略图网格，每张图右上角带 `×` 删除按钮、右下角带「裁剪」图标。
  - **折叠暗校验槽位**：`+ 附带参考答案/解析图（可选，仅后台核对公式与临界结论，绝不剧透）`，支持点击与粘贴；另附折叠「纯文字输题」备选框。
  - **底部操作栏**：左侧两枚描边按钮 `拍照`（`<input type="file" accept="image/*" capture="environment">` 直接调起手机后置镜头）和 `相册 / 文件`（支持多选图片与 `.pdf`）；右侧主按钮 `提交题目`（点击后原地切换为 `识别与判定中...`）。
- **Tab 2 · 免 API 粘贴**：
  - Step 1：按需勾选关联的本地知识库标签 → 点击「一键复制拆题提示词」；
  - Step 2：粘贴 Gemini 返回的 JSON 文本框 + 可选原题图粘贴框（支持 `Ctrl+V`）；
  - Step 3：点击「立即渲染互动页」。

### 4.2 浏览器端 PDF.js 解析、框选裁题与队列切题
1. **PDF 选页弹窗**：上传多页 `.pdf` 时，先渲染低分辨率缩略图网格弹窗让用户勾选需要解析的页码，确认后以 `scale: 2.0` 高清渲染导入上传区。
2. **轻量框选裁题**：点击任意缩略图右下角「裁剪」按钮，打开矩形框选器手动裁出单道题保存，支持一页多题精准拆分。
3. **本地自动压缩**：发送 API 与存入 `IndexedDB` 前，Canvas 自动限制最长边 `1600px`、导出 `image/jpeg`（质量 `0.85`），清晰度与体积兼顾。
4. **多题识别与排队生成**：若单次上传包含多道题，先经轻量 OCR 识别列出题目清单与判定题型（`大题` / `小题`）供用户勾选，再按队列逐题调用生成并自动归档。

---

## 5. 「计算大题」五步互动精析引擎（大屏双栏 + 公式批注）

### 5.1 响应式布局
- **桌面端 / 平板横屏（`>= 1024px`）左右分栏**：左栏（约 `38%–40%`，粘性独立滚动）依次放 ① 原题卡（原图点击全屏缩放 + 语义切句题干 + 小问）；② 动态「我的审题白板」；③「定向意见修订区」。右栏（`60%–62%`）放主体互动区（审题训练 → 分模块建模 → 解题推演）。
- **手机竖屏（`< 1024px`）上下单栏**：顶部可折叠原题图对照条，中间依次流式排布，定向修订收纳至底部按钮呼出抽屉。

### 5.2 四大联动模块
1. **动态「我的审题白板」**：分「对象与状态」「几何 / 场区」「接触 / 边界 / 回路」三栏，学生在审题区每答对一题，极简物理标签实时点亮飞入白板；右上角带 `隐藏已标 / 显示已标` 开关。
2. **「审题训练」（动态 4 步交互，支持折叠）**：
   - 顶部标签随 `meta.domain` 自动切换：力学（`原文定位 | 查物体与状态 | 标几何 | 看接触`）、电磁场（`原文定位 | 查粒子与状态 | 标场区 | 看边界`）、电磁感应（`原文定位 | 查杆框与状态 | 标场区 | 看回路`）。
   - **教研红线**：① 原文点选题（点按 `C1, C2...` 语义短句）；② 只考影响列式的承重节点，禁止琐碎点击；③ 必考隐含条件语文词转物理方程（如`缓慢`、`光滑`、`弹性正碰`、`刚好不滑出`、`垂直射入`、`足够长导轨`）；④ **病理级纠偏**：干扰项必带 `errorType`（`知识盲区` / `审题提取失误` / `建模与习惯错误`），选错抖动并显示错因标签 + 三段式纠偏（点破错因 + 物理依据 + 正确切入动作，40–65 字），底部生成「本题排雷小结」。每题配 `给我一个提示` 折叠提示。
3. **「分模块建模」（3–6 个子过程标签页）**：展示关联原文节选、轻量 SVG 受力/轨迹/回路图（校验异常时自动降级为结构化特征卡，右上角提供 `重绘此图`）、1 道建模切入题与二级结论小结。
4. **「解题推演」（三档变焦 + 方程头标 + 逐项公式批注 + 临界检验卡）**：
   - 顶栏左设三档变焦 `骨架` | `关键转化` | `全部推演`，右设独立开关 `公式批注`。
   - `骨架` 仅显 2–3 句主干逻辑（支持单步展开）；`关键转化` 展开原始物理方程、淡琥珀左边框**临界检验卡**（`检验项 → 判据推导 → 结论`）及可折叠「思维追问」；`全部推演` 展开完整联立化简与带单位数值结果。
   - **公式批注铁律**：仅对**原始物理规律方程**做 Flex 水平拆分（上为 KaTeX 物理项，下为 ≤8 字灰色语义批注，运算符居中对齐），纯代数化简和代入数值严禁加批注；每条批注方程正上方常驻浅灰胶囊**方程头标条**（`对象 · 过程 · 基准/正方向`），**不受 `公式批注` 开关隐藏**，开关仅平滑显隐下方批注。
   - 推演末尾附带独立卡片**「AI 巧妙视角 / 二级结论速解」**。

---

## 6. 「选择 / 填空小题」五段式深度精讲引擎
当题目判定为选择题或填空题时，采用高密度五段式精讲结构（同样支持桌面左右分栏与底部定向修订）：
1. **情境解读**：用 2–3 句生活化/物理化语言讲清本题核心物理图景与真实考点。
2. **审题指导**：高亮原文关键限定词与隐含条件转译。
3. **物理建模**：点明本题所属母题模型、关键受力/运动特征与核心规律。
4. **逐选项求解（A / B / C / D 独立展开卡）**：逐项给出正误判定、精炼推导，并触发第 7 节的「按需可视化引擎」为高难度选项自动配静态图或交互动图。
5. **方法提炼与 AI 视角**：分条总结「核心知识点」「通用方法策略」以及「AI 巧妙视角（二级结论/极限法/特值法速解）」。

---

## 7. 按需可视化与混合动态图形引擎（静图 + 滑块动图）
无论是大题子过程还是小题 A/B/C/D 选项，AI 必须遵循**「按需可视化路由（Conditional Visualization）」**：
- **不画图（`visual: null`）**：纯概念辨析、直接代公式或简单代数判断，绝不画蛇添足。
- **静态矢量图（`visual.type === "svg"`）**：固定受力分析、静态几何截面、等效电路，渲染内联 SVG + 1 行「读图要点」。
- **动态交互图（`visual.type === "parametric"` 或 `"sandbox_html"`）**：当检测到**动点轨迹、参数变化讨论（如 $m, t$）、临界相切、交点个数变化、板块滑移、磁场动态圆**时自动触发：
  1. **混合引擎架构**：前端内置 **8 类高频参数化 Canvas/SVG 动图模板**（圆锥曲线与直线平移相交、动圆/椭圆随参数形变、磁场旋转/放缩动态圆、板块相对滑动、斜面与圆周运动临界、简谐波/函数图像平移、受力动态三角形、单双杆切割收尾速度），AI 优先调用模板并传入精确参数（100% 稳定零报错）；超出模板范围的新奇图形，才允许 AI 生成轻量动画代码并在隔离 `<iframe sandbox="allow-scripts">` 中安全运行。
  2. **交互控制条（核心升级）**：每张动图底部配备 **`播放 / 暂停` 按钮 + 可手动拖动的参数滑块**（可随时定格在临界相切瞬间细看）+ **随参数实时切换的底部解说字幕**（如「四个交点 → 临界相切 → 无交点」）。
  3. **防翻车保护**：任意图形发生渲染错误时静默降级为文字描述不白屏，所有图形右上角均配极简 **`重绘此图`** 按钮（API 模式支持输入一句话局部重画）。

---

## 8. 「定向意见修订」与「卡壳追问」双交互
1. **左下方「定向意见修订区」**：含意见输入框（如“C 选项补充几何速解法”“第 2 步改用动量定理”）、可选参考图/手写草稿上传与 `Ctrl+V` 粘贴槽、提交按钮。
   - **API 模式**：将当前题目 JSON + 修改意见 + 附图发给 Gemini 原地局部更新，并支持「撤销至上一版本」。
   - **免 API 模式**：按钮自动变为「生成修订提示词并复制」，一键拼好修改指令供用户在 Gemini 网页版拿回新版 JSON 粘贴覆盖。
2. **右下角悬浮「卡壳追问」苏格拉底对话抽屉**（每步推演与每个选项右上角均配 `追问这一步` 入口）：
   - **API 模式**：自动携带当前题目与所在步骤上下文，以苏格拉底引导口吻进行多轮启发式答疑（支持 KaTeX）。
   - **免 API 模式**：一键复制当前步骤上下文与提问模板，避免出现不可用死按钮。

---

## 9. 「帮我梳理」四大闭环中心
进入「帮我梳理」后顶部提供四大子标签页，全部基于本地 `IndexedDB` 驱动，并提供「导出 / 导入全站备份（JSON）」防换设备丢失数据：

### 9.1 「我的题库」（留档与按模块筛选）
- 顶部按物理板块胶囊带计数展示（如 `全部` `力学` `曲线运动` `动量` `电场` `磁场` `电磁感应` 等），支持叠加 `大题 / 小题` 与错因筛选。
- 支持批量勾选：`全选（已选 N 题）` + 主按钮 **`导出所选（空白版 / 含解答版）`**。
- **单题留档卡片**：顶栏含返回与 `删除该题`；展示知识点胶囊标签；内置「原始文件（本地留档）」区块（显示文件名与大小，提供可下载原图链接、`▶ 查看上传原件` 与 `▶ 查看提取文字 OCR` 折叠面板）；下方提供重排题面与直达互动精析页入口。

### 9.2 「4 轮过关复习」（间隔遗忘曲线）
- 每录入一道**前台错题**自动创建 4 轮复习计划（间隔：第 1 / 3 / 7 / 15 天；当天用题末认知卡回顾），显示每题进度如 `0/4 轮`、`2/4 轮`。
- **统一入队口径**：文言文难点（实词 / 古今异义 / 词类活用 / 特殊句式）、数学与物理错题、分阶训练做错的题，全部走同一个入队函数 `enrollToFourRoundReview()`（`src/core/review-enroll.js`），一次写齐复习字段。
- **复习字段以原生字段为唯一口径**：`nextDue`（下次到期时间）、`round`（当前轮次，0=待第 1 轮）、`totalRounds`（总轮数，恒 4）、`startAt`、`history`；另统一写入 `isReserve: false`、`inReview`、`reviewStatus`、`createdAt`、`updatedAt`。**历史别名 `nextReviewAt` / `reviewRound` / `maxRounds` 已废弃，任何代码不得再写入或读取。**
- **后台储备题隔离**：`isReserve: true` 的储备题不进四轮复习、不进前台错题列表、不进认知自测本、不计入任何前台统计；未标记的历史数据一律视为前台题，避免误伤。
- 顶部高亮展示「今日待复习」队列；点击 **`立即复习`** 进入**无剧透重测模式**（隐藏原解析与标注，仅展示清爽题面，完成后点击「独立做对·过关 +1」进入下一轮，或点击「卡壳重看·重置本轮」回到精析页复盘）。

### 9.2.1 屡错雷达（`weakness_stats`）
- **统计口径**：只统计前台数据（`isReserve !== true`）。每道前台错题本身计 1 次出错；`progress.mistakes[]` 每条审题踩坑 +1；`reviews.history[]` 中 `result === 'reset'`（四轮复习做错）每条 +1。
- **聚合维度**：`leadModel`（主角模型）、`pitfalls`（坑点）、`knowledgePoints`（知识点）。
- **阈值**：默认累计 `>= 2` 次即标记为「高频顽固点」，可在设置抽屉「屡错雷达」中切换为 `3` 次。
- **预警横幅**：错题本顶部与错题详情页展示（如 `⚠️【斜面滑块 · 漏F=mgsinα静摩擦为零】已累计出错 3 次，点击开启五阶专项闯关`），点击直接呼出五阶闯关抽屉。
- **定向权重联动**：检索打分时自动拉高顽固点权重 —— 候选题命中顽固**坑点**时坑点维度直接拉满（35/35），命中顽固**模型**加 0.35、命中顽固**知识点**加 0.3（均封顶 1.0）。
- 实现：`src/core/weakness-stats.js`（纯函数 `aggregateWeakness` / `getBoostSets` / `buildWarnings` / `getWarningsForProblem`）。

### 9.2.2 五阶单题动态闯关
- **入口**：错题卡「练同类题」、物理模型诊断「刷该模型同类题」、屡错预警横幅。
- **五阶分桶**：以题目 `difficulty`（1–5 级）为主轴分入 **一阶（基础筑基）～ 五阶（压轴通关）**。因后台储备题的 `difficulty` 实测只有 2 / 3 / 4 三档，采用「全局按难度升序 → 同难度内按相似度降序 → 按分位切 5 段」，保证**跨阶难度单调不降**且五阶题量均衡；**每一阶内部严格按综合相似度 `matchPct` 从高到低排序**。
- **一次只出 1 题**：默认从一阶开始，每次只展示当前阶梯匹配度最高且未做过的 1 道题。
- **进度切换条**：顶部 1～5 阶横向切换条（手机端横向顺滑滚动、绝不换行），标出每阶剩余可练题数，**可随时手动跳转到任意阶梯**。
- **反馈按钮**：
  - **「我做对了 → 升下一阶」**：本题标记为「已击穿」并**继续隐藏在后台**（仅写 `localStorage` 键 `siyan_ladder_cleared_v1`，绝不污染前台错题本），自动晋升至下一阶并弹出该阶匹配度最高的 1 题；完成第五阶提示五阶全部通关。
  - **「我做错了 → 本阶再练一题」**：留在当前阶梯，立即抽出同阶下一道匹配度最高的未做题。
  - **「收入错题本并加入四轮复习」**：调用 `savePastPaperToWrongBank()` → `db.saveProblem({ isReserve: false })` → `enrollToFourRoundReview()`。
- **透明展示**：卡片顶部展示当前阶梯、`相似度 XX%`、来源徽章（历年真题 / 同步练习 / 教辅精选 / 曾经做过的练习题 / AI 现场改编）、命中标签；可折叠展开**「查看指纹与相似度细账」**（原题与本题的去壳骨架、坑点命中并排对比 + 四维得分明细）。
- **空阶诚实兜底**：某阶已无未做过的匹配题时，诚实提示「本阶后台题库暂缺 / 已刷完」，并提供**「跳至下一个有题的阶梯」**与**「由 AI 按本阶难度现场改编 1 题」**两个按钮，**绝不拿无关题硬凑**。
- 实现：`src/core/ladder.js`（纯函数分桶与状态机）、`src/views/library/similar-card.js` → `openLadderPracticeModal()`。
- **与三阶讲义并存**：`openSimilarPracticeModal()`（一次 3 题 · 三阶 · 可勾选打印）保持不变，供「全部同类题库」标签页使用。

### 9.2.3 四维加权相似度与后台静默题库
- **双池检索**：`findSimilarPastPapers()` 同时检索 ① `pastPapers` 表（内置 16 题 + 用户录入）；② 后台静默题库的 687 条理科指纹储备题（`assets/bank/full_md_books.json` → `bookPackages[].questionMeta`，物理 485 + 数学 202），并**排除原题本身**。
- **四维加权**（`src/core/similarity.js`，输出 0–100% 的 `matchPct` 与命中明细）：

  | 维度 | 权重 | 判定依据 |
  |---|---|---|
  | 主/配角模型重合度 | 35% | `leadModel` + `supportModels` |
  | 坑点与屡错命中度 | 35% | `pitfalls` + `triggerSignals`（命中顽固坑点时直接拉满） |
  | 核心方法与知识点 | 20% | `tools` + `knowledgePoints` |
  | 难度契合度 | 10% | `difficulty` 差值（查询难度未知时给中性分 0.5） |

- **来源类型**：`SOURCE_TYPES = ['历年真题', '同步练习', '教辅精选', '曾经做过的练习题']`。后台储备题平时在前台完全隐藏，仅在点类似题按钮或后台题库管理入口可见。
- **只读铁律**：储备题**永不写入 `problems` / `reviews` / `cards` 任何表**，因此 `isReserve` 隔离链路无需改动即天然成立。实现见 `src/core/reserve-bank.js`。
- **理科深度指纹 Prompt**：`src/core/workbook.js` → `buildStemFingerprintPrompt()`，严格对齐 687 条现有指纹结构（`leadModel` / `supportModels` / `subPattern` / `tools` / `pitfalls` / `triggerSignals` / `crossCuts` / `difficulty` 1–5 / `skeleton` **强制去壳化**——剥除人名与生活场景外壳），并补齐现有数据缺失的 `examOrigin`（真题 / 模考出处）与 `knowledgePoints`（知识点）。理科指纹全部字段纳入 `MAX_FINGERPRINT_CHARS = 300` 字校验（`calcFingerprintChars()` / `validateStemFingerprint()`）。

### 9.3 「认知自测本」（跨题要点遮挡记忆）
- 每拆解完一道题，JSON 自动提炼 3–6 条高价值问答存入 `reviewCards[]`，按 **`原理类` / `方法类` / `思想动机类`** 归类并关联来源题目。
- 界面支持按分类筛选、顶部 **`一键遮住全部答案 / 显示全部答案`** 开关、点击单条卡片局部翻开自测、标记「已熟记」，并支持全选/勾选导出为**考前速记自测 PDF**。
- **储备题隔离**：后台储备题及其衍生卡片（`isReserve: true`，或归属题目为储备题）不出现在自测本与导出清单中。

### 9.4 「我的知识库」（本地个人 RAG 对接）
- 支持拖拽或批量导入本地 **`.md` / `.txt` / `.pdf`** 个人笔记，或直接新建文本粘贴常用二级结论与方法口诀；每篇笔记可打上物理板块标签（如 `板块模型`、`磁场动态圆`、`弹性碰撞`）并按段落切分存入 `IndexedDB`。
- **拆题自动对接机制**：当知识库为空时静默跳过不影响使用；当知识库有内容时，拆题先判定题目所属模块，自动召回匹配的 2–4 条个人笔记注入后台 Prompt，指示模型优先采用用户熟悉的方法与口诀讲解，并在对应解题步骤旁挂出轻量化**「引用笔记」胶囊**，点击原地弹窗查看原笔记片段。

### 9.5 「重置与撤销」（作答错因重置 + 打卡撤销，覆盖全学科）
误操作零成本：作答与错因可整题重置，误刷的「当天快刷 / 4 轮复习 / 当天认知卡」可撤销。

1. **重置作答与错因**（`src/core/answer-reset.js` → `resetAnswerAndMistakes(problemId)`）
   - 入口：错题详情页「重置作答与错因」按钮（`data-testid="reset-answer-mistakes"`），**必须经过 `openModal` 二次确认**；无内容可清时按钮禁用。
   - **只写 `progress` 一张表**，字段白名单（实测字段名，勿臆造）：
     | 引擎 | 清空字段 |
     |---|---|
     | 通用 | `mistakes[]`（错因归类，元素 `{qid, errorType, subFault?, label, manual?}`） |
     | 计算大题 `engines/calc` | `solvedAudit[]`、`solvedModules[]`、`decision{mine,prescription}` |
     | 选择 / 填空 `engines/choice` | `selected[]`、`revealed`、`decision{mine,prescription}` |
     | 数学 `engines/math` | `decisionLog{mine,prescription}` |
   - **严格保留**（结构性保证，非运行时判断）：题干 / 解析 / 结构指纹 / 书目出处在 `problems.data`，配图在 `images`，复习队列在 `reviews`，认知卡在 `cards` —— 本模块一律不碰；`zoomLevel` 等视图偏好与未知字段也原样保留。
   - 重置后详情页立即重渲染（路由器级 `refreshCurrentView()`），**屡错雷达同步更新**（`weakness-stats.js` 每次现读库，无缓存）。
   - 引擎内既有的「从头审题」（calc `onResetAll`）与「重新自测」（choice `resetBtn`）同步补上清空意图标记与 `answerResetAt` 领域时间戳，避免清空后被云端旧值补回。
   - 「审题训练 / 引导式分页选择题」的全部环节进度（`solvedAudit[]` / `solvedModules[]` / `mistakes[]`）同属重置范围，详见 §11.7。

2. **打卡前单步快照**（`src/core/review-snapshot.js`，纯函数、零依赖）
   - 每次打卡**前**在记录自身写一份 `lastReviewSnapshot`，**只保留最近 1 次**：`round` / `nextDue` / `totalRounds` / `r2Failed` / `skippedRounds` / 当天快刷状态（题目 `todayChecked`+`todayCheckedAt`、语文考点 `day0Done`）+ `historyLen` 与最后一条 `lastHistory`；**不复制整条 `history`，避免 JSON 膨胀**；另记 `absent[]`（打卡前不存在的字段），撤销时移除而非写成 `null`。
   - 写入点（4 个打卡函数，全部学科）：`review.js` 的 `markTodayChecked` / `passRound` / `resetRound`；`classical.js` 的 `passPoint` / `failPoint`。

3. **即时撤销（5 秒 Toast）**（`src/components/snackbar.js`）
   - 每次打卡后页面底部弹出 5 秒悬浮条「已完成本次打卡 · [撤销]」（`data-testid="snackbar"` / `snackbar-action`），390px 窄屏适配；与顶部 `toast` 分工：snackbar 必带可执行动作，且不会被误触点掉。
   - 覆盖：4 轮复习页（过关 / 卡壳重置）、文言文闪卡（答对 / 答错）、认知自测卡与数学锚点卡的「完成当天回顾打卡」。
   - 撤销当天快刷 → 条目立即退回「当天待快刷」，并回滚因此触发的 4 轮入队（`day0Done=false`、`round=0`、`nextDue` 还原），同时重算篇目 `passages.todayDrilled`。
   - 撤销 4 轮复习 → `round` 与 `nextDue` **精准恢复**（含「毕业 `nextDue=null`」回退到未毕业）。

4. **事后撤销入口**（`src/core/review-undo.js` → `undoLastCheckin('problem'|'classical', id)`）
   - 错题详情页复习状态区、复习列表卡片（题目与文言文考点）均提供「撤销上次打卡」，**仅当存在 `lastReviewSnapshot` 时显示**；撤销成功后立即清空快照，**同一份快照只能撤销一次**，杜绝无限回滚。

5. **双端同步防回弹（红线）**
   - 问题根源：`mergeOneRecord` 的铁律是「较新者做基底 + 较旧者的**非空字段补齐**」，因此 `[]` / `''` / `null` 会被判为「空」而回弹；且 `progress` 历史记录**完全没有 `updatedAt`**，`recTime` 两端恒为 0 → 永远本地做基底 + 云端补齐 → 回弹必然发生；`cloud-sync.js` 的 push 是「先 pull-merge 再 push」，自动同步防抖仅 1.5s，**回弹在几秒内就会发生**。
   - 方案：记录新增 `clearedFields: { 字段名: 清空时间戳 }`（只增不减，合并时取两端较大值并随同步传播）。补齐前判断：若基底（较新）记录上该字段的清空时间 **不早于** 较旧记录时间戳，则跳过补齐。
   - 同时：重置 / 撤销一律显式写 `updatedAt = now`；三个引擎的 `persist()` 也补盖 `updatedAt`（顺带修掉「两台设备同时作答无法判新旧」的老问题）。
   - **未触碰的铁律**：按 ID 并集、只增不减、墓碑是唯一删除源、`bookPackages` 储备题库与已入库图片路径一律不变。
   - 已知边界：若另一台设备在本地撤销**之后**又产生了更新的记录，仍以更新者为准（不吞用户新内容）。

6. **测试**：`tests/answer-reset.test.mjs`（9）、`tests/review-undo.test.mjs`（16）、`tests/merge-antirebound.test.mjs`（18），全仓库 19 套测试共 **432 项断言全绿**。

---

## 10. 稳定性防错、A4 双版本打印与离线 HTML 导出

### 10.1 结构化防错与 LaTeX 防御解析
1. **先硬验算、后出题**：JSON Schema 最顶层首位强制包含隐藏字段 `internalVerification`（记录已知量、逐过程方程、临界判据检验、量纲核对、以及若附带参考答案图时的一致性核准）。前端默认不向学生剧透，仅右上角「查看验算稿」调试入口可核查。
2. **LaTeX 双重防错**：Prompt 强约束 JSON 内所有 LaTeX 命令双反斜杠转义（如 `\\frac`、`\\theta`）；前端必须实现 `safeParsePhysicsJSON(rawText)`，自动剥离 markdown 代码块围栏、容错修复单反斜杠控制字符冲突，失败时提供「一键重试」与「查看原始输出」。

### 10.2 A4 打印与双版本 PDF 导出（`@media print`）
点击题库或认知自测本的导出按钮，弹出轻量配置窗，触发 `@media print` 高清 A4 打印预览（另存为 PDF）：
- **空白重做版（Blank Practice Sheet）**：**零剧透硬规则**（严禁输出知识点、错因、提示或答案）；仅输出卷头、题号、KaTeX 重排题面与高清原图（`max-height: 75mm`）；支持选择作答留白尺寸（默认小题 `30mm`、大题 `95mm`）及勾选叠加 `5mm` 浅灰点阵草稿底纹。
- **含解答复盘版（Annotated Review Sheet）**：输出完整题面、历史错因标签、模型结论、解题推演与 AI 视角，带开关 `[✓] 同步打印公式逐项中文批注`。
- **认知自测清单版**：按分类输出「问题列 + 答案列（可选仅打印问题留白自测）」。
- **A4 防截断 CSS 铁律**：`@page { size: A4 portrait; margin: 15mm 14mm; }`；隐藏一切导航按钮（`.no-print`）；对配图容器、小题卡片、方程批注块、临界检验卡强制 `break-inside: avoid; page-break-inside: avoid;`，题头强制 `break-after: avoid;`；开启 `print-color-adjust: exact;` 保真底纹与边框色。

### 10.3 一键导出离线单文件 HTML
每道题的学习页顶部提供「导出离线 HTML」按钮，将当前题目的 JSON、Base64 原图与纯净交互引擎打包下载为单个自包含 `.html` 文件，无需 API Key、无需联网即可在手机或 GitHub Pages 永久交互复习。
---

## 11. 待办交接备忘

### 11.1 后台题库数据债（2026-12-09 核对实测）
以下为 `assets/bank/full_md_books.json` 中 687 条理科指纹储备题（物理 485 + 数学 202）的**实测数据现状**，后续批次处理时无需重新全库盲扫：

1. ~~**约 600 道物理题待绑定本地 MinerU 原图**~~ —— **已解决（2026-12-09）**。
   - 脚本：`scripts/bind_mineru_images.py`（纯本地，零大模型调用）。数据源为 `mineru_raw/{phy_book1,phy_book2,phy_book3}/images/` 共 3197 张原图，配合 `output/full_books/03_物理_高中物理经典名题精解精析/index.json` 的权威「题 id → 图名 + bbox + printed_page」映射，并与 `pages[].bodyText` 引用交叉校验。
   - 结果：**600 张全部命中、零缺失**，覆盖 381 / 485 题；Pillow 压缩为 webp（最大宽 800px，quality 82）后存入 `assets/bank/images/`，体积 3.94 MB → 2.47 MB（仅 2 张超 800px 被缩放）。
   - **2026-12-09 扩展至全三科**：`MINERU_BOOKS` 加入 `math_daoshu` / `cn_part1` / `cn_part2`，`MINERU_INDEX` 改为按学科映射（物理 + 数学各一份 `index.json`）。
     - 数学：5 张图全部归属 `130:2`（题 id `MATH-math_sxyl_daoshu-P130-T1-Q02-183`），走与物理相同的 `questionMeta[key].images` 链路。
     - 语文：`questionMeta` 为 **0 条**、且 9 张图里 6 张所在页 `questions` 为空数组 —— **无题号可挂**。改为「仅压缩入库 + 把 `pages[].bodyText` 的失效引用改写为已入库 webp 路径」，9 处全部改写。
     - 三科合计 **614 张**（600 + 5 + 9），体积 4.23 MB → 2.67 MB，磁盘 614 个文件，**全库 `missingImages` 归零**。
   - 字段契约：回写 `questionMeta[key].images = [{ src, w, h, printedPage?, bbox? }]`，`src` 为站点相对路径 `assets/bank/images/<sha256>.webp`。
   - 前端：`reserve-bank.js` 新增 `normalizeReserveImages()`，并按「题干图 / 解析图 / 未引用图」分组（题干优先，一张图只归一处，**解析图进折叠面板不剧透**）；`similar-card.js` 新增 `renderQuestionImages()` 渲染 `<img>`。`missingImages` 改为**仅统计正文引用了但未被 `images` 覆盖的图**，实测已归零。
   - 重新执行：`python scripts/bind_mineru_images.py --dry-run`（只对账）/ `--backup`（回写前备份）/ `--keep-existing`（增量）。
   - 剩余 104 题**本就无图**（纯文字题），非数据缺失。
   - `vectorSvg` 678/687 为 `null` 仍未变（那是矢量图字段，与位图原图无关）。
2. **物理 485 条中 476 条 `skeleton` 退化为页码注释**（如 `"<!--第136页-->"`），仅 9 条有真去壳骨架；数学 202 条全部有效。
   - 现状处理：`isDegenerateSkeleton()` 识别后清空骨架并打 `skeletonMissing: true`；指纹细账里诚实标注「骨架待补」，**其余三维打分照常进行**（不拿标题或题干硬凑骨架）。
   - 建议后续用 `buildStemFingerprintPrompt()` 重新生成这 476 条的骨架。
3. **`knowledgePoints` 与 `examOrigin` 字段 687 条全部缺失**。现状处理：规范化时补为安全空值，**不伪造内容**；`buildStemFingerprintPrompt()` 已要求新生成的指纹补齐这两个字段。
4. **`difficulty` 只有 2 / 3 / 4 三档**（5 / 542 / 140 条），**没有 1 和 5**。现状处理：五阶分桶改为「难度单调 + 分位等分」，保证五阶都不空。若后续补齐 1 与 5 档，可改回严格映射。
5. **`subPattern` 实为章节名**（如「第五章 万有引力定律」），非解题子模式。`buildStemFingerprintPrompt()` 已明确禁止再填章节名。

### 11.2 代码侧已知缺陷（本次未改）
1. **`inferPhysicsModelKey()` 关键词误判**：按词表顺序做包含匹配，「斜面滑块」会先命中「板块相对滑动」的关键词「滑块」而被误判。`weakness-stats.js` 已改为优先取 `meta.modules[0]`，但 `bank.js` 的「物理错题按模型聚合诊断」仍直接调用该函数，存在同样误判。
2. **`--clay` CSS 变量未定义**：`assets/css/library.css` 与 `engine-calc.css` 多处使用 `var(--clay)`，但 `tokens.css` 中无该定义，颜色会回退为继承值。属既有缺陷，本次未改动。
3. **Supabase `siyan_push` 未做条件写入**：并发保护仅靠「提交前复查版本号」，存在极小时间窗；彻底解决需服务端加 `WHERE sync_version = expected` 乐观锁。
4. **`inferPhysicsModelKey()` 误判未修**（见上第 1 条）：本次未纳入范围。
5. **语文书无 `questionMeta`，图片只能按页挂**：9 张图已压缩入库且 `bodyText` 引用已改写，但储备题检索链路（`reserve-bank.js`）不读语文书，故这些图**当前无前台消费方**。若后续要做语文同类题检索，需先给语文书补 `questionMeta`（含指纹），再重跑脚本即可自动挂到题号。

### 11.3 五阶闯关「全阶暂缺」事故与修复（2026-12-09）
线上现象：数学导数错题《含指数与三角函数的切线方程及切线放缩不等式证明》进入五阶动态闯关，
一阶～五阶**全部显示「暂缺」**，而 `full_md_books.json` 里明明有 485 道物理 + 202 道数学储备题。
排查出**三个独立缺陷**（物理同样受影响，非数学独有）：

1. **自动载入缺失（主因之一）**——`reserve-bank.js: loadReservePool()` 只读 IndexedDB 的 `bookPackages`，
   没有任何静态兜底；而 `md-books.js: ensurePilotMdBooks()`（唯一会灌书的函数）**只在用户打开
   「精读 → 拍照排雷」页时**才被 `seedDemoClassicalBook()` 触发。全新设备 / 清过库 / 只用错题本的
   用户永远读不到 687 道储备题。
   - 修复：新增 `fetchStaticBookPackages()` + `RESERVE_STATIC_URLS`，库内无带指纹的书（或只覆盖到
     单一书目）时**只读**拉取 `assets/bank/full_md_books.json` 补齐。**绝不回写 `bookPackages`**，
     用户未导入就是未导入；`fetchStatic: false` 可显式关闭（测试用）。
2. **五阶分桶形状不匹配（直接原因）**——`findSimilarPastPapers()` 返回 `{ paper, matchPct, … }`，
   而 `ladder.js: bucketByLadder()` 过去写死 `list.filter(e => e && e.item)`，把 202 条命中**全部丢弃**，
   于是五阶恒为空。修复：新增 `entryItem()` / `entryId()` 兼容 `{item}` 与 `{paper}` 两种形状，
   `bucketByLadder` / `remainingCount` / `totalCount` / `pickNext` 全部改用它们；
   `findSimilarPastPapers()` 的返回值同时补上 `item` 别名。
3. **无指纹错题被打成低分**——`extractTerms()` 按空格/标点切词，中文题干整句无空格时会退化成
   1 个超长词元，与候选章节名（`导数-切线与公切线`）永远匹配不上，只剩难度维 5 分。
   - 修复：新增**降级召回维度**（`FALLBACK_WEIGHT = 60`，**不计入 `DIM_WEIGHTS`**，四维口径与既有断言不变）：
     `extractKeywords()` 取中文二元字组 + ASCII 词，`scoreFallbackDim()` 按「专题 60% + 题干关键词 40%」计分；
     查询侧**无指纹或空壳指纹**（`isDegradedQuery()`）时才叠加，`dims.fallback` 随之出现。
     **专题完全无交集时乘 `TOPIC_MISMATCH_DECAY = 0.15` 显式降权**，坚持同科同专题、绝不跨科硬凑。

学科映射：经核对 `full_md_books.json` 的 `book.subject` 与 `fingerprint.subject` 本来就是
`physics` / `math` / `chinese`，与前台一致，**不是本次事故原因**；但为防中英文写法再次错配，
`schema.js` 新增 `normalizeSubjectKey()` 别名表（`数学` / `math_daoshu` / `cn_part1` … → 标准键），
`inferSubject()`、`reserve-bank.getReservePool()`、`findSimilarPastPapers()` 全部接入。

实测：数学导数错题召回 **202** 条、五阶题量 **41 / 41 / 41 / 41 / 38**；物理错题五阶同样全非空；
检索耗时约 32 ms。新增 `tests/reserve-recall.test.mjs`（19 项断言），全仓库 **20 套 / 451 项断言全绿**。

### 11.4 老设备旧缓存遮盖新图 / MinerU 表格被转义（2026-12-09 修复）

**问题一：老设备 IndexedDB 旧缓存遮盖新绑定的原图**
现象：`full_md_books.json` 的 `missingImages` 已归零，但曾打开过旧版页面的浏览器，其
`bookPackages` 里存的是**绑图之前**的旧书目；`loadReservePool()` 只要在库里读到带指纹的书
就整本采用、跳过静态包，题卡永远显示「原题含 N 张 MinerU 原图，尚未绑定到本地」。
- 修复（`src/core/reserve-bank.js`）：**始终**只读拉取 `assets/bank/full_md_books.json`，
  新增 `applyStaticOverlay()` + `STATIC_OVERLAY_FIELDS`，按「书目 id + 题号」把静态包最新的
  `images` / `stemImages` / `analysisImages` / `orphanImages` / `missingImages` 以及改写后的
  `stem` / `analysis` / `hasStem` / `printedPage` 覆盖到内存候选池；库内没有的书照常补进内存。
- **红线**：静态包只进内存，**绝不 `db.put('bookPackages', …)`**；覆盖的是字段副本，不共享数组引用。
  老设备无需手动清缓存。`fetchStatic: false` 仍可显式关闭。
- 实测：抹掉全部 `questionMeta[key].images` 造出旧书写入 IndexedDB 后，覆盖后 485 题
  `missingImages` 全为 0、物理图片数与静态包完全一致、库内记录仍无 `images`（零写回）。

**问题二：MinerU 题干/解析里的 `<table>` 被转义成源码**
现象：物理 `[184] 弹簧与振动` 等 6 道物理题 + 语文 4 页的正文中含 `<table><tr><td>…</td></tr></table>`，
`renderRichText()` 的管线是「遮罩公式 → 全文 `escapeHTML()`」，表格标签被转义后原样印在题卡上。
- 修复：新增 `src/core/safe-html.js`（字符串级白名单沙箱，不依赖 DOM，可在 Node 单测）：
  - `ALLOWED_TABLE_TAGS`：`table` / `thead` / `tbody` / `tfoot` / `tr` / `th` / `td` / `caption`；
  - `ALLOWED_TABLE_ATTRS`：仅 `rowspan` / `colspan` / `align`，且取值需为 1–1000 的整数或
    `left|center|right`，非法值丢弃；**任何 `on*`、`style`、`href`、`src` 一律剥离**；
  - `<script>` / `<style>` / `<iframe>` / `<svg>` 等危险容器连内容整块删除，`<img>` / `<a>` 等只删标签；
  - 文本节点「先解码安全实体（`M&#x27;` → `M'`）再重新转义」，因此 `&lt;script&gt;` 不会变成活动标签；
  - 白名单标签以外的 `<` 一律按文本转义 —— 正文里的 `v<t`、`a>b` 不等式写法**不丢字**。
- 管线顺序（`tex.js: renderRichText()`）：遮罩公式 → **遮罩表格块（净化后进 slots）** → 全文转义
  → 加粗 / 换行 → **多轮回填 slots**（表格 slot 内部还嵌着公式 slot，`String.replace` 不会重扫替换结果，
  必须循环回填，否则单元格里的 `$x$` / `$T/4$` 会漏成占位符）。
- 样式（`assets/css/library.css`）：新增 `.rt-table-wrap` 细边框 + 内边距 + `overflow-x:auto` 横向滚动，
  640px 以下收紧字号与内边距，390px 手机端不撑破卡片。
- 实测：`[184] 弹簧与振动` 的表格已渲染为真实 `<table>`；恶意用例 `onload` / `onclick` /
  `<img onerror>` / `<script>` 全部剥离。

**测试**：新增 `tests/reserve-image-overlay.test.mjs`(9) 与 `tests/rich-text-table.test.mjs`(21)。
全仓库 **22 套 / 481 项断言全绿**（上一批为 20 套 / 451 项）。`assets/bank/*` 与 614 张图片零改动。

### 11.5 「重置与撤销」四问题实测失效修复（2026-12-09）

用户实测反馈：4 轮复习打卡后撤销无效、当天快刷毕业进 4 轮后撤不回、错题重置后选项与错因仍不可重新点选、
怀疑双端同步把撤销/重置顶回。逐条复现后定位到**四个独立缺陷**（第三批功能本身链路在，但被几处细节卡死）：

1. **快照缺少入队状态字段（问题 1 / 2 的根因）**——`review-snapshot.js` 的 `COMMON_FIELDS` 只有
   `round/totalRounds/nextDue/r2Failed/skippedRounds`，没有 `inReview` / `reviewStatus` / `isReserve` / `startAt`。
   撤销时 `review-undo.js` 又无条件用 `applyReviewStatus()` 重算状态 → 刚撤销就又被推导成「复习中」，
   当天快刷毕业后撤销也无法退回待刷队列。
   - 修复：快照纳入四个状态字段；`buildUndoRecord()` 改为「快照有明确值就以快照为准，
     没有才删除并重算」；撤销后写 `reviewUpdatedAt` 并广播 `review:changed`。
2. **`recTime` 拿 `nextDue` 当时间戳兜底（问题 4 的根因）**——云端缺 `updatedAt` 的旧记录
   因 `nextDue` 是未来日期被判成「较新」，本地刚撤销的记录整体被顶回。
   - 修复：`recTime()` 只认 `updatedAt / createdAt / startAt`；新增领域时间戳
     `reviewUpdatedAt` / `answerResetAt`，`mergeOneRecord()` 对「复习状态域」和「作答/错因域」
     **整组按领域时间戳较新者胜出**（不补齐、不取 `Math.max(round)`、不取较长 history），
     两端都没有显式领域时间戳的历史记录继续走既有铁律。
   - 踩坑：领域字段跳过最初写成无条件，导致历史记录也不再补齐、破坏兼容；改为只在显式时间戳存在时锁定。
3. **重置后 UI 仍处于锁定态（问题 3 的根因）**——`progress` 清空了，但 choice 引擎的
   `locked-wrap.is-locked` 由 `revealed` 单向控制，且精析页不监听重置事件。
   - 修复：`resetAnswerAndMistakes()` 广播 `progress:reset`；`learn.js` 订阅后重挂引擎；
     choice 引擎读 `answerResetAt` 判定 `forceUnlock`，解除遮罩并恢复选项/错因可点选。
4. **视图重绘不彻底**——复习列表页与精读页订阅 `review:changed` 后重新 `loadAll()` / `draw()`，
   闪卡舞台内只刷新统计不打断当前队列；详情页撤销后调用 `refreshCurrentView()`。

**测试**：新增 `tests/undo-reset-e2e.test.mjs`（4 个端到端场景：快刷毕业撤销、4 轮撤销、
重置后再作答、与缺时间戳云端合并）。全仓库 **23 套 / 485 项断言全绿**。
`assets/bank/*` 与 614 张图片零改动；按 ID 并集、只增不减、墓碑唯一删除源三条红线未动。

### 11.6 精析页同步挂载「重置作答与错因」（2026-12-09）

此前「重置作答与错因」按钮只在「查看留档」（`views/library/detail.js`）里有，用户直接打开
「精析」（`views/learn.js`）时找不到入口。本次把同一个按钮挂到精析顶部操作栏：

- `views/learn.js` 在 `mountEngine()` 中读完 `progress` 后，用 `hasResettableContent()` 判定按钮禁用态，
  注入三科共用的 `.learn-head-tools`（`createSplitLayout()` 的顶部栏），通过
  `openModal()` 做轻量二次确认，确认后调用**同一个** `resetAnswerAndMistakes(id)`。
- 按钮状态随每次 `mountEngine()` 重算：`progress:reset` 广播已被精析页订阅 → 重挂引擎 →
  重置后按钮自动变灰，choice 引擎读 `answerResetAt` 解除 `locked-wrap` 遮罩，
  选项与错因立即可重新点选，无需跳回留档页。
- 样式（`assets/css/engine-calc.css`）：`.learn-reset-btn` 不折行；≤390px 时独占一行并居中，
  不挤压「A4 打印 / 导出离线 HTML / 查看验算稿」等工具按钮。
- 测试：新增 `tests/learn-reset-button.test.mjs`（6 项：挂载点、复用函数、二次确认、广播订阅、
  窄屏样式、真实链路）。全仓库 **24 套 / 491 项断言全绿**。静态题库与 614 张图片零改动。

### 11.7 审题训练 / 引导式分页选择题全量重置（2026-12-09）

精析页里的多环节引导训练（画简图 / 查物体 / 标几何 / 看接触 / 分模型）过去只在顶部栏有整题重置入口，
卡片内缺少就地重做入口，且「从头审题」原地清空只写了 `clearedFields`、未盖领域时间戳，
云端旧进度可能在下次合并时把 ✓ 勾与已解锁简图层顶回来。本次单独补齐：

- **真实字段核查结论**：引导环节进度全部落在 `progress` 一张表，无独立 store——
  `solvedAudit[]`（各小题完成态 + 标签页 ✓ 标记 + 「我的简图」图层解锁来源）、
  `solvedModules[]`（分模型子过程完成态）、`mistakes[]`（引导选择题错因）、
  `selected[]` / `revealed` / `decision` / `decisionLog`。这些字段已全部在
  `answer-reset.js` 的 `RESETTABLE_FIELDS` 与 `merge.js` 的 `ANSWER_STATE_FIELDS`（`answerResetAt` 领域保护）里。
  `activeTabIdx` / `qCursorByStep` / `solvedSet` / `sketchBoard.unlocked` / `modelingPanel.solvedMod` 均为内存态，
  引擎重挂即归零，无需落库。
- **统一确认入口**：`views/learn.js` 抽出 `requestResetWithConfirm()`，同时供顶部栏
  `data-testid="learn-reset-answer-mistakes"` 与审题训练卡片头部的
  `data-testid="audit-redo-training"`「重做训练」按钮使用；确认文案明确列出清空范围与保留项。
  确认后仍走同一个 `resetAnswerAndMistakes(id)` → 广播 `progress:reset` → 整页重挂引擎 →
  自动回到第 1 个引导环节第 1 小题，所有 A/B/C/D 选项解除锁定、可重新点选。
- **原地「从头审题」防回弹**：`engines/calc/index.js` 的 `onResetAll` 在清空
  `solvedAudit` / `mistakes` / `solvedModules` 时补 `stampAnswerReset(saved, now)`，
  与 `clearedFields` 双保险；`engines/calc/audit.js` 抽出 `resetAllLocal()` 统一清内存态
  （完成标记 / 反馈 / 逐问游标 / 简图 / 分模型）并回到第 1 问。
- **严格保留**：原题干与语义切分、原题配图、结构指纹、解析本体、书目出处与 4 轮复习队列进度不变
  （重置模块只写 `progress` 白名单字段）。
- **样式**：`assets/css/engine-calc.css` 新增 `.audit-redo-btn`（轻量描边文字按钮），
  ≤390px 缩小内边距与字号，不与「收起训练」互相挤压。
- **测试**：新增 `tests/audit-guided-reset.test.mjs`（8 项：字段白名单 / 领域保护 / 纯函数归零 / 盖章 /
  合并防回弹 / 确认入口透传 / 卡片按钮链路 / 390px 样式）。全仓库 **25 套 / 499 项断言全绿**。

### 11.8 文言文 4 轮复习改为单轮盲考（2026-12-09）

文言文闪卡舞台 `views/read/shared.js: createFlashcardStage()` 同时服务 Day 0 与后续 4 轮，
过去答错一律 `queue.push()` 插回队尾二刷并挂「当天二刷」标签。本次按阶段拆开：

- **4 轮阶段**（`day0Done=true` 且非自由抽背，来自 `views/library/review.js` 盲考入口 /
  `views/read/passage.js` 的 `drillMode='due'`）：答错**只写排期标记、不插回队尾**，
  本条即结束；按钮文案改为「答错了 · 已记录，下次排期见」，完成语改为
  「单轮盲考已完成，答错的已按排期进入后续复习」，不渲染「当天二刷」标签。
- **Day 0 当天快刷**（`day0Done=false`）与自由抽背（`practiceOnly=true`）：二刷队列、
  「当天二刷 / 本轮二刷」标签与 testid、答错 toast **完全保留**。
- **排期分流保留**：`core/classical.js` 的 `failPoint()` 仍写 `r2Failed`（第 3 天答错走 7→15 天），
  `passPoint()` 仍按 `r2Failed` 判定直跳第 15 天；文言文与理科卡片上的
  「第3天曾错 · 走 7→15 天」排期标签不变。这是跨天排期，不是当场二刷。
- **理科隔离**：`core/review.js` 的 `passRound()` / `resetRound()` 的 `r2Failed` 逻辑、
  物理数学的 4 轮与二刷流程、`core/review-*.js`、`merge.js`、静态题库与 614 张图片均未触碰。
- **测试**：新增 `tests/classical-fourround-no-secondpass.test.mjs`（11 项：4 轮单轮判定 / 不回队尾 /
  无二刷标签 / 排期文案 / Day0 二刷保留 / 抽背保留 / r2Failed 标签与理科逻辑不变）。
  全仓库 **26 套 / 510 项断言全绿**，已有断言零删除零削弱。

### 11.9 「审题训练 → 分模型」末尾按钮死胡同修复（2026-12-09）

`engines/calc/audit.js` 的导航栏在「分模型」页签下过去恒显示「下一个子模型 →」，
到达最后一个子模型后 `nextSub()` 返回 `false`，点击无任何反馈。本次改为按末尾状态动态切换：

- **终点判断**：`engines/calc/modeling.js` 新增 `isLastSub()`（当前是否为末个子模型）与
  `isCurrentSubDone()`（答对建模切入题，或直接展开过程结论均视为完成）。
  「直接展开过程结论」现在也会把该子模型写入 `solvedModules` 并落盘，
  因此末个子模型标签与 `分模型` 页签都能正确打上 `✓`（原来只展开结论不打勾）。
- **文案切换**：非末尾子模型保持「下一个子模型 →」；末个子模型答完 / 展示完结论后
  切换为「进入解题演推 →」，与原文案同为 6 个汉字 + 箭头，390px 下由
  `.audit-next-btn { white-space: nowrap }` 保证不换行。
- **点击直达**：`jumpToDerivation()` 优先用引擎注入的 `onJumpToDerivation` 回调；
  无回调时按 DOM 查找 `section.block-card` 中标题含「解题演推 / 解题推演 / 推导」的区块，
  找不到则兜底跳到审题训练紧邻的下一个区块。目标若为折叠态自动展开并同步折叠按钮文案，
  已完成的审题训练面板顺手收起，最后执行
  `scrollIntoView({ behavior: 'smooth', block: 'start' })`。
- **未触碰**：`core/merge.js`、静态题库与 614 张图片、物理数学其余 4 轮与二刷逻辑、
  所有已有测试断言。
- **测试**：新增 `tests/audit-model-next-button.test.mjs`（8 项：非末尾文案与切换 / 末尾文案与
  `✓` / 结论展开路径 / 跳转回调 / 折叠展开与平滑滚动 / 无标题兜底 / 390px 样式）。
  全仓库 **27 套 / 518 项断言全绿**，0 失败。

### 11.10 「全部复习计划」卡片直接撤销（2026-12-09）

过去撤销入口只在存在 `lastReviewSnapshot` 时出现，历史已入队 / 已打卡但无快照的条目
（如 `0/4 轮` 的文言文「权知」「微」）无法撤回。本次为每张计划卡片常驻撤销按钮：

- **按钮**：`views/library/review.js` 在卡片右下角、主复习按钮左侧新增轻量次级按钮，
  并排容器 `.rv-actions`；`round === 0` 显示「撤回当天刷」，`round >= 1` 显示「撤销打卡」。
  点击先弹二次确认，明确提示将撤回的目标状态。390px 下两按钮 `nowrap` 紧凑并排。
- **核心回退**：`core/review-undo.js` 新增 `rollbackReviewCard()`：
  - 有快照 → 完全沿用既有 `undoLastCheckin()` 快照回滚，历史行为不变；
  - 无快照且 `round === 0` → `buildEnrollmentRollbackRecord()`：`day0Done=false`、
    `inReview=false`、`reviewStatus='not_enrolled'`，清空 `startAt` / `nextDue` /
    `r2Failed` / `skippedRounds`；文言文考点同步重算所属篇目 `todayDrilled`，
    立即从「全部复习计划」撤出并回到「当天快刷 / 当天二刷」待刷列表；
  - 无快照且 `round >= 1` → `buildStepBackRecord()`：`round - 1`、移除最后一条 `history`、
    清理 `r2Failed` / `skippedRounds`、`nextDue` 设为今天，立即回到「今日待复习」。
  - 两条路径均写 `reviewUpdatedAt` 与 `clearedFields`，复用 `merge.js` 既有领域防回弹机制，
    广播 `review:changed` 刷新待复习计数、学科筛选数字与卡片列表。
- **未触碰**：`core/merge.js`、静态题库与 614 张图片、Day 0 二刷与 4 轮单轮盲考规则、
  所有已有测试断言（原有 `.filter((pt) => pt.day0Done)` 断言字符串保持不变）。
- **测试**：新增 `tests/review-card-rollback.test.mjs`（7 项：文言文 0/4 无快照回退 /
  1/4 步退 / 快照优先 / 两类合并防回弹 / 按钮文案与 390px 样式）。
  全仓库 **28 套 / 525 项断言全绿**，0 失败。

### 11.11 「进入解题演推 →」跳转落空修复
- **真实布局**：`shared/split-layout.js` 把审题训练与「解题推演」作为同一右栏 `.learn-right`
  内上下相邻的 `section.card.block-card`；桌面端只有左栏 `.learn-left` 是
  `sticky + overflow-y:auto` 独立滚动容器，右栏随文档滚动；页面无顶部模式切换 Tab。
  审题训练是 `.is-collapsed` 折叠面板，解题推演标题在 `engines/calc/derivation.js`。
- **修复**：`engines/shared/scroll-to-block.js` 新增通用跳转助手：先展开目标及祖先的
  `is-collapsed` / `hidden` / `<details>` / `display:none`，再寻找真正承担纵向滚动的祖先容器，
  以 `targetRect.top - containerRect.top + container.scrollTop - 8` 计算相对偏移执行
  `scrollTo({behavior:'smooth'})`；无内部容器时走文档滚动并预留 sticky 顶栏高度；
  最后给落点加 `.jump-flash` 边框闪烁提示，避免「点了没反应」的错觉。
- **接线**：`engines/calc/index.js` 把真实的 `derivationSection` 通过 `onJumpToDerivation`
  注入审题训练，DOM 文本查找仅作为无回调时的兜底；`views/learn.js` 与 calc 引擎的模块
  版本号已提升，避免旧脚本缓存导致新按钮无响应。
- **未触碰**：`core/merge.js`、静态题库与 614 张图片、已有测试断言零删改。
- **测试**：新增 `tests/audit-derivation-jump.test.mjs`（5 项：注入回调的容器相对偏移滚动 /
  无回调 DOM 兜底与折叠展开 / 文档滚动顶栏偏移 / 落点高亮 / 生产接线与文案保持）。
  全仓库 **29 套 / 530 项断言全绿**，0 失败。
