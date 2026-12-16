# 思彦自学 · 多 AI 协同工作后台（AI Context Hub）

> **致所有接入本项目的 AI Agent（Cursor / Claude / Gemini / Windsurf 等）：**
> 本文件是项目的**唯一事实来源（Single Source of Truth）**，已与项目既有工程规范 `APP_SPEC.md` 完成对齐。在修改任何代码前，你**必须**先完整阅读本文件、`V1_MVP_TASKS.md` 与 `APP_SPEC.md`。每次完成子任务后，**必须**更新本文档底部的「全局进度看板」与「AI 交接日志」。

---

## 1. AI 接手标准协议与工程红线（Onboarding & Red Lines）

1. **先读后写，严禁重复造轮子**：本项目已有成熟底座（Vanilla ES Modules + KaTeX + PDF.js + IndexedDB/localStorage），必须优先复用现有模块（`weakness-stats.js`、`similarity.js`、`reserve-bank.js`、`merge.js`、`review-enroll.js`），严禁推倒重写。
2. **测试与资产保护红线**：
   * **全仓库既有 29 套测试 / 530 项断言必须保持 100% 全绿**，禁止删改或削弱原有断言；
   * 严禁直接修改 `assets/bank/full_md_books.json` 原文件及 614 张 MinerU `.webp` 原图路径（一切标签校准与星级补齐必须通过只读外置覆盖层 `bank_taxonomy_overlay.json` 内存叠加）；
   * 严禁破坏 `src/core/merge.js` 原有的按 ID 并集、墓碑（Tombstone）、`clearedFields` 及领域时间戳（`reviewUpdatedAt` / `answerResetAt`）防回弹语义；
   * **严禁粗暴删除**现有的 `engines/calc` 和 `engines/choice` 精析引擎，而是将「四格决策卡 + 逐行遮罩接力」作为默认清爽首屏，将既有深度五步交互收纳为按需点击的「进入深度审题交互」入口；
   * 所有界面必须兼容 **390px 移动端窄屏**，零横向溢出。
3. **严守 V1 边界**：禁止擅自将 V2 迭代池功能提前塞进 V1。

---

## 2. 产品顶层架构与设计铁律（Iron Laws）

### 2.1 极简空间架构（1 全局录入 + 3 核心空间）
* **全局顶栏**：`今日训练台` | `模型错题库` | `语文精读室` + 右侧常驻 `+ 极速录入`（保留「设置」抽屉）。
* **使用主体**：高中生本人日常独立操作，单题录入与诊断必须控制在 10 秒以内。

### 2.2 七条不可违背的底层逻辑
1. **按病灶路由，不按星级路由**：客观星级 `★1～★5` 重定义为**结构拼装复杂度**（★1 单点直给 / ★2 标准单模 / ★3 单模伪装或单接口 / ★4 多过程耦合 / ★5 无模型或极端压轴），仅作参考展示；真正决定流转的是**强制病灶枚举**（全站禁用“粗心/马虎”）。
2. **统一病灶总账（基于 `weakness-stats.js` 扩展）**：前台分视图清爽展示（活性错题、A 病概念闪卡、动作特训），后台统一归口统计。同一 `leadModel` / `supportModels` / 技能在闪卡、主角题、配角接口下累计失误 $\ge 3$ 次（设置中可调 2/3），自动触发「二次暴露预警」。
3. **盲牌挑刀 vs 明牌用刀（严防上帝视角）**：
   * **盲牌练挑刀（60 秒检索）**：强制隐藏书名、页码、章节、模型标签、四格卡与步骤，走「跨章节全裸混排」或「同专题异法混排（25%～35% 目标 + 65%～75% 干扰）」；
   * **明牌练用刀（单点动作纸）**：明牌标注局部操作（如找圆心、受力分析），连打 6 题并支持打印 **A4 2×3 零提示画图纸**。
4. **题库资产复用与 14 天冷却原则**：
   * 局部动作特训或 60 秒盲测只记录 `drilledActions`，**绝不**写入 `fullDone`（整题已做），保留好题参与后续整题/变式验收的资格；
   * 整题验收抽题遵循三级优先：① 100% 纯新题 $\rightarrow$ ② 距上次局部练习 $\ge 14$ 天（已过冷却期）的题 $\rightarrow$ ③ 冷却期内禁止推送。
5. **四格决策卡与遮罩铁律**：
   * 活性错题必存完整原题与原图，核心是**「错误决策链 vs 正确触发路径」双栏回写**，并自动汇总 `triggerSignals` 生成《个人高频触发词总表》；
   * 建档与查库时不遮，进入「今日训练台」考自己时强制全遮，卡壳仅允许逐行遮罩接力放开 1 行线索。
6. **后台双轨状态机与动态清出**：
   * 记忆轨（A 病闪卡、文言字词）：沿用 **`1 / 3 / 7 / 15 天`** 4 轮过关；
   * 检索轨（B 病活性错题）：采用 **`1 / 7 / 30 天`** 3 轮动态清出（Day 1 60 秒裸题盲测 $\rightarrow$ Day 7 独立整题/变式验收 $\rightarrow$ Day 30 跨单元抽查过关后自动移出活性主库；临考可一键压缩 30 天为 15 天）；
   * 变式题做错默认挂为原题「踩坑附例」，防止错题库无限裂变。
7. **语文双层硬隔离**：
   * V1 只做「阅读层」（文言文左文右骨双向点亮 + 现代文停顿句收集本/还原法），预留写作联动接口；「应试交付层」默认折叠锁定。

---

## 3. 封闭标准词典（可热插拔配置）

> **当前状态**：采用 **V1 初稿词典**，独立存放于 `src/core/taxonomy-dictionary.js`。后续用户收集完更完整的模型/工具清单后，**只需替换该配置文件及外置映射表即可全局生效**，业务代码严禁硬编码具体标签名。

* **物理 V1 初稿**：8 大表面伪装专题 $\times$ 26 个标准主角模型（`leadModel`）+ 15 个标准配角接口/动作（`supportModels`，含斜面/平抛/竖直圆/弹簧/传送带/磁场找圆心/关联速度/图像斜率面积截距等）。
* **数学 V1 初稿**：8 大表面伪装专题 $\times$ 36 个核心破题工具（`leadModel`）+ 12 个跨专题配角接口/C 病动作（`supportModels`）。
* **语文 V1 初稿**：阅读层 9 大语言反常枚举；文言文 6 大论证母模（预埋字段）；交付层 A～J 十类错因（默认折叠）。

---

## 3.5 六类高频缺陷防错硬规则（AI 打标与后处理统一红线）

> 本规则已同步固化进 `scripts/upgrade-bank-tags.mjs` 的 `buildBatchTaggingPrompt`（Prompt 注入）与 `checkTextBannedWords`（代码硬拦截），以及 `scripts/audit-bank-tags.mjs` 的 `validateNeonPatch`（质检闭环）。任何 AI 打标、审校、修订都必须遵守，违反即被程序拦截。

### A. 【压轴优先】
多问解答题的 `topicDomain` 与 `leadModel` 必须由第(2)/(3)问的压轴考点决定，**严禁被第(1)问「求切线/求切点」的送分点带偏**。例：第(1)问求切线、第(2)问证恒成立求参数 → 主角归「导数恒成立与能成立」而非「导数切线与公切线」。

### B. 【配角宁缺毋滥】
`supportModels` 只挂题目**实际用到**的辅助方法：严禁无图硬挂「图像斜率/图像面积」，严禁无极值边界硬挂「临界条件」；配角必须与 `leadModel` 主角不同名（同名由后处理自动剔除）。

### C. 【物理情景辨析】
- 「恰好不相撞/追及」归 `无模型题` 而非 `碰撞`；
- 水平面/扶梯归 `无模型题` 而非 `斜面滑块`；
- 一维直线加速/静止悬浮归 `静电场与电势` 而非 `带电粒子在电场偏转`；
- 双极值点消参归 `导数极值点偏移` 而非 `导数同构与指对放缩`。

### D. 【骨架自洽与高中大白话】
`skeleton` 必须写出核心变形/受力动作（**禁止仅复述题干**）；引入任何新字母/辅助函数（如 `h(x)`、`H(t)`）前**必须先写明定义**；全文严禁出现「上确界/下确界/洛必达/泰勒/超可加/角动量/麦克斯韦速率分布」及积分符号「∫」。

### E. 【自动清洗与拦截器】（后处理脚本强制）
1. 自动正则剔除所有字符串字段中混入的 Markdown 表格符（`\|[\s\|-]*\|`）与多余换行；
2. 自动从 `supportModels` 中剔除与 `leadModel` 相同的重复项；
3. 正则扫描超纲黑话与已知错字（`上确界|下确界|尾和|超可加|洛必达|泰勒|角动量|麦克斯韦速率|∫|端点心去|小车轮位移|número`），命中即拦截报错；
4. 触发关键词误触复核告警：`leadModel === "碰撞"` 但题干含「不相撞/追及」且不含「碰后/反弹/粘连」；或 `leadModel === "导数切线与公切线"` 且 `difficulty >= 4` 但含第「(2)」问。

---

## 4. 核心数据模型与既有代码对接约定（Schema Contract）

*(严格对齐 `APP_SPEC.md` 既有字段，避免字段分裂)*

```json
// 1. 现有储备题与外置覆盖层字段（assets/bank/bank_taxonomy_overlay.json，10 项白名单）
// 通过 src/core/reserve-bank.js -> applyTaxonomyOverlay() 只读叠加进内存，不改原库
"overlayEntry": {
  "topicDomain": "力学对象与连接体",     // 表面伪装大专题（用于抓异法干扰题）
  "leadModel": "传送带",                 // 封闭词典标准主角模型
  "supportModels": ["传送带", "相对运动"], // 封闭词典标准配角接口
  "tools": ["相对运动", "动能定理"],
  "knowledgePoints": ["滑动摩擦力突变"],
  "pitfalls": ["共速瞬间摩擦力方向突变易漏判"], // 参与 similarity.js 35 分坑点/信号权重（必须大白话写清本题特有陷阱，禁生造学术缩写词）
  "triggerSignals": ["物体轻放于匀速传送带"],  // 参与 similarity.js 35 分坑点/信号权重（必须大白话写清破题第一刀的具体动作）
  "difficulty": 3,                       // 按结构拼装复杂度校准后的 1-5 星
  "skeleton": "去壳后的核心物理骨架...",    // 修复物理 476 条退化页码骨架（必须大白话写清具体物理过程或代数变形动作，禁「尾和上界估值」类堆砌）
  "examOrigin": "2024 福建优质大联考 19"   // 高考/模拟题出处字符串
}

// 2. 题库双状态复用池（替代旧版单态 siyan_ladder_cleared_v1，merge.js 按纯并集合并）
"bankUsagePool": {
  "bank_id_123": {
    "fullDone": false,                   // true = 整题做过/已印专项卷（类似题默认过滤）
    "drilledActions": ["磁场找圆心"],     // 仅练过局部动作，不阻止作为整题变式被抽出
    "lastDrilledAt": 1733788800000,      // 用于 14 天冷却期判定
    "lastUsedAt": 1733788800000
  }
}

// 3. 活性错题 · 四格决策卡扩展字段（复用 problems 与 reviews 原生字段）
"mistakeCardExt": {
  "cardStatus": "inbox | active | mastered",
  "pathology": "B_retrieval | A_knowledge | C_execution | P1_model | P2_process | P3_tool | P4_calc",
  "leadModel": "子弹打木块",
  "supportModels": ["传送带接口"],        // 自动在对应模型下生成一行轻量索引
  "wrongChain": "看到子弹打木块 -> 0.5秒惯性列动量守恒",
  "rightChain": "木块匀速受传送带外力 -> 禁列动量守恒，改用相对运动",
  "triggerSignals": ["木块固定在匀速传送带上"], // 自动汇总至《个人高频触发词总表》
  "relaySteps": ["步骤1...", "步骤2..."], // 逐行遮罩接力用
  "pitfallExamples": [],                 // 踩坑附例（做错的变式挂这里，不另建主卡）
  "reviewTrack": "retrieval_1_7_30"      // 或 memory_1_3_7_15，继续写原生 nextDue/round 字段
}
```

### 类似题 4 档路由规则（复用 `src/core/similarity.js` 35/35/20/10 权重）
* **同频同类**：硬门槛 `leadModel` 必中 + 综合 `matchPct` $\ge 75\%$；
* **略高换皮变式**：硬门槛 `leadModel` 必中 + `difficulty` $\ge$ 原题 + `matchPct` 在 $55\% \sim 74\%$；
* **局部动作纸（明牌用刀）**：硬门槛命中目标 `supportModels` + `difficulty` $\le$ 原题（忽略 `leadModel` 与总分）；
* **盲牌异法混排干扰题**：硬门槛同 `topicDomain` + **`leadModel` 必须不同**（总分必然 $\le 55\%$）。

---

## 5. 全局任务进度看板（Live Status Board）

> 状态标记：`[ ] 待开始` | `[~] 进行中` | `[x] 已完成`

| 任务编号 | 任务名称 | 状态 | 负责 AI | 备注 / 阻塞点 |
| :--- | :--- | :---: | :--- | :--- |
| **Task 1A** | 封闭标准词典与空映射占位（不接线） | `[x]` | WorkBuddy（2026-12-10） | 仅新建 `src/core/taxonomy-dictionary.js` 与 `assets/bank/bank_taxonomy_overlay.json`；29 套测试全绿 |
| **Task 1** | 顶层 3 空间导航、可插拔词典、统一总账与极速录入分流 | `[x]` | Antigravity（2026-12-13） | 56px 三空间悬浮顶栏 + 390px 底部导航、`bank_taxonomy_overlay.json` 内存叠加、统一病灶总账、`bankUsagePool` 并集同步与三向极速录入；新增 12 项单测 |
| **Task 2** | 「模型错题库」——四格决策卡、主配角索引与触发词总表 | `[x]` | Antigravity（2026-12-13） | 左树右清单、主配角分层索引（配角不占水位）、2×2 四格双链卡 + 逐行遮罩接力 + 高频触发词总表 A4 打印；保留深度审题入口；新增 7 项单测 |
| **Task 3** | 「今日训练台」——盲牌裸题检索 & 明牌 A4 2×3 动作纸 | `[x]` | Antigravity（2026-12-13） | 60 秒全裸去标签盲测、同专题 25%~35% 异法混排、明牌单点动作 6 题连打与 A4 2×3 单页无提示画图纸（仅写 `drilledActions`）；新增 6 项单测 |
| **Task 4** | 平铺「类似题与组卷」、踩坑附例与 A4 专项卷 | `[x]` | Antigravity（2026-12-13） | 废除旧弹窗，详情页落地平铺 Tab 2 细横线清单、同频/变式严格靶向、14 天冷却三级优先、换一批锁定已勾项、踩坑附例防裂变与 A4 专项卷（卷尾分页解析/去标签裸卷/打印后标 `fullDone`）；新增 7 项单测 |
| **Task 5** | 后台双轨状态机（1/3/7/15 & 1/7/30）、动态清出与 C 病统计 | `[x]` | Antigravity（2026-12-13） | 记忆轨 1/3/7/15（A 病闪卡流转）+ 检索轨 1/7/30（考前冲刺压缩 1/7/15）+ 连续 2 次独立全对动态清出池 + 防积压 8~10 题上限 + C 病错误率看板与 10 分钟纯计算打卡 + 撤销联动回滚；新增 12 项单测 |
| **Task 6** | 「语文精读室」V1——读写硬隔离与阅读层双底座 | `[x]` | WorkBuddy（2026-12-10） | 阅读层双底座 + 交付层折叠；30 套测试全绿，未触碰理科三红线 |
| **Task 6B** | 「语文精读室」UI 精修（《六国论》高定书卷风） | `[x]` | Antigravity（2026-12-13） | 100% 保留 `chinese-study.js` 不动，仅重构 `study-room.js` 与 `chinese-study.css`：单行专属顶栏、全篇总纲三模式切换、逐段 54%/46% 并排卡片、句间 10px 迷你胶囊、2px 朱砂短下划线与吸底悬浮栏+居中盲测浮层；新增 5 项单测 |
| **V1.5 第一棒** | 视觉地基、新首页与中文化减法 | `[x]` | WorkBuddy（2026-12-13） | 新增 `src/styles/tokens.css` 统一设计变量并全局引入；64px 宣纸毛玻璃顶栏 + 四项导航；首页双中枢 + 2×2 四学科卡片；全站纯中文案、精读室顶栏与训练台减法；37 套测试全绿 |
| **V1.5 第二棒** | 核心业务与交互深度重构（4 大核心模块） | `[x]` | Antigravity（2026-12-13） | 统一智能录入工作台、两级模型树 + 经典母题三步解剖 + 吸顶返回 + 复盘统计页、语文精读室结构为主 + 白区抽屉 + 现代文 58%/42% 全文精读 + 旧入口收编、今日训练台 4 独立标签 + 单点勾选悬浮打印栏；**38 套测试全绿（612 项断言）** |
| **V1.5 第三棒** | 全站链路体检 + 业务逻辑漏洞深度排查 | `[x]` | Antigravity（2026-12-13） | 修复文言文极速录入崩溃、独立概念卡被 `excludeReserveDerived` 误吞、`isPointDue` 漏拦撤出/已掌握考点、手动改状态↔复习队列脱节、无快照回滚残留、白区勾选持久化、拆层自注平移、已入队快刷误跳轮、现代文划句清表单、7 天复盘无法完成、`merge.js` + `db.exportAll/importAll` V1.5 字段补全、单点打印 0/>6 题跨页及 390px 盲测卡/底栏遮挡；**39 套测试全绿（630 项断言）** |
| **V1.6 终版定稿** | 五色编辑视觉 + 唯一智能录入台 + 双轨相对间隔/降档状态机 + 对称 4 栏训练台 + 同结构照骨精读室 | `[x]` | Antigravity（2026-12-14） | 唯一 `src/styles/tokens.css` 五色系统、顶栏高对比角标与去重、认知自测本去套娃且角标与学科之和 100% 对齐、双来源+三引擎+A/B/C+★1~★5 智能录入台、1/3/7/15 与 1/7/30 相对间隔 + 第 3 轮错题降档回第 2 轮 + 考前 15 天加速 + 动作特训 4 子栏、四格决策卡与逐行遮罩接力、文言同结构 6+1 照骨对比 + 三色联动点亮 + 抽骨透视流程图；**40 套测试全绿（643 项断言）** |
| **V1.6.1 语文精准改造** | 文言文「抽骨透视 / 联动点亮」1:1 排版还原 + 现代文彻底取消 7 天复习机制 | `[x]` | Antigravity（2026-12-14） | 抽骨透视左淡化透视（段号+淡灰+浅松绿核心句+句首角色标+句尾胶囊）+ 右树状分叉/汇聚 SVG 流程图（68%）与暖米底母模拆解卡（32%）且动态兼容任意篇目；联动点亮总纲白卡 + 逐段 52%/48% 齐平 + 零红线三色高亮胶囊 + 右侧三栏结构卡悬停/点击双向聚焦；现代文彻底脱离 7 天复习队列与角标统计且静默兼容旧数据；**41 套测试全绿** |
| **V1.6.2 验收 4 项精准修复** | 语文统一三项操作栏 + 三栏独立导航 + 文言标题去题组清洗 + 母题解剖 KaTeX 与防串题修复 | `[x]` | Antigravity（2026-12-14） | 现代文/文言文统一「拍照录入 \| 文档录入 \| AI 筛选」+ 顶栏篇名右侧轻量下拉切换箭头；语文顶栏拆为「文言文精读 \| 结构对比阅读 \| 现代文精读」三栏并清理底部交付层折叠条；运行时标题清洗去掉「题组/模考/合集」精简至 ≤14 字；经典母题解剖全 4 视图 KaTeX 渲染、清洗 `> 出处：` Markdown 引用符、严格按 `problemId` 绑定防串题并补充空态引导与「AI 拆解本题」；**41 套测试全绿** |
| **V1.6.3 失误统计清理 + 原始答案挂载 + 五步拆解法** | 删打卡控件 + 全理数直附原书完整解析 + 经典母题与压轴题升级标准五步拆解法（零标签假填充 + 全页 KaTeX） | `[x]` | Antigravity（2026-12-14） | 复盘/失误统计页彻底删除「草稿纸规范」复选框与「+ 10 分钟纯计算打卡」及相关冗余 KPI，保留干净 C 类分类计次与近 14 天趋势；所有理数错题详情页与经典母题剖析页直附默认折叠防剧透「原书完整解析 / 原始答案」（剥离 `<!--第X页-->` 与 `> `、全 KaTeX 与原图灯箱、支持录入台/编辑态贴字贴图及老题库题离线回查）；经典母题与 ★4~★5 压轴题统一升级标准五步拆解法（破题切入口 / 核心推演链 / 核心知识点 / 万能解题模板 / 易错点与坑位），彻底禁用标签词兜底假数据，支持「AI 一键五步深析」「免 API 五步助手」与逐项编辑；**42 套测试全绿** |
| **V1.6.4 原版动图与模型骨架还原 + 主动开启五步深析** | 找回原版 Canvas/SVG 物理动图与三轴模型骨架 + 取消 ★4~★5 强制拆解改为顶部主动开关「开启五步深析」 | `[x]` | Antigravity（2026-12-14） | 从仓库历史与原生资产完整找回 `src/visual/`（`visual-router.js` + `player.js` + 15 套 Canvas 动图模板）与 `src/engines/calc/`（`modeling.js` 三轴拆解模型骨架 + `sketch.js` 分层简图骨架），适配 V1.6 宣纸暖米 + 深松绿五色系统并接入五步深析工作台（无动图数学题/非动画题自动优雅隐藏动图区仅保留骨架）；取消 ★4~★5 压轴题强制展开逻辑，错题详情页默认清爽展示四格决策卡 + 逐行遮罩 + 默认折叠原书解析，顶部新增主动开关「开启五步深析 / 已开启五步深析」（随时可收起）；**42 套测试全绿** |
| **V1.7 五项顶栏 + 单科隔离 + 原题与答案库 + 614原图全链路修通** | 5 项主导航/5 宫格 + 首页方案二对称直达 + 单科零混排 + 全新原题与答案库 + 614 张原图全链路与去伪造占位句 | `[x]` | Antigravity（2026-12-14） | 顶栏升级 5 项胶囊（首页/今日训练/模型错题库/认知自测本/复盘统计）+ 手机 5 宫格吸底栏；模型错题库彻底移除二级套娃选项卡与重复认知自测本按钮，改双视图「错题攻克（按模型）\| 原题与答案库」，修复右侧溢出并统一单科统计口径；首页重构为方案二对称布局直达单科专属路由，全面取消物数混排；新增 `source-bank.js` 整合书本题与个人自录题（支持「仅存入原题与答案库」不占水位、一键加错题本、补图/改答案本地无损覆盖层、勾选出 A4 练习纸）；新增 `image-resolver.js` 全链路修通 614 张原图（含 `[144] 传送带`）在原题库/详情页/裸题快辨/A4 打印四处显示，并彻底清除伪造占位小问；**43 套测试全绿** |
| **V1.8 语文收口 + 手机版同步** | 现代文 7 天复习全链路扫净 + 精读页唯一「录入篇目」入口 + ≤640/390px 三端同步 | `[x]` | WorkBuddy（2026-12-14） | 现代文批注/录入台/调度引擎/训练台/顶栏角标/首页脉搏/复盘统计彻底脱离 7 天复习，旧 `pauseNotes` 静默忽略且不丢批注与【平话还原】；文言文与现代文精读页顶栏各仅 1 个「录入篇目」按钮，点击锁定对应学科并唤起含拍照/传图/贴文字与文档库双来源的智能录入台，当前篇目 AI 初筛仅作内容分析；390px 顶栏省略号、44px 热区、录入台双胶囊并排、盲读整卡遮盖触屏联动与五宫格吸底避让全部同步；**43 套 / 678 项测试断言全绿** |
| **V1.8.1 模型错题库列表瘦身 + 标题精准定位 + 重复题去重** | 「书名 · 页码 · 题号」标题格式化 + 列表标签精简零剧透 + problemId 去重 | `[x]` | WorkBuddy（2026-12-14） | `mistake-card.js` 新增 `formatMistakeTitle` / `shortBookName` / `isBookSource` 等纯函数：书本题 → `《简称》 P页码 · 第X题`（缺页码优雅降级为 `《简称》 · 第X题`，严禁 `Pundefined`），自录题 → `出处 · 第X题` 或 `自录 · MM月DD日 · 题干前12字`，普通列表卡与置顶经典母题卡统一应用；列表卡标签精简为仅 2~3 枚（模型胶囊 + 精简星级「★N/★N 压轴」 + 「★ 经典母题」或「第7天待测」），彻底移除「检索触发失败」病灶标签、「错路/第一刀」长胶囊与孤立触发词小胶囊（深度诊断收拢至详情页四格解析）；`buildModelIndex` 增加按 problemId 去重，列表条数、左侧模型树计数与「攻克中水位」100% 一致；CSS 标题/母题单行截断保护不挤压右侧按钮；**43 套测试全绿（新增 5 项单测）** |
| **V1.8.2 四格决策卡默认展开 + 移除通用性自检复选框** | 详情页四格默认全开快速复盘 + 盲测改按钮触发三态联动 + 红绿卡瘦身 + 底部留白避让 | `[x]` | WorkBuddy（2026-12-14） | `detail.js` 引入 `blindSession` 会话标志：进入详情页四格（含 03 红绿核心对比）默认全部直接展开；顶部总控三态联动——默认展开态显示「进入盲测」（点击 4 格全遮 + 逐行接力复位）、盲测未全开显示「全部揭晓（已开 X/4）」、盲测全开显示「退出盲测」恢复常规浏览；盲测会话内单格「重新遮盖」随时可用（含全开态盖回）；彻底移除「03 红绿核心对比」底部「通用性自检」复选框及 `fg-gen-check` 死样式，保留绿框标题「✓ 正确触发路径（通用念头）」轻量提醒，旧数据 `generalizable` 字段经 `normalizeMistakeCard` 静默兼容读取不丢失；`.lib-page` 底部留白升级为 `calc(96px + env(safe-area-inset-bottom))` 避让五宫格吸底导航；**43 套 / 684 项测试全绿（新增 1 项单测 + 6 条断言）** |
| **V1.9.1 四科「从已有文档选取」统一三步选取** | 书目严格按学科过滤 + 起止页码双输入 + 按页列出具体题目 + 390px 排版保护 | `[x]` | WorkBuddy（2026-12-14） | 新增 `src/core/doc-picker.js`（`classifyBookSubject` 学科归类、`getBooksForSubjectTab` 严格过滤、`resolvePageRange` 单页/多页/越界、`listEntriesInRange`/`listScienceQuestionsInRange`/`listChineseEntriesInRange` 按页精确反查题目，**修正旧储备池数学题按全局题号碰撞导致的页码错位**）；智能录入台 `quick-capture-modal.js` 删除旧关键词搜索 `createScienceBankPicker` 与语文专用 `createDocLibraryPicker`，统一为四科共用 `createDocPicker`（选书 → 起止页码 → 选具体哪一题）；四科双来源标签统一「从已有文档选取」，物理/数学/文言文/现代文均列出「页码 + 题号 + 题干前 25 字预览 + 原图/原答小标记」，点选载入完整题干/原图/原答并携带书名/页码/题号元数据（`formatMistakeTitle` 完美衔接）；语文保留「提取该页码范围全文并载入」整篇精读按钮；`layout.css` 新增双数字输入框（`inputmode="numeric"`）/范围提示/题目列表样式，390px 下 ≥44px 热区零溢出；新增 `tests/doc-picker.test.mjs` 20 项单测；**44 套测试全绿（测试内 assert 调用 2247 处，基线 2189）** |
| **V1.9.2 四科文档选取区双缺陷修复（页码同行 + 选书即列题）** | 起止页码同行不溢出 + 选定书目自动套用首段有效区间并立即列题 | `[x]` | WorkBuddy（2026-12-14） | **① 页码溢出**：根因是 `.qc-workbench-modal .input { width: 100% }`（0,2,0）压过 `.qc-page-input`（0,1,0），起始页被撑满整行把结束页挤出卡片右侧；`layout.css` 改用 `.qc-workbench-modal .qc-doc-range-row .qc-page-input`（0,3,0）锁定 `width:64px / max-width:72px / min-width:0 / flex:0 1 68px / padding:6px 4px / text-align:center / box-sizing:border-box`，并补 `@media (max-width:380px)` 收缩到 54px（360px 下实测 endRight 210 < pickerRight 345 < modalRight 360，同行零溢出）。**② 选书后无列表**：`doc-picker.js` 新增 `resolveDefaultPageRange(book,{targetEntries:8,maxPages:10})` —— 起点取该书**首条可选项页码**（数学书印页码从 4 起，不会落到空页），终点先取起点+4 页，条目不足 8 条则按页后扩；`quick-capture-modal.js` 新增 `applyDefaultRange()`，`renderList()` 在页码框为空时自动填入默认区间并渲染，换书时清空上一本页码残留再重套，`loadFullRange()` 同样兜底，范围提示升级为「全书第 X–Y 页 · 已默认列出第 A–B 页」。四科实测默认区间：物理 1–9（8 题）、数学 4–8（8 题）、文言/现代文 1–5（9 条：选段 + P3 第1题 + P4 第2~5题）。新增 `tests/doc-picker.test.mjs` [4][5] 两组共 8 项（28 项 / 58→86 处 assert）；**44 套测试全绿（测试内 assert 调用 2287 处）**；缓存号 `layout.css?v=22`、`quick-capture-modal.js?v=25`（cards.js v4）；红线：`full_md_books.json` SHA256 未变、614 原图与 `merge.js` 零改动 |
| **V2.0 Batch 1（底层排毒 + 权威词典统一 + Day 0/1 调度边界修复）** | 彻底清除四科本地伪智能/静默降级造假 + 唯一封闭词典 V2.0 + Day 0/1 调度边界与单卡墓碑删除 | `[x]` | Antigravity（2026-12-14） | **① 全仓排毒**：清除文言文全部本地造假脚本（虚词充实词、37 词硬表凑 5 条、段序写死结构标签、通用正则涂色、位置标题、取模骨架、硬连假结构网图、截首尾句骨像、默认 M2），无精读数据时呈现清爽空态并引导 AI/免 API 精读；删除现代文 `suggestModernHighlightsLocal` 与「本地快速初筛」按钮，AI 无 Key/失败时直开「免 API 助手」；清除物理/数学假第一刀、内置示例假卡、写死 checklist、万能假陷阱、假工具箱（代价中/5行止损）、拿结论充白送条件/标题充事件点、12 类关键词猜模型（统一封闭词典无归类标「待归类」）及占位白板假标签；通用预设动图加明确角标「通用原理示意（参数非本题）」。**② V2.0 唯一词典**（`taxonomy-dictionary.js`）：物理补齐 25+1 按角色分组（6 核心主角 / 4 高频接口大卡 / 3 独立小题 / 4 小卡接口 / 8 实验与专题 / 1 无模型题含 3 子家族）及 P1~P4 中文卡点；数学独立五格归因（知识/运算10故障/审题/书写/检索）彻底解耦 P1~P4，全仓含 `mistake-remedy.js` 接入「粗心/马虎/大意/没看清」禁词拦截；语文补齐现代文 9 反常（搭详拟重句余逻量叙）+ 9 母题 + 情感色谱，纠偏为现代文阅读十类错因 A~J，文言统一三大体裁（`biography / argument / narrative`）。**③ Day 0/1 边界与单卡删除**：Day 0 A 类概念卡与文言考点仅进当天快刷、第 1 轮严格 +1 天且绝不进当天 4 轮；Day 0 B 类错题仅建档、第 1 轮严格 +1 天；`review-backfill.js` 启动自动幂等纠偏旧 Day 0 记录；认知自测本与 4 轮卡片新增单卡「删除」按钮（写墓碑防回弹）。新增 `tests/v20-batch1-detox.test.mjs`（11 项），**45 套测试 100% 全绿**（暂未 push，待三批全部完成后按指令推送） |
| **V2.0 Batch 2（语文内核重铸）** | 文言文三体裁反套路 AI 精读 + 动态语义有向图 + 弹性层卡；现代文 R1~R9 + 孙绍振三步还原 + 好反常三判据 + 9 母题情感色谱 + 阅读十类错因 A~J | `[x]` | Antigravity（2026-12-14） | **① 文言文重构**：收编合并 `classical.js:buildClassicalPrompt` 与 `chinese-study.js:buildClassicalCapturePrompt` 为唯一三体裁反套路 Prompt（强制 `biography/argument/narrative`、内置 9 项空洞套话黑名单、明文禁抽人名/地名/年号/官职单字并要求语境义、严格输出 `genre/summary/flowChain/layers/argumentGraph/points`）；淘汰写死的 3 张分叉/汇聚 SVG（`buildTreeForkSvg` 等），在 `chinese-study.js` 实现基于 `argumentGraph` 的 Kahn 拓扑动态有向图 SVG（`buildDirectedArgumentGraphSvg`，带箭头与真实语义关系标签「因果/转折/递进/对比/并列/映衬/伏笔」及节点点击定位段落），无图时展示清爽空态；右侧每层卡片按 `aiLayer` 弹性渲染，`hooks`/`pitfalls` 为空/null 直接隐藏不留空壳占位，完全兼容旧文言存档。**② 现代文重构**：`modernEssays.annotations` 升级为 V2.0 结构化细读卡（`R1~R9` + 孙绍振三步 `plainRewrite → lossContrast → naming` + 好反常三判据 `threeCriteriaCheck` 满 ≥2 项标 `★ 高价值妙句 / 命题偏好` + 兼容旧 `comment`）；重写 `buildModernPreScreenPrompt` 注入 R1~R9、9 大母题、情感色谱（明文禁答「热爱自然」）、三步法、三判据、命题偏好三检及 7 项套话黑名单，新增 `parseModernScreenJson`（兼容 V2.0 对象与旧版数组）；精读室顶部落地「母题判定 + 情感色谱预警条」与「盲读先划句 → 对照 AI 覆盖率条」，底部接入「现代文阅读十类错因 A~J」记录与全库统计；录入台 `quick-capture-modal.js` 同步落盘 `argumentGraph`/`layers`/`theme`/`emotionSpectrum` 并清除旧「本地初筛」文案。新增 `tests/v20-batch2-chinese-core.test.mjs`（9 项），同步 1 处已淘汰 `buildTreeForkSvg` 静态断言，**46 套测试 100% 全绿** |
| **V2.0 Batch 3（物理与数学双引擎分家重铸 & 全量上线）** | 物理 4 工程字段 + 数学 5 工程字段彻底分家 + 原生四格卡 + 按学科真实归因统计 + 缓存刷新与推送 | `[x]` | Antigravity（2026-12-14） | **① 物理专属引擎**：独立 `buildPhysicsDiagPrompt` / `buildPhysicsFiveStepPrompt` / `prompts.js` 物理规则，绑定 25+1 封闭词典区分主配角与无模型题 3 子家族，强制输出 `freeConditions[]`（白送默认条件）、`interfaceCoupling`（主配角衔接传递量/时间对齐）、`processSegments[]`（事件点切分+所求倒推+一段一定律）与 `faultCode`（P1~P4），严禁第一刀填「牛顿定律/能量守恒/受力分析」等章节泛词（`isVaguePhysicsFirstBlade` + 清理 `workbook.js` 泛词示例）。**② 数学专属引擎**：独立 `buildMathDiagPrompt` / `buildMathFiveStepPrompt` / `prompts.js` 数学规则，彻底剔除物理 P1~P4 与主角模型外壳，落实五格归因表（知识/10类运算故障/审题12+6最贵限定词/书写5类/检索2类，禁「粗心」）与 5 工程字段（`conditionTrace[]` 含未用条件即锚点、`triggerEntry` 活工具箱三列、`decisionGap` 前向换刀决策链明文禁「注意到」、`verifyAction` 10秒固定验算动作），同步写通 `mathBook` 并 100% 兼容旧错题。**③ 详情页原生四格分家与复盘统计**：`detail.js` 落地物理专属四格与数学原生四格（含编辑态分家与校验）；`weakness-stats.js` 新增 `buildSubjectAttributionStats` 并接入 `model-bank.js`「复盘统计」按学科三签切分（物理 P1~P4 + 25+1 / 数学五格 + 10类运算故障本月第 N 次 + 10秒验算小卡纸 / 现代文 A~J + R1~R9 覆盖盲区）。新增 `tests/v20-batch3-science-split.test.mjs`（7 项），刷新静态缓存版本，**47 套测试 / 2738 处断言 100% 全绿，V2.0 三批全量上线推送** |
| **V2.0.1 逐行遮罩接力滚动不跳顶** | 遮罩行 / 「再放开一行线索 →」点击只做局部 DOM 更新 + 全量重绘滚动守护 | `[x]` | WorkBuddy（2026-12-14） | **根因**：`detail.js` 的接力揭晓调用 `renderFourGrid()` → `clear(fourGridHost)` 把承载四格卡 + 接力区 + 踩坑附例的宿主整块清空，文档高度瞬时塌陷，浏览器把 `scrollTop` 夹到 0，用户每点开一行都要重新下滑（Chrome 实测：清空瞬间 scrollY 900 → 0）。**① 局部 DOM 更新**：新增 `updateRelayUI()`，只改 `已揭晓 X/Y 行`、`li[data-step-idx]` 的 `is-open/is-masked` 类与正文/遮罩节点（`replaceWith`）、`[data-testid="fg-relay-actions"]` 按钮组，**不重建 `fourGridHost`**；接力行与三个按钮统一走 `applyRelayAction()`，补齐 `e.preventDefault()` + `e.stopPropagation()`；遮罩行点击改为按实时 `relay.isStepVisible(idx)` 判定（局部更新不重建节点，闭包会过期）。**② 全量重绘兜底**：新建 `src/core/scroll-guard.js`（`captureScrollState` / `restoreScrollState` / `preserveScroll`），快照 `window.scrollY` 与 `.app-main`/`main`/`.modal` 等外层容器 `scrollTop`，重绘后 `behavior: 'instant'` 无动画精准回位，并在 `requestAnimationFrame` 再兜一次；`renderFourGrid` 包裹 `preserveScroll(renderFourGridInner)`，**全仓 src 已无 `scrollTo(0, 0)`**。**③ 训练台同步**：`train/index.js` 两处 `drawInteractive` 同样包裹滚动守护，线索按钮补 `preventDefault/stopPropagation`。**验证**：新增 `tests/relay-scroll-guard.test.mjs`（14 项：快照/回位/无副作用/异常守护/连续三次局部更新零滚动调用/揭晓计数联动/组件接线静态回归），Chrome headless 实测「无守护 900→0、有守护 900→900、连续三次 900 不动、`behavior:'instant'` 支持」；`node --test tests/*.test.mjs` **48 套 / 0 失败**；缓存 `detail.js?v=22`、`train/index.js?v=23`；红线：`full_md_books.json`、614 原图、`merge.js` 零改动 |
| **V2.0.2 智能录入台全链路修复与 4 科 × 3 入口 E2E 实测** | 语文文档切片去串题去 Markdown 噪音 + 文言文状态 A 零白屏 + 全站容错 JSON 解析 + 多模态双图/超时/粘贴修复 + 12 链路实测 | `[x]` | Antigravity（2026-12-14） | **① 语文文档语义切片**（`doc-picker.js` + `quick-capture-modal.js`）：新增 `segmentChineseBookPassages` / `cleanChineseMarkdownNoise` / `extractChineseEntryPayload` / `extractChineseRangeCleanText`，严格切分「纯净选文正文」与「随篇习题」，真实书库 P76–78《左镰（节选）》与 P155 文言文验证零上篇串题、零 `###`/`6\~9` Markdown 噪音。**② 文言文零白屏与免 API 打通**（`study-room.js` + `classical.js` + `chinese-study.js`）：修复 `study-room.js:264` 对未归类篇目读 `inferClassicalStructureModel(p).key` 抛 `TypeError` 致白屏的根因；新增状态 A 未精读引导条与原地免 API/AI 精读弹窗；支持 `routeParams` 直传 `layer/essayId/mode`。**③ 全站统一容错 JSON 解析与理数 V2.0 打通**（`safe-json.js` + `quick-capture.js` + `master-anatomy.js`）：新增 `parseTolerantJson`（兼容代码围栏、首尾说明、结构中文引号/冒号/逗号、单反斜杠 LaTeX `\frac`/`\Delta`/`\theta`、尾逗号与截断定位报错）；修复数学 `mathGrid` 兼容 `key/code/label`、物理/数学 `stem` 自动回填、自定义 `leadModel` 防丢及 `detail.js` 空指针防护。**④ 拍照/粘贴/多模态 API 修复**（`gemini.js` + `quick-capture-modal.js` + `quick-capture.js`）：新增 `buildInlineImagePart` 与 60s `AbortController` 超时保护；修复 `onPaste` 重建表单清空输入、手机空 MIME 拒收、理科第 2 张手写作答图落库丢失与理科 API 失败未自动展开免 API 助手。新增 `tests/capture-e2e.test.mjs` 实测全部 **4 科 × 3 入口（12 条全链路 + 残缺 JSON + 红线守卫）**；`node --test tests/*.test.mjs` → **49 套 / 2727 处断言 100% 全绿**；统一刷新缓存号（`main.js?v=66`、`quick-capture-modal.js?v=26`、`study-room.js?v=22`、`detail.js?v=23`、`chinese-study.css?v=22`）并推送至 `origin main` |
| **V2.0.3 训练台手动计时门禁 + 文言文多材料切分与议论文严格分流** | 裸题快辨/动作特训待机门禁 + 分层限时（45/60/90/120/不限时）+ 暂停/温和超时；文言多材料自动切分 + 仅议论文入精读库分流 | `[x]` | Antigravity（2026-12-14） | **① 训练台计时交互改造**（`train-engine.js` + `train/index.js` + `train.css`）：新增 `TRAIN_TIMER_PRESETS`、`getRecommendedBlindTimerSeconds`（★1~3 默认 60s / ★4~5 默认 90s）、`getRecommendedActionTimerSeconds`（条件转译/找坑狙击/触发词 45s、首步/换刀/过程切分/物理单点 90s、数学纯变形与单点 120s）、`createManualTimerController`；进入「裸题快辨」与「动作特训」4 子栏首屏均为待开始门禁态（0 自动计时，题目待揭晓），点「开始计时训练 →」才显示第 1 题并走表，提供「暂停/继续」、档位快切（45s/60s/90s/120s/不限时）与温和超时（`已超时 +Ns` 绝不锁死或跳题）。**② 文言文多材料切分**（`classical.js` + `chinese-study.js` + `doc-picker.js`）：新增 `splitClassicalMaterials(rawText)` 精准拆分 `材料一/二`、`【甲】/【乙】`、`〔甲〕/〔乙〕`、`文本一/二`、`（一）/（二）` 与真题裸标 `甲/乙`（P155/P156 实测通过），升级 `buildClassicalPrompt` 与 `parseClassicalDiagnosisJson`/`parseClassicalJSON` 兼容多材料 `materials[]` 新格式与单篇旧格式。**③ 仅议论文入精读库严格分流**（`classical.js` + `quick-capture-modal.js`）：新增 `saveClassicalPointsOnly` 与 `saveClassicalMaterialsBatch`，非议论文（`isArgumentative:false`）绝不写 `passages` 仅写带出处考点卡入 Day 0 快刷/Day 1 四轮；议论文（`isArgumentative:true`）独立拆条入 `passages`（双议论材料拆成两篇绝不合并）；录入预览卡展示每份材料分流去向并保留「收入精读库」手动覆盖开关。新增 `tests/train-timer-and-classical-routing.test.mjs`（7 项），**50 套测试 / 2827 处断言 100% 全绿**；刷新缓存号（`main.js?v=67`, `train.css?v=19`, `chinese-study.css?v=23`, `quick-capture-modal.js?v=27`）并推送至 `origin main` |
| **V2.0.4 现代文细读卡标签极简纯中文** | 去掉单字代号与 R1~R9 前缀，九类语言反常统一 4~5 字纯中文标签，后台 R1~R9 协议保留 | `[x]` | WorkBuddy（2026-12-14） | **① 标签映射**（`taxonomy-dictionary.js`）：`CHINESE_READING_ANOMALIES` 保留 `code: R1~R9`，`label/short/name` 统一为极简纯中文——搭配反常 / 详略反常 / 拟人称谓 / 重复反常 / 句式反常 / 多余动作 / 逻辑反常 / 用词分量 / 叙述层反常（4~5 字，无单字代号、无 R 前缀）。**② 旧存档兼容**（`chinese-study.js`）：新增 `getModernAnomalyLabel()` 与旧称别名表，`normalizeModernAnnotation` 输出纯中文标签且保留 `anomalyCode` 读写，旧存档「R1 · 搭 · 超常搭配」自动清洗；`summarizeBlindSpots` 增加 `label`。**③ 前端展示**（`study-room.js` / `quick-capture-modal.js` / `model-bank.js` / `weakness-stats.js`）：精读卡胶囊、编辑下拉、提示 toast、录入预览卡、盲区统计条全部只显示纯中文标签，移除 R1~R9 字样；`weakness-stats.js` 盲区条目补 `label`。**④ 验收**：更新 `tests/v20-batch1-detox` / `v20-batch2-chinese-core` 标签断言并新增 `tests/modern-anomaly-labels.test.mjs`（5 项）；**51 套测试 / 2865 处 assert 100% 全绿**；缓存 `main.js?v=68`、`study-room.js?v=24`、`library/index.js?v=54`、`model-bank.js?v=24`、`quick-capture-modal.js?v=28`；红线：`full_md_books.json`、614 原图、`merge.js` 零改动 |
| **V2.0.5 全站 4 类录入数据统一删除 + 二次确认 + 云端墓碑防回弹** | 理数错题 / 文言文篇目 / 现代文篇目与细读卡 / 知识点与考点卡统一补齐删除入口、二次确认弹窗、滚动保持、角标实时归零与墓碑防回弹 | `[x]` | Antigravity（2026-12-14） | **① 统一数据层与墓碑防回弹**：`modal.js` 新增全站统一中文二次确认弹窗 `openDeleteConfirmModal`（显式展示对象名称与可选级联勾选）；`db.js:deleteProblem` 同步清 `images/cards/reviews/progress/actionStuck` 并广播全量刷新事件；`classical.js:deleteClassicalPassage` 支持可选联动清理或解绑保留派生考点卡（默认联动清理写双墓碑）；`chinese-study.js` 新增 `deleteModernEssay` 与 `deleteModernAnnotation`（写 `modernEssays` / `modernAnnotations` 墓碑），`merge.js:mergeModernEssays` 在不破坏并集语义下增加 `modernAnnotations` 墓碑过滤。**② 全站 4 类删除 UI + 防跳顶 + 390px 窄屏适配**：模型错题库列表卡右侧补「删除」（`mb-delete-problem`）、详情页升级展示题名；文言文列表卡与精读顶栏补「删除该篇」（带勾选联动清理派生考点卡）；现代文列表与精读顶栏补「删除该篇」、单条批注「移除」写墓碑防回弹；认知自测本、当天快刷与 4 轮复习每卡右上角补克制「删除」小按钮（与「揭晓释义/点击显示」严格分区防误触），所有列表删除均用 `preserveScroll` 保持滚动不跳顶。**③ 验收**：新增 `tests/global-delete-tombstone.test.mjs`（6 项全链路与云同步防回弹验证）；`node --test tests/*.test.mjs` → **52 套文件 / 56 用例 / 2927 处断言 100% 全绿**；刷新缓存号（`main.js?v=69`, `library.css?v=17`, `model-bank.css?v=23`, `train.css?v=20`, `chinese-study.css?v=24`）并推送至 `origin main` |
| **V2.0.6 录入台页码题号瘦身 + 语文清题正文校验 + 材料段号归零 + 细读卡徽章瘦身** | 四科统一单框页码（`如 12 或 3-5`）+ 题号下拉；语文首尾清题、正文校验、真实标题；材料二段号从第 1 段重算；细读卡去掉「★ 高价值妙句 / 命题偏好」 | `[x]` | WorkBuddy（2026-12-14） | **① 页码与题号瘦身（四科统一）**：`doc-picker.js` 新增 `parsePageExprInput` / `resolvePageRangeFromExpr`（单页数字与 `-`/`—`/`–`/`~`/`～`/`至` 区间全兼容、倒置归一、越界收拢打 `clamped`）；`quick-capture-modal.js` 的 `createDocPicker` 把「起始页 + 结束页」双框改为单个「页码」框（`placeholder: 如 12 或 3-5`），并**删除平铺长列表**、统一收进紧凑「题号」下拉 `qc-doc-qno-select`（`P78 · 第6题 · 题干预览` / `选段 · P76–78 · 左镰（节选）`），点选即载入并携带页码/题号元数据；`layout.css` 单框锁定 `width:132px / max-width:168px / flex:0 1 148px`（高权重压过 `.qc-workbench-modal .input{width:100%}`），640px→116px、380px→104px，Chrome 实测 360px 输入框 112px 右边界 140 < 360 零溢出。**② 语文首尾清题 + 正文校验 + 真实标题**：`listChineseEntriesInRange` 新增篇首残题剔除规则——本页若开启新篇目，页首属于上一篇的尾题一律剔除（P76 上半截 7/8/9 题不再出现在《左镰（节选）》候选里，同时过滤 `pg.questions` 回填的同批题号）；新增 `validateChineseBodyText`（按行判习题/答案，正文汉字数 <60 或少于习题汉字数即判无正文）与 `extractChineseEntryPayload` / `extractChineseRangeCleanText` 的 `bodyValid` 标记，录入台 `guardChineseBody` 命中即弹「所选页码未检测到正文，请调整页码」并阻止载入（实测 P4 纯习题页 `bodyValid:false`）；新增 `extractChinesePassageTitle`：优先篇首 `###` 强标题（含《》或「（节选）」）→ 退取 `（节选自《X》）` 出处名 → 再退正文首句，**书名 /「基础题组」/「第 N 页」一律不当标题**（实测 P152–158 自动得到《新唐书·李白传》《贞观政要·慎言语》《颜氏家训·勉学》《龙川别志》《战国策·楚策四》）。**③ 材料二段号归零**：`chinese-study.js` 新增 `computeClassicalParagraphNumbers(blocks)`（遇到 `材料 N` / `【甲】` 眉标即把段号归零重算），`deriveClassicalParagraphTitle` 增加 `paraNo` 形参，`study-room.js` 联动点亮与抽骨透视两处段号、保存/拆分/合并 toast 全部改用材料内序号，材料二首段恒为「第 1 段」；`SUB_LABEL_RE` 兼容真题裸标 `甲/乙/丙/丁` 行。**④ 细读卡徽章瘦身**：`study-room.js` 删除 `cn-mod-high-val`「★ 高价值妙句 / 命题偏好」徽章及其节点，顶栏只保留 4~5 字纯中文反常标签 + `AI / 自划` 来源小标，三判据标签文案同步去徽章化。**验收**：新增 `tests/cn-picker-slim.test.mjs`（16 项，覆盖单框页码解析、清题与正文校验、标题提取、材料二第 1 段、徽章移除）；同步更新 `tests/doc-picker`（单框样式断言）、`tests/v16-chinese-ui-refactor`（段号改 `paraNo`）、`tests/v20-batch2-chinese-core` 与 `tests/capture-e2e`（徽章改为「不得渲染」断言）；`node --test tests/*.test.mjs` → **57 套 / 0 失败 / 2998 处 assert**；缓存 `main.js?v=69`、`layout.css?v=23`、`quick-capture-modal.js?v=29`、`study-room.js?v=26`；红线：`full_md_books.json`、614 原图、`merge.js` 零改动 |
| **V2.1 录入台紧凑化 + 语文清题与标题 + 5 大论证结构深度引擎 + 《六国论》双视图精准复刻** | 删除查找按钮、页码 96px 与题号同行 250ms 实时刷新；首尾双端彻底清题 + 真实标题；5 大论证结构 Prompt 与 V2.1 扁平 JSON 契约；高容错高亮反映射 + 5 拓扑卡片结构图与《六国论》像素级复刻 | `[x]` | Antigravity（2026-12-14） | **① 录入台紧凑化改造**（`quick-capture-modal.js` + `layout.css`）：彻底删除「查找篇目 / 题目」按钮（`qc-doc-find-btn`）；页码单输入框（固定紧凑宽度 `96px`）与题号下拉框（`flex: 1`）并排同行（`.qc-doc-inline-row`），输入 250ms 防抖 + 回车/失焦即时自动刷新；「提取该页码范围全文并载入」贴合置于下方，390px 窄屏不溢出；同步清理现代文录入预览残留的 `★ 高价值妙句` 标签。**② 语文双端清题与真实标题**（`doc-picker.js`）：新增 `stripChineseExercises`（首尾双端剔除含行首空格/同行 A-D 选项的 `6. 下列对小说…` / `7. 下列对小说艺术技巧…`、上篇残题、断句翻译题与 Markdown 噪音）与 `extractCleanChineseTitle`（优先真实篇名 → 扩展匹配 `（选自/节选自/摘编自/改编自/作者《书名》）` 与 `选自…` → 严禁教辅书名/页码/「基础」）。**③ 5 大论证结构深度引擎与 V2.1 扁平 JSON 契约**（`taxonomy-dictionary.js` + `classical.js` + `chinese-study.js`）：建立 `CLASSICAL_ARGUMENT_STRUCTURES`（`total_parallel` 总分并列 / `refute_establish` 破立结合 / `contrast` 正反对比 / `story_to_reason` 借事寓理 / `progressive` 层进推因），驱动词典、录入台下拉、AI/免 API Prompt（支持用户预选锁定或 AI 判定并注入 5 套专属分析框架 + 反套话黑名单）与解析落盘（`thesis: { quote, summary }`、`flowSummary`、`layers[]` 含 `paraIndex` 归 1 重算与 `highlights[]`、`diagram`），并同步升级 `DEMO_COMPARISON_PASSAGES`（《六国论》与《过秦论》）。**④ 《六国论》双视图精准复刻**（`chinese-study.js` + `study-room.js` + `chinese-study.css`）：实现 3 级高容错原文高亮引擎 `matchHighlightSpans`（精确 → 去空白/引号/`①②`注释号反映射 → 去标点归一化反映射，零丢字，总论点 100% 标绿、抽骨透视绝不全灰）；顶部全篇总纲卡精准定位总论点句并闪烁；模式一「联动点亮」三色精确高亮 + 右栏实打实三栏分析 + 双向点击平滑滚动不跳顶；模式二「抽骨透视」实现 `renderClassicalDiagramHtml` 5 拓扑卡片网格图 + SVG 折线箭头 + 右侧「论证母模拆解」竖栏（点击卡片联动定位左文段落，旧版 `argumentGraph` 存档平滑兼容不白屏）。新增 `tests/v21-study-room-and-picker.test.mjs`（9 项），`node --test tests/*.test.mjs` → **54 文件 / 58 用例 / 3071 处断言 100% 全绿**；缓存 `main.js?v=70`、`layout.css?v=24`、`chinese-study.css?v=25`、`topbar.js?v=25`、`study-room.js?v=27`、`quick-capture-modal.js?v=30`；红线零违背 |
| **V2.2 文言文精读室单一联动结构网图屏重构 + 五色身份高亮 + 语文彻底减法** | 删除顶部「全篇总纲」框与「联动/抽骨」双视图切换，彻底清除「排雷/前后钩子/句间咬合」生造词；升级为左右 50%/50% 单一联动结构网图屏（五色原文高亮 + 可视化逻辑网图含并列虚线分叉）与 V2.2 扁平 JSON 契约 | `[x]` | Antigravity（2026-12-15） | **① V2.2 扁平 JSON 契约与纯语文 Prompt**（`classical.js` + `chinese-study.js` + `quick-capture-modal.js`）：新增 `normalizeClassicalHighlightCategory` / `normalizeClassicalParagraphsV22`（材料二 `paraIndex` 强制从 1 重算） / `normalizeClassicalGraphV22`（自动向下兼容旧 V2.1 `diagram` 转 V2.2 `graph`）；重写 `buildClassicalPrompt` 清除一切数理黑话与「排雷/前后钩子/句间咬合」，按 5 种论证结构输出标准语文 `paragraphs[]`（6 类身份映射 5 色）+ `graph`（`nodes` + `edges` 含 `solid/dashed` 并列虚线边）+ `points[]`（仅入词句卡与 4 轮复习，禁抽专名）；升级 `DEMO_COMPARISON_PASSAGES`（《六国论》《过秦论》）及录入台 `applyClassicalJson` / `saveClassical` 全线落盘 `paragraphs` 与 `graph`。**② 单一联动结构网图屏与五色高亮**（`chinese-study.js` + `study-room.js` + `chinese-study.css`）：顶栏直接展示真实篇名·作者 + `议论文` 徽章 + 5 选 1 论证结构徽章 + `AI 精读 / 免 API 助手 / 删除该篇 / 退出精读`；左栏 50%「原文联动精读」经高容错 `matchHighlightSpans`（忽略标点/空白/`①②③` 注释号精确反映射，零丢字）渲染五色高亮（绿总论点归结 / 琥珀分论点 / 沙论据 / 紫论证方法 / 蓝逻辑词）+ 极简行内小标；右栏 50%「全篇结构网图」由 `renderClassicalKnowledgeGraphHtml` 渲染全部 5 种拓扑卡片节点（`【第X段 · 结构作用】`+标题+白话段意）与带逻辑胶囊标签的 SVG 分叉/汇聚/直线箭头，并列/对比段横向左右并排并以虚线连线标「并列/对比」；双向点击联动零重绘不跳顶，未精读显示诚实空态，旧 V2.0/V2.1 存档平滑兼容；顺手净除现代文剩余 2 处「高价值妙句」文案。**③ 验收**：新增 `tests/v22-classical-knowledge-graph.test.mjs`（8 项全量验收），同步更新 5 个旧 UI 断言文件；`node --test tests/*.test.mjs` → **55 文件 / 59 用例 / 3119 处断言 100% 全绿**；缓存 `chinese-study.css?v=26`、`main.js?v=71`、`topbar.js?v=26`、`study-room.js?v=28`、`quick-capture-modal.js?v=31`；红线零违背 |
| **V2.3 文言文精读室彻底瘦身 + 录入处物理分段硬锁定与双重校准 + 结构/实词双独立通道 + 节选标题防串篇** | 移除精读室顶栏与空态 AI/免 API 触发入口；根治录入处「只亮第 1 段 / 节点全标 1」分裂 Bug；结构网图与核心实词彻底拆成两条独立省 Token 通道；修复文末 `选自……《琴说》` 防串篇标题 | `[x]` | Antigravity（2026-12-15） | **① 精读室瘦身与物理分段锁定**（`study-room.js` + `classical.js`）：删除文言文精读室顶栏及空态的「AI 精读」「免 API 助手」按钮与相关弹窗回调，顶栏仅留篇名 + `议论文`/论证结构标签 + `删除该篇`/`退出精读`；入库严格持久化 `physicalParagraphs` 数组，精读室优先直接按 `passage.physicalParagraphs` 渲染，杜绝二次重切导致段号错位。**② 物理分段先行 + 唯一结构网图 Prompt + 双重段号校准**（`chinese-study.js`）：修复 `buildLayeredClassicalBlocks` 仅在单段超 140 字时智能切分（2 段以上原样保留），新增唯一物理分段纯函数 `segmentClassicalPhysicalParagraphs` 与全站唯一 `buildClassicalStructurePrompt`（彻底移除 `points`/实词要求，显式硬锁 `[第1段]`..`[第N段]` 与横向并列分叉虚线边要求）；新增 `parseClassicalStructureResponse` 实现双重兜底校准（`recalibrateParagraphHighlights` 将误塞进第 1 段的第 2、3 段高亮自动归位；`recalibrateGraphNodeParaIndices` 将全标 1 或错标段号的网图节点按引句与 IDF n-gram 自动校准回真实物理段号）。**③ 结构网图与核心实词双独立通道**（`chinese-study.js` + `quick-capture-modal.js` + `layout.css`）：新增极简省 Token 的 `buildClassicalPointsPrompt` + `parseClassicalPointsResponse`（仅筛 4~8 个实词/虚词/活用/句式，禁抽专名、不含结构图）；文言文录入台改版为「AI 结构分析（生成网图入精读）」与「AI 抽核心实词（仅收词句卡）」双独立按钮，录入台支持结构网图实时预览与「仅收词句卡（不入精读库）」（严格守住 Day 0 快刷 / Day 1 四轮边界），免 API 助手同步支持「结构网图 Prompt」vs「核心实词 Prompt」双模式独立复制/粘贴回填且互不覆盖。**④ 节选标题防串篇**（`doc-picker.js` + `classical.js`）：升级 `extractChinesePassageTitle` 与 `extractMaterialTitleFromText`，单篇/单材料文末有 `选自……《琴说》` 时优先取文末《琴说》，绝不被同页上方残留的上一篇《送杨寘序》覆盖。**⑤ 验收**：新增 `tests/v23-classical-capture-split.test.mjs`（6 项），`node --test tests/*.test.mjs` → **56 文件 / 60 套件 / 3193 处断言 100% 全绿**；刷新缓存 `layout.css?v=25`、`main.js?v=72`、`topbar.js?v=27`、`study-room.js?v=29`、`quick-capture-modal.js?v=32`、`train/index.js?v=27`、`library/index.js?v=56`；红线零违背 |
| **V2.3.1 文言文精读室五色高亮色相重构（紫降饱和 + 褐论据改柔粉 + 原文与小标文字统一黑色 + 图例/底色/小标三同步）** | 论据由褐改浅柔粉（与暖黄彻底拉开色相）、论证方法紫降饱和更通透、分论点暖黄提纯；五色原文正文与五类行内小标文字全部统一为正文墨黑 `#1F2924`（不再随色相染色，身份只由底色/边框表达），绿蓝小标底同步改浅以承载黑字；图例圆点 / 原文底色 / 行内小标同源一致 | `[x]` | WorkBuddy（2026-12-15） | 详见下方交接日志「V2.3.1」 |
| **V2.3.2 文言文精读室封闭标签词典 + 多论据全覆盖 + 逻辑词短词裁剪 + 网图宽度自适应** | 建立逻辑词 7 类 + 骨架 11 类封闭标签白名单（全站唯一口径）；Prompt 注入「并列多论据逐一全覆盖 + 逻辑词仅截 1~4 字 + badge 严格白名单」铁律；解析层硬纠偏（超长逻辑词自动裁剪、非标准徽章归并、无标志词整句安全丢弃）；取消网图写死超宽 min-width 根治右边缘裁切 | `[x]` | WorkBuddy（2026-12-15） | 详见下方交接日志「V2.3.2」 |
| **V2.3.3 文言文精读五色高亮「无边框莫兰迪矿物水彩」重构** | 五类原文高亮改竹青绿 `#EAF2ED` / 暖杏 `#F6EFE0` / 藕荷粉 `#F6ECEB` / 藤紫灰 `#F1EEF5` / 霁蓝灰 `#EBF1F5`，一律 `border: none` 去硬边框；行内微标改无边框同色系浅底深字（11px / `1px 6px`）；图例圆点、底色、微标三同步；正文行高 2.05→2.2 增呼吸感；保留左右双向选中聚焦的克制深林绿轮廓 | `[x]` | WorkBuddy（2026-12-15） | 详见下方交接日志「V2.3.3」 |
| **V2.3.4 多论据段落高亮防丢根治（省略号跨句兜底 + Few-shot 正例 + 嵌套拆分）** | 定位根因：`locateTolerantQuoteSpan` 对「开头句……结尾句」跨句 quote 直接返回 null 被丢弃；Prompt 缺并列多论据 Few-shot 正例；重叠过滤把嵌套短片段（逻辑词落在分论点句内）静默吞掉。修复：新增 Tier 0 省略号跨句兜底（定位开头句起点+结尾句终点整段标亮）；Prompt 补 4 史例正例示范；重叠过滤改为嵌套拆分保留双方、纯标点碎片丢弃；切分前重排。单段高亮上限放宽至 20 条无截断 | `[x]` | WorkBuddy（2026-12-15） | 详见下方交接日志「V2.3.4」 |
| **V2.3.5 文言文精读五色高亮与实心小标配色更新（论据改浅蓝 + 紫色调浅 + 逻辑词青灰）** | 原文高亮底色改绿 `#E8F5EE` / 黄 `#FEF5D9` / 浅蓝 `#EAF5FF` / 浅紫 `#F6F1FE` / 青灰 `#EDF1F5`（无边框圆角）；行内小标改实心同色系深底白字（`#1E7E53`/`#C98A16`/`#4A94CC`/`#8E6EC8`/`#52667A`）；顶部图例圆点与小标底色 100% 同值；正文行高 2.2→2.15；点击联动选中态不变 | `[x]` | WorkBuddy（2026-12-15） | 详见下方交接日志「V2.3.5」 |
| **V2.3.6 首页移除「语文结构对比阅读」入口 + 390px 脉搏卡空白修复** | 从 `src/views/home.js` 删除语文卡片「结构对比阅读」入口（`home-compare` / `#/read/study?layer=compare`），语文收敛为文言文精读/现代文精读/写作 3 项，与物理/数学对称；精读室内部 compare 视图与存档数据零改动；`home.css` 窄屏 `.hub-pulse-main { flex: none }` 修复 `flex-basis:320px` 在纵向布局撑高脉搏卡的大片空白；桌面 2×2 与 390px 单列均对齐自然 | `[x]` | WorkBuddy（2026-12-15） | 详见下方交接日志「V2.3.6」 |
| **V2.3.7 文言文精读行内小标改浅彩底 + 深黑字（取消深底白字）+ 图例同色系** | 五类行内小标文字统一深黑 `#111827`，底色改浅彩（绿 `#BCE3CE`/黄 `#F8DF96`/蓝 `#BEE0FA`/紫 `#DDD1F3`/青灰 `#CFD9E3`，比正文底色深一阶）；原文底色微调（黄 `#FEF6DC`/紫 `#F4EFFB`/青灰 `#EEF2F6`，绿蓝不变）；图例圆点改同色系高辨识深色（`#268058`/`#C98A16`/`#3E8BC7`/`#795BB0`/`#52667A`）；保持无边框圆角高亮、行高 2.15 与选中态不变 | `[x]` | WorkBuddy（2026-12-15） | 详见下方交接日志「V2.3.7」 |
| **V2.3.8 文言文精读逻辑词改浅珊瑚橘** | 仅调整逻辑词（`logicWord`，`.cn-hl-blue`）配色，与绿/黄/浅蓝/浅紫明显区分：原文高亮底色 `#FDF0E8`（无边框）、行内小标底色 `#F8D5BE`（文字保持 `#111827`）、顶部图例圆点 `#C96832`；其余 4 类颜色、行高 2.15 与点击联动选中态不变 | `[x]` | WorkBuddy（2026-12-15） | 详见下方交接日志「V2.3.8」 |
| **V2.3.9 文言文精读逻辑词改莫兰迪藕荷粉** | 仅调整逻辑词（`logicWord`，`.cn-hl-blue`）配色为低饱和莫兰迪藕荷粉，与绿/黄/浅蓝/浅紫明显区分：原文高亮底色 `#F7ECEE`（无边框）、行内小标底色 `#EBD3D8`（文字保持 `#111827`）、顶部图例圆点 `#B57884`；其余 4 类颜色、行高 2.15 与点击联动选中态不变 | `[x]` | WorkBuddy（2026-12-15） | 详见下方交接日志「V2.3.9」 |
| **V2.3.10 文言文精读逻辑词改深褐色系** | 仅调整逻辑词（`logicWord`，`.cn-hl-blue`）配色为沉稳深褐色系，与绿/黄/浅蓝/浅紫明显区分：原文高亮底色 `#F5EFEA`（无边框）、行内小标底色 `#C8B09C`（文字保持 `#111827` 深黑高对比）、顶部图例圆点 `#5C4033`；其余 4 类颜色、行高 2.15 与点击联动选中态不变 | `[x]` | WorkBuddy（2026-12-15） | 详见下方交接日志「V2.3.10」 |
| **V2.3.11 文言文精读逻辑词改暖琥珀褐（与网图角色标题 `#925600` 一致）** | 仅调整逻辑词（`logicWord`，`.cn-hl-blue`）配色为暖琥珀褐色系：原文高亮底色 `#FBF2DF`（无边框）、行内小标底色 `#EDD6A8`（文字保持 `#111827` 深黑高对比）、顶部图例圆点 `#925600`；其余 4 类颜色、行高 2.15 与点击联动选中态不变 | `[x]` | WorkBuddy（2026-12-15） | 详见下方交接日志「V2.3.11」 |
| **V2.3.12 文言文精读逻辑词去底框改纯字色 `#925600`** | 逻辑词（`logicWord`）彻底去掉背景/边框/内距：原文 `.cn-hl-span.cn-hl-blue` 改 `background: transparent; border: none; padding: 0; color: #925600; font-weight: 600`；行内小标 `.cn-hl-badge.cn-hl-blue` 改 `background: transparent; border: none; padding: 0 2px; color: #925600`；顶部图例圆点与「逻辑词」文字统一 `#925600`；其余 4 类底色与黑字小标、行高 2.15、选中态不变 | `[x]` | WorkBuddy（2026-12-15） | 详见下方交接日志「V2.3.12」 |
| **V2.3.13 撤回逻辑词纯字色改法 + 改明快珊瑚橘圆角底框** | 逻辑词（`logicWord`）恢复统一圆角框/黑字小标结构并改明快珊瑚橘：原文 `#FFECE3` 底 + `#F7C2AA` 边框 + `padding: 2px 4px` + 默认深黑字；行内小标 `#FFBFA3` 实底 + 深黑字 `#111827`；顶部图例恢复普通结构，圆点 `#E05A2B`；其余 4 类配色、行高 2.15、选中态不变 | `[x]` | WorkBuddy（2026-12-15） | 详见下方交接日志「V2.3.13」 |
| **V2.3.14 逻辑词彻底无框无底色 + 朱砂红 `#B9382C` 加粗文字** | 逻辑词（`logicWord`）彻底移除边框/背景/阴影：原文 `background: transparent !important; border: none !important; box-shadow: none !important; padding: 0 1px; color: #B9382C; font-weight: 600`；行内小标 `background: transparent !important; border: none !important; padding: 0 2px; color: #B9382C; font-size: 11px; font-weight: 600`；顶部图例圆点 `#B9382C`；其余 4 类配色、行高 2.15、选中态不变 | `[x]` | WorkBuddy（2026-12-15） | 详见下方交接日志「V2.3.14」 |
| **V2.3.15 逻辑词恢复扁平单层圆角底框 + 五类视觉完整统合（逻辑词莫兰迪柔粉）** | 逻辑词（`logicWord`）与其余四类完全同构（仅纯底色、无边框/阴影/嵌套框）：原文 `#F9EBEE` 底、行内小标 `#ECCCD3` 底 + 深黑字 `#111827`、顶部图例圆点 `#B57884`；五类色值完整统合（绿 `#E8F5EE`/`#BCE3CE`/`#268058`、黄 `#FEF6DC`/`#F8DF96`/`#C98A16`、浅蓝 `#EAF5FF`/`#BEE0FA`/`#3E8BC7`、浅紫 `#F4EFFB`/`#DDD1F3`/`#795BB0`）；行高 2.15 与选中态不变 | `[x]` | WorkBuddy（2026-12-15） | 详见下方交接日志「V2.3.15」 |
| **V2.3.16 修复录入台页码/教材 + 题号同行「题号竖排挤扁 + 下拉溢出卡片」** | 根因：`.qc-workbench-modal .field{width:100%}`（0,2,0）压过 `.qc-doc-page-field`，页码列占满整行把题号列挤成 0 宽；行容器 `flex-wrap:nowrap` 无法折行。修复：行容器改 `flex-wrap:wrap; box-sizing:border-box; width:100%`；高权重覆盖行内字段 `width:auto` + 题号列 `flex:1 1 160px; min-width:120px`；书目/教材下拉 `min-width:0; max-width:100%; overflow:hidden; text-overflow:ellipsis`；题号/页码标签 `white-space:nowrap; flex-shrink:0`；题号下拉 `min-width:88px; max-width:100%` | `[x]` | WorkBuddy（2026-12-15） | 详见下方交接日志「V2.3.16」 |
| **V2.3.17 现代文尾部配套习题彻底截断（`stripModernReadingQuestions`）** | 新增通用现代文尾部题目清洗函数：识别 `6. 下列对小说相关内容的理解与分析，不恰当的一项是（）（3分）` + `A/B/C/D` 选项 + `7. …` 连续区块、`【题目】/【阅读训练】/【思考与练习】` 分隔标记、`一、选择题/二、简答题` 分类标题，从正文末尾完整截断；**安全防误杀**：完整保留 `（节选自《……》，有删改）` 出处，不误删正文内部 `1./2.` 叙事小节号。**双层生效**：录入层（`doc-picker.js` 的 `stripChineseExercises` 收尾 + `chinese-study.js` 的 `createModernEssay`）+ 渲染层（`study-room.js` 左栏渲染前兜底），旧篇目刷新页面即去题无需重录 | `[x]` | WorkBuddy（2026-12-15） | 详见下方交接日志「V2.3.17」 |
| **V2.3.18 现代文连续录入第 2 篇根治 + 多篇并存验收测试** | 现代文阅读只能录入第 1 篇、录入第 2 篇「进不去」的根因排查与根治：① `createModernEssay` 原 ID 仅 `Math.random().toString(36).slice(2,6)` 4 位随机，新增 `generateUniqueModernEssayId`（8 位随机 + 冲突避让循环）；② `saveModernEssays` 原 `catch{}` 静默吞掉写入失败，改为 `console.error` 上报；③ `upsertModernEssay` 返回类型由数组改为 `{ list, ok, id }` 对象并防御空 id；④ `quick-capture-modal.js` 的 `saveModern` 加 `isSubmitting` 防重复提交锁 + try/catch + `res.ok` 检查 + 失败 toast；⑤ `study-room.js` 两处 `upsertModernEssay` 调用改 `.list`、`renderContent` 加 try/catch 容错白屏 | `[x]` | WorkBuddy（2026-12-15） | 详见下方交接日志「V2.3.18」 |
| **V2.3.19 现代文精读两级结构 + 标题统一书名号 + 删除整篇补全** | ① 现代文精读改为「目录列表 → 点击进入完整精读室」两级结构（`renderModernLibraryView` + `renderModernDetailView`，新增 `modernSubView` 状态），录入保存后默认停留在列表视图，每篇展示干净标题/出处/母题摘要 +「进入精读 →」+「删除」，详情顶栏提供「← 返回列表」+「删除整篇」；② 新增统一 `formatDisplayTitle` 函数（`chinese-study.js`）：加书名号《》不套双层、`（节选）`只包篇名、自动清除 `·材料一`/`（材料一）` 后缀，同时作用于文言文与现代文新旧数据、列表页与精读室顶栏；③ 根除标题残留底色/边框：`cn-lib-title-btn` 无 `.btn` 类继承原生 button 灰底边框，新增 CSS 重置（`background/border/box-shadow` 全清，悬停仅变色/下划线）；④ 删除整篇按钮统一覆盖现代文列表卡片、现代文精读室顶栏、文言文列表卡片、文言文精读室顶栏，删除后 localStorage 同步清空 + 墓碑防云端回弹 | `[x]` | WorkBuddy（2026-12-15） | 详见下方交接日志「V2.3.19」 |
| **V2.3.20 同结构照骨对比表骨架兜底提取 + 文言文原文默认无底色 hover 亮色** | ① 修复「同结构照骨对比」表 4 行全 `—`：新增 `extractClassicalSkeleton(entry)` 兜底函数，从 `graph.nodes`/`graph.edges`/`paragraphs[].highlights` 提取破题立靶/核心总论点/中段展开套路/结尾落脚点 4 维（优先读 `boneProfile`/`thesis`/`thread`，为空时兜底），旧篇目无需重录即可填满；对比表表头接入 `formatDisplayTitle` 加书名号；② 文言文原文标注改为「默认无底色 + 悬停/网图节点选中才亮色」：`cn-hl-span` 默认 `background-color: transparent`，hover/`.is-active` 时亮 5 类分类底色（`transition 0.18s`），小标 `cn-hl-badge` 保留深一阶浅彩底不变，`syncLinkedSelectionDom` 联动段落内 `cn-hl-span` 的 `.is-active` 态 | `[x]` | WorkBuddy（2026-12-15） | 详见下方交接日志「V2.3.20」 |
| **V2.3.21 书本题库后台静默化 + 同模型变式推送** | ① 「原题与答案库」默认只渲染「个人自录」，移除「全部来源」几百道原书题平铺（`source-bank.js` 视图 `sourceFilter` 默认 `personal`、来源筛选仅保留「个人自录/书本题库」两档）；书本题库作为后台静默弹药库，仅当输入书名/印刷页码/题号时才按需检索直达（`bookNeedsQuery` 无检索词不整本平铺，命中保留高清原图 + 折叠原书解析 + 「收进个人错题」）；② 新增纯函数 `recommendReserveVariants`（`source-bank.js`）：按 `leadModel`/`subPattern`（章节）匹配 reserve pool、参考难度等级（相近 Δ≤1 优先、高一阶次之）、自动排除已收录进个人自录的同页同号题；③ 「错题攻克（按模型）」新增「同模型变式巩固（原书题库）」推荐区（`model-bank.js` `renderVariantZone`）：展示 2~3 道精选变式 + 「换一批」轮换 + 「做错收录进个人错题」（`savePastPaperToWrongBank` 入库 1/7/30 复习轨） | `[x]` | WorkBuddy（2026-12-15） | 详见下方交接日志「V2.3.21」 |
| **V2.3.22 照骨对比表分点式升级 + 文言文原文标注收口 4 色系** | ① 「同结构照骨对比」表升级为分点式横向对照：`extractClassicalSkeleton` 4 维改返回 `string[]`（每条独立要点，核心句/展开N/归结警示带加粗前缀），`buildClassicalBoneProfile` 新增 `author`/`structureShort`（结构类型小标），`buildBoneComparisonMatrix` cells 改 `points[]` 数组；视图表头分两行（`《篇名》·作者` + 结构小标如「借事寓理」），单元格渲染 `<ul class="compare-bullet-list">` 分点列表（柔和圆点 + 呼吸行距 + 冒号前小标题加粗），维度列浅暖灰底 `#F7F6F2`、单元格 `padding 14px 16px`/`border 1px #E6E4DE`；`inferClassicalStructureModel` 补读 `graph.layout`（V2.2 旧数据无需重录即可显示结构小标）；② 文言文原文标注收口 4 色系：`resolveHighlightColorClass` 将 `subThesis` 并入 green（总/分论点统一绿）、`method` 改 `purple`、`evidence` 改 `amber`；原文标注改造为 `classical-anno-unit`（带 `data-color-group`）+ `classical-anno-text`（默认透明、hover/is-active 亮色 0.16s）+ `classical-anno-badge`（深色字 + 浅色底 + 柔和细框，绝不用纯黑字），图例同步 4 项 `总/分论点/论据/论证方法/逻辑词` | `[x]` | WorkBuddy（2026-12-15） | 详见下方交接日志「V2.3.22」 |
| **V2.3.23 照骨对比彻底极简骨架提炼风 + 手机端表格列宽截断修复** | ① 新增 `inferEndingLabel` 动态结尾 4 字动作标签（借古讽今/借史劝谏/赠文励学/亮明立场/由艺悟道/余韵抒怀/收束明理/呼应点题，兜底「归结收束」，**严禁写死「归结警示」**）；② 重构 `extractClassicalSkeleton` 为极简骨架风：破题立靶仅 1 句无圆点 ≤28 字（禁 title+summary 两条）、核心总论点取 thesis 原文句 ≤36 字、中段改「短主干（括号关键词）」≤32 字废除双重冒号套娃、结尾移除写死「归结警示：」改用动态标签；③ `buildClassicalBoneProfile` 优先读 `skeleton` 字段（opening/thesis/development/ending.label+text 无损渲染，无 skeleton 才兜底）；④ 手机端对比表列宽：维度列 88~96px 字号 13px 允许两行折行、对比列 min-width 210/max-width 260 + `white-space: normal`/`word-break: break-word`、外层容器 `overscroll-behavior-x: contain` | `[x]` | WorkBuddy（2026-12-15） | 详见下方交接日志「V2.3.23」 |
| **V2.3.24 外置只读覆盖层 10 字段扩容 + 687 题批量标签升级脚本** | ① `taxonomy-dictionary.js` 将 `BANK_OVERLAY_FIELDS` 由 7 项扩为 10 项（新增 `pitfalls`/`triggerSignals`/`examOrigin`）并同步 `createEmptyOverlayEntry()`；② `reserve-bank.js` 升级 `applyTaxonomyOverlay()` 支持 10 字段类型归一化、空值兜底、不以空值覆盖原库非空值、100% 兼容旧 7 字段覆盖层与平铺/entries 双形态，并修复 `buildStemIndex`/`normalizeReserveItem` 数学 `页:题` 精确题干命中；沿用既有约定路径 `assets/bank/bank_taxonomy_overlay.json`（文件不存在时 `fetchTaxonomyOverlay` 静默跳过不报错）；③ 新增纯 Node.js ESM 脚本 `scripts/upgrade-bank-tags.mjs`（动态 import 封闭词典与禁词表、支持 `--subject`/`--limit`/`--batch-size`/`--only-weak`/`--dry-run`、越界标签自动重试纠偏 1 次仍不合规则保留原值记 `_warnings`、`data/tag-upgrade/progress.jsonl` 断点续传去重、双份导出 `assets/bank/bank_taxonomy_overlay.json` + UTF-8 BOM `data/tag-upgrade/upgrade_audit.csv`）；④ 新增 `tests/bank-overlay-and-upgrade.test.mjs`（8 项全链路单测，验证 `similarity.js` 35 分坑点/信号权重生效），**69 套测试 100% 全绿**，`--dry-run` 0 费用体检通过 | `[x]` | Antigravity（2026-12-15） | 详见下方交接日志「V2.3.24」 |
| **V2.3.25 批跑脚本支持 `AQ.` Vertex AI Express 密钥与 `HTTPS_PROXY` 代理** | `scripts/upgrade-bank-tags.mjs` 新增 `isVertexExpressKey`、`buildGeminiEndpoint` 与 `postJsonWithOptionalProxy`：自动识别 `AQ.` 开头密钥走 `aiplatform.googleapis.com/v1/publishers/google/models/{model}:generateContent?key=...`，保持对 `AIzaSy`（`v1beta` + `x-goog-api-key`）与自定义 `GEMINI_BASE_URL` 兼容，支持从 `.env.local` 或命令行环境变量读取 `GEMINI_API_KEY` 与 `HTTPS_PROXY`（Node 原生 `CONNECT` 隧道）；补充 3 项单测，**69 套测试 100% 全绿** | `[x]` | Antigravity（2026-12-15） | 详见下方交接日志「V2.3.25」 |
| **V2.3.26 默认模型同步 Gemini 4 Hydrogen + 代理请求改走 curl.exe/undici 根治 `AggregateError`** | ① 查 `src/core/settings.js` 的 `MODEL_PRESETS` 确认前端真实模型 ID 为 `gemini-4-hydrogen`（快速日常·性价比高）与 `gemini-4-neon`（复杂综合题），批跑脚本默认模型由 `gemini-2.5-flash` 改为 `gemini-4-hydrogen`，`--model gemini-4-neon` 可手动切换；② `postJsonWithOptionalProxy` 重写：`resolveProxyUrl()` 显式参数外自动兜底读取 `HTTPS_PROXY`/`HTTP_PROXY` 环境变量，有代理时优先已安装的 `undici` `ProxyAgent`，未安装则调用系统 `curl.exe` 发 HTTPS POST（与手工验证的 `-x` 命令一致），最后才回退手工 `CONNECT` 隧道，彻底消除 Node 22 原生 fetch 直连引发的 `AggregateError`；③ 兼容 `.env.local` 中 `AIzaSyAQ.` 混合前缀密钥（发请求前自动去掉 `AIzaSy`），以 `v1beta` + `x-goog-api-key` 正常鉴权；④ `HTTPS_PROXY=http://127.0.0.1:65532` 实测 `--limit 5 --batch-size 5` 成功拿到合法 JSON（5 题、0 告警），`upgrade_audit.csv` 写入 5 行；新增 `[7]` 组单测，**69 套测试 100% 全绿** | `[x]` | WorkBuddy（2026-12-15） | 详见下方交接日志「V2.3.26」 |
| **V2.3.27 独立质检脚本 `scripts/audit-bank-tags.mjs`（Gemini 4 Neon · 省流差异化质检 · 先审后改）** | ① 默认模型动态读取前端 `MODEL_PRESETS` 中 Gemini 4 Neon 真实 ID `gemini-4-neon`，复用 `.env.local` 密钥与 `HTTPS_PROXY`；② 全部请求统一 `curl.exe --http1.1`，断连或 429/502/503/504 按 2s/4s/6s 重试最多 3 次；③ 每批 15 题、断点续检（`data/tag-upgrade/neon_audit_progress.jsonl`），审 5 项指标且**仅返回有问题题目**（合格跳过省 Token）；④ 代码层用封闭词典二次硬校验（0 越界/0 禁词/0 黑话才采纳）；⑤ 默认只产出 `neon_audit_report.csv`（UTF-8 BOM，含题号/问题原因/修改前/建议修改后）与 `neon_fixes.json`，不修改覆盖层；`--apply` 才合并写入 `bank_taxonomy_overlay.json` + `upgrade_audit.csv`（同步 `progress.jsonl`）；⑥ 新增 `tests/neon-audit-script.test.mjs`（16 项断言），**70 套测试 100% 全绿**；Gemini 4 Neon 实测 1 题试跑成功 | `[x]` | WorkBuddy（2026-12-15） | 详见下方交接日志「V2.3.27」 |

---

## 6. AI 交接日志（Handoff Log）

*(每次工作结束请按时间倒序追加一条记录)*

### [2026-12-15 20:36] V2.3.27 独立质检脚本 `scripts/audit-bank-tags.mjs`（Gemini 4 Neon · 省流差异化质检 · 先审后改）（WorkBuddy）

* **需求**：对 687 题覆盖层标签做独立 AI 质检，只让模型返回「有问题、需修订」的条目以省 Token；默认只出报告/修订包，不直接改覆盖层；确认后 `--apply` 才合并写入；统一走 `curl.exe --http1.1` 并在断连/429/502/503/504 时按 2s/4s/6s 重试最多 3 次；随后跑全量测试并更新本文档。
* **新增脚本 `scripts/audit-bank-tags.mjs`**（纯 Node.js ESM，零重型依赖）：
  * **模型与网络**：`resolveNeonModelId()` 动态读取 `src/core/settings.js` 的 `MODEL_PRESETS`，取「Gemini 4 Neon」真实模型 ID `gemini-4-neon` 作默认；复用 `resolveApiConfig()` 读取 `.env.local` 的 `GEMINI_API_KEY` 与 `HTTPS_PROXY`；`postJsonViaCurlHttp11()` 统一用 `curl.exe --http1.1`（带 `-x` 代理、`--noproxy ""`），断连/超时或 HTTP 429/502/503/504 时按 2s/4s/6s 自动重试最多 3 次，其他 4xx 立即失败不浪费重试。
  * **5 项质检指标**（`buildAuditPrompt`）：a) `topicDomain`/`leadModel` 贴合本质不主次颠倒；b) `difficulty` 1~5 星是否虚高/偏低；c) `skeleton` 是否写清具体物理过程或代数变形动作；d) `pitfalls`/`triggerSignals` 是否击中本题特有雷区与破题题眼；e) 全文是否为高中一线教学大白话、有无生造黑话/禁词。提示词动态注入物理/数学封闭词典（topic→leadModel 配对、supportModels 枚举）、三大禁词表与黑话示例（尾和上界估值/估上界/下界放缩/逐项累加/分配上下界/反代消参等），并强制「仅输出有问题题目，合格直接跳过，全合格返回 `[]`；每道只回 `id/reasons/revised` 局部字段」。
  * **封关闭环**：`validateNeonPatch()` 对模型返回的 `revised` 逐字段硬校验（10 项白名单字段、封闭词典、topic-lead 配对、星级 1~5 整数、数组非空、三大禁词 + 大白话黑话、skeleton 18~70 字且非退化/无页码/无书名），再复用 `validateAndSanitizeResult` 做第二道全字段闸门；**0 越界才采纳**，违规项标 `rejected` 并写入拦截原因，不进入修订包。
  * **省流与断点续检**：每批 15 题（`--batch-size` 可调），`loadAuditQueue()` 把覆盖层当前值与 fingerprint 归一成 10 项当前标签（自动过滤原库越界 `supportModels`），`collectAuditedIds()` 从 `data/tag-upgrade/neon_audit_progress.jsonl` 跳过已审题，每批实时追加落盘；支持 `--subject`、`--limit`、`--dry-run`（0 费用预检，687 题 → 46 批）。
  * **双模式输出**：默认模式只产出 `data/tag-upgrade/neon_audit_progress.jsonl`、`neon_audit_report.csv`（UTF-8 BOM，列：id/学科/题号/书名/页码/采纳状态/问题原因/修改前字段/建议修改后字段/拦截原因/审校时间）与 `neon_fixes.json`，**不修改 `bank_taxonomy_overlay.json`**；`--apply` 才用 `applyNeonFixesToOverlay()` 二次校验后合并写入 `bank_taxonomy_overlay.json`（更新 `_meta`）、`upgrade_audit.csv` 并同步 `progress.jsonl` 的 `newTags`/`overlay`，幂等可重复执行。
* **新增测试 `tests/neon-audit-script.test.mjs`**（16 项断言）：模型/CLI 默认、提示词 5 指标与省流约束、响应解析、封闭词典/黑话/禁词/星级/骨架长度等拦截、合法修订采纳、批量结果与 CSV BOM、临时目录端到端默认/续检/`--apply` 幂等、`curl.exe --http1.1` 真实 503→200 重试节奏与 400 不重试、`callNeonAuditApi` 端点与头校验。
* **实测**：`node scripts/audit-bank-tags.mjs --dry-run` → 687 题/46 批；`node scripts/audit-bank-tags.mjs --limit 1 --batch-size 1` 用 Gemini 4 Neon 实测走代理经 `curl.exe --http1.1` 成功，质检 1 题（Q100），采纳 1 条「两极点→远地点到近地点」的大白话修订（0 越界），默认模式未改动覆盖层。
* **验收与红线**：`node --test tests/*.test.mjs` → **70 套 / 0 失败 100% 全绿**；`assets/bank/full_md_books.json`、614 张原图与 `src/core/merge.js` 均未改动。

### [2026-12-15 18:05] V2.3.26 默认模型同步 Gemini 4 Hydrogen + 代理请求根治 `AggregateError`（WorkBuddy）

* **需求与核查**：前端 `src/core/settings.js` 的 `MODEL_PRESETS` 中，`Gemini 4 Hydrogen` 映射真实模型 ID `gemini-4-hydrogen`、`Gemini 4 Neon` 映射 `gemini-4-neon`；原批跑脚本仍默认 `gemini-2.5-flash`。同时此前 Node 22 原生 `fetch` 未正确使用本地代理，出现 `AggregateError`，而 `curl.exe -x http://127.0.0.1:65532 https://aiplatform.googleapis.com` 已验证连通。
* **改动**：
  * `scripts/upgrade-bank-tags.mjs`：新增 `DEFAULT_MODEL = 'gemini-4-hydrogen'` 并替换全部旧默认值；`--model` 仍可手动切到 `gemini-4-neon`；帮助文本同步。
  * 代理链路重构：`resolveProxyUrl()` 在显式参数之外读取 `HTTPS_PROXY`/`https_proxy`/`HTTP_PROXY`/`http_proxy`；有代理时先尝试已安装 `undici` 的 `ProxyAgent`（`fetch` dispatcher），未安装则 `spawn` 系统 `curl.exe`（`-x` + `--data-binary @-` + `-w` 状态码标记，行为与手工验证命令一致），二者都不可用时才回退原手工 `CONNECT` + `tls` 隧道；无代理时保持原生 `fetch`。curl 报错统一映射为「代理隧道建立失败 / 代理连接失败 / AI 请求超时 / AI 网络请求失败」，不再泄漏底层 `AggregateError`。
  * 新增 `normalizeGeminiDevKey()`：本地 `env.local.txt` / `.env.local` 的密钥为 `AIzaSyAQ.` 混合前缀，实测原样发送返回 `API_KEY_INVALID`，去掉 `AIzaSy` 后走 `v1beta` + `x-goog-api-key` 可正常返回 JSON；标准 `AIzaSy` 与纯 `AQ.` 密钥行为不变。
  * `.gitignore` 增加 `.env` / `.env.local` / `env.local.txt`，防止本地密钥误提交；试跑生成的 `data/tag-upgrade/` 与覆盖层更新留在本地，不作为本次提交内容。
  * `tests/bank-overlay-and-upgrade.test.mjs`：新增 `[7]` 组单测，覆盖默认模型、Neon 路由、混合密钥归一化与 `HTTPS_PROXY` 环境变量兜底（共 12 项）。
* **连通性实测**：`HTTPS_PROXY=http://127.0.0.1:65532 node scripts/upgrade-bank-tags.mjs --limit 5 --batch-size 5` → 接口模式 Gemini Developer API / 模型 `gemini-4-hydrogen`，1 批 5 题全部成功，0 告警；`data/tag-upgrade/upgrade_audit.csv` 写入表头 + 5 条合法记录，`assets/bank/bank_taxonomy_overlay.json` 同步 5 条覆盖层条目，无 `AggregateError`。
* **验收与红线**：`node --test tests/*.test.mjs` → **69 套 / 0 失败 100% 全绿**；`full_md_books.json`、614 张 `.webp` 原图与 `src/core/merge.js` 零改动。
* **全量运行命令**：`HTTPS_PROXY=http://127.0.0.1:65532 node scripts/upgrade-bank-tags.mjs --subject all --batch-size 8`（断点续传自动跳过已完成的 5 题）。

### [2026-12-15 17:45] V2.3.25 批跑脚本支持 `AQ.` Vertex AI Express 密钥与 `HTTPS_PROXY` 代理（Antigravity）

* **核查发现**：查阅 `src/core/settings.js`（`testConnection`）与 `src/core/gemini.js`（`callGemini`），前端目前仅实现 `https://generativelanguage.googleapis.com/v1beta/models/{model}:generateContent`（`AIzaSy` 模式，无 `AQ.` / `aiplatform` 分支）。`AQ.` 开头密钥属于 Google Vertex AI Express 模式，请求 `generativelanguage.googleapis.com/v1beta` 会返回 HTTP 401。
* **改动**：
  * `scripts/upgrade-bank-tags.mjs`：
    * 新增 `VERTEX_EXPRESS_BASE_URL = 'https://aiplatform.googleapis.com'`、`isVertexExpressKey()` 与 `buildGeminiEndpoint()`：自动识别 `AQ.` 开头密钥路由至 `https://aiplatform.googleapis.com/v1/publishers/google/models/{model}:generateContent?key={apiKey}`（若显式配置非默认 `GEMINI_BASE_URL` 代理则保留自定义网关前缀）；`AIzaSy` 等标准密钥保持 `{baseUrl}/v1beta/models/{model}:generateContent` + `x-goog-api-key` 请求头。
    * `resolveApiConfig()` 补齐从 `.env` / `.env.local` 与命令行环境变量读取 `HTTPS_PROXY` / `https_proxy` / `HTTP_PROXY` / `http_proxy`（命令行环境变量优先）。
    * 新增零依赖 `postJsonWithOptionalProxy()`：未设代理时走原生 `fetch`，配置 `HTTPS_PROXY` 时通过 `node:http` `CONNECT` 隧道 + `node:tls` 发起请求，解决 Node `fetch` 默认忽略 `HTTPS_PROXY` 的问题。
  * `tests/bank-overlay-and-upgrade.test.mjs`：新增 `[6]` 组 3 项单测（共 11 项），覆盖 `AQ.`/`AIzaSy`/自定义 `GEMINI_BASE_URL` 路由、`.env.local` 与环境变量优先级及本地 `CONNECT` 代理隧道验证。
* **验收与红线**：`node --test tests/*.test.mjs` → **69 套 / 0 失败 100% 全绿**；`full_md_books.json`、`614` 张原图与 `src/core/merge.js` 零改动。

### [2026-12-15 17:15] V2.3.24 外置只读覆盖层 10 字段扩容 + 687 题批量标签升级脚本（Antigravity）

* **背景**：现有 687 题后台题库（`assets/bank/full_md_books.json`，物理 485 + 数学 202）存在全量缺失 `knowledgePoints`/`examOrigin`、物理 476 条退化页码骨架、235 条物理 `triggerSignals` 仅为章节名、251 条 `leadModel` 与 26 条 `supportModels` 为旧称/越界、星级集中于 2~4 档等问题；且外置只读覆盖层白名单此前仅 7 项，尚未放行参与 `similarity.js` 35 分核心权重的 `pitfalls`/`triggerSignals` 与 `examOrigin`。
* **完成内容**：
  1. **扩容外置只读覆盖层白名单**（`src/core/taxonomy-dictionary.js`、`src/core/reserve-bank.js`、`assets/bank/bank_taxonomy_overlay.json`）：
     * `BANK_OVERLAY_FIELDS` 扩容为 10 项，新增 `pitfalls`、`triggerSignals`、`examOrigin`，`createEmptyOverlayEntry()` 同步补齐。
     * `applyTaxonomyOverlay()` 新增数组/字符串归一化与安全空值兜底，严格保证覆盖层空值（`[]`/`""`/`null`）不覆盖原库已有非空值，同时支持 `id` 与 `bookId::qKey` 双键查找及旧 7 字段覆盖层 100% 向后兼容；`fetchTaxonomyOverlay()` 沿用既有路径 `assets/bank/bank_taxonomy_overlay.json`，文件不存在或离线时静默返回 `{}` 不报错。
     * 顺手修复 `buildStemIndex()` / `normalizeReserveItem()` 对数学 `页:题` 键的精确题干索引，避免同题号跨页串题影响 AI 打标与展示。
  2. **编写纯 Node.js ESM 批量升级脚本**（`scripts/upgrade-bank-tags.mjs`）：
     * 零重型第三方依赖，直接动态 `import` `taxonomy-dictionary.js`（`DIFFICULTY_SCALE`、`PHYSICS`/`MATH`、`isClosedTag`、`BANNED_FAULT_WORDS`、`PHYSICS_BANNED_VAGUE_FIRST_BLADES`、`MATH_BANNED_HINDSIGHT_WORDS`）、`reserve-bank.js`（`isDegenerateSkeleton`、`buildStemIndex`、`normalizeReserveItem`）与 `safe-json.js`（`parseTolerantJson`）。
     * 支持 `--subject <physics|math|all>`、`--limit <N>`、`--batch-size <N>`（默认 8）、`--only-weak`、`--dry-run`；复用 `GEMINI_API_KEY` / `GEMINI_BASE_URL` / `GEMINI_MODEL` 及本地 `.env.local` / `data/tag-upgrade/api-config.json`。
     * 硬校验闭环：严校验 `leadModel`/`supportModels` 封闭词典、`DIFFICULTY_SCALE` 1~5 夹取、`isDegenerateSkeleton` 去壳骨架与三大禁词表；越界/违规题自动打包附合法枚举提示重试纠偏 1 次，仍不合规绝不静默写入非法标签（保留原值并记录 `_warnings`）。
     * 断点续传与双份导出：每批实时追加 `data/tag-upgrade/progress.jsonl`（重启自动去重跳过已完成 `id`）；汇总导出对接 `reserve-bank.js` 的 `assets/bank/bank_taxonomy_overlay.json`（含 `_meta` 与按 `id` 映射的 10 字段）及带 UTF-8 BOM `\uFEFF` 的 18 列审校对照表 `data/tag-upgrade/upgrade_audit.csv`。
  3. **0 费用只读体检结果**（`node scripts/upgrade-bank-tags.mjs --dry-run`）：
     * 总计 687 题（物理 485 + 数学 202）：缺失 `knowledgePoints` **687 题**（485/202）；缺失 `pitfalls` **0 题**；缺失 `triggerSignals` **0 题**（其中物理 **235 题** 仅为「第X章…」浅层章节名信号）；退化骨架 `isDegenerateSkeleton=true` **476 题**（物理 476 / 数学 0）；缺失 `examOrigin` **687 题**；非封闭 `leadModel` **251 题**（物理 49 / 数学 202）；非封闭 `supportModels` **26 题**（物理 16 / 数学 10）。
* **验收与红线核对**：
  * 新增 `tests/bank-overlay-and-upgrade.test.mjs`（8 项单测：10 字段白名单、归一化与防空值误覆盖、旧 7 字段兼容与 404 静默、`similarity.js` 35 分坑点/信号权重实测生效、封闭词典与三大禁词拦截及 1 次纠偏重试、断点续传去重、Overlay JSON 与 UTF-8 BOM 18 列 CSV 导出、红线哈希守卫）。
  * 运行 `node --test tests/*.test.mjs` → **69 套 / 0 失败 100% 全绿**。
  * 红线核验：`assets/bank/full_md_books.json` SHA256 严格保持 `CAC2A631CFCFB1B41DB6B9292CEAF54493740FE150C7F80ED4579F2FB957D00F`、614 张 `.webp` 原图零改动、`src/core/merge.js` SHA256 严格保持 `F7A3F211CD99A3DD4921DBB2D8E8FE8AB1DC0FD5B173827704E42DC978B23567`。

### [2026-12-15 13:45] V2.3.23 照骨对比彻底极简骨架提炼风 + 手机端表格列宽截断修复（WorkBuddy）

* **背景**：「同结构照骨对比」表仍残留叙事长句、标题与长梗概重复输出、结尾写死「归结警示」四字标签；手机端表格列宽存在文字被容器硬裁切问题。

* **改造**：
  * **新增 `inferEndingLabel(node, entry)` 动态结尾定性函数**（`chinese-study.js`）：按末节点 role/title/内容关键词及文章主旨精准匹配专属 4 字动作标签——讽/今/朝/戒/覆辙/警示/劝/危/亡/弑 → `借古讽今`/`借史劝谏`（含「劝/谏」动作取借史劝谏，否则借古讽今）；励/勉/赠/后学/师道/风气 → `赠文励学`；立场/决心/变法/不恤/明志 → `亮明立场`；琴/音/艺/审美/愈疾/感人/幽思/志趣/余韵/抒怀 → `由艺悟道`/`余韵抒怀`；呼应/点题/收束/总结/明理 → `收束明理`/`呼应点题`；兜底 `归结收束`（**绝不把非警示类文章错标成「归结警示」**）。
  * **重构 `extractClassicalSkeleton` 为极简骨架风**：① 破题立靶仅输出 1 句无圆点精炼文本（`clipSentence` 按标点优先断句、整句超 28 字才硬截），严禁拆成「标题 + 长梗概」两条；② 核心总论点只取 `category === 'thesis'` 高亮原文句（≤36 字），不附加白话解释；③ 中段展开套路统一「论据N：短主干（括号内 edge 关系词或极简手法/人名关键词）」格式（主干 ≤8 字、关键词 ≤18 字、每条 ≤32 字），**彻底废除「展开N（关系）：title：summary」双重冒号套娃**；④ 结尾落脚点移除写死「归结警示：」前缀，改用 `inferEndingLabel` 动态标签拼「4字标签：落脚描述」，且**仅在存在结尾来源（conclusion 高亮或结尾节点）时才产出**，无数据保持空避免凭空造「归结收束」。
  * **`buildClassicalBoneProfile` 优先读 skeleton**：`normalizeClassicalSkeleton(passage.skeleton || passage.structure.skeleton || passage.boneProfile.skeleton)`，有 skeleton 时 opening/thesis 直接用、development 拆条、ending 用 `label + text` 拼一句（专属 4 字标签），绝不兜底补叙。
  * **手机端对比表列宽修复**（`chinese-study.css` `@media (max-width: 430px)`）：外层容器 `.cn-compare-scroll` 补 `overscroll-behavior-x: contain`（配合已有 `overflow-x: auto` + `-webkit-overflow-scrolling: touch`，横向滑动流畅不硬裁切右侧文字）；维度列 `width: 96px / min-width: 88px / max-width: 96px` + 字号 13px + `white-space: normal`/`word-break: break-word`（允许两行折行）；对比列 `min-width: 210px / max-width: 260px` + `white-space: normal`/`word-break: break-word`/`overflow-wrap: anywhere`；分点列表 li 同步 `word-break` 折行保护。

* **验收**：新增/更新 `tests/classical-bone-skeleton-and-hl.test.mjs`（skeleton 无损渲染、破题 1 句 ≤30 字、中段无双重冒号 ≤32 字、`inferEndingLabel` 对《琴说》绝不返回「归结警示」、警示类返回借古讽今/借史劝谏、`normalizeClassicalSkeleton` 硬填「归结警示」清空）；同步更新 `tests/v20-batch1-detox`（`buildClassicalBoneProfile` 无数据仍 `hasData:false`）、`tests/chinese-study-room` 与 `tests/v25-classical-morandi-palette` 版本号断言。`node --test tests/*.test.mjs` → **68 套 / 0 失败 100% 全绿**。

* **红线与缓存**：`full_md_books.json` SHA256 `CAC2A631…F957D00F` 未变、614 张 `.webp` 原图与 `src/core/merge.js` 零改动；刷新缓存 `chinese-study.css?v=44→45`、`study-room.js?v=38→39`。

### [2026-12-15 13:15] V2.3.22 照骨对比表分点式升级 + 文言文原文标注收口 4 色系（WorkBuddy）

* **背景**：「同结构照骨对比」表此前每格为一大段字符串，阅读不清晰；文言文原文标注此前为 5 色（总论点绿/分论点黄/论据沙/论证方法紫/逻辑词粉），且小标为纯黑字 `#111827` + 无框浅彩底，视觉层次不足。

* **改动**：
  * 对比表升级分点式：`extractClassicalSkeleton` 4 维改返回 `string[]` 数组（破题立靶拆 1~2 条、核心句带「核心句：」前缀、中段按节点逐条 `展开N（关系词）：…`、结尾带「归结警示：」前缀）；`buildClassicalBoneProfile` 新增 `author` 与 `structureShort`；`buildBoneComparisonMatrix` 单元格改 `points[]`；视图表头两行（`《篇名》· 作者` + 结构小标），单元格渲染 `compare-bullet-list` 分点列表；`inferClassicalStructureModel` 补读 `graph.layout`。
  * 原文标注 4 色系：`resolveHighlightColorClass` 将 `subThesis` 并入 `green`、`method` → `purple`、`evidence` → `amber`；渲染改造为 `classical-anno-unit[data-color-group]` + `classical-anno-text` + `classical-anno-badge`（深色字 + 浅底 + 细框）；图例同步 4 项。

* **验收**：新增/更新 6 个测试文件断言；`node --test tests/*.test.mjs` → 68 套全绿；红线 `full_md_books.json`/614 图/`merge.js` 未动。


* **背景**：数理「书本题库」（几百道原书题）此前与「个人自录」在「原题与答案库」主列表平铺混排，个人错题易被海量生题淹没，且一次性加载大量原图；书本题库未被「错题攻克（按模型）」用于变式巩固。

* **改造**：
  1. **主列表瘦身**：`source-bank.js` 视图 `state.sourceFilter` 默认由 `'all'` 改为 `'personal'`，移除「全部来源」档（来源筛选仅「个人自录 / 书本题库」两档）；新增 `bookNeedsQuery` 逻辑——书本题库默认不整本平铺，仅当输入书名/印刷页码/题号时才按需检索直达，命中卡片保留高清原图、折叠原书解析与「收进个人错题」按钮；检索框 placeholder 强化为「原书题号/页码直达」。
  2. **变式推送纯函数**：`source-bank.js` 新增 `recommendReserveVariants({ subject, reservePool, problems, leadModel, chapter, difficulty, limit })`——优先按 `fingerprint.leadModel` / `subPattern`（章节）匹配（严格相等 > 双向包含），参考难度等级（相近 Δ≤1 优先、高一阶次之）作排序加权；自动排除已收录进个人自录的同页同号题（`sourceBankId` 命中 reserve.id 或 `bookName+qKey` 相同）。
  3. **错题攻克接入**：`model-bank.js` 新增 `renderVariantZone`，在右栏主卡/配角索引之后渲染「同模型变式巩固（原书题库）」推荐区，展示 2~3 道精选变式（标题/模型/星级/来源/原图/折叠解析），提供「换一批」（`variantOffset` 轮换）与「做错收录进个人错题」（`reserveItemToPaperView` + `savePastPaperToWrongBank` 入库 1/7/30 复习轨）；未锁定模型或已全部收录时给出克制空态。

* **测试**：新增 `tests/book-bank-silent-and-variant.test.mjs`（11 项断言：默认只显示个人自录、按题号/页码/书名精准直达、单科隔离、变式按模型筛出且排除已自录、视图接入与红线核验）。`node --test tests/*.test.mjs` → 68 套全绿。

* **红线**：`full_md_books.json` SHA256 未变、614 张原图与 `merge.js` 零改动。缓存版本号：`model-bank.js?v=26→27`、`source-bank.js?v=1→2`、`model-bank.css?v=23→24`。

### [2026-12-15 12:10] V2.3.20 同结构照骨对比表骨架兜底提取 + 文言文原文默认无底色 hover 亮色（WorkBuddy）

* **背景**：① 文言文「同结构照骨对比（剥离古文直看行文骨架）」表 4 行（破题立靶 / 核心总论点 / 中段展开套路 / 结尾落脚点）对旧篇目全部显示 `—`；② 文言文精读室左栏原文标注文字默认带底色，视觉偏重，需改为默认无底色、悬停/联动选中才亮色。

* **根因与修复**：
  1. **照骨对比表 4 行全 `—`**：`buildClassicalBoneProfile`（`chinese-study.js`）此前只读落盘 `boneProfile`/`thesis`/`thread` 字段，旧篇目没有这些字段就全部留空。新增 `extractClassicalSkeleton(entry)` 兜底函数：① 破题立靶取 `graph.nodes` 首节点（title+summary）；② 核心总论点优先匹配 `category === 'thesis'` 的高亮句，其次角色含「总论点/中心论点/立论」的节点；③ 中段展开套路取中段节点（剔首尾）+ `graph.edges` 关系词（总分/递进/由事入理/并列/对比等）串接 + 论据/论证标注计数；④ 结尾落脚点取 `category === 'conclusion'` 高亮或角色含「归结/警示/结论」节点或末节点。`buildClassicalBoneProfile` 每维改为「优先读原字段、为空时兜底」。
  2. **表头书名号**：`buildClassicalBoneProfile` 返回的 `title` 由 `cleanClassicalDisplayTitle` 改为 `formatDisplayTitle(cleanClassicalDisplayTitle(...))`，对比表表头统一显示 `《客说春申君》`。
  3. **原文默认无底色 + hover/active 亮色**：`chinese-study.css` 的 `.cn-hl-span` 默认 `background-color: transparent; border: none; cursor: pointer; transition: background-color 0.18s ease`，`.cn-hl-span:hover` / `.cn-hl-span.<color>.is-active` 才亮 5 类分类底色（绿 #E8F5EE / 黄 #FEF6DC / 浅蓝 #EAF5FF / 浅紫 #F4EFFB / 粉 #F9EBEE）；小标 `.cn-hl-badge` 保留深一阶浅彩底 + 深黑字 #111827 不变，加 `cursor: pointer`。`study-room.js` 的 `syncLinkedSelectionDom` 新增联动：段落内 `cn-hl-span` 随 `activeParaIndex` 切换 `.is-active`（右侧网图节点点击选中时原文亮起）。

* **测试**：新增 `tests/classical-bone-skeleton-and-hl.test.mjs`（14 项断言），更新 `tests/v25-classical-morandi-palette.test.mjs`（原文高亮断言由「默认带底色」改为「默认透明 + hover/active 亮色」）。`node --test tests/*.test.mjs` → 67 套全绿。

* **红线**：`full_md_books.json` SHA256 未变、614 张原图与 `merge.js` 零改动。缓存版本号：`study-room.js?v=36→37`、`chinese-study.css?v=42→43`。

### [2026-12-15 11:35] V2.3.19 现代文精读两级结构 + 标题统一书名号 + 删除整篇补全（WorkBuddy）

* **背景**：① 现代文精读此前是「列表条 + 完整精读室」单屏混合，与文言文的「目录列表 → 详情」两级结构不对齐；② 文言文标题仍残留底色/边框；③ 现代文/文言文删除整篇按钮分布不统一。

* **标题残留底色的 CSS/DOM 根因（明确答复）**：
  * 文言文列表卡片标题用的是 `<button class="cn-lib-title-btn">`，**该 class 在 `chinese-study.css` 中无任何样式定义**，且**不带 `.btn` 基类**，因此 `base.css` 的 `.btn` 重置（`background: transparent; border: 1px solid transparent`）不会命中它，最终继承**浏览器原生 button 的 UA 默认样式（灰底 + 圆角边框 + 内边距）**——这就是残留底色的直接来源。
  * 修复：在 `chinese-study.css` 新增 `.cn-lib-title-btn` 完整重置（`border:0; background:transparent; box-shadow:none; padding:0; -webkit-appearance:none`），悬停仅 `color` 变松绿 + `text-decoration: underline`，绝不加框加底。

* **统一书名号格式化**：`chinese-study.js` 新增 `formatDisplayTitle(rawTitle)`，规则：统一加《》不套双层；`（节选）` 只包篇名（`《送杨寘序》（节选）`）；自动清除尾部 `·材料一`/`（材料一）`/`材料二` 等后缀。同时作用于文言文与现代文新旧数据、列表页（`cn-lib-title-btn`）与精读室顶栏（`cn-ed-title`），旧有 `formatClassicalHeadTitle` 改走该函数，删除确认框的 `targetName` 与 toast 同步去掉手写 `《》` 避免双层。

* **现代文两级结构**：`study-room.js` 新增 `modernSubView`（`library` | `detail`），拆分 `renderModernView` 为 `renderModernLibraryView`（目录列表：干净标题 + 出处/正文段数/细读卡数摘要 + 「进入精读 →」+「删除」）+ `renderModernDetailView`（完整精读室，顶栏「← 返回列表」+「删除整篇」+ 篇目下拉切换）。录入保存（`quick-capture-modal.js` 仍跳 `?layer=modern&essayId=...`）默认进入详情；无 essayId 时默认列表。

* **删除整篇补全**：现代文列表卡片（`cn-mod-row-delete-btn`）、现代文详情顶栏（`cn-mod-detail-delete-btn`）、文言文列表卡片（`cn-delete-passage-btn`）、文言文详情顶栏（`cn-detail-delete-passage`）均已统一二次确认删除；删除后 `loadModernEssays` / `loadClassicalData` 即时同步，列表刷新移除、详情删除自动切回列表，墓碑 `db.addTombstone` 防云端回弹。

* **测试**：新增 `tests/modern-two-level-and-title.test.mjs`（11 项断言：formatDisplayTitle 书名号/材料后缀/节选、两级切换、删除后存储同步清空）；同步更新 `tests/modern-multi-essay.test.mjs`（详情视图不再内嵌列表条）与 `tests/global-delete-tombstone.test.mjs`（testid 变更）。`node --test tests/*.test.mjs` → **66 套全部通过、0 失败 0 跳过**。

* **红线与缓存**：`full_md_books.json` SHA256 未变、614 张 `.webp` 原图与 `src/core/merge.js` 零改动；刷新缓存 `study-room.js?v=35→36`、`chinese-study.css?v=41→42`。

### [2026-12-15 03:20] V2.3.18 现代文连续录入第 2 篇根治 + 多篇并存验收测试（WorkBuddy）

* **背景**：用户反馈现代文阅读只能录入第 1 篇，录入第 2 篇时「进不去」（点「+ 录入」无响应 / 提交后列表不新增或覆盖第 1 篇 / 点第 2 篇「进入精读」报错）。
* **根因定位（文件名 + 出错逻辑）**：
  * ① **ID 熵不足**（`src/core/chinese-study.js` `createModernEssay`）：原 `Math.random().toString(36).slice(2,6)` 仅 4 位随机、极小随机数还会产出短串，两篇同毫秒或撞串时 ID 冲突导致第 2 篇覆盖第 1 篇。
  * ② **写入失败静默吞掉**（`src/core/chinese-study.js` `saveModernEssays`）：原 `catch {}` 直接返回 `false`，上层 `upsertModernEssay` 不检查返回值，第 2 篇存不进去却无任何提示。
  * ③ **返回类型语义不明**（`upsertModernEssay`）：原返回数组，调用方无法感知写入成败。
  * ④ **入口无防重复提交锁**（`src/components/quick-capture-modal.js` `saveModern`）：双击「存入」可能重复提交或静默失败，且无 try/catch，异常时弹窗卡死。
  * ⑤ **精读室渲染无容错**（`src/views/read/study-room.js` `renderContent`）：渲染异常直接白屏，用户误判为「进不去」。
* **修复**：
  * ① `chinese-study.js` 新增 `generateUniqueModernEssayId(now, existing)`：`Math.random().toString(36).slice(2,14).padEnd(8,'0')` 保证 8 位随机 + 冲突避让循环，同毫秒也绝不重复。
  * ② `saveModernEssays` 失败时 `console.error` 上报，不再静默；`upsertModernEssay` 改为返回 `{ list, ok, id }` 对象并防御空 id。
  * ③ `quick-capture-modal.js` `saveModern`：新增 `isSubmitting` 锁，save 前拦截、`try/catch` 包裹、检查 `res.ok`、失败 toast 明确错误并复位锁，成功后 `bus.emit('ledger:changed')` + 跳转精读室。
  * ④ `study-room.js`：两处 `upsertModernEssay` 调用改为 `.list`；`renderContent` 加 try/catch，渲染异常 toast 提示而非白屏。
* **验收测试**：新增 `tests/modern-multi-essay.test.mjs`（9 项断言：同毫秒 ID 唯一性、碰撞避让、连续 upsert 两篇独立保存、保存成功/失败返回、两篇均无报错进入精读室、空值容错、0→2 篇列表渲染与入口按钮、红线核验）；`node --test tests/*.test.mjs` → **65 套全部通过、0 失败 0 跳过**。
* **红线与缓存**：`full_md_books.json` SHA256 未变、614 张 `.webp` 原图与 `src/core/merge.js` 零改动；刷新静态缓存 `main.js`（`study-room.js?v=34→35`）、`quick-capture-modal.js?v=35→36`（topbar.js/train-index.js/cards.js/study-room.js/model-bank.js 五处）。

### [2026-12-15 03:05] V2.3.17 现代文尾部配套习题彻底截断（WorkBuddy）

* **背景**：现代文精读室左栏展示原文时，正文结尾后方夹带原卷配套习题（如 `6. 下列对小说相关内容的理解与分析，不恰当的一项是（）（3分）` + `A/B/C/D` + `7. …`），干扰精读。
* **核心实现**（`src/core/doc-picker.js` 新增 `stripModernReadingQuestions` 并导出）：
  * 题号起始行 `MODERN_QUESTION_STEM_RE`（`6. 下列…`、`7．下列…`、`6、下列…`、`6) 下列…`）+ 题干信号词 `MODERN_STEM_LEAD_RE`/`MODERN_STEM_SIGNAL_RE`（`下列/不恰当的一项/理解与分析/艺术技巧/（\d+分）` 等）；
  * 选择题选项行 `MODERN_OPTION_LINE_RE`（`A.`/`B．`/`C、`/`D)`）、分隔标记 `MODERN_QUESTION_MARKER_RE`（`【题目】/【阅读训练】/【思考与练习】`）、分类标题 `MODERN_QUESTION_SECTION_RE`（`一、选择题/二、简答题`）；
  * **算法**：从末尾向前收集「连续题目区块」（题干/选项/标记/分类标题），遇到第一个非题目类行（正文/出处）即停止，一次截断整段；**防误杀**：正文内部 `1./2.` 叙事小节号（无题干信号词）不触发、文末 `（有删改）`/`（节选自《…》）` 完整保留。
* **双层生效**：
  * 录入层：`stripChineseExercises` 末尾追加 `stripModernReadingQuestions` 收尾（现代文+文言文共用，对无题干文本零副作用）；`chinese-study.js` 的 `createModernEssay` 清洗 `cleanRawClassicalText` 后再过一遍（`import { stripModernReadingQuestions }` + `export` 透传）。
  * 渲染层：`study-room.js` 左栏渲染 `essay.rawText`/`essay.paragraphs` 前先过 `stripModernReadingQuestions`，**旧篇目刷新页面即去题，无需删掉重录**。
* **测试**：新增 `tests/v27-modern-reading-strip.test.mjs`（9 项：题干+选项+下一题彻底截断、`【思考与练习】`/`一、选择题`/`【题目】` 标记截断、正文内 `1./2.` 小节号与 `（有删改）` 出处不误删、空输入安全）；`node --test tests/*.test.mjs` → **64 套全部通过、0 失败 0 跳过**。
* **红线与缓存**：`full_md_books.json` SHA256 `CAC2A631…F957D00F` 未变、614 张 `.webp` 原图与 `src/core/merge.js` 零改动；刷新静态缓存 `main.js?v=78`、`study-room.js?v=34`、`quick-capture-modal.js?v=35`（cards.js/model-bank.js/study-room.js/train-index.js 四处）。

### [2026-12-15 02:53] V2.3.16 修复录入台页码/教材 + 题号同行布局（WorkBuddy）

* **根因**：`assets/css/layout.css` 中 `.qc-workbench-modal .field { width: 100% }`（权重 0,2,0）压过 `.qc-doc-page-field { flex: 0 0 auto }`（0,1,0），页码字段被撑满整行；加上行容器 `flex-wrap: nowrap`，题号字段被挤到极窄，导致「题号」标签折成竖排两字、下拉框向右溢出卡片边界。
* **修复**（`assets/css/layout.css`）：
  * 行容器 `.qc-doc-inline-row, .qc-doc-range-row`：`flex-wrap: wrap; box-sizing: border-box; width: 100%; min-width: 0`，任何宽度下可自动折行不溢出。
  * 新增高权重规则 `.qc-workbench-modal .qc-doc-inline-row .qc-doc-page-field { width: auto; max-width: 100%; flex: 0 0 auto }`、`.qc-doc-qno-field { width: auto; max-width: 100%; flex: 1 1 160px; min-width: 120px }`；640px 以下题号列 `flex-basis: 140px; min-width: 108px`。
  * 教材/书目下拉 `.qc-doc-book-field .select / select`：`width: 100%; min-width: 0; max-width: 100%; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; box-sizing: border-box`，长书名不撑爆同行宽度。
  * 题号/页码标签 `.qc-doc-qno-field > .field-label, .qc-doc-page-field > .field-label`：`white-space: nowrap; flex-shrink: 0`，杜绝竖排挤扁。
  * 题号下拉 `.qc-doc-qno-select`：`min-width: 88px; max-width: 100%; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; box-sizing: border-box`。
* **实测（Chrome headless + 真实 DOM/CSS）**：桌面 1280px（卡片宽 700）题号标签高 25px 单行、题号下拉宽 530px，右边界 949 = 行容器右边界，完全在 picker/卡片内；360px 视口（卡片宽 336）题号下拉宽 196px、标签单行，行/下拉/书目框右边界 321 均 ≤ picker 右边界 333，页面零横向滚动。
* **测试**：`tests/doc-picker.test.mjs` 新增 3 项布局断言（行容器折行、题号标签防竖排 + 下拉 min-width:88px、书目下拉省略 + 高权重行内字段覆盖）；`node --test tests/*.test.mjs` → **63 套全部通过、0 失败 0 跳过**。
* **红线与缓存**：`full_md_books.json` SHA256 `CAC2A631…F957D00F` 未变、614 张 `.webp` 原图与 `src/core/merge.js` 零改动；刷新静态缓存 `layout.css?v=26`。

### [2026-12-15 02:48] V2.3.15 逻辑词恢复扁平单层圆角底框 + 五类视觉完整统合（WorkBuddy）

* **改动 1：逻辑词恢复与四类完全一致的扁平单层结构**（`assets/css/chinese-study.css`）：`.cn-hl-span.cn-hl-blue` 由朱砂红无框改回仅声明 `background: #F9EBEE`（淡莫兰迪柔粉，沿用基础类 `border: none` / `border-radius: 4px` / `padding: 2px 4px` / `color: inherit`，无任何外框或嵌套框）；`.cn-hl-badge.cn-hl-blue` 改回仅声明 `background: #ECCCD3`（圆角 4px、无边框、沿用基础类 `color: #111827` 深黑字与 `padding: 1px 6px`）。
* **改动 2：图例圆点同步**：`.cn-hl-dot.is-blue` 改为莫兰迪柔粉 `#B57884`；`study-room.js` 图例项保持普通 `cn-hl-legend-item` 结构不变。
* **改动 3：五类配色完整统合核对**：总论点/归结 绿 `#E8F5EE`/`#BCE3CE`/`#268058`；分论点 黄 `#FEF6DC`/`#F8DF96`/`#C98A16`；论据 浅蓝 `#EAF5FF`/`#BEE0FA`/`#3E8BC7`；论证方法 浅紫 `#F4EFFB`/`#DDD1F3`/`#795BB0`；逻辑词 莫兰迪粉 `#F9EBEE`/`#ECCCD3`/`#B57884`——五类「原文底色 ｜ 小标底色 + `#111827` 黑字 ｜ 图例圆点」逐项一致。正文行高 2.15、点击联动选中态（`is-selected`/`is-active` 深林绿轮廓）保持原样。
* **测试同步**：更新 `tests/v25-classical-morandi-palette.test.mjs`——五类底色/小标/图例同色系断言恢复全量覆盖；新增逻辑词规则体精确同构断言（原文仅 `background: #F9EBEE`、小标仅 `background: #ECCCD3`，杜绝多层框嵌套）；同步 `chinese-study.css?v=41` 与 `tests/chinese-study-room.test.mjs` 版本号断言。
* **验收与红线**：`node --test tests/*.test.mjs` → **63 套全部通过、0 失败 0 跳过**；`full_md_books.json` SHA256 `CAC2A631…F957D00F` 未变、614 张 `.webp` 原图与 `src/core/merge.js` 零改动；刷新静态缓存 `chinese-study.css?v=41`。

### [2026-12-15 02:44] V2.3.14 逻辑词彻底无框无底色 + 朱砂红 `#B9382C` 加粗文字（WorkBuddy）

* **改动 1：原文逻辑词彻底移除外框/内框/背景底色**（`assets/css/chinese-study.css`）：`.cn-hl-span.cn-hl-blue` 改为 `background: transparent !important; border: none !important; box-shadow: none !important; padding: 0 1px; color: #B9382C; font-weight: 600`，直接以加粗朱砂红文字呈现。
* **改动 2：行内逻辑小标彻底无框无底色**：`.cn-hl-badge.cn-hl-blue` 改为 `background: transparent !important; border: none !important; padding: 0 2px; color: #B9382C; font-size: 11px; font-weight: 600`，以朱砂红小字紧跟在逻辑词后，无任何方块或底色填充。
* **改动 3：顶部图例圆点**：`.cn-hl-dot.is-blue` 改为 `#B9382C`；`study-room.js` 图例项保持普通 `cn-hl-legend-item` 结构不变。
* **未改动**：绿（`#E8F5EE`/`#BCE3CE`/`#268058`）、黄（`#FEF6DC`/`#F8DF96`/`#C98A16`）、浅蓝（`#EAF5FF`/`#BEE0FA`/`#3E8BC7`）、浅紫（`#F4EFFB`/`#DDD1F3`/`#795BB0`）四类配色；无硬边框圆角高亮、正文行高 2.15、点击联动选中态（`is-selected`/`is-active` 深林绿轮廓）均保持原样。
* **测试同步**：更新 `tests/v25-classical-morandi-palette.test.mjs`——逻辑词原文断言 `transparent !important` + `border: none !important` + `box-shadow: none !important` + `padding: 0 1px` + `#B9382C` + `font-weight: 600`；小标断言无框无底色 + `padding: 0 2px` + `#B9382C` + `11px` + `font-weight: 600`；图例圆点 `#B9382C`；四类配色/同色系断言保持不变；同步 `chinese-study.css?v=40` 与 `tests/chinese-study-room.test.mjs` 版本号断言。
* **验收与红线**：`node --test tests/*.test.mjs` → **63 套全部通过、0 失败 0 跳过**；`full_md_books.json` SHA256 `CAC2A631…F957D00F` 未变、614 张 `.webp` 原图与 `src/core/merge.js` 零改动；刷新静态缓存 `chinese-study.css?v=40`。

### [2026-12-15 02:40] V2.3.13 撤回逻辑词纯字色改法 + 改明快珊瑚橘圆角底框（WorkBuddy）

* **改动 1：原文逻辑词恢复圆角底框并改明快珊瑚橘**（`assets/css/chinese-study.css`）：`.cn-hl-span.cn-hl-blue` 由透明无框改回 `background: #FFECE3; border: 1px solid #F7C2AA; padding: 2px 4px; color: inherit`，删除 `font-weight: 600` 与纯字色 `#925600`，与其余四类保持同一圆角框体规范，正文恢复默认深黑字。
* **改动 2：行内逻辑小标恢复实底圆角**：`.cn-hl-badge.cn-hl-blue` 改为 `background: #FFBFA3; color: #111827`，沿用基础类 `padding: 1px 6px` / `border-radius: 4px` / `border: none` / `font-size: 11px`，深黑字在珊瑚橘实底上高对比。
* **改动 3：顶部图例恢复正常结构**：`study-room.js` 逻辑词图例项恢复普通 `className: 'cn-hl-legend-item'`，删除 `.cn-hl-legend-item.is-blue` 文字色覆盖规则；`.cn-hl-dot.is-blue` 改为醒目珊瑚橘 `#E05A2B`。
* **未改动**：绿（`#E8F5EE`/`#BCE3CE`/`#268058`）、黄（`#FEF6DC`/`#F8DF96`/`#C98A16`）、浅蓝（`#EAF5FF`/`#BEE0FA`/`#3E8BC7`）、浅紫（`#F4EFFB`/`#DDD1F3`/`#795BB0`）四类配色；正文行高 2.15、点击联动选中态（`is-selected`/`is-active` 深林绿轮廓）均保持原样。
* **测试同步**：更新 `tests/v25-classical-morandi-palette.test.mjs`——逻辑词原文断言改回 `#FFECE3` 底 + `#F7C2AA` 边框 + `padding: 2px 4px` + `color: inherit`（且无 `font-weight`）、小标断言 `#FFBFA3` 实底 + `#111827`（非透明、非 `0 2px` 内距）、图例圆点 `#E05A2B` 且恢复普通图例结构、五类底色/小标/图例同色系断言恢复全量覆盖；同步 `chinese-study.css?v=39` 与 `tests/chinese-study-room.test.mjs` 版本号断言。
* **验收与红线**：`node --test tests/*.test.mjs` → **63 套全部通过、0 失败 0 跳过**；`full_md_books.json` SHA256 `CAC2A631…F957D00F` 未变、614 张 `.webp` 原图与 `src/core/merge.js` 零改动；刷新静态缓存 `chinese-study.css?v=39`、`study-room.js?v=33`、`main.js?v=77`。

### [2026-12-15 02:35] V2.3.12 文言文精读逻辑词去底框改纯字色 `#925600`（WorkBuddy）

* **改动 1：原文逻辑词彻底无框纯字色**（`assets/css/chinese-study.css`）：`.cn-hl-span.cn-hl-blue` 由暖琥珀底色改为 `background: transparent; border: none; padding: 0; color: #925600; font-weight: 600`，移除背景色、边框与内边距，仅以字色 + 适当加粗区分（`虽然`/`故`/`然则` 等）。
* **改动 2：行内逻辑小标去底框**：`.cn-hl-badge.cn-hl-blue` 改为 `background: transparent; border: none; padding: 0 2px; color: #925600`，保留基础类 11px 小号字，与原文共同呈现无框纯字色。
* **改动 3：顶部图例同步**：`.cn-hl-dot.is-blue` 保持 `#925600`；`study-room.js` 逻辑词图例项补 `is-blue` 类，新增 `.cn-hl-legend-item.is-blue { color: #925600; }`，圆点与「逻辑词」文字统一 `#925600`。
* **未改动**：绿（`#E8F5EE`/`#BCE3CE`/`#268058`）、黄（`#FEF6DC`/`#F8DF96`/`#C98A16`）、浅蓝（`#EAF5FF`/`#BEE0FA`/`#3E8BC7`）、浅紫（`#F4EFFB`/`#DDD1F3`/`#795BB0`）四类底色与深黑小标；无硬边框圆角高亮、正文行高 2.15、点击联动选中态（`is-selected`/`is-active` 深林绿轮廓）均保持原样。
* **测试同步**：更新 `tests/v25-classical-morandi-palette.test.mjs`——四类底色/小标/图例断言保持，逻辑词改为断言原文无底框无边框无内距 + `#925600` + `font-weight: 600`、小标无底框无边框 `padding: 0 2px` + `#925600` 且不得为 `#111827`、图例圆点/文字统一 `#925600`；同步 `chinese-study.css?v=38` 版本号断言与 `tests/chinese-study-room.test.mjs` 版本号断言。
* **验收与红线**：`node --test tests/*.test.mjs` → **63 套全部通过、0 失败 0 跳过**；`full_md_books.json` SHA256 `CAC2A631…F957D00F` 未变、614 张 `.webp` 原图与 `src/core/merge.js` 零改动；刷新静态缓存 `chinese-study.css?v=38`、`study-room.js?v=32`、`main.js?v=76`。

### [2026-12-15 02:31] V2.3.11 文言文精读逻辑词改暖琥珀褐（WorkBuddy）

* **改动范围**：仅调整逻辑词（`logicWord`，复用 `.cn-hl-blue` 类）三处色值为暖琥珀褐色系，与右侧结构网图角色标题 `#925600` 保持一致（`assets/css/chinese-study.css`，`layout.css` 无相关定义、`study-room.js` 图例渲染 `cn-hl-dot is-blue` 无需改动）：
  * 原文高亮 `.cn-hl-span.cn-hl-blue`：`#F5EFEA → #FBF2DF`（暖琥珀褐浅底，无边框圆角不变）。
  * 行内小标 `.cn-hl-badge.cn-hl-blue`：`#C8B09C → #EDD6A8`（暖琥珀浅底 + 基础类 `color: #111827` 深黑字高对比）。
  * 顶部图例圆点 `.cn-hl-dot.is-blue`：`#5C4033 → #925600`。
* **未改动**：绿（`#E8F5EE`/`#BCE3CE`/`#268058`）、黄（`#FEF6DC`/`#F8DF96`/`#C98A16`）、浅蓝（`#EAF5FF`/`#BEE0FA`/`#3E8BC7`）、浅紫（`#F4EFFB`/`#DDD1F3`/`#795BB0`）四类配色；无硬边框圆角高亮、正文行高 2.15、点击联动选中态（`is-selected`/`is-active` 深林绿轮廓）均保持原样。
* **测试同步**：更新 `tests/v25-classical-morandi-palette.test.mjs` 逻辑词底色/小标底色/图例圆点色值与 `chinese-study.css?v=37` 断言、`tests/chinese-study-room.test.mjs` CSS 版本号断言；其余断言未删减。
* **验收与红线**：`node --test tests/*.test.mjs` → **63 套全部通过、0 失败 0 跳过**；图例圆点与小标底色同色系（色相差 ≈5°）且圆点更深；`full_md_books.json` SHA256 `CAC2A631…F957D00F` 未变、614 张 `.webp` 原图与 `src/core/merge.js` 零改动；刷新静态缓存 `chinese-study.css?v=37`。

### [2026-12-15 02:28] V2.3.10 文言文精读逻辑词改深褐色系（WorkBuddy）

* **改动范围**：仅调整逻辑词（`logicWord`，复用 `.cn-hl-blue` 类）三处色值为沉稳深褐色系（`assets/css/chinese-study.css`，`layout.css` 无相关定义、`study-room.js` 图例渲染 `cn-hl-dot is-blue` 无需改动）：
  * 原文高亮 `.cn-hl-span.cn-hl-blue`：`#F7ECEE → #F5EFEA`（温暖深褐调浅底，无边框圆角不变）。
  * 行内小标 `.cn-hl-badge.cn-hl-blue`：`#EBD3D8 → #C8B09C`（深褐质感底 + 基础类 `color: #111827` 深黑字高对比）。
  * 顶部图例圆点 `.cn-hl-dot.is-blue`：`#B57884 → #5C4033`。
* **未改动**：绿（`#E8F5EE`/`#BCE3CE`/`#268058`）、黄（`#FEF6DC`/`#F8DF96`/`#C98A16`）、浅蓝（`#EAF5FF`/`#BEE0FA`/`#3E8BC7`）、浅紫（`#F4EFFB`/`#DDD1F3`/`#795BB0`）四类配色；无硬边框圆角高亮、正文行高 2.15、点击联动选中态（`is-selected`/`is-active` 深林绿轮廓）均保持原样。
* **测试同步**：更新 `tests/v25-classical-morandi-palette.test.mjs` 逻辑词底色/小标底色/图例圆点色值与 `chinese-study.css?v=36` 断言、`tests/chinese-study-room.test.mjs` CSS 版本号断言；其余断言未删减。
* **验收与红线**：`node --test tests/*.test.mjs` → **63 套全部通过、0 失败 0 跳过**；图例圆点与小标底色同色系（色相差 ≈8°）且圆点更深；`full_md_books.json` SHA256 `CAC2A631…F957D00F` 未变、614 张 `.webp` 原图与 `src/core/merge.js` 零改动；刷新静态缓存 `chinese-study.css?v=36`。

### [2026-12-15 02:26] V2.3.9 文言文精读逻辑词改莫兰迪藕荷粉（WorkBuddy）

* **改动范围**：仅调整逻辑词（`logicWord`，复用 `.cn-hl-blue` 类）三处色值为低饱和莫兰迪藕荷粉（`assets/css/chinese-study.css`，`layout.css` 无相关定义、`study-room.js` 图例渲染 `cn-hl-dot is-blue` 无需改动）：
  * 原文高亮 `.cn-hl-span.cn-hl-blue`：`#FDF0E8 → #F7ECEE`（莫兰迪藕荷粉，无边框圆角不变）。
  * 行内小标 `.cn-hl-badge.cn-hl-blue`：`#F8D5BE → #EBD3D8`（文字保持基础类 `color: #111827` 深黑字）。
  * 顶部图例圆点 `.cn-hl-dot.is-blue`：`#C96832 → #B57884`。
* **未改动**：绿（`#E8F5EE`/`#BCE3CE`/`#268058`）、黄（`#FEF6DC`/`#F8DF96`/`#C98A16`）、浅蓝（`#EAF5FF`/`#BEE0FA`/`#3E8BC7`）、浅紫（`#F4EFFB`/`#DDD1F3`/`#795BB0`）四类配色；无硬边框圆角高亮、正文行高 2.15、点击联动选中态（`is-selected`/`is-active` 深林绿轮廓）均保持原样。
* **测试同步**：更新 `tests/v25-classical-morandi-palette.test.mjs` 逻辑词底色/小标底色/图例圆点色值与 `chinese-study.css?v=35` 断言、`tests/chinese-study-room.test.mjs` CSS 版本号断言；其余断言未删减。
* **验收与红线**：`node --test tests/*.test.mjs` → **63 套全部通过、0 失败 0 跳过**；图例圆点与小标底色同色系（色相差 <1°）且圆点更深；`full_md_books.json` SHA256 `CAC2A631…F957D00F` 未变、614 张 `.webp` 原图与 `src/core/merge.js` 零改动；刷新静态缓存 `chinese-study.css?v=35`。

### [2026-12-15 02:22] V2.3.8 文言文精读逻辑词改浅珊瑚橘（WorkBuddy）

* **改动范围**：仅调整逻辑词（`logicWord`，复用 `.cn-hl-blue` 类）三处色值（`assets/css/chinese-study.css`，`layout.css` 无相关定义、`study-room.js` 图例仍渲染 `cn-hl-dot is-blue` 无需改动）：
  * 原文高亮 `.cn-hl-span.cn-hl-blue`：`#EEF2F6 → #FDF0E8`（浅珊瑚橘，无边框圆角不变）。
  * 行内小标 `.cn-hl-badge.cn-hl-blue`：`#CFD9E3 → #F8D5BE`（浅珊瑚橘，文字保持基础类 `color: #111827` 深黑字）。
  * 顶部图例圆点 `.cn-hl-dot.is-blue`：`#52667A → #C96832`。
* **未改动**：绿（`#E8F5EE`/`#BCE3CE`/`#268058`）、黄（`#FEF6DC`/`#F8DF96`/`#C98A16`）、浅蓝（`#EAF5FF`/`#BEE0FA`/`#3E8BC7`）、浅紫（`#F4EFFB`/`#DDD1F3`/`#795BB0`）四类配色；无硬边框圆角高亮、正文行高 2.15、点击联动选中态（`is-selected`/`is-active` 深林绿轮廓）均保持原样。
* **测试同步**：更新 `tests/v25-classical-morandi-palette.test.mjs` 逻辑词底色/小标底色/图例圆点色值与 `chinese-study.css?v=34` 断言、`tests/chinese-study-room.test.mjs` CSS 版本号断言；其余断言未删减。
* **验收与红线**：`node --test tests/*.test.mjs` → **63 套全部通过、0 失败 0 跳过**；图例与浅彩小标同色系（色相差 ≈2°）且圆点更深，符合图例辨识度断言；`full_md_books.json` SHA256 `CAC2A631…F957D00F` 未变、614 张 `.webp` 原图与 `src/core/merge.js` 零改动；刷新静态缓存 `chinese-study.css?v=34`。

### [2026-12-15 02:20] V2.3.7 文言文精读行内小标改浅彩底 + 深黑字（取消深底白字）+ 图例同色系（WorkBuddy）

* **改动 1：行内小标文字统一深黑**（`assets/css/chinese-study.css`）：`.cn-hl-badge` 基础类 `color` 由 `#FFFFFF` 改为 `#111827`；五类子规则删除深色实心底，改为比原文底色深一阶的浅彩底——绿 `#BCE3CE`（总论点/归结）、黄 `#F8DF96`（分论点）、蓝 `#BEE0FA`（论据）、紫 `#DDD1F3`（论证方法）、青灰 `#CFD9E3`（逻辑词），彻底取消深底白字方案。
* **改动 2：原文高亮底色微调**：黄 `#FEF5D9 → #FEF6DC`、紫 `#F6F1FE → #F4EFFB`、青灰 `#EDF1F5 → #EEF2F6`；绿 `#E8F5EE` 与浅蓝 `#EAF5FF` 不变。仍为一律 `border: none` + `border-radius: 4px` + `padding: 2px 4px` 无硬边框水彩晕染。
* **改动 3：顶部图例圆点改同色系高辨识深色**：绿 `#1E7E53 → #268058`、蓝 `#4A94CC → #3E8BC7`、紫 `#8E6EC8 → #795BB0`；黄 `#C98A16` 与青灰 `#52667A` 不变。图例深色圆点与浅彩小标为同色系（色相差 ≤ 6°）且更深，一眼可辨。
* **改动 4：行高与选中态保持不变**：`.cn-kg-para-text` 仍 `line-height: 2.15`；左栏 `is-selected` 与右栏节点 `is-active` 的深林绿轮廓零改动。
* **验收与红线**：`node --test tests/*.test.mjs` → **63 套全部通过、0 失败 0 跳过**（更新 `tests/v25-classical-morandi-palette.test.mjs` 五类底色/小标底色/深黑字/图例圆点断言；「图例与小标 100% 同值」改为「同色系色相差 ≤ 20° 且圆点更深」；更新 `tests/chinese-study-room.test.mjs` 与 `tests/v25` 的 CSS 版本号断言）；Chrome 真实渲染截图核对五色浅彩小标黑字高对比、比底色深一阶、无硬边界、折行无重叠；`full_md_books.json` SHA256 `CAC2A631…F957D00F` 未变、614 张 `.webp` 原图与 `src/core/merge.js` 零改动；刷新静态缓存 `chinese-study.css?v=33`。

### [2026-12-15 02:12] V2.3.6 首页移除「语文结构对比阅读」入口 + 390px 脉搏卡空白修复（WorkBuddy）

* **改动 1：移除首页对比阅读入口**（`src/views/home.js`）：删除语文 `subjectCard` 中的 `{ label: '结构对比阅读', desc: '6 大论证母模归类 · 2~3 篇同结构照骨对比', href: '#/read/study?layer=compare', testid: 'home-compare' }` 一条。语文卡片现为「文言文精读 / 现代文精读 / 写作（筹备中）」3 项，与物理、数学各 3 项对称；2×2 网格与 DOM 顺序（物理→数学→语文→英语）不变。**精读室 `study-room.js` 内部的结构对比阅读 tab、栏目与全部存档数据均未触碰**，仅移除首页直达入口。
* **改动 2：390px 窄屏空白修复**（`assets/css/home.css`）：`@media (max-width:560px)` 下 `.hub-pulse-full` 已改为 `flex-direction: column`，但 `.hub-pulse-main` 仍继承桌面的 `flex: 1 1 320px`；其 `flex-basis: 320px` 在纵向布局中作用于**高度**，把脉搏卡撑至约 415px 形成大片空白。新增 `.hub-pulse-main { flex: none }` 复位为内容高度，实测卡片约 170px、按钮紧贴文字、下方物理卡紧随其后，无横向溢出。
* **改动 3：测试同步**（`tests/v17-source-bank-isolation.test.mjs`）：首页断言由「须含结构对比阅读」改为「须**不含**『结构对比阅读』/`home-compare`/`layer=compare`」，并保留文言文精读、现代文精读、写作的存在性断言；物理/数学路由、2×2 网格与单列断点断言原样保留。
* **验收与红线**：`node --test tests/*.test.mjs` → **63 套全部通过、0 失败 0 跳过**；Chrome 渲染 DOM 快照实测桌面 1280px 与手机 390px 均无横向溢出、无错位、无多余空白；缓存刷新 `main.js?v=75`、`home.css?v=17`、`home.js?v=19`；`full_md_books.json` SHA256 `CAC2A631…F957D00F` 未变、614 张 `.webp` 原图与 `src/core/merge.js` 零改动。

### [2026-12-15 02:05] V2.3.5 文言文精读五色高亮与实心小标配色更新（WorkBuddy）

* **改动 1：五类原文高亮底色更新**（`assets/css/chinese-study.css`）：总论点/归结（绿）`#E8F5EE`、分论点（黄）`#FEF5D9`、论据（**浅蓝**）`#EAF5FF`、论证方法（浅紫）`#F6F1FE`、逻辑词（**青灰**）`#EDF1F5`；一律 `border: none` 无硬边框、保持 `border-radius: 4px` + `padding: 2px 4px` 水彩晕染。论据由藕荷粉改浅蓝、逻辑词由霁蓝灰改青灰，彻底避开与黄色/紫色的撞色。
* **改动 2：行内小标改实心白字**：基础类 `.cn-hl-badge` 统一 `color: #FFFFFF`，五类底色分别为 `#1E7E53`（绿）/`#C98A16`（黄）/`#4A94CC`（蓝）/`#8E6EC8`（紫）/`#52667A`（青灰），无边框圆角、`font-size: 11px`、`padding: 1px 6px` 保持。
* **改动 3：顶部图例圆点与小标底色 100% 同值**：`.cn-hl-dot.is-*` 与 `.cn-hl-badge.cn-hl-*` 五组色值逐一对齐（测试新增断言逐类 `assert.equal` 校验）。
* **改动 4：阅读行距 2.15**：`.cn-kg-para-text` `line-height: 2.2` → `2.15`（行盒 ≈33.3px 仍显著大于 11px 小标占用 ≈18.5px，折行不拥挤重叠）；点击联动选中态 `.cn-kg-para-block.is-selected` 与 `.cn-kg-node.is-active` 的克制深林绿轮廓零改动。
* **验收与红线**：`node --test tests/*.test.mjs` → **63 套全部通过、0 失败 0 跳过**（更新 `tests/v25-classical-morandi-palette.test.mjs` 全部色值/行高/版本号断言，并新增「图例圆点与小标底色 100% 统一」「小标白字」断言）；Chrome 真实渲染截图逐项核对五色圆点/底色/实心白字小标一致、论据浅蓝与逻辑词青灰区分清晰、无硬边框、选中态不变；`full_md_books.json` SHA256 `CAC2A631…F957D00F` 未变、614 张 `.webp` 原图与 `src/core/merge.js` 零改动；刷新静态缓存 `chinese-study.css?v=32`。

### [2026-12-15 01:55] V2.3.4 多论据段落高亮防丢根治（WorkBuddy）

* **根因定位（本次修复的真实原因）**：
  * ① `locateTolerantQuoteSpan`（`src/core/chinese-study.js`）对 AI 偶发输出的「开头句……结尾句」跨句合并 `quote` 无法定位——Tier1 精确匹配失败、Tier2/Tier3 归一化后「开头句结尾句」连成一体也无法在原文命中，函数返回 `null`，`matchHighlightSpans` 里 `if (!span) return` 直接整条丢弃。这是「重录后 4 个史例只亮第 1 个」的**首要根因**：AI 把多个史例写成 `"汤武以百里昌……管仲以霸诸侯"` 一条，整条被吞，只剩没被合并的第 1 条史例亮。
  * ② `buildClassicalStructurePrompt` 的【五】铁律只有文字约束、无具体 Few-shot 正例，AI 仍倾向合并输出。
  * ③ `matchHighlightSpans` 重叠过滤 `if (c.start < cursor) continue` 把**完全嵌套在父区间内部的短片段**（如逻辑词「虽」落在分论点句内）静默跳过。
* **修复**：
  * 新增 `locateTolerantQuoteSpan` Tier 0：按 `……` / `...` / `…` 拆开 quote，分别定位开头句起点与结尾句终点，返回 `{ start, end, tier: 0, ellipsis: true }` 完整区间精准标亮，绝不整条丢弃。
  * Prompt【五】补 **Few-shot 正例**：明确「汤武以百里昌 / 桀纣以天下亡 / 燕昭以破齐存 / 管仲以霸诸侯」4 个史例必须输出 4 条独立 `evidence`，严禁 `……` 合并、严禁只保留第 1 个省略其余、即使段内总高亮达 8~12 条也必须一条不少。
  * 重叠过滤改为**嵌套拆分**：父区间在嵌套片段边界处拆开，短片段独立成条、父区间剩余部分保留；拆分后按 `start` 重排；仅保留含真实汉字的碎片（纯标点「，」「。」残片丢弃）。单段高亮上限放宽至 20 条、无任何 `.slice(0, N)` 数量截断。
* **验收与红线**：`node --test tests/*.test.mjs` → **63 套全部通过、0 失败 0 跳过**（新增 `tests/v26-multi-evidence-anti-drop.test.mjs`，覆盖 8 条高亮（4 史例含 OCR 空格 + 虽然 + 分论点 + 论证对比 + 总论点）100% 渲染且零丢字、`……`/`...` 跨句兜底、嵌套短片段不丢、Prompt Few-shot）；`full_md_books.json` SHA256 `CAC2A631…F957D00F` 未变、614 张 `.webp` 原图与 `src/core/merge.js` 零改动；刷新静态缓存 `main.js?v=74`、`study-room.js?v=31`、`quick-capture-modal.js?v=34`。

### [2026-12-15 01:40] V2.3.3 文言文精读五色高亮「无边框莫兰迪矿物水彩」重构（WorkBuddy）

* **改动 1：五类高亮底色换矿物水彩 + 彻底去边框**（`assets/css/chinese-study.css`）
  * 总论点/归结（竹青绿）`#E3F3EA` → `#EAF2ED`；分论点（缃色暖杏）`#FEF6DF` → `#F6EFE0`；论据（藕荷粉）`#FCEBF1` → `#F6ECEB`；论证方法（淡藤紫灰）`#F6F2FD` → `#F1EEF5`；逻辑词（霁蓝灰）`#E6F1FA` → `#EBF1F5`。
  * `.cn-hl-span` 基础类由 `border: 1px solid transparent` 改为 `border: none`，并删除 amber/sand/violet 三类的 `border-color`，硬边框彻底消失；水彩晕染保持 `border-radius: 4px` + `padding: 2px 4px` + `box-decoration-break: clone`。
* **改动 2：行内微标改无边框同色系浅底深字**
  * `.cn-hl-badge` → `border: none`、`font-size: 11px`、`padding: 1px 6px`；五类分别为 `#D8E8DF`+`#27543F` / `#EBE0C7`+`#7C5A21` / `#EAD8D6`+`#7E4346` / `#E4DFEC`+`#564970` / `#DCE6EE`+`#345875`，并删除全部 `border-color`。
* **改动 3：顶部图例圆点同色系同步**：`#5E8C75` / `#9C732B` / `#9E5B5E` / `#75688F` / `#4F7696`，与高亮底色、微标严格同一色系。
* **改动 4：阅读呼吸感**：`.cn-kg-para-text` 行高 `2.05` → `2.2`（15.5px 字号下行盒 ≈34.1px，远大于 11px 微标 ≈18.5px 占用高度，折行时上下两行微标不拥挤不重叠）。
* **改动 5：双向选中聚焦保留并收敛**：左栏 `.cn-kg-para-block.is-selected` 与右栏 `.cn-kg-node.is-active` 统一为克制深林绿 `#3A6F58` 轮廓 + 低透明度柔和光环（原 `#2B7A5C` / `#1D4D3C`），仅在当前点击激活的段落/节点上出现。
* **验收与红线**：`node --test tests/*.test.mjs` → **62 套全部通过、0 失败 0 跳过**（新增 `tests/v25-classical-morandi-palette.test.mjs`，覆盖五色底色/无边框/微标配色/图例同步/行高呼吸/双向聚焦/缓存版本/红线 SHA）；Chrome 真实渲染截图逐项核对（五色低饱和可辨、无任何硬边框、折行无重叠、选中仅一圈深绿轮廓）；`full_md_books.json` SHA256 `CAC2A631…F957D00F` 未变、614 张 `.webp` 原图与 `src/core/merge.js` 零改动；刷新静态缓存 `chinese-study.css?v=31`。

### [2026-12-15 01:05] V2.3.2 文言文精读室封闭标签词典 + 多论据全覆盖 + 逻辑词短词裁剪 + 网图宽度自适应（WorkBuddy）
* **改动 1：封闭标签词典（全站唯一口径）**（`src/core/taxonomy-dictionary.js`）
  * 新增 `CLASSICAL_LOGIC_WORDS`：文言逻辑词 7 类标准集合（`逻辑词·因果` 故/是以/因此/由是、`逻辑词·转折` 然/虽然/然而/然则/而/顾/独、`逻辑词·递进` 况/且/不仅/甚至/抑、`逻辑词·假设` 向使/若/苟/使/诚/假令、`逻辑词·对比` 反/异乎/较/不如、`逻辑词·设问` 何也/或曰/岂/孰、`逻辑词·归结` 故曰/由此观之/是故）。
  * 新增 `CLASSICAL_SKELETON_BADGES`（论点 3 项 + 论据 3 项 + 论证方法 5 项）与 `CLASSICAL_STANDARD_BADGES`（共 18 项白名单）、`CLASSICAL_BADGE_ALIAS_MAP`（非标准→标准归并别名表）。
  * 新增 `normalizeClassicalBadge(raw)`（任意标签归一化，宁缺毋滥，无法识别返回空）与 `extractClassicalLogicWord(sentence)`（从超长句中提取 1~4 字标志词，全局按词长降序确保「故曰」优先于「故」、「向使」优先于「使」）。
* **改动 2：结构分析 Prompt 注入通用铁律**（`src/core/chinese-study.js` `buildClassicalStructurePrompt`）
  * 新增【五、并列多论据/多事例全覆盖铁律】：并列多个史例/事例必须逐一单独输出 `highlight`，严禁只标第 1 个当代表、严禁 `quote` 用 `……` 跳字合并。
  * 新增【六、逻辑词短词铁律】：`logicWord` 的 `quote` 仅截 1~4 字标志连接词，严禁整句标蓝。
  * 【四】中 badge 说明升级为「严格从封闭标签白名单选取，严禁自造」，并内联列出 `category → badge` 全量映射；修正示例 JSON 中「故曰」的 badge 从 `逻辑词·因果` 改为 `逻辑词·归结`、「分论点一」改为「分论点」。
* **改动 3：解析层硬纠偏兜底**（`src/core/chinese-study.js` `recalibrateParagraphHighlights` + `src/core/classical.js` `normalizeClassicalParagraphsV22`）
  * 每条 highlight 先经 `normalizeClassicalBadge` 归并徽章；`logicWord` 若 quote 超长则用 `extractClassicalLogicWord` 裁剪为标志词本身并归并标签；若整句不含任何标志词则安全丢弃，绝不「整句变蓝」。
  * `normalizeClassicalParagraphsV22` 同步接入徽章归并，作为通用入口兜底。
* **改动 4：网图横向裁切修复**（`assets/css/chinese-study.css`）
  * 为 `.cn-kg-graph-host` / `.cn-kg-board` / `.cn-kg-row` / `.cn-kg-node` 补 `min-width: 0` 并配 `width:100%`，允许 flex/grid 子项真正收缩；`.cn-kg-h-edge` 取消写死 `min-width:44px` 改为 `min-width:0; max-width:88px`；`.cn-kg-rel-pill` 加 `max-width:100%; overflow:hidden; text-overflow:ellipsis`；节点 meta/title 加 `overflow-wrap:break-word`。实测 900px 与 780px 视口右栏网图（含并列/对比胶囊虚线横连）完整无右边缘裁切。
* **验收与红线**：新增 `tests/v24-classical-highlight-lexicon.test.mjs`（12 项：词典 7+11、逻辑词提取长词优先、徽章归并、Prompt 铁律、4 并列史例 OCR 空格全覆盖、整句 logicWord 裁剪为「虽然」、无标志词丢弃、端到端 parse、网图自适应与 CSS min-width 断言、红线 SHA256/614 图）；`node --test tests/*.test.mjs` → **61 个测试文件全部通过、0 失败 0 跳过**；核验 `assets/bank/full_md_books.json` SHA256（`CAC2A631…F957D00F`）未变、614 张 `.webp` 原图与 `src/core/merge.js` 零改动；刷新静态缓存 `chinese-study.css?v=30`、`main.js?v=73`、`study-room.js?v=30`、`quick-capture-modal.js?v=33`。

### [2026-12-15 01:05] V2.3.1 文言文精读室五色高亮配色重构（WorkBuddy）
* **改动 1：五类身份高亮拉开色相差、紫色降饱和**（`assets/css/chinese-study.css`）
  * **论证方法 `method`（紫）更淡更通透**：原文底色 `#EFEAF8` → `#F6F2FD`，新增边框 `#E3D7FA`；行内小标由深紫实底白字改为柔和紫底 `#EDE5FC`（边框 `#DDCDF7`，字色见改动 3）。
  * **论据 `evidence`（褐 → 浅柔粉，与暖黄分论点彻底区分）**：原文底色 `#F4ECE0` → `#FCEBF1`，新增边框 `#F4C4D4`；小标 `#8D6A40` 白字 → 粉底 `#F9D8E4`（边框 `#F4C4D4`，字色见改动 3）。
  * **分论点 `subThesis`（保留浅暖黄并提纯）**：原文底色 `#FEF3D6` → `#FEF6DF`，新增边框 `#F3DC9B`；小标 `#C4821A` 白字 → `#FBEBB8`（边框 `#F3DC9B`，字色见改动 3）。
  * **总论点/归结（`thesis`/`conclusion`）绿 `#E3F3EA` 与逻辑词（`logicWord`）蓝 `#E6F1FA` 的原文底色与图例圆点保持原值不动（两类小标底色在改动 3 中改浅以承载黑字）**。
  * **左栏图例圆点三同步**：`is-violet` `#6F51A4` → `#5E3F99`、`is-sand` `#9C784E` → `#9E335B`、`is-amber` `#C2821E` → `#8F6010`，圆点取该类小标的墨色，与原文底色、行内小标同源同色相，5 色色环分布黄 ≈38° / 绿 ≈150° / 蓝 ≈210° / 紫 ≈262° / 玫红 ≈340°，相邻色相差全部 ≥ 60°。
* **改动 2：盒模型统一，加边框不改变占位**（`assets/css/chinese-study.css`）
  * `.cn-hl-span` 与 `.cn-hl-badge` 新增 `border: 1px solid transparent` 兜底，绿/蓝以透明边框与紫/粉/黄实色边框严格等宽，同一行内不会出现 2px 宽度跳动；同步 `padding: 1px 3px → 1px 2px`、`0 5px → 0 4px` 抵消边框，水平占位与改动前 100% 等宽，360/390px 窄屏零溢出。
* **改动 3：原文正文与行内小标文字全部统一黑色（用户追加要求）**（`assets/css/chinese-study.css`）
  * 删除 5 类 `.cn-hl-span.cn-hl-*` 上的彩色墨字（绿 `#143D2E` / 黄 `#5C3A06` / 粉 `#8C2A4D` / 紫 `#3D2963` / 蓝 `#194263`），基础类改为 `color: inherit`，高亮正文文字与未高亮正文同色（`.cn-kg-para-text` 的 `#1F2924`），身份区分彻底交给底色与边框。
  * `.cn-hl-badge` 基础类统一 `color: #1F2924`，删除 5 类小标各自字色；原深底白字的总论点绿（`#1D5B45`）与逻辑词蓝（`#286291`）改为浅底以承载黑字：绿 `#CFEBDC` + 边框 `#B7DFC9`、蓝 `#D8EAF9` + 边框 `#BCDBF2`，黄/粉/紫小标底色 `#FBEBB8` / `#F9D8E4` / `#EDE5FC` 与边框保持不变。
  * 结果：整段原文（含小标内文字）单一墨黑，五色身份只由「原文底色 + 边框 + 小标底色」三层色相区分，与程序正文完全同色。
* **验收与红线**：`node --test tests/*.test.mjs` → **60 个测试文件全部通过、0 失败 0 跳过**（无任何测试删减，5 色 class 断言如 `task6b-chinese-ui` / `v16-chinese-ui-refactor` / `v21-study-room-and-picker` / `v22-classical-knowledge-graph` 均保持原样通过）；Chrome 真实渲染截图逐项核对色相区分、极淡紫通透度、原文与小标文字全部为黑色且与正文一致、小标浅底仍可辨、无布局错乱；核验 `assets/bank/full_md_books.json` SHA256 未变、614 张 `.webp` 原图与 `src/core/merge.js` 零改动；刷新静态缓存 `chinese-study.css?v=29`。

### [2026-12-15 00:43] V2.3 文言文精读室瘦身 + 录入处物理分段硬锁定与双重校准 + 结构/实词双独立通道（Antigravity）
* **改动 1：文言文精读室彻底瘦身，回归纯净联动阅读页**（`src/views/read/study-room.js`）
  * 删除文言文精读室顶栏的「AI 精读」（`cn-detail-ai-refine`）与「免 API 助手」（`cn-detail-noapi-refine`）按钮及其事件绑定与原地精读弹窗，同步移除空态中的 AI/免 API 触发按钮。
  * 顶栏仅保留：篇目标题 + 轻量切换箭头 + `议论文` 与 5 选 1 论证结构标签 + 右侧 `删除该篇` / `退出精读`。
  * 精读室严格优先按入库锁存的 `passage.physicalParagraphs` 渲染段落，禁止二次重切导致段号错位，完整保留左右 50%/50% 五色高亮 + 分叉网图双向点击联动（不跳顶）。
* **改动 2：根治录入处「只亮第 1 段 / 节点全标 1」分裂 Bug**（`src/core/chinese-study.js`、`src/core/classical.js`）
  * 定位根因：录入处此前未先做物理分段且直接把未分段长古文（如 162 字单段《州县提纲·洁己》）原样发给 AI，导致 AI 全部标成 `paraIndex: 1`，而精读室打开时又通过 `buildLayeredClassicalBlocks` 二次重切为 3 段（且 2 段以上的长段还会被 `> 210` 再次重切），导致第 2、3 段高亮全空、节点全指第 1 段。
  * 修复 `buildLayeredClassicalBlocks` 仅对单段超 140 字原文切分，新建全站唯一物理分段函数 `segmentClassicalPhysicalParagraphs` 并在 `saveClassicalPassage` / `saveClassicalMaterialsBatch` 落盘 `physicalParagraphs`。
  * 抽离全站唯一结构分析 Prompt `buildClassicalStructurePrompt(passage)`：彻底移除 `points`/实词/虚词/活用要求，强制逐段标注不可更改的 `[第1段]` / `[第2段]` / `[第3段]`，明文强约束 `paragraphs` 覆盖 `1..N` 每段、`graph.nodes` 严禁全填 1 且并列/对比按横向并列分叉（同 `row` 不同 `col` + `dashed` 虚线边）输出。
  * 新建 `parseClassicalStructureResponse(raw, physicalParagraphs)` 双重段号校准兜底：`recalibrateParagraphHighlights` 按原句在 `physicalParagraphs` 真实出现位置将误塞进第 1 段的 2/3 段高亮自动归位；`recalibrateGraphNodeParaIndices` 基于引句精准匹配 + IDF 加权 n-gram 重合度 + 塌缩兜底，将全标 1 或错标段号的网图节点自动校准回真实物理段号。
* **改动 3：录入处彻底拆开「结构网图」与「核心实词」双独立通道（省 Token）**（`src/core/chinese-study.js`、`src/components/quick-capture-modal.js`、`assets/css/layout.css`）
  * 新建极简实词链路 `buildClassicalPointsPrompt(passage)` + `parseClassicalPointsResponse(raw)`：仅筛 4~8 个核心实词/虚词/活用/句式（继续禁抽人名/地名/年号/官职专名），绝不附带结构图与段落高亮。
  * 文言文录入台改版为两个完全独立操作：**「AI 结构分析（生成网图入精读）」**（支持录入台内联预览完整结构网图并一键入库跳精读室）与 **「AI 抽核心实词（仅收词句卡）」**（可点「仅收词句卡（不入精读库）」直入 Day 0 当天快刷与 Day 1 次日 4 轮，绝不写入精读库）。
  * 录入处免 API 助手同步支持 **「结构网图 Prompt」** vs **「核心实词 Prompt」** 双模式切换与独立粘贴草稿缓冲，各自走对应解析器且绝不互相覆盖。
* **改动 4：节选标题防串篇修复**（`src/core/doc-picker.js`、`src/core/classical.js`）
  * 升级 `extractChinesePassageTitle` 与 `extractMaterialTitleFromText`：单篇/单材料文末存在 `选自……《XXX》`（如 `选自欧阳修《琴说》`）且本篇无独立主标题时，优先倒序提取本篇文末《琴说》，绝不被同页上方残留的上一篇材料标题（如《送杨寘序》）覆盖；完整保留现代文独立主标题（如《左镰（节选）》）与多材料题组既有兼容。
* **验收与红线**：新增 `tests/v23-classical-capture-split.test.mjs`（6 项），更新 `tests/v22-classical-knowledge-graph.test.mjs` 1 处顶栏按钮旧断言；全量运行 `node --test tests/*.test.mjs` → **56 个测试文件 / 60 项测试套件 / 3193 处断言 100% 全绿（0 失败）**；核验 `assets/bank/full_md_books.json` SHA256（`CAC2A631CFCFB1B41DB6B9292CEAF54493740FE150C7F80ED4579F2FB957D00F`）、614 张 `.webp` 原图与 `src/core/merge.js` 零改动；刷新静态缓存版本号（`layout.css?v=25`、`main.js?v=72`、`topbar.js?v=27`、`study-room.js?v=29`、`quick-capture-modal.js?v=32`、`train/index.js?v=27`、`library/index.js?v=56`）。

### [2026-12-15 00:08] V2.2 文言文精读室单一联动结构网图屏重构（Antigravity）
* **改动 1：彻底做减法，回归语文第一性原理**（`src/views/read/study-room.js`、`src/core/classical.js`）
  * 彻底删除文言文单篇顶部的「全篇总纲」横幅框（`cn-thesis-bar`）、右上角「联动点亮 / 抽骨透视」双视图切换按钮（`STUDY_MODES`）及右侧逐段文字分析卡视图。
  * 彻底清除 Prompt 与精读页中所有「排雷」「前后钩子」「句间咬合」等生造词；实词/虚词/活用/句式严格归属词句卡与次日 4 轮复习，绝不混入结构精读页。
  * 同步净化现代文精读室划词栏与空态残留的「高价值妙句」文案。
* **改动 2：统一 V2.2 扁平 JSON 契约与五色高容错高亮引擎**（`src/core/classical.js`、`src/core/chinese-study.js`、`src/components/quick-capture-modal.js`）
  * 统一 `paragraphs: [{ paraIndex: 1, text, highlights: [{ quote, category, badge }] }]` 与 `graph: { layout, nodes, edges }` 数据契约；`normalizeClassicalParagraphsV22` 强制材料二段号从 `1` 重算；`normalizeClassicalGraphV22` 自动将旧版 V2.1 `diagram` 转为 V2.2 `graph`，兼容 V2.0 `argumentGraph` 动态 SVG 零白屏。
  * 升级 `matchHighlightSpans` 支持 5 色身份高亮（🟢绿 `thesis/conclusion`、🟡琥珀 `subThesis`、🟤沙 `evidence`、🟣紫 `method`、🔵蓝 `logicWord`）+ 极简行内小标，含 `①②③` 注释号或标点微差仍 100% 精准命中、拼接零丢字。
* **改动 3：左栏原文联动精读 + 右栏全篇结构网图 50%/50% 单屏联动**（`src/core/chinese-study.js`、`src/views/read/study-room.js`、`assets/css/chinese-study.css`）
  * 顶栏：左侧显示真实篇名·作者（如 `《六国论》 · 苏洵`）+ `议论文` 徽章 + 5 选 1 论证结构徽章；右侧提供 `AI 精读 / 免 API 助手 / 删除该篇 / 退出精读`。
  * 右栏 `renderClassicalKnowledgeGraphHtml` 完整支持全部 5 种论证结构拓扑（`total_parallel`、`refute_establish`、`contrast`、`story_to_reason`、`progressive`），并列/对比段横向左右并排并以虚线连线标出「并列」「对比」「破立对照」，跨行自动绘制 SVG 分叉/汇聚/直线箭头与居中逻辑胶囊（`总分`、`因果推演`、`由事入理`、`借古讽今` 等）；左右双向点击联动柔绿聚焦并平滑滚动，全程不跳回页顶；未精读篇目展示诚实空态引导 AI/免 API 精读。
* **验收与红线**：新增 `tests/v22-classical-knowledge-graph.test.mjs`，全量运行 `node --test tests/*.test.mjs` → **55 个测试文件 / 59 项用例 / 3119 处断言 100% 全绿（0 失败）**；核验 `assets/bank/full_md_books.json` SHA256（`CAC2A631CFCFB1B41DB6B9292CEAF54493740FE150C7F80ED4579F2FB957D00F`）、614 张 `.webp` 原图与 `src/core/merge.js` 完好无损；刷新静态缓存版本号（`chinese-study.css?v=26`、`main.js?v=71`、`topbar.js?v=26`、`study-room.js?v=28`、`quick-capture-modal.js?v=31`）。

### [2026-12-14 21:58] V2.1 录入台紧凑化 + 语文双端清题与真实标题 + 5 大论证结构深度引擎 + 《六国论》双视图精准复刻（Antigravity）
* **改动 1：录入台紧凑化改造（四科统一）**（`src/components/quick-capture-modal.js`、`assets/css/layout.css`）
  * 彻底删除 `qc-doc-find-btn`（「查找篇目 / 题目」/「查找题目」）按钮；页码输入框输入 250ms 防抖 + `Enter` 回车 + `blur` 失焦即时自动刷新题号下拉框。
  * 「页码」单框（高权重锁定 `96px`，390px 下收缩至 `84px`）与「题号」下拉框（`flex: 1`）并排同行（`.qc-doc-inline-row`），大幅收紧上下留白；「提取该页码范围全文并载入」贴合其下方；清理现代文录入预览残留的 `★ 高价值妙句` 徽章。
* **改动 2：语文首尾双端彻底清题 + 真实标题优先级提取**（`src/core/doc-picker.js`）
  * 新增 `stripChineseExercises(rawText)`：首尾双端彻底切净残留上篇习题、含行首空格或同行 `A./B./C./D.` 的尾部习题（如《左镰》后紧跟的 `6. 下列对小说…` / `7. 下列对小说艺术技巧…`）、文言断句/选择/翻译题与 Markdown 噪音，并在 `segmentChineseBookPassages` / `extractChineseEntryPayload` / `extractChineseRangeCleanText` 全线接线，配合 `validateChineseBodyText` 拦截纯习题/答案页。
  * 升级 `extractChinesePassageTitle` 并导出 `extractCleanChineseTitle`：优先文章真实标题 → 扩展匹配文末出处（`（选自/节选自/摘编自/改编自《…》）`、`（作者《…》，有删改）`、`选自…`）→ 严格过滤教辅书名、纯页码与「基础」。
* **改动 3：文言文 5 大论证结构深度引擎与 V2.1 扁平 JSON 契约**（`src/core/taxonomy-dictionary.js`、`src/core/classical.js`、`src/core/chinese-study.js`）
  * 新增权威封闭词典 `CLASSICAL_ARGUMENT_STRUCTURES`（`total_parallel` 总分并列 / `refute_establish` 破立结合 / `contrast` 正反对比 / `story_to_reason` 借事寓理 / `progressive` 层进推因）及 `normalizeClassicalStructureType` / `getClassicalStructureMeta`，取代录入台与精读室旧版三体裁分类标签。
  * 升级 `buildClassicalPrompt(rawText, { structureType })`：支持用户预选锁定或 AI 从 5 类精准判定，完整注入 5 套专属深度分析框架、反套话黑名单、专名禁抽红线与 V2.1 单一扁平 JSON 契约（`structureType` / `thesis: { quote, summary }` / `flowSummary` / `layers[].highlights[]` / `diagram` / `points[]`），材料二 `paraIndex` 经 `normalizeClassicalLayersV21` 强制归 1 重算；同步兼容旧版 V2.0 JSON 与 `materials[]` 议论文/非议论文分流。
* **改动 4：像素级复刻两张《六国论》参考图（联动点亮 + 抽骨透视）**（`src/core/chinese-study.js`、`src/views/read/study-room.js`、`assets/css/chinese-study.css`）
  * 实现 3 级高容错高亮匹配器 `matchHighlightSpans`（精确匹配 → 去空白/引号/`①②`注释号坐标反映射 → 去标点归一化反映射，自动保障 `thesisQuote` 必标绿与 `isSkeleton` 亮骨，绝不整篇发灰、拼接 100% 零丢字）。
  * 顶部全篇总纲卡展示 `总论点【定位总论点句】`（精准定位至总论点所在段并闪烁聚焦）、`全篇论证脉络`  clickable 链与双模式开关。
  * 模式一「联动点亮」：左文三色精确高亮与行内微胶囊 + 右栏实打实三栏分析卡，实现真正双向点击高亮与平滑居中滚动（全程零跳顶）；现代文左文右注点击联动同步加 `preserveScroll` 守护。
  * 模式二「抽骨透视」：左栏高容错亮骨淡化铺陈 + 右栏 `renderClassicalDiagramHtml` 按 `diagram.layout` 动态渲染全部 5 种论证结构卡片式网格图 + SVG 折线/向下箭头 + 右侧「论证母模拆解」竖排摘要卡（点击卡片定位左文对应段落；老存档无 `diagram` 时平滑降级至 `argumentGraph` 动态 SVG 不白屏）。
* **验收与红线**：新增 `tests/v21-study-room-and-picker.test.mjs`（9 项），同步 6 个测试中已被 V2.1 明确取代的旧断言（无任何无关断言删减）；`node --test tests/*.test.mjs` → **54 个测试文件 / 58 个用例 / 3071 处断言 100% 全绿（0 失败）**；刷新静态缓存版本号（`index.html`: `layout.css?v=24`, `chinese-study.css?v=25`, `main.js?v=70`；`main.js`: `topbar.js?v=25`, `study-room.js?v=27`；全站 `quick-capture-modal.js?v=30`）；`full_md_books.json` SHA256 与 614 张原图、`merge.js` 零改动。

### [2026-12-14 19:35] V2.0.6 录入台页码题号瘦身 + 语文清题正文校验 + 材料段号归零 + 细读卡徽章瘦身（WorkBuddy）

* **改动 1：四科统一「页码」单框 + 「题号」下拉**
  - 去掉双框：`createDocPicker` 移除起始页 / 结束页两个输入框，改单个 `qc-doc-page-input`（placeholder `如 12 或 3-5`）；
  - `parsePageExprInput` 一次正则取数，`-` `—` `–` `~` `～` `至` 全部当区间，倒置归一（5-3 → 3-5），空串/非法返回 null；
  - 平铺长列表整体删除（同时删掉 `renderEntryRow`），改为 `qc-doc-qno-select` 下拉：选段项 `选段 · P76–78 · 左镰（节选）`，题目项 `P78 · 第6题 · 题干预览 14 字`，`change` 后立即载入并自动复位为「请选择」；
  - 换书自动清空页码残留并重套「首段有效区间」（物理 1–9 / 数学 4–8 / 语文 1–5）。
* **改动 2：语文首尾清题、正文校验与真实标题**
  - 篇首残题：本页若同时开启新篇目，则属于更早篇目的尾题（含 `pg.questions` 回填）全部过滤 → P76 不再出现 7/8/9 题；
  - `validateChineseBodyText(text)`：逐行判习题/答案（题号、ABCD 选项、（N分）、下列/根据材料/翻译/断句/补写等），正文汉字 <60 或少于习题汉字即 `ok:false`；
  - `extractChineseEntryPayload` / `extractChineseRangeCleanText` 新增 `bodyValid`（区间内无任何语义篇目时直接 false）；录入台 `guardChineseBody()` 拦截并提示「所选页码未检测到正文，请调整页码」；
  - `extractChinesePassageTitle()`：强标题（含《》或「（节选）」）→ 出处名《X》→ 正文首句；书名/「基础题组」/「第 N 页」全部排除。
* **改动 3：材料二段号从第 1 段重算**
  - `computeClassicalParagraphNumbers(blocks)`：banner `subKind==='material'` 处段号归零；
  - `deriveClassicalParagraphTitle(..., paraNo)` 支持外部段号；`study-room.js` 两处段号与三处 toast 统一改用材料内序号。
* **改动 4：细读卡徽章**
  - 删除 `cn-mod-high-val` 徽章节点，顶栏仅 4~5 字反常标签 + `AI/自划`；三判据标签文案改为「满足 ≥2 项即为高价值句」。
* **实测**：Chrome headless iframe 360px 输入框 112px / 右边界 140 < 卡片 360、390px 124px，均同行零溢出；P76–78 候选仅「选段《左镰（节选）》+ P78 第6/7题」；P4 纯习题 `bodyValid:false`。
* **测试**：新增 `tests/cn-picker-slim.test.mjs`（16 项）；更新 4 个既有测试文件的相关断言；`node --test tests/*.test.mjs` → **57 套 / 0 失败 / 2998 处 assert**（基线 2865）。
* **红线**：`full_md_books.json` SHA256 未变、614 张原图与 `merge.js` 零改动、无关断言零删减。


### [2026-12-14 17:40] V2.0.5 全站 4 类用户录入数据统一补齐删除与云端墓碑防回弹（Antigravity）
* **改动 1：数据层与云端墓碑防回弹**
  * `src/components/modal.js`：新增 `openDeleteConfirmModal` 统一中文二次确认弹窗（显式展示删除对象名称、墓碑防回弹提示及可选联动勾选框）。
  * `src/core/db.js`：`deleteProblem` 增加关联 `cards` 墓碑写入、`siyan.actionStuck.v1` 动作卡顿清理及 `db:cards-changed` / `db:reviews-changed` / `review:changed` / `ledger:changed` 全链路角标广播；`deleteCard` 同步补 `review:changed` 广播。
  * `src/core/classical.js`：`deleteClassicalPassage` 新增 `deleteLinkedPoints`（默认 `true` 联动清理并写 `passages` + `classicalPoints` 墓碑；传 `false` 时解绑 `passageId: ''` 保留考点卡防级联误删）并广播刷新；`deleteClassicalPoint` 补 `review:changed` 广播。
  * `src/core/chinese-study.js` & `src/core/merge.js`：新增 `deleteModernEssay` 与 `deleteModernAnnotation`（分别写 `modernEssays` 与 `modernAnnotations` 墓碑），`merge.js:mergeModernEssays` 在保持并集同步铁律前提下按 `modernAnnotations` 墓碑过滤单条已删批注，确保多端同步绝不回弹。
* **改动 2：4 类界面统一删除入口 + 防跳顶 + 390px 窄屏样式**
  * 理数错题：`src/views/library/model-bank.js` 每条错题行右侧新增轻量「删除」按钮（`mb-delete-problem` + `preserveScroll`）；`src/views/library/detail.js`「删除该题」弹窗显式展示题名。
  * 文言文篇目：`src/views/read/study-room.js` 文言文列表每卡右侧（`cn-delete-passage-btn`）与精读室顶栏（`cn-detail-delete-passage`）均新增「删除该篇」（弹窗默认勾选联动清理该篇派生考点卡）。
  * 现代文篇目与细读卡：`src/views/read/study-room.js` 新增现代文篇目清单条每卡右侧「删除该篇」（`cn-mod-row-delete-btn`）与精读顶栏「删除该篇」（`cn-mod-delete-essay-btn`），单条细读卡「移除」（`cn-mod-remove-ann`）改走 `deleteModernAnnotation` 写墓碑防回弹。
  * 知识点与文言考点卡：`src/views/library/cards.js` 每卡右上角直接提供克制「删除」小按钮（与右侧「点击显示」严格分区）；`src/views/train/index.js`「当天快刷」（`today-card-delete-btn`）与「4 轮复习」（`memory-card-delete-btn`）统一接入 `openDeleteConfirmModal` + `preserveScroll`。
  * 样式：`assets/css/model-bank.css`、`assets/css/library.css`、`assets/css/chinese-study.css`、`assets/css/train.css` 补充 390px 窄屏安全布局（`flex-shrink: 0`、不挤压标题、不溢出卡片）。
* **验收与红线**：新增 `tests/global-delete-tombstone.test.mjs`（6 项）；运行 `node --test tests/*.test.mjs` → **52 套文件 / 56 用例 / 2927 处断言 100% 全绿**；刷新缓存号（`index.html`、`main.js`、`library/index.js`）；`full_md_books.json` SHA256 与 614 张原图零改动。

### [2026-12-14 17:35] V2.0.4 现代文细读卡标签极简纯中文（WorkBuddy）
* **背景**：现代文细读卡胶囊、编辑下拉与盲区统计此前展示「R1 · 搭 · 超常搭配」「R1 搭 · 自划…」等重复单字代号与 R 前缀，现统一为 4~5 字纯中文标签，后台 `anomalyCode: R1~R9` 协议不变。
* **改动 1：九类反常标签纯中文化**（`src/core/taxonomy-dictionary.js`）：`R1 搭配反常 / R2 详略反常 / R3 拟人称谓 / R4 重复反常 / R5 句式反常 / R6 多余动作 / R7 逻辑反常 / R8 用词分量 / R9 叙述层反常`，`label === short === name`，4~5 字纯中文，`code` 仍为 R1~R9；`note`/`anchor` 定义与 AI Prompt 锚点保持不变。
* **改动 2：兼容读写与旧存档清洗**（`src/core/chinese-study.js`）：新增 `getModernAnomalyLabel(codeOrName)` + `LEGACY_ANOMALY_ALIASES`；`normalizeModernAnnotation` 的 `anomalyName` 统一切到词典纯中文标签（旧存档 `R1 · 搭 · 超常搭配` 也自动清洗），`anomalyCode` 原样保留；`summarizeBlindSpots` 增加 `label`，`buildModernPreScreenPrompt` 同步新标签。
* **改动 3：前端展示三处收口**：`study-room.js` 细读卡胶囊 / 编辑下拉 / 字段标签 / 提示 toast、`quick-capture-modal.js` 预览卡胶囊与提示文案、`model-bank.js` 盲区标题与胶囊、`weakness-stats.js` `anomalyCoverage` 增加 `label` —— 全部不再出现 `R1~R9` 前缀与单字代号。
* **改动 4：测试与缓存**：更新 `tests/v20-batch1-detox.test.mjs`（标签断言加纯中文 4~5 字校验）、`tests/v20-batch2-chinese-core.test.mjs`（`anomalyName === '搭配反常'`）；新增 `tests/modern-anomaly-labels.test.mjs`（5 项：编码映射、旧存档清洗、细读卡规范化、盲区统计、UI 静态回归）；`node --test tests/*.test.mjs` → **51 套 / 55 个顶层用例 / 0 失败，测试内 assert 2865 处**；缓存号 `main.js?v=68`、`study-room.js?v=24`、`library/index.js?v=54`、`model-bank.js?v=24`、`quick-capture-modal.js?v=28`。
* **红线**：`full_md_books.json` SHA256 未变、614 张原图零改动、`merge.js` 零改动、旧存档 `anomalyCode` 完全兼容。

### [2026-12-14 17:16] V2.0.3 训练台手动计时门禁 + 文言文多材料切分与议论文严格分流（Antigravity）
* **改动 1：「裸题快辨」与「动作特训」手动开始门禁 + 分层合理时长 + 温和超时**
  * `src/core/train-engine.js`：新增 `TRAIN_TIMER_PRESETS`（`45s/60s/90s/120s/不限时`）、`getRecommendedBlindTimerSeconds`（★1~3=60s、★4~5=90s）、`getRecommendedActionTimerSeconds`（转译/狙击/触发词=45s、首步/换刀/过程切分/物理单点=90s、数学纯变形与单点=120s）、`formatTimerDisplay`、`createManualTimerController`（构造零自动计时，仅 `start()` 启动，支持 `pause/resume/setLimit`，超时进入 `已超时 +Ns` 不锁死交互）。
  * `src/views/train/index.js` & `assets/css/train.css`：为裸题快辨（3 轮与自由混排）与动作特训 4 大子栏全部接入待开始门禁卡（`train-ready-gate` + 题数 + 推荐限时 + 档位胶囊 + 「开始计时训练 →」主按钮；单点连击保留右侧「直接浏览并打印 A4 练习纸」不走表入口）；答题态顶部集成档位快切、计时胶囊与「暂停 / 继续」按钮；切换 Tab / 子栏 / 学科自动清表并回待机态。
* **改动 2：文言文多材料自动切分器 + 多材料 Prompt / 解析器**
  * `src/core/classical.js`（并由 `chinese-study.js` 与 `doc-picker.js` 透传导出）：新增 `splitClassicalMaterials(rawText)`，精准识别 `材料一/二/三`、`【甲】/【乙】`、`〔甲〕/〔乙〕`、`文本一/二`、`（一）/（二）` 与独立成行 `甲/乙`（实测真实书库 P155、P156 均精确拆为 2 份独立材料，单篇返回 `[{ label: '全文', ... }]`）。
  * 升级 `buildClassicalPrompt`、`parseClassicalJSON`、`parseClassicalDiagnosisJson`：将 `materials[]` 分段注入 Prompt，明文严禁把材料二当成材料一续段合并，明确 `isArgumentative` 判定标准并兼容新多材料 JSON 与旧单篇 JSON。
* **改动 3：文言文入库严格分流（仅议论文入精读库，非议论文只收核心词句卡）**
  * `src/core/classical.js`：新增 `saveClassicalPointsOnly`（仅写入 `classicalPoints` 附材料出处标签，严守 Day 0 快刷 / Day 1 第 1 轮边界，绝不写 `passages`）与 `saveClassicalMaterialsBatch`（按每份材料的 `includeInLibrary` / `isArgumentative` 严格分流，双议论文拆成两条独立 `passages` 记录绝不合并）。
  * `src/components/quick-capture-modal.js` & `assets/css/chinese-study.css`：文言文录入预览区新增「材料切分与入库分流预览卡」（`qc-cl-materials-preview`），清晰标明每份材料分流去向，并提供「收入精读库」手动勾选覆盖开关（`qc-cl-mat-lib-toggle`）。
* **验收与红线核验**：新增 `tests/train-timer-and-classical-routing.test.mjs`（7 项）；运行 `node --test tests/*.test.mjs` → **50 套通过 / 0 失败（共 2827 处断言）**；刷新缓存号（`index.html`: `train.css?v=19`, `chinese-study.css?v=23`, `main.js?v=67`；`src/main.js`；`quick-capture-modal.js?v=27`）；`full_md_books.json` SHA256、614 张原图与 `merge.js` 零改动。

### [2026-12-14 17:03] V2.0.2 智能录入台全链路排查修复与 4 科 × 3 入口 E2E 实测（Antigravity）
* **改动 1：语文文档选取彻底去串题与去 Markdown 噪音**
  * `src/core/doc-picker.js`：新增 `cleanChineseMarkdownNoise`（剥离页码注释、图链、上标注脚、`###`、`>` 与 `\~`/`\_` 转义）、`segmentChineseBookPassages`（跨页按篇目边界将每篇拆分为 `pureProse` 与 `exercises[]`，并给每道题绑定真实所属 `unitId`/`passageTitle`）、`extractChineseEntryPayload` 与 `extractChineseRangeCleanText`。`src/components/quick-capture-modal.js` 的 `pickPassage` / `pickQuestion` / `loadFullRange` 全面切走 `queryMdBookSlice` 整页直拼。真实书库 P76–78《左镰（节选）》与 P155 文言文实测零上篇串题、零裸露 Markdown 符号。
* **改动 2：根治文言文精读室白屏 + 打通状态 A/B 与全站免 API 容错解析**
  * `src/views/read/study-room.js`：修复 `renderStudyTopHeader` 中 `inferClassicalStructureModel(passage)` 返回 `null` 时访问 `.key` 抛 `TypeError` 导致点「进入精读 →」白屏的致命缺陷；新增状态 A 未精读引导条（`cn-cl-unrefined-banner`）与原地免 API/AI 精读回填弹窗，并让 `renderChineseStudyRoomView` 同时兼容 `routeParams` 与 hash query；`assets/css/chinese-study.css` 补充 390px 窄屏样式。
  * `src/core/safe-json.js`：新增统一容错解析器 `parseTolerantJson`（剥离代码块围栏与首尾废话、安全归一结构性中文引号/冒号/逗号且不伤字符串内合法中文引号、自动转义单反斜杠 LaTeX 如 `\frac`/`\Delta`/`\theta`/`\ln`、支持尾逗号与栈平衡精确检测截断位置并给出具体中文报错）。已全面接入 `quick-capture.js`、`classical.js`、`chinese-study.js`、`master-anatomy.js`。
* **改动 3：物理/数学 V2.0 免 API 回填 + 拍照双图 / Ctrl+V / 多模态 API 全面体检修复**
  * `src/core/quick-capture.js`：`parseScienceDiagnosisJson` 补提 `stem`、兼容 `mathGrid` 的 `key/code/label`（避免 AI 输出 `M_retrieval` 被静默丢弃）；`saveQuickMistakeCard` 支持 `extraImages` 持久保存第 2 张手写作答图；`src/core/chinese-study.js` 兼容 `emotionSpectrum.taboo/forbidden` 别名。
  * `src/core/gemini.js`：新增 `buildInlineImagePart(blob)` 从 DataURL 提取真实 `mimeType` 与非空 `base64`；`callGemini` 增加 60s `AbortController` 超时保护与非 JSON 错误文本可读化。
  * `src/components/quick-capture-modal.js`：修复 Ctrl+V 贴图调用 `renderBody()` 清空已填表单的缺陷（改为刷新 `activeDropBox._refreshThumbs()`）；兼容手机相机空 `File.type` 图片；四科多模态请求体统一附带 `【附图 N：原题图/手写作答图】` 角色标记；理科 API 失败自动展开免 API 助手；`applyParsedScience` 动态补齐新 `leadModel` 选项并显示 V2.0 工程字段已解析摘要胶囊；`applyClassicalJson` / `applyModernJson` 补足纯 JSON / 纯图回填正文兜底。
  * `src/views/library/detail.js`：补充 `difficultyMeta?.star` / `pathologyMeta?.label` 空安全防护。
* **端到端验证、缓存刷新与红线核验**：
  * 新增 `tests/capture-e2e.test.mjs`（14 项端到端断言），完整模拟 4 科 × 3 入口全部 12 条链路（含真实 `full_md_books.json`《左镰》P76–78 与文言 P155、落库后真实渲染 `detail.js` / `study-room.js` HTML 非空零异常）。
  * 全量测试：`node --test tests/*.test.mjs` → **49 套通过 / 0 失败（共 2727 处断言 100% 全绿）**。
  * 缓存号刷新：`index.html`（`chinese-study.css?v=22`, `main.js?v=66`）、`src/main.js`（`topbar?v=23`, `train?v=24`, `library?v=52`, `detail?v=23`, `study-room?v=22`）、`src/views/library/index.js`（`model-bank?v=22`, `cards?v=28`），全站 5 处统一 `quick-capture-modal.js?v=26`。
  * 红线核验：`assets/bank/full_md_books.json` SHA256 保持 `CAC2A631CFCFB1B41DB6B9292CEAF54493740FE150C7F80ED4579F2FB957D00F`、614 张 `.webp` 原图零改动、`src/core/merge.js` 零改动。

### [2026-12-14 16:30] V2.0.1 逐行遮罩接力滚动不跳顶（WorkBuddy）

**问题**：在「逐行遮罩接力揭晓」区点击任意一行磨砂遮罩或「再放开一行线索 →」，页面滚动条瞬间跳回顶部。

**根因（已用 Chrome 复现）**：
- `detail.js` 的接力行 / 按钮回调都写成 `relay.revealNext(); renderFourGrid();`；
- `renderFourGrid()` 第一行就是 `clear(fourGridHost)`，而该宿主承载着**四格决策卡 + 接力区 + 踩坑附例**整块内容；
- 清空的瞬间文档高度塌陷，浏览器把 `scrollTop` 夹到 0（实测清空前 `scrollY=900`，清空后 `=0`），随后重建内容也不会自动回到原位置。

**改动 1：`src/views/library/detail.js` 改为局部 DOM 更新（首选方案）**
- 新增 `updateRelayUI()`：只更新
  - `.fg-relay-stat` 的 `已揭晓 X/Y 行`；
  - `li[data-step-idx]` 的 `is-open / is-masked` 类、`data-masked`、`role/tabindex/aria-label`，并把 `.fg-relay-text` ↔ `.fg-relay-veil` 用 `replaceWith` 就地替换；
  - `[data-testid="fg-relay-actions"]` 内的按钮组（`clear` + 重新 append `relayActionNodes()`）；
  - **完全不碰 `fourGridHost` 本身**，因此文档高度与滚动锚点全程不变。
- 新增 `relayStatLabel()` / `relayVeilHint(idx)` / `relayActionNodes()` 复用于首渲染与局部更新，避免两套文案漂移。
- 新增统一事件入口 `applyRelayAction(mutate, okMsg)`：`e.preventDefault()` + `e.stopPropagation()` → 改状态 → `updateRelayUI()`，杜绝 `<a href="#">` / 父级容器触发的默认跳顶。
- 遮罩行 `onClick/onKeydown` 改为**按实时状态**判定 `relay.isStepVisible(idx)`：局部更新不重建节点，闭包里捕获的 `visible` 会过期，否则已揭晓行再点会继续多放一行。
- 四格 `cellMask` / `cellRemask` 也补了 `preventDefault/stopPropagation`。

**改动 2：新建 `src/core/scroll-guard.js`（兜底保护）**
- `captureScrollState(win, doc)`：快照 `window.scrollY/scrollX` + `scrollingElement/documentElement/body` + `main/.app-main/.page-scroll/.detail-scroll/.modal/.qc-modal-body` 等外层容器的 `scrollTop/scrollLeft`；
- `restoreScrollState(state, win, doc)`：仅当偏差 > 1px 才写回，优先 `scrollTo({ top, left, behavior: 'instant' })`（老浏览器 `catch` 回落两参数签名），**永不 `scrollTo(0, 0)`**；
- `preserveScroll(mutate, {win, doc, raf})`：快照 → 重绘（`finally` 保证异常也回位）→ 同步回位 → `requestAnimationFrame` 再兜一次。
- `renderFourGrid()` 改为 `preserveScroll(() => renderFourGridInner())`，原逻辑下沉为 `renderFourGridInner()` —— 四格卡揭晓 / 编辑保存 / 盲测总控等其它全量重绘路径一并获得守护。

**改动 3：`src/views/train/index.js` 训练台同步**
- 两处 `drawInteractive()`（裸题快辨自由混排、4 轮复习盲测）均改为 `preserveScroll(drawInteractiveInner)`；
- 「卡壳 · 放开第 N 行线索」按钮补 `preventDefault/stopPropagation`。

**验证**
- 新增 `tests/relay-scroll-guard.test.mjs`（14 项断言）：快照记录、清空后 instant 精准回位且无 `scrollTo(0,0)`、无变化零滚动调用、`finally` 异常守护、连续三次局部更新零滚动调用、`revealNext` 计数 1/3→2/3→3/3 与 `resetSteps` 归零、详情页接力行走 `updateRelayUI` 不走 `renderFourGrid`、`renderFourGrid` 包裹 `preserveScroll`、训练台两处守护、全仓无 `scrollTo(0, 0)`。
- Chrome headless 实测（600×900）：无守护 `900 → 0`（复现缺陷）；有守护（清空 + 同步重建）`900 → 900`；连续三次局部更新后仍 `900`；`behavior: 'instant'` 支持。
- `node --test tests/*.test.mjs` → **48 套 / 0 失败**。
- 缓存号：`detail.js?v=22`、`train/index.js?v=23`（`main.js`）。红线：`full_md_books.json` SHA256 未变、614 张原图与 `merge.js` 零改动。

### [2026-12-14 16:12] V2.0 Batch 3（物理与数学双引擎分家重铸 & V2.0 全量上线）（Antigravity）
* **改动 1：彻底拆分物理版与数学版 AI 诊断 / 五步深析 / 解题 Prompt 与数据结构**
  * `src/core/taxonomy-dictionary.js`：新增物理泛词第一刀拦截表 `PHYSICS_BANNED_VAGUE_FIRST_BLADES` / `isVaguePhysicsFirstBlade`、数学 12+6 最贵限定词 `MATH_EXPENSIVE_QUALIFIERS` 与前向搜索禁词 `MATH_BANNED_HINDSIGHT_WORDS` / `findMathHindsightWord`。
  * `src/core/quick-capture.js`：拆出独立 `buildPhysicsDiagPrompt`（绑定 25+1 封闭词典 + 无模型题 3 子家族 + `freeConditions[]` / `interfaceCoupling` / `processSegments[]` / `faultCode(P1~P4)` + 泛词第一刀禁令）与 `buildMathDiagPrompt`（彻底去物理 P1~P4 与主角模型外壳，落实五格归因 + 12+6 最贵限定词 + `conditionTrace` 未用条件即锚点 + `triggerEntry` 三列 + `decisionGap` 禁「注意到」 + `verifyAction` 10 秒验算）；升级 `parseScienceDiagnosisJson` 与 `saveQuickMistakeCard` 落盘两科工程字段并同步 `data.mathBook`。
  * `src/core/master-anatomy.js`、`src/core/prompts.js`、`src/core/problem-schema.js`、`src/core/workbook.js`：拆出 `buildPhysicsFiveStepPrompt` 与 `buildMathFiveStepPrompt`；升级 `buildSolvePrompt` 与 `PROBLEM_SCHEMA` / `FRONTEND_FIELD_CONTRACT`（277 叶子路径 0 孤儿）；清理 `workbook.js` `["牛顿定律", "动能定理"]` 泛词示例。
  * `src/core/mistake-card.js`、`src/views/library/detail.js`、`src/components/quick-capture-modal.js`、`assets/css/model-bank.css`：规范化并持久化物理 4 工程字段与数学 5 工程字段（100% 兼容旧错题）；详情页四格决策卡按学科彻底分家（物理：模型归类与白送条件 / 过程切分与卡点定位 / 红绿核心对比 / 硬触发信号；数学：五格归因与条件溯源 / 活工具箱与触发表条目 / 前向决策链对比 / 10 秒验算固定动作），编辑态同步支持并实时校验泛词/马后炮/禁词。
* **改动 2：复盘统计页按学科切分真实归因分布**
  * `src/core/weakness-stats.js` 新增 `buildSubjectAttributionStats`；`src/views/library/model-bank.js` 复盘统计页新增「按学科真实归因分布（V2.0）」三签面板（`物理归因`：P1~P4 + 25+1 模型分布；`数学五格`：五格失分分布 + 10 类运算故障「本月第 N 次」频次 + 10 秒验算小卡纸；`现代文盲区`：A~J 十类错因 + R1~R9 覆盖盲区）。
* **验收、缓存刷新与推送**：新增 `tests/v20-batch3-science-split.test.mjs`（7 项）；刷新 `index.html`（`model-bank.css?v=22`, `chinese-study.css?v=21`, `main.js?v=65`）、`src/main.js`、`src/views/library/index.js` 缓存号；运行 `node --test tests/*.test.mjs` → **47 套测试 / 2738 处断言 100% 全绿（0 失败）**；核验 `assets/bank/full_md_books.json` SHA256（`CAC2A631…F957D00F`）、614 张原图与 `src/core/merge.js` 零改动；提交并推送至 `origin main`。

### [2026-12-14 16:02] V2.0 Batch 2（语文内核重铸：文言文三体裁语义有向图 + 现代文九类反常三步还原）（Antigravity）
* **改动 1：文言文统一三体裁反套路 Prompt + 动态语义有向图 + 弹性层卡**
  * `src/core/classical.js` & `src/core/chinese-study.js`：合并 `buildClassicalPrompt` 与 `buildClassicalCapturePrompt`（单一真相源），强制三体裁判定（`biography` 人物传记 / `argument` 议论奏疏家书 / `narrative` 记事游说杂记），内置 `CLASSICAL_CLICHE_BLACKLIST`（禁「开篇定调/承上启下/深化主旨/首尾呼应/层层递进/凸显形象/引出下文/总结全文/交代背景」）与 `detectClassicalCliches`；明文禁抽人名/地名/年号/官职单字并要求当前语境义；输出并解析完整 JSON（`genre`, `summary`, `flowChain[]`, `layers[]` 含 `title/core/sentenceLogic/hooks/pitfalls/sentences`, `argumentGraph: { nodes, edges }`, `points[]`）。
  * `src/core/chinese-study.js` & `src/views/read/study-room.js`：新增 `normalizeArgumentGraph` 与 `buildDirectedArgumentGraphSvg`（Kahn 拓扑分层 + 动态 SVG 有向箭头 + 7 类真实语义边标签「因果/转折/递进/对比/并列/映衬/伏笔」+ 节点 `data-layer-idx` 点击定位左文段落）；彻底删除 `buildTreeForkSvg` / `buildTreeConvergeSvg` / `buildTreeDownSvg` 与 `LIUGUO_LAYER_PRESETS`，无 `argumentGraph` 时诚实呈现 `cn-skel-empty-state` 引导触发 AI / 免 API 精读；联动点亮右栏每层卡片改为弹性渲染，`hooks` / `pitfalls` 为空或 `null` 时直接隐藏，不留空壳占位框，兼容旧存档与手填分析。
* **改动 2：现代文结构化细读卡 + 孙绍振三步还原 + 好反常三判据 + 母题情感色谱 + A~J 十类错因**
  * `src/core/chinese-study.js`：新增 `normalizeModernAnnotation`（`R1~R9`、`plainRewrite`、`lossContrast`、`naming`、`threeCriteriaCheck: { nearMetaphor, lossIfRemoved, threeLayers }`、`isHighValue`，向后兼容旧 `comment`）、`normalizeModernThemeMeta`、`getEmotionWarningForTheme`（自然/乡土母题主动警示严禁答成「热爱自然」）、`computeModernBlindCoverage`（盲读先划句命中覆盖率）、`recordModernReadingFault` / `summarizeModernReadingFaults`（现代文阅读十类错因 A~J）、`MODERN_CLICHE_BLACKLIST` / `detectModernCliches`；重写 `buildModernPreScreenPrompt` 完整注入 R1~R9、9 大母题、情感色谱、孙绍振三步法、好反常三判据、命题偏好三检及套话黑名单，新增 `parseModernScreenJson` 兼容 V2.0 对象 JSON 与旧数组 JSON。
  * `src/views/read/study-room.js` & `src/components/quick-capture-modal.js` & `assets/css/chinese-study.css`：现代文精读室新增顶部「母题判定 + 情感色谱禁忌预警条」（`cn-mod-theme-banner`）与「盲读先划句 → AI 复盘覆盖率条」（`cn-mod-coverage-bar`），细读卡展示 `R1~R9`、`★ 高价值妙句 / 命题偏好`、`① 替换平话 → ② 对比损失 → ③ 命名` 及弹性「好反常三判据检验」，完整保留盲读整卡遮罩与逐条揭晓流；底部接入「现代文阅读十类错因 A~J」复盘与全库统计区（`cn-mod-faults-panel`）；智能录入台双工作台同步落盘 `argumentGraph/layers/flowChain/summary` 与 `theme/emotionSpectrum`，清除残留「本地初筛」提示。
* **测试与红线核验**：新增 `tests/v20-batch2-chinese-core.test.mjs`（9 项验收），仅同步更新 `tests/v16-chinese-ui-refactor.test.mjs` 中已淘汰的 `buildTreeForkSvg` 静态断言为动态 `argumentGraph` 断言；`node --test tests/*.test.mjs` → **46 套通过 / 0 失败**。红线核验：`assets/bank/full_md_books.json` SHA256（`CAC2A631…F957D00F`）、614 张 `.webp` 原图与 `src/core/merge.js` 零改动。按指令暂未 `git push`，待 Batch 3 推进。

### [2026-12-14 15:49] V2.0 Batch 1（底层排毒 + 权威词典统一 + Day 0/1 调度边界修复）（Antigravity）
* **背景**：依据《假智能与方法论偏离全面审计报告.md》（`docs/假智能与方法论偏离全面审计报告.md`），执行 V2.0 第一批次底层排毒、四科封闭词典统一与 Day 0 / Day 1 调度边界修复。
* **改动 1：彻底清除全仓本地伪智能 / 静默降级造假（改为宁缺毋滥空态 + 免 API 助手引导）**
  * **文言文**（`src/core/chinese-study.js`、`src/views/read/study-room.js`、`src/components/quick-capture-modal.js`）：删除 `extractAutoCorePointsForPassage` 虚词充实词与截首句造假；删除 `filterClassicalWhiteZoneCorePoints` 37 词硬表匹配与凑满 5 条逻辑；删除 `deriveLayerStructureAnalysis` 段序套话、`annotateClassicalLayerSentences` / `classifyLayerSentencesTriColor` 通用正则涂色、`deriveClassicalParagraphTitle` 位置标题、`deriveSkeletonNodes` 取模贴角色、`buildClassicalArgumentFlow` 按段数硬拼假树与六国论/过秦论硬编码假图、`buildClassicalBoneProfile` 截首尾句骨架、`inferClassicalStructureModel` 正则猜测与默认 M2；精读页抽骨透视在无精读结构数据时诚实渲染清爽空态并引导手填或触发 AI / 免 API 精读；录入台 AI 失败不再静默降级，直接展开免 API 助手。
  * **现代文**（`src/core/chinese-study.js`、`src/views/read/study-room.js`、`src/components/quick-capture-modal.js`）：彻底删除 `suggestModernHighlightsLocal` 与录入台「本地快速初筛反常 / 妙句」按钮；精读室「AI 筛选」在无 API Key 或调用失败时明确提示并一键打开「免 API 现代文筛选助手」弹窗。
  * **物理与数学**（`src/core/train-engine.js`、`src/core/mistake-card.js`、`src/engines/math/index.js`、`src/engines/calc/modeling.js`、`src/core/past-papers.js`、`src/core/weakness-stats.js`、`src/core/schema.js`、`src/core/deep-workbench.js`、`src/components/five-step-anatomy.js`）：删除 `train-engine.js` 拼接假第一刀、`CONDITION_TRANSLATION_RULES`、`BUILTIN_TRANSLATE_CARDS`、写死 checklist 与万能假陷阱；删除 `mistake-card.js` 硬凑「调用【XX】标准模型切入」；删除 `engines/math/index.js` 缺数据时伪造「代价：中 / 超过 5 行止损」假工具箱（改渲染空态提示）；删除 `engines/calc/modeling.js` 拿结论充白送条件与拿标题充事件点；废除 `past-papers.js` 旧版 12 类关键词乱猜，改为 25+1 封闭词典精确匹配（无归类时诚实返回「待归类」）；删除 `schema.js` 白板 `placeholder: true` 占位假标签；`deep-workbench.js` 与 `five-step-anatomy.js` 为 `source: 'preset'` 通用预设动图加上明确角标「通用原理示意（参数非本题）」。
* **改动 2：升级 `src/core/taxonomy-dictionary.js` 为全仓唯一权威词典（V2.0）**
  * **物理 25+1**：按 `role`（`lead` 6 / `interface` 大卡 4 + 小卡 4 / `standalone` 3 / `topic` 8 / `nomodel` 1 含 `纯运动学 / 图像即模型 / 新情境与超定条件` 三子家族）完整收口，物理 4 卡点严定为 `P1 认不出模型` / `P2 切不对过程（切少/切多/切错位/忘衔接）` / `P3 选错工具` / `P4 算错`。
  * **数学独立诊断词典**：彻底与物理 P1~P4 解耦（`getPathologiesForSubject('math')`、`detail.js`、`quick-capture-modal.js`），建立五格归因（知识/运算10类可诊断故障/审题4类/书写5类/检索2类）；全仓（含 `bank-usage.js`、`quick-capture.js`、`mistake-remedy.js`、`detail.js`）统一拦截「粗心/马虎/大意/没看清」禁词。
  * **语文词典纠偏统一**：现代文九类反常 `R1~R9` 补齐「搭/详/拟/重/句/余/逻/量/叙」定义与锚点，补齐 9 大母题与情感色谱；纠偏交付层为真正的现代文阅读十类错因 A~J；文言文统一为三大体裁（`biography / argument / narrative`）并提供旧 `C1~C6` / `M1~M7` 别名向后兼容归一。
* **改动 3：Day 0 / Day 1 调度边界彻底修复 + 单卡墓碑删除**
  * `classical.js` 新建文言考点 `nextDue` 严格设为 `startOfDay(now) + DAY` 并记录 `createdAt`；`quick-capture.js` 新建 A 类概念卡与 B 类错题 `nextDue` 严格为 `startOfDay(now) + DAY`；`train-engine.js` 新增 `isDay0FreshRecord`，保证 Day 0 A 类卡与文言考点仅进「当天快刷」绝不出现在当天「4 轮记忆复习」，Day 0 B 类错题仅建档不进快刷与当天裸题盲测（次日 Day 1 准时入队）。
  * `review-backfill.js` 新增幂等 `remediateDay0Schedule` 并挂入启动补录链：自动将「录入日===今天且第 1 轮未完成但到期日为今天」的旧记录顺延至明天。
  * `db.js` 新增 `deleteCard(id, { confirmed })`、`classical.js` 新增 `deleteClassicalPoint(id, { confirmed })`，写入墓碑防同步回弹，并在认知自测本（`cards.js`）与 4 轮记忆卡片（`train/index.js`）挂载单卡「删除」按钮。
* **测试与红线核验**：新增 `tests/v20-batch1-detox.test.mjs`（11 项核心验收），同步更新 5 个显式依赖旧伪智能/旧词典规模的既有测试断言（未删减任何无关有效断言）；`node --test tests/*.test.mjs` → **45 套通过 / 0 失败**。`assets/bank/full_md_books.json` SHA256（`CAC2A631…F957D00F`）、614 张原图与 `src/core/merge.js` 零改动。按指令暂未 `git push`，待 Batch 2 / Batch 3 推进。

### [2026-12-14 14:45] V1.9.2 四科文档选取区双缺陷修复（WorkBuddy）

**用户反馈（四科共性）**：① 起始页输入框占满整行，把终止页挤出屏幕右侧；② 选定书目后默认未列出具体题目 / 选段及题号。

**根因定位**：
- ① 不是 flex 问题，而是**层叠权重**问题：`layout.css` 第 529 行 `.qc-workbench-modal .input { width: 100% }`（0,2,0）压过 `.qc-page-input { width: 72px }`（0,1,0），且该块在文件中更靠后，起始页因此撑满整行（并叠加 `flex: none` 无法收缩）。
- ② `createDocPicker` 首屏 `renderList()` 在页码框为空时直接走 `resolvePageRange` 的 `empty` 分支，只显示「请先填写起始页或结束页」，未给默认区间。

**改动 1：`assets/css/layout.css` 双页码框同行锁定**
- 新增高权重规则 `.qc-workbench-modal .qc-doc-range-row .qc-page-input, .qc-doc-range-row .qc-page-input { width:64px; max-width:72px; min-width:0; flex:0 1 68px; padding:6px 4px; text-align:center; box-sizing:border-box; font-size:15px; font-variant-numeric: tabular-nums; }`（0,3,0 稳压 0,2,0）。
- `@media (max-width:640px)` 同步为 60px / flex `0 1 62px` + `min-height:44px`；新增 `@media (max-width:380px)` 收到 54px / `padding:6px 3px` 并缩小标签字号。
- 实测（Chrome headless + iframe 真实视口）：360px 下 startW=endW=56、endRight=210 < pickerRight=345 < modalRight=360、`sameLine:true`、`docScrollW==vw`；390px 下 62px、endRight=227，同样零溢出。

**改动 2：`src/core/doc-picker.js` 新增 `resolveDefaultPageRange(book, { targetEntries=8, maxPages=10 })`**
- 起点 = 该书**首条可选项页码**（避免落到空白页：数学书印页码从 4 起，若从 1 起会列出 0 条）；
- 终点 = 起点 + 4（默认前 5 页）；前 5 页不足 8 条则按页后扩，上限 10 页；
- 全书零条目时返回 `{ start:min, end:min+4, count:0, empty:true }` 不崩溃；
- 四科实测：物理 1–9（8 题）、数学 4–8（8 题）、文言文 / 现代文 1–5（9 条 = 选段 + P3 第1题 + P4 第2~5题）。

**改动 3：`src/components/quick-capture-modal.js` 选书即列题**
- 引入 `resolveDefaultPageRange`，新增 `applyDefaultRange({force})`：页码框为空才填，避免覆盖用户手输；
- `renderList()` 开头调用，范围提示升级为「全书第 X–Y 页 · 已默认列出第 A–B 页，可直接点选或修改」；
- `bookSel` 换书时先清空两个页码框再 `renderList()`，杜绝上一本书的页码残留；
- `loadFullRange()` 同样先兜底默认区间，语文「提取该页码范围全文并载入」按钮不再因空页码报错。

**改动 4：`tests/doc-picker.test.mjs` 扩充 20 → 28 项**
- [4] 四科默认列表：物理起点=1 且 ≥8 题、数学起点=4 且区间 4–8、文言文同时含选段与题号、现代文与文言文共用语文书且默认区间一致、四科通检不越界 / start<=end / 必有条目、空书返回 `empty` 不崩溃；
- [5] UI 回归：静态断言 `layout.css` 高权重选择器存在且含 `width:64px`/`max-width:72px`/`min-width:0`/`flex:0 1 68px`/`text-align:center`/`@media (max-width:380px)`；断言组件实际调用 `resolveDefaultPageRange` 与 `applyDefaultRange`。
- 全量 `node --test tests/*.test.mjs` → **44 套 / 0 失败**，测试内 `assert.*` 调用 **2287** 处（上一版 2247）。

**缓存与红线**：`index.html` → `layout.css?v=22`；`quick-capture-modal.js?v=25`（`cards.js` 为 `?v=4`）。`full_md_books.json` SHA256 仍为 `cac2a631cfcfb1b41db6b9292ceaf54493740fe150c7f80ed4579f2fb957d00f`，614 张原图计数 614、`src/core/merge.js` 零改动、既有测试断言零删减。已 `git push` 至 origin/main。

### [2026-12-14 14:20] V1.9.1 四科「从已有文档选取」统一三步选取（WorkBuddy）
* **改动 1：新建 `src/core/doc-picker.js` 只读纯函数核心**：
  * `classifyBookSubject(book)`：优先读文档自带 `subject` 字段，缺省按书名关键词精准归类（物理「物理/经典名题/力学/电磁」、数学「数学/数心引力/新高掌/导数」、语文「语文/陈焕文/文言/散文/阅读」），仍无法识别按物理兜底（与既有 reserve-bank 口径一致）。
  * `getBooksForSubjectTab(books, tab)`：严格按当前学科切页过滤书目（physics→物理书、math→数学书、classical/modern→语文书），杜绝跨科混排。
  * `resolvePageRange(book, start, end)`：只填起始页按单页处理（结束页=起始页）、起止倒置自动归一、越界页码收拢到有效范围并打 `clamped` 标记、都留空返回 `empty`。
  * `listScienceQuestionsInRange`：复用 `splitPageIntoQuestions`/`splitStemAndAnalysis`/`normalizeReserveImages` 底层原语，按「页:题」精确反查题干/解析/原图——**修复了旧储备池按全局题号碰撞导致数学题全部串到 142/143/144 页的既有缺陷**（数学第 4 页现在正确列出第 2、3 题，页码=4）。
  * `listChineseEntriesInRange`：语文书列出区间内「选段」入口 + 每个检测到的可选题目（含题干预览）。
* **改动 2：智能录入台统一三步选取**（`src/components/quick-capture-modal.js`）：
  * 删除旧 `createScienceBankPicker`（关键词搜索）与 `createDocLibraryPicker`（仅语文），统一为四科共用 `createDocPicker`：书目下拉严格按学科过滤并默认选中第一本 → 「第 [起始] 页 至 第 [结束] 页」双数字输入（`inputmode="numeric"`，手机直弹数字键盘，下方标注「全书第 1–570 页」）→ 点「查找题目 / 篇目」（或 420ms 防抖自动刷新）列出具体题目/篇目。
  * 四科双来源标签统一「从已有文档选取」，切换学科自动重置为上传态并清空上一科页码/选题残留。
  * 理科点选题载入完整题干/原图/原答并写入 `titleInput`/`stemInput`/`origAnswerInput`/`selectedBankId`/`selectedBankSource`（`formatMistakeTitle` 产出《经典名题》 P136 · 第100题 / 《新高掌》 P4 · 第2题）；语文点选某题/选段走 `queryMdBookSlice` 载入正文，保留「提取该页码范围全文并载入」按钮。
* **改动 3：390px 排版保护**（`assets/css/layout.css`）：新增 `.qc-doc-range-row`/`.qc-page-input`/`.qc-doc-list`/`.qc-doc-row`/`.qc-doc-badge` 等样式，双输入框并排、题目列表单行截断、≥44px 热区、零横向溢出；刷新 `layout.css?v=21` 与 5 处 `quick-capture-modal.js?v=` 缓存版本号。
* **测试**：新增 `tests/doc-picker.test.mjs`（20 项单测，覆盖 ①学科书目过滤 ②起止页码区间筛选 ③物理/数学/文言文按区间列题并载入书名/页码/题号元数据）；同步更新 `v16-final-acceptance.test.mjs`（标签「从已有文档选取」+ `getBooksForSubjectTab`/`listEntriesInRange` 替换失效的 `getReservePool` 断言）与 `v16-chinese-ui-refactor.test.mjs`（统一标签），未删减任何原有有效断言。`node --test tests/*.test.mjs` → **44 套通过 / 0 失败**；测试内 assert 调用 **2247** 处（基线 2189，净增 58）。
* **红线复核**：`assets/bank/full_md_books.json` SHA256 仍为 `cac2a631…f957d00f`、614 张 `.webp` 原图零改动；`src/core/merge.js` 零改动（并集/墓碑/防回弹语义完好）；本地预览服务持续运行于 `http://127.0.0.1:8081/`（HTTP 200）。

### [2026-12-14 13:19] V1.9 零记录正式投入使用 + 清空学习数据（含云端重置）（WorkBuddy）
* **改动 1：生产代码清空默认测试/演示数据（零记录启动）**：
  * 排查确认：理数演示错题 `seedDemosToDB`、文言示范 `seedClassicalDemo`、试卷种子 `seedPastPapersToDB` 均无调用点（未接线），模型错题库 / 认知自测本 / 复习队列 / 失误统计生产启动时本就是 0 记录。
  * 唯一自动灌入点是 `ensureDefaultModernEssay`：改为不再灌入，直接返回 `loadModernEssays`；同步删除硬编码 `DEFAULT_MODERN_ESSAY`（《故都的秋》示范篇目 + 2 条批注，无任何生产/测试引用）。
  * `study-room.js` 现代文 `renderModernView` 空态补 `cn-mod-empty-state` 引导（「暂无现代文篇目」+ 点右上角录入篇目提示），顶栏 `titleSwitcher` 仅在 `modernEssays.length > 0` 时渲染，0 数据下无 NaN / undefined / 报错。
  * 书本题库加载 `seedDemoClassicalBook`（= `ensurePilotMdBooks` 读取 `full_md_books.json`）保留不动，属红线1静态资源就绪，非演示数据。
* **改动 2：设置页新增「清空本地及云端学习数据」**：
  * `db.js` 新增 `resetAllLearningData({confirmed})`：遍历 11 张业务表逐条 `addTombstone` + `hardDelete`，并清空 15 个 localStorage 学习键（bankUsagePool/actionLogs/actionStuck/ladder_cleared/pp_passed/calcCheckins/ebooks/return_ctx/source_overrides/pause_notes/para_notes/layer_cuts/layer_analysis/whitezone/modern_essays）；保留 `bojian.settings.v1`（API Key）与 `siyan.cloudSync.v1`（同步口令）。
  * `cloud-sync.js` 新增 `pushResetSnapshot()`：唯一允许覆盖云端的路径，构造空 `stores` + 全量 `deletedIds`（墓碑）+ `resetAt` + `syncVersion = max(cloud,local)+100000`，直接 `siyan_push` 覆盖，确保其他设备 Pull 后 `importAll` 按墓碑过滤旧数据（防回弹）。
  * `settings-drawer.js` 底部新增「危险操作区」：`reset-all-learning` 按钮 + 二次确认弹窗（说明清空范围、云端重置、保留 API Key/同步口令、书本题库不受影响），确认后依次 `resetAllLearningData` → `pushResetSnapshot` → toast。
* **测试**：更新 `v15-third-baton` / `v16-chinese-ui-refactor` 两条依赖旧 `ensureDefaultModernEssay` 非空行为的断言为「默认零记录」；`db-ironlaw` 新增 [G] 3 项（resetAllLearningData 需二次确认 / 清空归零 + 全量墓碑 + 保留配置 / pushResetSnapshot 覆盖推送空快照 + 墓碑 + resetAt + 高版本号）；`v16-chinese-ui-refactor` 新增空态引导 + 清空按钮静态断言。`node --test tests/*.test.mjs` → **43 套 / 688 项全绿**，源码 assert 调用 **2189** 处（原 2166）。
* **红线复核**：`full_md_books.json` SHA256 未变、614 张原图未动、`merge.js` 零改动；理数两级模型目录树与文言 6 大母模框架未动。预览服务 `http://127.0.0.1:8081/` 返回 200。

### [2026-12-14 13:11] V1.8.2 四格决策卡默认展开 + 移除通用性自检复选框（WorkBuddy）
* **改动 1：四格默认直接展开，盲测改按钮触发**：
  * `src/views/library/detail.js` 新增 `blindSession` 会话标志，区分「默认展开」与「盲测中全部揭晓」两种全开态；进入详情页 `relay = createRelayMaskState(card.relaySteps, { mode: 'browse' })` 四格（含 03 红绿核心对比的红框错路 / 绿框正确路径）默认全部直接展开。
  * 顶部总控按钮（`fg-blind-toggle`）三态联动：默认展开态显示「进入盲测」→ 点击 `maskAllCells()` + `resetSteps()` 4 格全遮进入逐格盲测；盲测未全开显示「全部揭晓（已开 X/4）」→ 一键揭晓剩余格；盲测全开显示「退出盲测」→ 恢复常规浏览。单格「重新遮盖」在盲测会话内随时可用（含全开态盖回后按钮联动变回「全部揭晓」）；「编辑四格卡」保存后同步重置回默认展开态。
* **改动 2：删除「通用性自检」复选框**：
  * 彻底移除 03 卡底部 `fg-generalizable-cb` 复选框、`fg-gen-check` 样式与「通用性自检：…」文案；保留绿框标题「✓ 正确触发路径（通用念头）」轻量提醒。旧本地数据 `generalizable` 字段经 `normalizeMistakeCard` 照常读取（`applyMistakeCardPatch` 引擎能力保留），历史错题不报错、不丢失。
* **顺手核对**：`.lib-page` 底部留白由固定 90px 升级为 `calc(96px + env(safe-area-inset-bottom, 0px))`，手机端触发词胶囊等最下方内容可完整滑出、不被五宫格吸底导航压住。
* **测试**：`tests/task2-model-bank.test.mjs` 新增 [6c] 测试项（复选框移除 + 旧数据兼容 + safe-area 断言）并更新 [6] 盲测三态断言；`tests/v16-final-acceptance.test.mjs` 文案数组同步为「进入盲测 / 退出盲测」。未删减任何原有有效断言（引擎级通用性自检持久化测试保留）。`node --test tests/*.test.mjs` → **43 套 / 684 项全绿**，源码 assert 调用 **2166** 处（原 2154）。
* **红线复核**：`full_md_books.json` SHA256 与 614 张原图零改动；`merge.js` 未动；预览服务 `http://127.0.0.1:8081/` 返回 200。

### [2026-12-14 12:47] V1.8.1 模型错题库列表瘦身 + 标题精准定位 + 重复题去重（WorkBuddy）
* **改动 1：标题「书名 · 页码 · 题号」精准定位原书**：
  * `src/core/mistake-card.js` 新增纯函数 `shortBookName`（书名 → 简称，内置「高中物理经典名题精解精析 → 经典名题」「数心引力 → 新高掌」「陈焕文高考语文 → 陈焕文语文」映射 + 未知书名通用截断，绝不空占位）、`extractQuestionKey`（`[144]` / `[P4·第2题]` / `题100` / `第8题` 多形态题号提取）、`extractPageKey`（`第136页` / `P4`，绝无 `Pundefined`）、`extractBookName`、`isBookSource` 与统一入口 `formatMistakeTitle(rec)`。
  * 书本题 → `《经典名题》 · P136 · 第100题`（缺页码优雅降级为 `《经典名题》 · 第144题`）；自录题 → `2026深圳冲刺卷 · 第8题`（出处本身含题号时不重复追加）或 `自录 · 12月09日 · 题干前12字`；全部前端运行时完成，不落库、不触碰 `full_md_books.json` 与 614 原图。
  * `normalizeMistakeCard` 补暴露 `source` / `createdAt` / `stemText` 字段；`model-bank.js` 普通列表卡标题（`mb-row-title`）与顶部置顶「经典母题」卡标题（`mb-master-title`）统一改走 `formatMistakeTitle`。
* **改动 2：小标签极致瘦身（严格单行，零剧透）**：
  * 列表卡标签从 4 枚 + 决策链 + 触发词压缩为仅 2~3 枚：`mb-lead-pill` 模型胶囊、精简星级胶囊（`★3` / `★4 压轴` / `★5 压轴`，去掉「单模伪装/单接口」等长解释）、`★ 经典母题` 或 `第7天待测`；彻底移除 `mb-path-badge`（泛化病灶「检索触发失败」）、`mb-row-chain`（「错路：…」「第一刀：…」）与 `mb-row-sigs`（孤立触发词小胶囊），深度诊断信息统一收拢至点开右侧「四格解析 →」后的详情页。
* **改动 3：重复题排查 + 三端排版保护**：
  * 根因：`buildModelIndex` 未按 `problemId` 去重，同一道题（如 `[144] 传送带`）重复写入后会在列表渲染两张完全相同的卡片，且左侧模型树计数与「攻克中水位」随之翻倍。已在 `buildModelIndex` 入口按 `card.id` 严格去重（保留首条），使列表条数、模型树计数与活性水位 100% 一致。
  * `assets/css/model-bank.css`：`mb-row-title` / `mb-master-title` 增加 `overflow: hidden + text-overflow: ellipsis + white-space: nowrap` 单行截断，`mb-row-meta` / `mb-row-top` 改 `nowrap`，长标题自然截断不挤压右侧「四格解析 →」按钮（桌面 / iPad 横竖屏 / 390px 手机端均生效）。
* **单元测试与红线核验**：
  * `tests/task2-model-bank.test.mjs` 新增 5 项断言：标题格式化四态（书本含页码 / 书本缺页码无 `Pundefined` / 自录有出处 / 自录无出处）、书名简称映射、`buildModelIndex` 按 problemId 去重、列表标签精简零剧透（`mb-row-chain` / `mb-row-sigs` / `mb-path-badge` / `card.pathologyMeta.label` 均消失且保留「★ 经典母题」「压轴」）。
  * `node --test tests/*.test.mjs` → **43 套通过 / 0 失败**；未删减任何原有有效断言。
  * 红线复核：`assets/bank/full_md_books.json` SHA256（`CAC2A631…F957D00F`）与 614 张 `.webp` 原图零改动；`src/core/merge.js` 并集、墓碑、防回弹语义零破坏；本地预览服务持续运行于 `http://127.0.0.1:8081/`。

### [2026-12-14 12:00] V1.8 语文三项收口与手机版同步（WorkBuddy）
* **改动 1：现代文「反常识 / 妙句」7 天复习全链路扫净**：
  * `src/core/chinese-study.js` 将 `syncModernAnnotationToPauseNotes()` 收敛为兼容旧调用方的静默空操作：旧 `reviewIn7Days / pauseNoteId / restoredAt` 字段一律忽略，不新增、不改写、不删除任何 `pauseNotes`，原有批注与【平话还原】完整保留；`completeModernNoteReview()` 仅保留给历史数据只读兼容。
  * `src/core/train-engine.js` 在 `buildTodayFlashQueues()` 中彻底忽略历史 `pauseNotes`，`partitionTrainingFlashcardQueues()` 与 `computeGlobalCounts()` 继续返回 `dueModernNotes=[] / dueModernCount=0`，顶栏「今日训练」角标、首页「今日学习脉搏」、4 轮 / 3 轮训练台与复盘统计均不再读现代文 7 天标记；`src/views/library/model-bank.js` 移除 `loadPauseNotes()` 直读。
  * 精读室批注卡与编辑态、智能录入台现代文切页早已无 7 天复选框 / 状态标签 / 完成按钮 / 提示文案，本轮复核确认零残留。
* **改动 2：文言 / 现代文精读页唯一录入入口**：
  * `src/views/read/study-room.js` 移除旧的「拍照录入 / 文档录入 / AI 筛选」并列录入按钮，顶栏右区改为唯一「录入篇目」按钮（`cn-cl-entry-btn` / `cn-mod-entry-btn`），点击唤起智能录入台；现代文工具栏仅保留当前全文的 `AI 筛选` 内容分析操作，不再承担录入职责。
  * `src/components/quick-capture-modal.js` 新增 `lockSubject` 选项，精读页进入时仅显示当前「文言文 / 现代文」学科标签并给出「学科已锁定」提示；弹窗内完整保留「拍照 / 传图 / 贴文字」（含 `capture="environment"` 手机后置摄像头直传）与「从已有文档库直接选取」双来源及 AI / 免 API 闭环。
* **改动 3：≤640px / 390px 手机版同步**：
  * `assets/css/chinese-study.css` 顶栏支持篇名超长省略号、录入按钮 `min-height: 44px` 且窄屏不折行挤爆；`assets/css/layout.css` 390px 录入台双来源切换胶囊保持两列并排、热区 ≥44px，底部确认 / 取消等宽对齐，页面预留 5 宫格吸底安全区；单列分段流无 7 天复盘残留，盲读整卡遮盖与逐条揭晓联动在触屏下保持顺滑。
* **单元测试与红线核验**：
  * 同步更新 `tests/v15-second-baton.test.mjs`、`tests/v16-final-acceptance.test.mjs`、`tests/v16-chinese-ui-refactor.test.mjs` 中旧 7 天 / 三项录入栏断言（仅更新失效断言，未删减任何原有有效断言），新增「现代文批注不生成 7 天任务且不计入角标」「唯一录入入口 + 锁学科 + 双来源」及手机版样式断言。
  * `node --test tests/*.test.mjs` → **43 套通过 / 0 失败**；按日志逐条统计 **678 项测试断言**（改造前基线 677，净增 1 项测试条目；本轮另在既有测试条目内新增多条 `assert` 校验，源码现有 `assert.*` 调用共 2120 处），无意外缩水。
  * 红线复核：`assets/bank/full_md_books.json` SHA256 与 614 张 `.webp` 原图零改动；`src/core/merge.js` 并集、墓碑与防回弹语义零破坏；已刷新 `index.html`、`layout.css`、`chinese-study.css`、`main.js` 与精读页模块缓存版本；本地预览服务持续运行于 `http://127.0.0.1:8081/`。

### [2026-12-14 11:31] V1.7 五项顶栏、严格单科隔离、原题与答案库与 614 原图全链路修通（Antigravity）
* **4 项改造完整落地**：
  1. **顶栏 5 项主导航 + 模型错题库去冗余与修溢出**（`src/components/topbar.js`、`assets/css/layout.css`、`src/views/library/index.js`、`src/views/library/model-bank.js`、`assets/css/model-bank.css`）：
     * 全局顶栏升级为 5 项主导航：`首页` | `今日训练（角标）` | `模型错题库` | `认知自测本（角标）` | `复盘统计`，右侧保持全站唯一 `+ 录入` 与设置齿轮；`≤640px` 手机吸底导航同步升级为紧凑 5 宫格（`首页 / 训练 / 模型 / 自测 / 复盘`）留足安全区零溢出。
     * 彻底删除模型错题库内多余的「4 轮过关复习」「认知自测本」二级套娃选项卡及右侧重复的「认知自测本 (N)」按钮；顶部改为简洁双视图切换「错题攻克（按模型） | 原题与答案库」；修复右侧工具栏与预警条按钮（触发词总表、一键生成 6 题专项动作包）宽度溢出裁切；按当前单科统一总题数 / 攻克中水位 / 预警主卡口径。
  2. **首页方案二对称重构 + 严格单科隔离直达**（`src/views/home.js`、`src/views/library/index.js`、`src/views/library/model-bank.js`、`src/views/train/index.js`）：
     * 语文卡展示「文言文精读」「结构对比阅读」「现代文精读」「写作（筹备中）」；数学与物理卡 100% 对称呈现「模型错题库」「原题与答案库」「动作特训」三行入口并携带 `?subject=math` / `?subject=physics` 直达单科锁定视图与标题提示（如「数学 · 原题与答案库」「物理 · 动作特训」）。
     * 彻底移除模型错题库左侧边栏与原题库中的「全部（物理+数学混排）」选项，仅保留 `物理 | 数学` 严格单科切换。
  3. **打造「原题与答案库」并打通智能录入台与错题本**（`src/core/source-bank.js`、`src/views/library/source-bank.js`、`src/core/quick-capture.js`、`src/components/quick-capture-modal.js`）：
     * 无损整合 `full_md_books.json` 书本题库与个人自录题；智能录入台（物理/数学）新增「仅存入原题与答案库（暂不记错题）」选项（`archiveOnly: true`，不入复习队列、不占攻克水位），并支持原始答案文字/图片同步留档。
     * 题卡默认防剧透（展示出处、模型、KaTeX 题干、高清原图灯箱 + 默认折叠「展开原始答案与解析 ▾」），内置 3 项快捷动作：① 一键「加入错题本」（或已入库直达四格卡）② 勾选出 A4 练习纸（含原图与可选卷尾答案解析，绝不空白）③「补图 / 改答案」（书本题走本地无损覆盖层，绝不改动 `full_md_books.json`）。
  4. **全链路修通 614 张原图显示 + 清除伪造占位小问**（`src/core/image-resolver.js`、`src/core/text-clean.js`、`src/core/past-papers.js`、`src/core/quick-capture.js`、`src/core/train-engine.js`、`src/core/print-engine.js`、`src/views/library/detail.js`、`src/views/library/master-anatomy.js`、`src/views/train/index.js`）：
     * 定位并彻底修复 `[144] 传送带 · 第六章 机械能` 等老题无图根因：`normalizeBankImageSrc()` 映射 `./assets/bank/phy_raw/<hash>.jpg` → `assets/bank/images/<hash>.webp`，`collectReserveStemImages()` 完整保留 `stemImages + orphanImages`，`resolveProblemStemImages()` 通过 `sourceBankId` / `[题号]` / 出处页码 / 题干前缀离线回查补齐原图，并在「原题与答案库」「错题详情页」「裸题快辨」「A4 打印纸」四处全链路渲染（无图优雅隐藏不留破图）。
     * 彻底删除 `savePastPaperToWrongBank` 与 `saveQuickMistakeCard` 中自动拼接的伪造占位句，并在渲染/打印/训练管线通过 `filterRealSubQuestions()` 清洗历史存量数据中的伪造占位小问。
* **测试与红线核验**：
  * 新增 `tests/v17-source-bank-isolation.test.mjs`（4 项完整验收测试，涵盖 5 项顶栏/5 宫格、首页对称单科直达、无物数混排、原题与答案库留档/加错题本/覆盖层/A4 打印、`[144] 传送带` 真实原图解析及伪造小问清除），同步对齐 3 处旧版 4 项顶栏/旧首页断言；运行 `node --test tests/*.test.mjs` → **43 套通过 / 0 失败**。
  * 红线复核：`assets/bank/full_md_books.json` SHA256（`CAC2A631CFCFB1B41DB6B9292CEAF54493740FE150C7F80ED4579F2FB957D00F`）与 614 张 `.webp` 原图零改动；`src/core/merge.js` 并集、墓碑与防回弹语义零破坏；本地预览服务持续运行于 `http://127.0.0.1:8081/`（HTTP 200）。

### [2026-12-14 11:20] V1.6.4 找回原版物理动图与模型骨架 + 主动开启「五步深析工作台」（Antigravity）
* **任务 1：完整找回并还原原版「交互式物理动图」与「模型骨架」**：
  * 经排查 Git 历史（最早提交 `e933271 Deploy siyan study site (178 files)` 至 `72adf44 修复推演公式、白板、动图与 Prompt 契约`）及仓库源码，确认原版可视化动图与模型骨架组件完整保留在 `src/visual/` 与 `src/engines/calc/` 中：
    * 动图引擎：`src/visual/visual-router.js`（`renderVisual`，支持 `parametric` / `svg` / `sandbox_html` 与「重绘此图」）、`src/visual/player.js`（播放/暂停 + 参数滑块 + 临界定格按钮 + 实时 KaTeX 字幕）、`src/visual/templates/registry.js` 全部 15 套参数化 Canvas 模板（含 6 套核心物理动图：`block_board_slide` 板块相对滑动+v-t 图、`magnetic_dynamic_circle` 磁场旋转/放缩动态圆、`rod_cutting_terminal` 导体棒切割收尾速度、`circular_critical` 圆周/斜面临界、`force_dynamic_triangle` 受力动态三角形、`wave_shift` 简谐波同侧法）。
    * 模型骨架：`src/engines/calc/modeling.js`（`phys-model-overview` 三轴拆解：主角 + 配角接口 + 过程线衔接 + 事件点切分 + 白赚条件 + 子过程特征卡与二级结论）与 `src/engines/calc/sketch.js`（`createSketchBoard` 动态分层 SVG 简图骨架）。
  * 新建纯函数引擎 `src/core/deep-workbench.js`（`resolveInteractiveVisualForProblem`、`buildModelSkeletonData`），接入共享工作台 `src/components/five-step-anatomy.js`，并同步将 `assets/css/visual.css` 与 `assets/css/model-bank.css` 统一适配至 V1.6 宣纸暖米 + 深松绿五色视觉系统与 390px 窄屏单列自适应。
  * 无对应动图的数学题或非动画物理题型自动返回 `null`，优雅隐藏动图区并让模型骨架卡片自动展开占满全宽。
* **任务 2：取消强制拆解，改为用户主动开启「五步深析 + 动图 + 模型骨架」**：
  * 取消 `src/views/library/detail.js` 中按 `★4~★5` 自动展示五步拆解的强制逻辑；所有理数错题（含压轴题）默认仅呈现题干原图、逐格盲测四格决策卡、逐行遮罩与默认折叠的「原书完整解析 / 原始答案」（全量 KaTeX 渲染零源码裸露）。
  * 在 `detail.js` 顶部手稿操作栏新增主动开关按钮「开启五步深析」（开启后切换为「已开启五步深析」，工作台右上角亦带「收起深析 ▴」），持久化写入 `mistakeCardExt.deepWorkbenchEnabled`（默认 `false`），按需展开顶部「交互动图 + 模型骨架」与下方标准五步拆解卡（① 破题切入口 / ② 核心推演箭头链 / ③ 核心知识点底座 / ④ 万能解题模板 SOP / ⑤ 易错点与坑位 + AI/免 API 助手 + 逐条手动编辑）。
  * 确认 `src/views/library/model-bank.js` 失误统计中「草稿纸规范」复选框与「+ 10 分钟纯计算打卡」按钮已彻底清零。
* **测试与红线核验**：
  * 扩展 `tests/v16-five-step-anatomy.test.mjs`（新增原版示范题动图/骨架还原、6 类物理模型自动匹配原版 Canvas 模板、数学/非动画题返回 `null` 优雅隐藏、取消 ★4~★5 强制展开改为 `deepWorkbenchEnabled` 默认关闭等验收断言）；运行 `node --test tests/*.test.mjs` → **42 套通过 / 0 失败**。
  * 红线复核：`assets/bank/full_md_books.json` SHA256 与 614 张原图零改动；`src/core/merge.js` 零破坏；已刷新 `index.html`、`src/main.js` 缓存版本；本地预览服务持续运行于 `http://127.0.0.1:8081/`（HTTP 200）。

### [2026-12-14 11:15] V1.6.3 失误统计清理、原始答案直附与标准五步拆解法全面落地（Antigravity）
* **3 项精准改造完整落地**：
  1. **删除无意义的形式主义打卡控件**（`src/views/library/model-bank.js`）：
     * 复盘统计 / 失误统计页彻底移除「草稿纸规范」复选框（`mb-draft-clean-cb`）与「+ 10 分钟纯计算打卡」按钮（`mb-calc-checkin-btn`）及冗余的「草稿规范率 / 纯计算打卡次数」文案与 KPI 卡，仅保留清爽的 C 类动作与计算失误分类计次（`PATHOLOGIES` 胶囊 + 各动作/板块占比条）与近 14 天失误率趋势图；底层 `merge.js` 与 `dual-track-review.js` 旧历史同步函数原封不动保持向后兼容。
  2. **所有理数错题与母题直附「原始答案 / 原书完整解析」**（`src/core/master-anatomy.js`、`src/core/mistake-card.js`、`src/core/quick-capture.js`、`src/core/past-papers.js`、`src/core/merge.js`、`src/components/quick-capture-modal.js`、`src/components/five-step-anatomy.js`、`src/views/library/detail.js`、`src/views/library/master-anatomy.js`）：
     * 新增 `cleanOriginalAnalysisText()` 与 `extractOriginalAnswer()`：自动剥离 `<!--第X页-->` 等 HTML 注释、`> ` Markdown 引用符与残留图片占位符，统一规范化 `\(...\)` / `\[...\]` 并走 KaTeX 渲染全部 `$...$` / `$$...$$` 公式与原图灯箱；对历史已入库的题库原题支持离线只读回查 `full_md_books.json` 储备池自动挂载原书解析与解析图。
     * 智能录入台（题库选题自动带入 + 手动贴字/上传答案图）、同类题收入错题库及错题详情编辑态全面支持持久化保存 `originalAnalysis` / `originalAnalysisImages`（`role: 'answer'` 独立归档不混入题干图库）/ `sourceBankId`；错题详情页与经典母题剖析页均默认折叠防剧透渲染「展开原始完整解析 ▾」，并支持原位点击编辑/补充。
  3. **经典母题与压轴题（★4~★5）全面升级「标准五步拆解法」，彻底禁止一句话敷衍兜底**（`src/core/master-anatomy.js`、`src/components/five-step-anatomy.js`、`src/views/library/master-anatomy.js`、`src/views/library/detail.js`、`assets/css/model-bank.css`）：
     * 彻底清除旧版用 `leadModel` 标签词（如「牛顿定律」）自动填充条件翻译、过程切片与一题多解的假兜底逻辑，新增 `isPlaceholderTagFiller()` 拦截一切标签占位假数据。
     * 新建 `FIVE_STEP_DEFS`、`readFiveStepAnatomy()`（严格按 `problemId` 绑定防串题）、`buildFiveStepAiPrompt()`（自动带入原题干 + 清洗后的原始答案）与 `parseFiveStepAiJson()`（支持严格 JSON、Markdown 围栏 JSON 与 `①~⑤` 文本容错回填），并封装共享组件 `createFiveStepAnatomyPanel()` 挂载于经典母题剖析页与错题详情页的 ★4~★5 压轴题深析区。
     * 完整呈现「① 破题切入口 / ② 核心推演链（`.ma-timeline` 竖向箭头链）/ ③ 核心知识点 / ④ 万能解题模板（3~4 步可迁移动作）/ ⑤ 易错点与坑位」，未拆解时显示清爽空态引导；顶部并排提供「AI 一键五步深析」与「免 API 五步助手」，且每步支持独立手动编辑保存。
     * 全页排查并修复 KaTeX 渲染：模型错题库列表卡片、错题详情页标题/面包屑/题干/触发词/四格卡/逐行接力/踩坑附例/OCR/类似题、以及经典母题剖析页全部统一经 `renderRichText(normalizeMasterRichText(...))` 渲染，严禁再裸露 `$v=3\,m/s$` 等源码。
* **测试与红线核验**：
  * 新增 `tests/v16-five-step-anatomy.test.mjs`（6 项专项验收测试，覆盖打卡移除、原书答案清洗挂载与贴图保存、零标签假填充、免 API 五步解析 JSON/文本回填与跨题隔离、`mergeMistakeCardExt` 合并、全页 KaTeX `$v=3\,m/s$` 渲染及红线校验），并同步更新 `tests/v15-second-baton.test.mjs` 与 `tests/v16-chinese-ui-refactor.test.mjs` 中对应旧逻辑的两处静态断言。
  * 运行 `node --test tests/*.test.mjs` → **42 套通过 / 0 失败**。
  * 红线复核：`assets/bank/full_md_books.json` SHA256（`CAC2A631CFCFB1B41DB6B9292CEAF54493740FE150C7F80ED4579F2FB957D00F`）与 614 张 `.webp` 原图零改动；`src/core/merge.js` 既有并集、墓碑、`clearedFields` 与领域时间戳语义零破坏；已刷新 `index.html`、`src/main.js`、`library/index.js`、`model-bank.js`、`topbar.js` 缓存版本号；本地预览服务持续运行于 `http://127.0.0.1:8081/`（HTTP 200）。

### [2026-12-14 11:03] 验收截图 4 项精准修复全部完工（Antigravity）
* **4 项精准修复清单**：
  1. **现代文 & 文言文统一三项操作栏（「拍照录入 | 文档录入 | AI 筛选」）**（`src/views/read/study-room.js`、`src/components/quick-capture-modal.js`、`assets/css/chinese-study.css`）：
     * 现代文精读页移除「从文档选取」左侧与标题重复的超大下拉框及正文区重复篇名，已存篇目切换收敛至顶栏篇名右侧轻量 `▾` 下拉切换器（`.cn-title-switch-wrap`）；操作栏统一为并排三项「拍照录入」（调起拍照/传图录入）｜「文档录入」（从文档库选取）｜「AI 筛选」（一键初筛反常识与妙句）。
     * 文言文精读入口配置同款三项操作栏，点击自动锁定 `classical` 学科并切入对应上传/文档库/AI 筛选流程（`openQuickCaptureModal` 支持 `initialSourceMode` / `initialEngineMode`）。
  2. **独立「结构对比阅读」栏目与底部减法**（`src/views/read/study-room.js`）：
     * 语文精读顶栏切换拆为并列三项：`文言文精读` | `结构对比阅读` | `现代文精读`；「文言文精读」保持极简仅留统一录入操作栏与单篇列表；「结构对比阅读」独立承载 6+1 论证母模胶囊筛选 + 勾选 2~3 篇横向照骨对比；彻底清理文言文库底部残留的无关「交付层·作文十类错因」折叠条。
  3. **文言文冗长标题运行时清洗**（`src/core/chinese-study.js`、`src/views/read/study-room.js`）：
     * 新增 `cleanClassicalDisplayTitle()` 与 `cleanClassicalDisplaySource()`（不修改 JSON 原文件），彻底去除「（题组4、题组5）」「题组4」「题组5」「高考文言文模考题组」及多篇合集罗列后缀，精简为首篇核心名或 ≤14 字直观篇名。
  4. **经典母题解剖公式乱码、Markdown 符号与跨题串数据彻底修复**（`src/core/master-anatomy.js`、`src/views/library/master-anatomy.js`、`src/views/library/model-bank.js`、`assets/css/model-bank.css`）：
     * 新增 `parseMasterStemAndSource()` 剥离题干开头 `> ` / `> 出处：` Markdown 引用符号并规范渲染浅灰出处行（`.ma-stem-source`）；新增 `normalizeMasterRichText()` 与保护 `$...$`/`$$...$$` 完整性的 `tokenizeStemWithTranslations()`，全 4 视图（「① 条件翻译」「② 过程切片」「③ 一题多解与变式」「全景展开」）及模型库置顶母题标题全部统一走 KaTeX 渲染零源码裸露。
     * `buildMasterAnatomyData()` 与持久化全面按当前 `problemId` 强绑定，结合 `isPhraseGroundedInStem()` 严拒同模型下其他题目的全局/跨题触发词（如 `f(x)=\ln x - 1` 不再串入 `e^x-2/3\sin x`），无拆解记录时诚实展示简洁空态并引导「+ 补充条件翻译」或「AI 拆解本题」（支持 API 直连与免 API 助手 JSON 回填）。
* **测试与红线核验**：
  * 扩展 `tests/v16-chinese-ui-refactor.test.mjs`（新增 4 项断言，覆盖统一操作栏、三栏导航、去题组标题清洗、KaTeX/Markdown 清洗与严格按 `problemId` 防串题）并同步更新 `tests/chinese-study-room.test.mjs`；运行 `node --test tests/*.test.mjs` → **41 套通过 / 0 失败**。
  * `assets/bank/full_md_books.json` SHA256 与 614 张 `.webp` 原图零改动，`merge.js` 零破坏；已刷新 `index.html` 与模块缓存版本；本地预览服务持续运行于 `http://127.0.0.1:8081/`。

### [2026-12-14 10:50] 文言文「抽骨透视 / 联动点亮」1:1 排版还原 + 现代文彻底取消 7 天复习机制（Antigravity）
* **3 项精准改造完整落地**：
  1. **文言文「抽骨透视」1:1 排版还原**（`src/core/chinese-study.js`、`src/views/read/study-room.js`、`assets/css/chinese-study.css`）：
     * 新增 `annotateClassicalLayerSentences()` 与升级 `buildClassicalArgumentFlow()`（返回动态 `tree` 与 `archetypeSteps`）。
     * 左侧「原文抽骨透视」白卡带副标与 `第1段/第2段…` 左列段号；非核心论据与铺陈降为柔和淡灰（`#B4BCB8`），核心逻辑句以深墨字 + 浅松绿底纹（`#EBF4EE`）透出，句首嵌入加粗角色标（`【总论点】【分论点】【中心句】【反面假设】【引申】【卒章显志】`），关键句尾附浅松绿小胶囊（如 `总论点/中心句`、`中心句/喻证`）。
     * 右侧「全篇论证结构图 · {母模名}」采用 68%/32% 左右双区：主区渲染真正的可视化树状流程图（SVG 折线分叉与汇聚箭头、浅松绿核心总论点根节点、并列白色分论点卡片及论据要点小盒、中后段推演过渡节点、底部 2px 深松绿边框浅松绿强调卒章显志节点，按当前篇目段落动态生成绝不写死《六国论》）；右侧 32% 暖米底（`#FAF5EB`）竖栏卡片「论证母模拆解：{母模名}」按行极简拆解各步；平板与手机窄屏自动堆叠折行零溢出。
  2. **文言文「联动点亮」1:1 排版还原**（`src/core/chinese-study.js`、`src/views/read/study-room.js`、`assets/css/chinese-study.css`）：
     * 顶部「全篇总纲」白卡：左栏 `总论点 [定位总论点句]` + 浅松绿高亮总论点句 + `总论点` 小胶囊；右栏可点击定位的「全篇论证脉络」箭头链；右上角严格仅留 `联动点亮 | 抽骨透视` 两项，顶栏极简，严禁带回旧版胶囊/打印/导出/重做/盲读找句/盲测入库栏。
     * 下方正文区改为发丝横线分隔的「逐段左右齐平」横排单元（左文 52% / 右卡 48%）：左文带 `第1段/第2段…` 段号、**彻底零红线实词下划线**，以浅松绿（`#EBF4EE`）/ 暖琥珀（`#FBF3E0`）/ 浅天蓝（`#E8F1FA`）三色底纹 + 语义小标签标出结构句；右卡顶部为 `deriveClassicalParagraphTitle()` 生成的加粗段旨标题（如 `第1段 · 提笔破谬（立论）`），下方固定三行彩色胶囊条（`分论点` / `论证 / 论据` / `逻辑枢纽`），支持鼠标悬停与点击实时双向聚焦（DOM 零重绘闪烁）。
  3. **现代文阅读彻底取消「7 天复习」机制**（`src/views/read/study-room.js`、`src/components/quick-capture-modal.js`、`src/core/chinese-study.js`、`src/core/train-engine.js`、`src/components/topbar.js`、`src/views/home.js`、`src/views/train/index.js`）：
     * 现代文精读室批注卡彻底删除 `7天后还原复盘` 复选框与 `✓ 完成本次还原复盘` 按钮，只聚焦类型胶囊、`【平话还原】`、`【精读注解】`与语言反常归类；智能录入台现代文切页同步移除 7 天复盘选项与提示文案。
     * `ensureDefaultModernEssay()` 与 `createModernEssay()` 不再向 `pauseNotes` 推送 7 天复习条目；`computeGlobalCounts()` 与 `partitionTrainingFlashcardQueues()` 静默忽略旧本地数据中残留的 `pauseNotes` 逾期标记（`dueModernCount = 0`、`dueModernNotes = []`），顶栏角标、首页脉搏与今日训练台彻底解耦且不破坏历史批注与 `merge.js` 兼容。
* **测试与红线核验**：
  * 新增 `tests/v16-chinese-ui-refactor.test.mjs`（7 项专项验收断言），并同步更新 `tests/v1-hotfix-acceptance.test.mjs`、`tests/v15-third-baton.test.mjs` 中旧版现代文 7 天到期计数断言。
  * 运行 `node --test tests/*.test.mjs` → **41 套通过 / 0 失败**。
  * 核验 `assets/bank/full_md_books.json` SHA256（`CAC2A631CFCFB1B41DB6B9292CEAF54493740FE150C7F80ED4579F2FB957D00F`）、614 张 `.webp` 原图及 `src/core/merge.js` 零破坏；刷新 `index.html`、`src/main.js`、`topbar.js`、`train/index.js` 模块缓存版本；本地预览服务持续运行于 `http://127.0.0.1:8081/`。

### [2026-12-14 09:32] 思彦自学 · V1.6 终版定稿全面落地与验收通过（Antigravity）
* **前置核查与资产合并**：
  * 核查 V1.5 第一棒改动过的 3 个旧测试文件（`tests/similarity.test.mjs`、`tests/task1b-foundation.test.mjs`、`tests/task6b-chinese-ui.test.mjs`）：确认无误删有效断言（此前 598→415 为日志统计口径差异）。
  * 删除重复的 `assets/css/tokens.css`，将 `offline-export.js` / `print-engine.js` 与全站统一定向至唯一权威变量表 `src/styles/tokens.css`。
* **五大模块完整落地**：
  1. **五色编辑视觉系统 + 极简顶栏 + 去套娃**（`src/styles/tokens.css`、`assets/css/base.css`、`assets/css/layout.css`、`src/components/topbar.js`、`src/views/home.js`、`src/views/library/index.js`、`src/views/library/cards.js`、`src/core/train-engine.js`）：
     * 补齐五色语义变量（宣纸底 `#F7F5F0`、暖白卡 `#FCFBF9`、浅松雾底 `#EDF3EF`、休眠卡 `#F1EFE9`、深松绿 `#1D4D3C`、柔和浅松绿 `#EBF4EE`、暖琥珀 `#FBF3E0/#B57C2A/#9A5B13`、浅天青蓝 `#E8F1FA/#2B5B84`、低饱和柔粉/朱砂红 `#FDF0EE/#C84B31`）；修复顶栏及激活胶囊角标撞色，统一高对比浅琥珀底 + 深琥珀粗体字。
     * 清理首页重复录入中枢、学科卡片 `+ 录入`、精读室 `+ 录入新篇`/`+ 录入新文` 与录入弹窗 `完整切题台 ↗`，全站仅保留顶栏 `+ 录入` 唯一入口；首页物理卡片「去标签盲测混排」更名为「裸题快辨」，动作入口统一指向「动作特训」。
     * 认知自测本彻底去套娃（隐藏旧二级 3-tab），并由 `buildCognitiveNotebookEntries()` 作为唯一单源供顶栏角标与页内物理/数学/语文卡片共同消费，彻底消除同名实词折叠与口径差 1 Bug。
  2. **唯一「智能录入台」**（`src/components/quick-capture-modal.js`、`src/core/quick-capture.js`、`assets/css/layout.css`）：
     * 桌面端与 390px 窄屏严格对齐零溢出；单行顶栏「物理 | 数学 | 文言文 | 现代文」（英语灰标筹备）；全学科统一双来源（「拍照 / 传图 / 贴文字」支持理数原题 + 手写作答双图上传；「从已有题库 / 文档库直接选取」支持检索 `full_md_books.json` 缩略图出处与文档库）。
     * 三选一引擎（`AI 自动诊断` / `免 API 助手` 一键复制专属提示词 + JSON 粘贴自动回填 `parseScienceDiagnosisJson` / `跳过 AI，手动直录`）；理数并排三张等宽错因卡（`A · 概念公式` / `B · 模型思路` / `C · 动作失误`），选中 B 类展示 `★1~★5` 结构星级胶囊与实时车道说明 + 薄弱动作单行编辑，次级表单折叠进「展开详细归档项 ▾」。
  3. **双轨科学复习状态机 + 对称 4 栏「今日训练台」**（`src/core/dual-track-review.js`、`src/core/train-engine.js`、`src/views/train/index.js`、`assets/css/train.css`、`src/core/merge.js`）：
     * `stepRelativeMemoryTrack` 与 `stepV16RetrievalRound` 严格按当次做题日相对间隔推算，并落地核心规则：**第 3 轮（+30 天 / 考前 +15 天）做错/卡壳强制降档回第 2 轮重计「今天 + 7 天」**；★4~★5 第 2 轮压轴独立重做三结局（独立走通 / 思路对计算翻车自动记 C 类不打回逻辑原点 / 中途断了留第 2 轮并推至动作特训）；考前加速实时压缩 30 天 → 15 天（`roundEnteredAt` 纳入 `merge.js` `REVIEW_STATE_FIELDS` 防回弹）。
     * 顶层对称 4 栏：「当天快刷（含语文/物理/数学今日新学）」「4 轮记忆复习（物理 | 数学 | 语文严格隔离无混排，文言网格平铺翻面现出处）」「裸题快辨 · 3 轮（第 1/7/30 天 + 异法混排 + 考前加速）」「动作特训（审题转译 3 秒限时 + 首步破题 + 单点连击 A4 2×3 打印与新窗口兜底 + 坑点狙击 + 仅看卡顿项）」。
  4. **模型错题库、详情页四格决策卡与复盘统计**（`src/views/library/model-bank.js`、`src/views/library/detail.js`、`assets/css/model-bank.css`）：
     * 详情页固定吸顶返回栏精准还原上下文；上半屏 2×2 四格卡（「去练该模型单点纸 →」、精准病灶、`#FDF0EE` 惯性错路 vs `#EBF4EE` 正确触发路径、硬触发信号）；下半屏完整呈现「逐行遮罩接力揭晓」（「再放开一行线索 →」+「✓ 我自己推通了 · 核对全解」），淘汰空壳深度审题；模型库预警条补齐「一键生成 6 题专项动作包 →」。
  5. **语文精读室（同结构照骨对比 + 三色联动点亮 + 抽骨透视）**（`src/core/chinese-study.js`、`src/views/read/study-room.js`、`assets/css/chinese-study.css`）：
     * 文言文精读库支持「按论证结构归类（默认）| 按阅读时间」与 6+1 论证母模筛选；勾选 2~3 篇展开 4 维「同结构照骨对比」横向对照表并支持「进入联结精读」。
     * 文言单篇极简顶栏（`← 返回精读库` + 篇名 + `同结构篇目 (N) →` + `文言文精读 | 现代文精读`），全篇总纲右上角严格仅留「联动点亮」（浅松绿中心句 / 暖琥珀论据 / 浅天蓝逻辑枢纽三色双向联动，右栏分论点/论证论据/逻辑枢纽）与「抽骨透视」（左侧淡化非核心 + 右侧全篇论证结构图与母模拆解）；现代文 58%/42% 全文批注与 7 天还原复盘保持完整。
  6. **模块六：手机端（≤430px 窄屏）与平板响应式完整适配**（`assets/css/layout.css`、`assets/css/train.css`、`assets/css/model-bank.css`、`assets/css/chinese-study.css`、`src/components/quick-capture-modal.js`、`src/views/train/index.js`、`src/views/library/model-bank.js`、`src/views/library/detail.js`、`src/views/read/study-room.js`）：
     * 全局 `overflow-x: clip` 严防横向溢出且保留 `sticky`；`≤640px` 顶栏仅留左「思彦自学」+ 右「+ 录入」/ 齿轮，底部吸底四宫格含安全区 padding，主内容区留足 `calc(88px + env(safe-area-inset-bottom))`。
     * 智能录入台新增手机后置摄像头直传（`capture="environment"`），窄屏自动转为全宽自适应卡片、A/B/C 三行等宽横条、★1~★5 自动换行、全可点击按钮 `≥44px`。
     * 今日训练顶部 4 卡窄屏严格排为 2×2 田字格；动作特训 4 子栏转为单行横向滑动紧凑胶囊栏（`.tr-action-subtabs`）。
     * 模型错题库窄屏将左侧两级模型树收起为顶部「切换模型 ▾」全宽折叠抽屉（选中模型自动收起）；详情页四格决策卡转单列竖向流，逐行遮罩条支持整行大热区点击放开线索。
     * 文言文与现代文窄屏转为单列分段流（现代文按自然段归属紧跟内联批注，完整保留五色高亮）；「同结构照骨对比」横向表支持平滑左右滚动且首列维度标题 `position: sticky; left: 0` 吸左固定。
* **新增测试与全量验证**：
  * 新增 `tests/v16-final-acceptance.test.mjs`（16 项 V1.6 端到端/状态机/移动端响应式/红线断言），并同步刷新 4 个旧测试中对应 V1.6 新文案/新架构的静态断言（不削弱任何有效行为断言）。
  * 运行 `node --test tests/*.test.mjs` → **40 套通过 / 0 失败**（全站共 **646 项断言** 100% 全绿）。
* **红线核对**：`assets/bank/full_md_books.json` SHA256 严格保持 `CAC2A631CFCFB1B41DB6B9292CEAF54493740FE150C7F80ED4579F2FB957D00F`，614 张 MinerU `.webp` 原图零改动；`merge.js` 并集、墓碑与领域时间戳防回弹语义完好；全站可见 UI 零英文状态词（`Inbox/Active/Mastered`）与开发提示。
* **本地预览**：持续运行于 `http://127.0.0.1:8081/`（已刷新 `index.html` 与 `src/main.js` 模块缓存版本号）。

### [2026-12-13 23:12] V1.5 第三棒：全站链路体检 + 业务逻辑漏洞深度排查与修复（Antigravity）
* **全站链路清理与文案纯净度**：
  * 清理死链与错跳：`mistake-remedy.js` 中 `#/library/kb` 改为 `#/library/bank?openKb=1`（同时 `library/index.js` 保留 `#/library/kb` 兼容别名自动展开历史同类题库）；`train/index.js` 文言「查看出处」精准定位 `#/read/study?id=<passageId>`、现代文跳转 `#/read/study?layer=modern`、预警 CTA 与路由参数自动反推数学/物理学科不再误跳物理；`cards.js` 独立概念闪卡（`problemId === ''`）不再生成死链 `#/library/problem/`，空态按钮改为直接唤起 `+ 极速录入概念闪卡`；`split-layout.js` 增加「返回错题四格解析」出口消除精析页死胡同；`library/index.js` 移除与设置抽屉/顶栏重复的导出、导入与完整切题台工具条，修复 `active === 'review'` 误显「模型错题库」标题。
  * 修复顶栏高亮误差：`topbar.js` 的 `resolveActiveSpace` 不再把模型错题库与语文精读室误亮为「认知自测本」；移除 `main.js` 未使用导入 `renderPassageDetailView`。
  * 清零残留旧品牌 / 英文状态 / 开发者变量文案：全站清零 `剥茧物理`、`帮我梳理`、`教我做题`、`语文精读室 V1`、`Day 1/7/15/30`、`(fullDone)`、`（drilledActions）` 等泄露。
* **5 条核心业务链路漏洞修复**：
  1. **录入闭环与全局计数统一**：修复 `quick-capture-modal.js` 文言录入保存后误读 `res.passage.title` 导致的必现 `TypeError`；修复 `review-enroll.js` 中 `excludeReserveDerived` 把 `problemId: ''` 独立概念闪卡全部误滤消失的严重 Bug；在 `train-engine.js` 建立单一真源 `computeGlobalCounts()`，并在 `db.js`、`topbar.js`、`home.js`、`library/index.js`、`model-bank.js`、`cards.js`、`review.js`、`train/index.js`、`study-room.js` 补全实时事件总线订阅与销毁清理。
  2. **状态机与队列流转**：在 `dual-track-review.js` 新增 `syncReviewWithManualCardStatus()` 并接入 `detail.js`，消除手动改 `cardStatus` 与 `reviews` 队列脱节；修复 `review.js`（`isDue`/`isFinished`）与 `classical.js`（`isPointDue`/`isPointFinished`）漏拦已毕业/已掌握/已撤出项；修复 `review-undo.js` 无快照降级回滚残留 `clearedReason`/`mastered` 且未恢复原错题卡为 `active` 的问题；修复 `train/index.js` 切换队列时 `allCards` 脏缓存回弹。
  3. **语文双引擎持久化**：`chinese-study.js` + `study-room.js` 实现白区筛考点勾选状态 100% 持久化（区分显式全取消空数组 `[]` 与默认全选）；手动拆层/合并层时调用 `shiftLayerAnalysesOnSplit`/`Merge` 同步平移自注索引；已入队篇目点「当天快刷」改为 `practiceOnly: true` 自由抽背，避免误跳 4 轮间隔；现代文 `mouseup` 改为仅局部更新 `selBarHost`，消除划句清空右侧正在编辑表单的 Bug；新增现代文 7 天还原复盘「完成本次还原复盘」闭环（`completeModernNoteReview` → `stage: 'restored'`）。
  4. **同步防回弹与红线安全**：`merge.js` 将 `reviewTrack` / `consecutivePasses` / `clearedReason` / `mastered` 纳入 `REVIEW_STATE_FIELDS`；新增 `mergeMistakeCardExt` 深度合并母题星标 / 三步解剖 / 踩坑附例，及 `mergeModernEssays` / `mergePauseNotes` / `mergeKeyedMap` / `mergeCalcCheckins` 并集归并；`db.js` `exportAll`/`importAll` 全量覆盖上述 V1.5 扩展字段且对旧版空值备份零报错、不抹除本地数据。
  5. **390px 窄屏与 A4 打印兜底**：补齐 `chinese-study.css` 缺失的 `.cn-blind-modal` / `.cn-blind-clock` / `.cn-blind-sentence` / `.cn-blind-prompt` 弹窗样式（原盲测浮层透明无底卡）；修复 `.cn-mod-grid` `58% + 42% + 16px` 横向溢出；将 `.fab`、`.snackbar`、`.tr-sticky-print-bar`、`.cn-study-page` 全部在 `<=640px` 避让 `#mobile-bottom-nav`；`buildActionSheet2x3PrintHtml` 支持 0 题空提示、1~6 题单页六宫格与 >6 题自动跨页分页（`print.css` 补 `.a4-2x3-sheet + .a4-2x3-sheet` 强制断页）；`buildCardsPrintHtml` 补全全部 4 个文言维度；修复 `triggerSystemPrint` 短于 400ms 提前关闭打印对话框导致的 `is-printing` 残留。
* **新增测试与全量验证**：新增 `tests/v15-third-baton.test.mjs`（18 项核心断言），运行 `node --test tests/*.test.mjs` → **39 套通过 / 0 失败**（全站共 **630 项断言** 100% 全绿）。
* **红线核对**：`assets/bank/full_md_books.json` SHA256 严格保持 `CAC2A631CFCFB1B41DB6B9292CEAF54493740FE150C7F80ED4579F2FB957D00F`，614 张 `.webp` 原图零改动；`merge.js` 原有防回弹/墓碑语义完好；`chinese-study.js` 严守不引入 `merge.js` 隔离红线。
* **拍板收口（1A / 2A / 3A / 4A 全部落定）**：① 已删除 3 个无引用孤岛源码文件（`src/views/library/bank.js`、`workbench.js`、`read/passage.js`）；② 保留 `#/upload` 进阶切题台，精读室左上角返回按钮改为直返首页 `#/`（`返回首页`），同步对齐 `tests/task6b-chinese-ui.test.mjs` 文案断言；③ 保持顶栏 4 项极简导航；④ 设置抽屉「查看已掌握词卡归档 →」改为 `#/library/cards?filter=mastered`，`cards.js` 支持 `?filter=mastered` 及「仅已熟记」切换开关。
* **状态**：**V1.5 第三棒全站体检、漏洞修复与 4 项拍板收口全部完工，39 套测试全绿**；本地预览服务持续运行于 `http://127.0.0.1:8081/`（备用 `http://127.0.0.1:8080/`）。

### [2026-12-13 22:48] V1.5 第二棒全部核心功能落地且测试全绿（Antigravity）
* **前置核查**：
  * 核查第一棒修改的 3 个测试文件（`similarity.test.mjs`、`task1b-foundation.test.mjs`、`task6b-chinese-ui.test.mjs`）：未误删任何有效断言；实测原 37 套共 **602 项断言**（第一棒日志写的 415 仅为统计脚本漏计 `结果: N 通过` / `PASSED: N` 口径）。
  * 确认 `src/styles/tokens.css` 与 `assets/css/tokens.css`（2 行 `@import` 兼容转发）无样式覆盖冲突。
* **4 大核心模块完成清单**：
  1. **统一「智能录入工作台」**（`src/components/quick-capture-modal.js`、`src/views/home.js`、`src/core/quick-capture.js`、`assets/css/layout.css`）：
     * 居中悬浮弹窗顶部支持「理数录题 | 文言文筛考点 | 现代文提妙句」切换，打通首页录入中枢与四学科 `+ 录入` 按钮自动匹配学科。
     * 理数录题实现纯中文低摩擦三向分流：「概念 / 公式记反（0 AI 快记）」写入认知自测本并入 4 轮；「计算跳步 / 看错符号 / 漏画受力（0 AI 计次）」一键写入失误统计；「模型卡壳错题（贴图/文本 + 可选 AI 初诊预填）」写入模型树并新增「★ 设为本模型经典母题」开关。
     * 文言文录入支持粘贴正文或从文档库选篇，自动清洗噪音、白区过滤 5~8 核心考点并生成结构层，一键直达精读室；现代文录入支持粘贴整篇或文档库选篇，保留自然段，支持划句标反常识/妙句及 AI/本地一键初筛。
  2. **模型错题库、经典母题分步解剖与复盘统计页**（`src/core/master-anatomy.js`、`src/views/library/master-anatomy.js`、`src/views/library/model-bank.js`、`src/views/library/detail.js`、`src/views/library/index.js`、`assets/css/model-bank.css`、`src/main.js`）：
     * 物理/数学左侧模型树重构为严格两级分层（一级浅底加粗 + `▾/▸` 折叠箭头，二级右缩进 + 细竖引导线），顶部默认开启「仅看有题」隐藏 0 题空模型。
     * 普通错题卡砍掉空壳「深度审题」，精简为 2~3 个中文标签 + 唯一「四格解析 →」按钮；每个模型顶部新增暖金边框「经典母题 · 分步解剖」置顶区（无母题时显示轻量虚线引导卡），点击进入三步交互解剖页（① 条件翻译关键词展开隐含方程 ② 竖向时间轴过程切片与临界转折 ③ 一题多解与下方同模型变式错题关联）。
     * 四格解析页与母题解剖页统一固定顶部吸顶返回栏（`← 返回「当前模型名」列表` + 面包屑），点击返回或浏览器后退精准恢复学科、模型节点、状态筛选与滚动位置。
     * 复盘统计页（`#/library/bank?view=stats`）落地顶部 3 张核心指标卡 + 薄弱模型预警（可直达异法混排）+ 失误统计 · 动作排查与近 14 天趋势图。
  3. **语文精读室核心引擎重构与新旧入口收编**（`src/core/chinese-study.js`、`src/views/read/study-room.js`、`src/views/read/index.js`、`src/views/read/shared.js`、`src/views/library/review.js`、`src/views/library/cards.js`、`src/components/settings-drawer.js`、`assets/css/chinese-study.css`）：
     * 文言文运行时彻底清洗 HTML 注释与页码、剥离随篇真题至底部默认折叠区；「材料一 / 材料二 / 【甲】 / 【乙】」及出处行渲染为通栏眉标条绝不占第 1 层；单段超 140 字长古文智能切分为 3~4 意群层且支持手动拆层/合并。
     * 默认展示清爽「左文右骨 · 文章结构」（零红线字词轰炸，仅用浅绿/浅蓝底纹高亮核心句与转折句并支持划句标注与双向联动；右栏固定「本层核心 / 推进方式 / 结构作用」三项可编辑分析）；总纲条右侧「核心考点筛选」滑出白区过滤（剔除人名/地名/官职与浅白词）后的 5~8 核心考点抽屉，勾选一键入当天快刷或 4 轮复习；底部吸底栏并排「当天快刷」与「跳过自检，直接入 4 轮 / ✓ 已入 4 轮（点此重置状态）」。
     * 现代文升级为左文（58% 宣纸底，琥珀底纹高亮反常识与妙句，支持划句标注与 AI/本地一键初筛）右注（42%，类型胶囊 + `【平话还原】` + `【精读注解】` + `7天后还原复盘` 开关）全文精读室，顶部支持「从文档选取」「+ 录入新文」与「全显注解 | 盲读找句」切换。
     * 收编新旧入口：主流程全部统一进入 `#/read/study?id=...`，废除跳旧版红灯排雷详情页；设置抽屉提供「旧词卡只读归档」无损查看本地旧版词卡。
  4. **今日训练台收口**（`src/views/train/index.js`、`src/core/print-engine.js`、`assets/css/train.css`、`assets/css/print.css`）：
     * 顶部清晰分立 4 个独立标签：「当天快刷」「去标签盲测（含同专题异法混排子切换）」「单点训练」「语文 4 轮复习」，彻底隔离理数与语文，消除字母黑话。
     * 单点训练每卡右上角复选框 + 底部悬浮打印栏（全选/清空、换一批锁定已选、动态显示已选题数、强制重排防空白 `@media print` 修复 + 新窗口打开独立打印页兜底）。
* **新增测试与全量验证**：新增 `tests/v15-second-baton.test.mjs`（10 项核心断言），`node --test tests/*.test.mjs` → **38 套通过 / 0 失败**（全站共 **612 项断言** 100% 全绿）。
* **红线核对**：`assets/bank/full_md_books.json` SHA256 保持 `CAC2A631CFCFB1B41DB6B9292CEAF54493740FE150C7F80ED4579F2FB957D00F` 与 614 张原图零改动；`src/core/merge.js` 零删除、防回弹与墓碑语义完好；所有样式严格复用 `src/styles/tokens.css` 变量、纯中文 UI、零彩色 Emoji。
* **状态**：**V1.5 第二棒全部核心功能落地且测试全绿**，本地预览服务持续运行于 `http://127.0.0.1:8081/`。

### [2026-12-13 22:35] V1.5 第一棒（视觉地基、新首页与中文化减法）已完成（WorkBuddy）
* **完成内容**：
  * **统一视觉设计系统**：新建 `src/styles/tokens.css` 并在 `index.html` 全局引入；`assets/css/tokens.css` 收敛为兼容入口。全站色彩、字体、阅读节奏、圆角、间距、阴影与旧变量别名集中到该文件，业务 CSS 不再散落硬编码主色。
  * **极简顶栏**：`.topbar` 升为 64px 宣纸毛玻璃吸顶（`blur(12px)` + 1px 发丝底线）；左侧「思彦自学」，中部仅「首页 / 今日训练（角标）/ 认知自测本（角标）/ 复盘统计」，右侧「+ 极速录入」主按钮 + 设置齿轮；390px 自动转底部四项导航。备份、同步、已掌握词卡归档入口统一收进设置抽屉。
  * **新首页骨架**：`src/views/home.js` 与 `assets/css/home.css` 重构为「今日学习脉搏 / 智能录入中心」双中枢 + 2×2 四学科卡片；语文/数学/物理带轻量「+ 录入」，写作与英语为灰标筹备态；三个录入入口已挂接现有回调，完整工作台留待第二棒。
  * **纯中文化与界面减法**：可见文案统一为「认知自测本 / 失误统计 / 待整理 / 攻克中 / 已掌握」，清除英文状态词与 A/B/C 病字母黑话；精读室标题栏仅留「← 返回精读库」+ 篇名与「文言文精读 | 现代文精读」切换，删除徽章、出处、星级、母模、A4 打印、导出、重做自检、写作联动与开发者提示；训练台语文闪卡取消按篇分组大标题，改为网格平铺，仅揭晓后角落显示「查看出处」。
  * **去噪**：统一线性 SVG 图标描边 1.5px，清理源码中彩色 Emoji；主按钮每操作区仅 1 个，卡片改为发丝边框、无粗阴影。
* **新增 `tokens.css` 变量清单（第二棒直接复用）**：
  * 画布/表层：`--canvas` `--bg` `--paper` `--surface` `--card` `--paper-2` `--mist` `--dormant` `--chip`
  * 品牌/文字：`--pine` `--pine-hover` `--ink` `--ink-2` `--ink-3`
  * 功能色/线：`--amber-bg` `--amber-ink` `--mist-green-bg` `--mist-green-ink` `--vermilion` `--line` `--line-2`
  * 兼容别名：`--pine-soft` `--pine-soft-2` `--err` `--err-bg` `--clay` `--indigo` `--crit-bg` `--crit-bar` `--apricot` `--apricot-soft`
  * 排版：`--serif` `--sans` `--mono` `--reading-size`(16.5px) `--reading-leading`(1.95)
  * 秩序：`--tap` `--topbar-h`(64px) `--container`(1180px) `--card-pad`(26px) `--radius` `--radius-sm` `--radius-xs` `--shadow-1`
  * 物理对象色板 `--d1/--d2/--d3/--d-aux/--d-trace/--d-tint` 与 `[data-domain]` 覆盖继续保留，未改动视觉计算逻辑。
* **验证**：`node --test tests/*.test.mjs` → **37 套通过 / 0 失败**（415 项断言）；同步更新 `tests/task1b-foundation.test.mjs`、`tests/task6b-chinese-ui.test.mjs`、`tests/similarity.test.mjs` 中因文案/导航变更失效的断言。
* **红线核对**：`assets/bank/full_md_books.json` SHA256 仍为 `CAC2A631CFCFB1B41DB6B9292CEAF54493740FE150C7F80ED4579F2FB957D00F`，614 张原图零改动；`merge.js` 并集/墓碑/`clearedFields` 与领域时间戳防回弹语义零破坏；仅改可见 UI 文案，未改任何底层数据结构字段名或业务逻辑；`engines/calc` 与 `engines/choice` 完整保留。
* **下一步**：第二棒可基于 `tokens.css` 接入三个完整录入工作台，并继续推进复杂状态机相关 UI。

### [2026-12-13 20:03] 收尾三任务（Task 5 + Task 4 + Task 6B）连续完工 · V1 全站达成（Antigravity）
* **完成内容**：
  * **Task 5（双轨状态机与动态清出）**：新建 `src/core/dual-track-review.js`，并接线至 `review.js`、`review-snapshot.js`、`review-undo.js`、`settings.js`、`settings-drawer.js`、`quick-capture.js`、`retest.js`、`review.js(view)`、`train/index.js`、`model-bank.js` 与 `model-bank.css`。落地记忆轨 `1/3/7/15`（A 病概念闪卡 4 轮流转 + 5 秒撤销）、检索轨 `1/7/30`（设置抽屉一键考前冲刺压缩为 `1/7/15`）、连续 2 次独立全对自动清出活性池（`cardStatus -> mastered`，撤销同步回退为 `active`）、断更防积压（按暴露次数高→逾期最早排序 + 单日 8~10 题上限）、以及模型错题库「按病灶统计 (C 病看板)」横向错误率条 + 14 天 SVG 折线趋势图 + 草稿纸规范勾选与 10 分钟纯计算打卡。
  * **Task 4（平铺类似题与 A4 组卷）**：新建 `src/core/similar-builder.js`，重构 `src/views/library/detail.js` 并扩展 `assets/css/model-bank.css` 与 `assets/css/print.css`。废除旧版弹窗，落地详情页 Tab 1 / Tab 2 分段切换：Tab 2 采用细横线平铺清单，实现 `同频同类 (≥75%)` / `略高换皮变式 (55%~74% & 星级≥原题)` 精准靶向、14 天冷却期三级优先（`曾练局部` 轻角标）、`↻ 换一批` 锁定已勾项、原地手风琴展开（KaTeX + 安全表格 + MinerU 原图 + 默认折叠解析）、变式做错「挂为原题踩坑附例」（防裂变且退回 Day 1）及底部悬浮 A4 专项练习卷组卷栏（默认卷尾分页附解析 + 打印后标 `fullDone` + 可选去标签裸卷）。
  * **Task 6B（语文精读室 UI 精修）**：100% 保留 `src/core/chinese-study.js` 与 `tests/chinese-study-room.test.mjs` 原封不动，重构 `src/views/read/study-room.js` 与 `assets/css/chinese-study.css`。实现《六国论》书卷风专属单行顶栏（含 A4 打印、导出离线 HTML、重做自检与复习状态徽章）、浅松石绿全篇总纲卡片 + 右上角三模式切换（`联动点亮` / `抽骨透视` / `盲读找句`）、逐段左右 54%/46% 等高并排卡片、句间 10px 迷你胶囊标签、精准 2px 朱砂红短下划线（`#C84B31` + 点击释义泡）、右栏三色标签骨架卡、底部吸底悬浮栏 + 居中 30 秒脱文盲测浮层，交付层继续默认折叠且 390px 窄屏零横向溢出。
* **新增测试**：`tests/task5-dual-track.test.mjs`（12 项）、`tests/task4-similar-sheet.test.mjs`（7 项）、`tests/task6b-chinese-ui.test.mjs`（5 项）。
* **验证**：`node --test tests/*.test.mjs` → **36 套通过 / 0 失败**（全站共 **598 项断言** 100% 全绿）。
* **红线核对**：`assets/bank/full_md_books.json` SHA256（`CAC2A631CFCFB1B41DB6B9292CEAF54493740FE150C7F80ED4579F2FB957D00F`）与 614 张原图零改动；`src/core/merge.js` 防回弹与墓碑铁律零破坏；`src/core/chinese-study.js` 与 `tests/chinese-study-room.test.mjs` 零改动；`engines/calc` & `engines/choice` 完整保留。
* **状态**：V1 MVP 全部任务（Task 1A ~ Task 6B）已全部完工验收。

### [2026-12-13 19:38] 第一批三任务（Task 1B + Task 2 + Task 3）连续完成（Antigravity）
* **完成内容**：
  * **Task 1B（核心地基）**：`src/components/topbar.js` 重构为 56px 悬浮三空间顶栏（`今日训练台` | `模型错题库` | `语文精读室` + 右侧 `+ 极速录入 (Alt+N)` 与设置齿轮，390px 自动转底部悬浮导航栏）；`src/core/reserve-bank.js` 挂载只读外置映射层 `bank_taxonomy_overlay.json` 内存叠加并修复 `bank.js` 主角模型误判；`src/core/weakness-stats.js` 扩展 4 通道统一病灶总账（主卡 + 配角 + A 病闪卡 + C 病动作，默认 ≥3 次预警，设置可切 2/3，全站禁用“粗心/马虎”）；新建 `src/core/bank-usage.js`（双状态复用池 + 14 天冷却）并在 `src/core/merge.js` 与 `src/core/db.js` 接入纯并集同步（原有防回弹红线零改动）；新建 `src/core/quick-capture.js` 与 `src/components/quick-capture-modal.js` 实现 A/C/B 三向极速录入分流。
  * **Task 2（模型错题库）**：新建 `src/core/mistake-card.js`、`src/views/library/model-bank.js`、`assets/css/model-bank.css` 并重构 `src/views/library/detail.js`。实现顶部状态流（Inbox / Active 水位 / Mastered）、左栏 260px 模型树（含总账朱砂预警点）、右栏暖琥珀二次暴露横幅与主配角分层清单（配角单行索引不占水位、编辑实时联动）；详情页落地原题手稿 + 2×2 四格双链决策卡 + 逐行磨砂遮罩接力 + 盲测自查切换 + 《个人高频触发词总表》（遮右栏快刷 + A4 打印），完整保留「进入深度审题交互」直达 `engines/calc` / `engines/choice` 及既有重置/撤销/删除能力。
  * **Task 3（今日训练台）**：新建 `src/core/train-engine.js`、`src/views/train/index.js`、`assets/css/train.css` 并扩展 `assets/css/print.css`。实现顶部 4 模式切换 + 全局预警条、引擎 A（60 秒去标签裸题盲测 + 逐行线索 + 同专题 25%~35% 目标与异主角干扰混排）与引擎 B（明牌单点动作 6 题连打、带图与难度优先、印刷级 A4 2×3 单页无提示画图纸）；局部训练与盲测严格只写 `drilledActions` + `lastDrilledAt`，绝不设 `fullDone = true`。
* **新增测试**：`tests/task1b-foundation.test.mjs`（12 项）、`tests/task2-model-bank.test.mjs`（7 项）、`tests/task3-train-desk.test.mjs`（6 项）。
* **验证**：`node --test tests/*.test.mjs` → **33 套通过 / 0 失败**（原有 30 套 549 项 + 新增 3 套 25 项 = 574 项断言全绿）。
* **红线核对**：`assets/bank/full_md_books.json` SHA256 哈希（`CAC2A631CFCFB1B41DB6B9292CEAF54493740FE150C7F80ED4579F2FB957D00F`）与 614 张原图零改动；`src/core/merge.js` 既有按 ID 并集、墓碑、`clearedFields` 与 `reviewUpdatedAt` / `answerResetAt` 防回弹语义零修改；`engines/calc` & `engines/choice` 完整保留。
* **下一步**：可直接开展 **Task 4**（平铺类似题与组卷 + 踩坑附例 + A4 专项卷）与 **Task 5**（双轨状态机 1/3/7/15 & 1/7/30 动态清出）。

### [2026-12-10 19:01] Task 6 完成：语文精读室 V1（WorkBuddy）
* **完成内容**：独立实现 `#/read/study` 语文精读室 V1。阅读层主场含文言文「左文右骨」双向联动（点正文亮右侧脉络节点、点节点定位原文片段，松石绿/暖杏黄/青灰蓝三色逻辑底 + 朱砂虚线字词考点）、顶部全篇总纲条、30 秒脱文盲测（常驻「跳过自检，直接入 4 轮」直通按钮，复用 `passPoint`/`failPoint` 与统一入队器）、现代文停顿句收集本 + 孙绍振还原法三步与 7 天回看；交付层作文十类错因 `<details>` 默认折叠锁定，写作联动仅留 V2 预留入口。
* **新增文件**：`src/core/chinese-study.js`、`src/views/read/study-room.js`、`assets/css/chinese-study.css`、`tests/chinese-study-room.test.mjs`；接线改动仅 `src/main.js`、`src/views/read/index.js`、`index.html`（新增路由、入口按钮与样式引用）。
* **验证**：`node --test tests/*.test.mjs` → **30 套通过 / 0 失败**；断言日志 **549 项通过**（原 532 项 + 新增 17 项），0 FAIL。新增单测覆盖双向联动、脱文遮罩与跳过直通、7 天还原法与盲区统计、390px 样式与红线静态核对。
* **红线核对**：`assets/bank/full_md_books.json`、`src/core/similarity.js`、`src/core/merge.js` 哈希前后一致；29 个既有测试文件零改动；停顿句使用独立 `localStorage` 键，不污染知识库 `notes`；四轮入队统一走 `enrollToFourRoundReview()`，未写 `nextReviewAt` / `reviewRound` / `maxRounds` 历史别名。
* **下一步**：Task 1 顶层三空间导航尚未落地，当前语文精读室从既有「带我精读」页入口进入；待 Task 1 完成后可将其并入顶层导航。

### [2026-12-10 18:12] Task 1A 完成：封闭标准词典与空映射占位（WorkBuddy）
* **完成内容**：仅新建 `src/core/taxonomy-dictionary.js`（物理 8 专题 / 26 主角 / 15 配角；数学 8 专题 / 36 工具 / 12 配角；语文 9 反常 / 6 母模 / 10 错因；7 类强制病灶枚举；★1～★5 结构复杂度；`BANK_OVERLAY_FIELDS` 与封闭校验函数）与 `assets/bank/bank_taxonomy_overlay.json`（`entries: {}` 空映射占位）。
* **验证**：`node --test tests/*.test.mjs` → **29 套通过 / 0 失败**；断言日志 **532 项通过**（文档基线 530 项全部通过，另有 `review-card-rollback.test.mjs` 实测 9 项，比文档基线多 2 项）。词典模块独立加载自检通过；占位 JSON 可解析且映射为空。
* **红线核对**：未修改任何既有业务代码、`APP_SPEC.md`、`v1_mvp.md` 或 `assets/bank/full_md_books.json`；859 个受版本控制文件校验和前后一致；未写入任何校准数据，未接线。
* **下一步**：Task 1 剩余工作（词典接入、只读覆盖层加载、`bankUsagePool` 与极速录入）需另行认领；本次不含接线。

### [2026-12-10] 对齐 `APP_SPEC.md` 完成架构与工程定稿（Gemini）
* **完成内容**：核对现有代码规范（29 套 / 530 项测试、687 储备题、614 原图），完成 `AI_CONTEXT_HUB.md` 与 `V1_MVP_TASKS.md` 的真实模块对齐；确立可热插拔 `taxonomy-dictionary.js`、`bank_taxonomy_overlay.json` 只读覆盖层、基于 `similarity.js` 的 4 档路由与 14 天冷却复用规则。
* **下一步建议**：优先由强推理编程 AI 认领 **Task 1**（先建词典配置与数据层单测，再改顶栏与极速录入），或并行启动 **Task 6**（语文精读室 V1）。