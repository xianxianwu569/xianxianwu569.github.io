/**
 * V1.6.3 专项改造验收测试：
 * 1. 复盘统计 / 失误统计彻底移除「草稿纸规范」复选框与「+ 10 分钟纯计算打卡」按钮；
 * 2. 理数错题与母题直附「原书完整解析 / 原始答案」（默认折叠防剧透、剥离注释与 `> `、KaTeX 渲染、支持手动贴字/贴图与回查题库）；
 * 3. 经典母题与压轴题（★4~★5）升级「标准五步拆解法」，彻底禁止标签词假填充，支持免 API 解析回填、严格 problemId 绑定与全页 KaTeX 渲染。
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';

import {
  FIVE_STEP_DEFS,
  cleanOriginalAnalysisText,
  extractOriginalAnswer,
  isPlaceholderTagFiller,
  readFiveStepAnatomy,
  buildFiveStepAiPrompt,
  parseFiveStepAiJson,
  buildMasterAnatomyData,
  normalizeMasterRichText,
} from '../src/core/master-anatomy.js';
import { renderRichText } from '../src/core/tex.js';
import { applyMistakeCardPatch, normalizeMistakeCard } from '../src/core/mistake-card.js';
import { saveQuickMistakeCard } from '../src/core/quick-capture.js';
import { mergeMistakeCardExt } from '../src/core/merge.js';
import {
  resolveInteractiveVisualForProblem,
  buildModelSkeletonData,
} from '../src/core/deep-workbench.js';
import { getVisualTemplate } from '../src/visual/templates/registry.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const read = (rel) => fs.readFileSync(path.join(ROOT, rel), 'utf8');

let passed = 0;
async function test(name, fn) {
  await fn();
  console.log(`  ✓ ${name}`);
  passed += 1;
}

console.log('\n[1] 复盘统计 / 失误统计：彻底移除形式主义打卡控件');
await test('model-bank.js 已彻底移除草稿纸规范复选框与 +10分钟纯计算打卡，保留 C 类计次与近 14 天趋势', () => {
  const bankSrc = read('src/views/library/model-bank.js');
  assert.equal(bankSrc.includes('草稿纸规范'), false, '不得保留「草稿纸规范」复选框');
  assert.equal(bankSrc.includes('纯计算打卡'), false, '不得保留「+ 10 分钟纯计算打卡」按钮或统计文案');
  assert.equal(bankSrc.includes('mb-draft-clean-cb'), false, '不得保留 mb-draft-clean-cb');
  assert.equal(bankSrc.includes('mb-calc-checkin-btn'), false, '不得保留 mb-calc-checkin-btn');
  assert.equal(bankSrc.includes('recordPureCalcCheckin'), false, '不得再引入或调用 recordPureCalcCheckin');
  assert.equal(bankSrc.includes('draftCleanRatePct'), false, '不得再展示草稿规范率冗余指标');

  assert.ok(bankSrc.includes('PATHOLOGIES.map'), '保留 C 类失误分类计次胶囊');
  assert.ok(bankSrc.includes('renderCPathologyTrendSvg'), '保留近 14 天趋势图');
});

console.log('\n[2] 原始答案 / 原书完整解析清洗、挂载、折叠防剧透与手动贴图保存');
await test('cleanOriginalAnalysisText 彻底剥离 <!--第X页--> 与多余 > 符号并规范化公式定界符', () => {
  const raw = [
    '<!--第88页-->',
    '> 【解析】由动能定理可得 \\(W = \\frac{1}{2}mv^2\\)，',
    '> 其中初速度 $v=3\\,m/s$，',
    '![](assets/bank/images/sample.webp)',
    '\\[F_{\\text{合}} = ma\\]',
  ].join('\n');
  const cleaned = cleanOriginalAnalysisText(raw);
  assert.equal(cleaned.includes('<!--'), false, '不得残留 HTML 页码注释');
  assert.equal(/(?:^|\n)\s*>/.test(cleaned), false, '不得残留行首 Markdown 引用符号');
  assert.equal(cleaned.includes('![]('), false, '不得残留原始 Markdown 图片标签');
  assert.ok(cleaned.includes('$W = \\frac{1}{2}mv^2$'), '\\(...\\) 应转为 $...$');
  assert.ok(cleaned.includes('$$F_{\\text{合}} = ma$$'), '\\[...\\] 应转为 $$...$$');
  assert.ok(cleaned.includes('$v=3\\,m/s$'));
});

await test('extractOriginalAnswer 支持直接读取、手动补充以及对历史题库原题离线只读回查 reservePool', async () => {
  const mem = { problems: new Map(), images: new Map(), reviews: new Map() };
  const fakeDb = {
    async get(store, key) { return mem[store]?.get(key) || null; },
    async put(store, val) { mem[store].set(val.id, val); return val; },
    async saveProblem(data, opts = {}) {
      const rec = {
        id: data.meta.id,
        title: data.meta.title,
        subject: data.meta.subject,
        source: data.meta.source,
        ocrText: opts.ocrText || '',
        files: opts.files || [],
        isReserve: false,
        data,
        mistakeCardExt: data.mistakeCardExt,
      };
      mem.problems.set(rec.id, rec);
      return rec;
    },
  };

  // 1. 手动录入（含文字原始答案 + 原始答案截图 blob）
  const saved = await saveQuickMistakeCard(
    {
      subject: 'physics',
      title: '传送带临界速度',
      stem: '物块以 $v=3\\,m/s$ 滑上水平传送带。',
      leadModel: '传送带',
      difficulty: 4,
      originalAnalysis: '<!--第12页-->\n> 解：由 $v=v_0-at$ 得 $t=1\\,s$。',
      answerImageBlob: { size: 2048, type: 'image/png' },
      answerImageName: 'ans-photo.png',
      sourceBankId: 'bank-p12-1',
    },
    { dbRef: fakeDb, now: 1700000000000 }
  );

  const ans1 = extractOriginalAnswer(saved);
  assert.equal(ans1.hasContent, true);
  assert.equal(ans1.text.includes('<!--第12页-->'), false);
  assert.ok(ans1.text.includes('$v=v_0-at$'));
  assert.equal(ans1.images.length, 1);
  assert.ok(ans1.images[0].imgId, '上传答案图应持久化到 images 并记录 imgId');
  const storedImg = mem.images.get(ans1.images[0].imgId);
  assert.equal(storedImg?.role, 'answer');

  // 2. 老入库题没有 originalAnalysis 字段，但带了 sourceBankId/source → 可从 reservePool 回查补齐
  const legacyRec = {
    id: 'prob-legacy-1',
    title: '老题库题',
    source: '高中物理经典题集 · P36 · 第4题',
    data: { meta: { source: '高中物理经典题集 · P36 · 第4题' }, problem: { sentences: [{ text: '光滑斜面滑块下滑' }] } },
    mistakeCardExt: { sourceBankId: 'res-36-4' },
  };
  const mockPool = [
    {
      id: 'res-36-4',
      bookName: '高中物理经典题集',
      printedPage: 36,
      qKey: '4',
      analysis: '<!--第36页-->\n> 原书完整解析：由机械能守恒 $mgh = \\frac{1}{2}mv^2$。',
      analysisImages: [{ src: 'assets/bank/images/demo.webp', name: '解析图' }],
    },
  ];
  const ans2 = extractOriginalAnswer(legacyRec, mockPool);
  assert.equal(ans2.hasContent, true);
  assert.equal(ans2.fromReserveFallback, true);
  assert.equal(ans2.text.includes('<!--'), false);
  assert.ok(ans2.text.includes('$mgh = \\frac{1}{2}mv^2$'));
  assert.equal(ans2.images[0].src, 'assets/bank/images/demo.webp');

  // 3. 视图检查：默认折叠防剧透（无默认 open）且挂载于错题详情页、经典母题剖析页与录入台
  const fsCompSrc = read('src/components/five-step-anatomy.js');
  const detailSrc = read('src/views/library/detail.js');
  const maSrc = read('src/views/library/master-anatomy.js');
  const qcSrc = read('src/components/quick-capture-modal.js');
  assert.ok(fsCompSrc.includes('展开原始完整解析 ▾') && fsCompSrc.includes('orig-answer-fold'));
  assert.ok(detailSrc.includes('createOriginalAnswerFold') && detailSrc.includes('fg-edit-original-answer'));
  assert.ok(maSrc.includes('createOriginalAnswerFold'));
  assert.ok(qcSrc.includes('qc-original-answer') && qcSrc.includes('qc-answer-img-input'));
});

console.log('\n[3] 标准五步拆解法：彻底禁止标签词假填充、免 API 解析回填与跨题隔离');
await test('彻底禁止用「牛顿定律」等标签词或空话自动填充任何拆解步骤', () => {
  const bareBoss = {
    id: 'prob-newton-bare',
    title: '板块相对滑动压轴题',
    subject: 'physics',
    data: {
      meta: { id: 'prob-newton-bare', subject: 'physics', title: '板块相对滑动压轴题' },
      problem: { sentences: [{ id: 'S1', text: '质量为 $m$ 的木块以初速度 $v=3\\,m/s$ 冲上木板。' }] },
    },
    mistakeCardExt: {
      leadModel: '牛顿定律',
      difficulty: 5,
      isClassicMaster: true,
      cardStatus: 'active',
    },
  };

  assert.equal(FIVE_STEP_DEFS.length, 5);
  assert.deepEqual(
    FIVE_STEP_DEFS.map((d) => d.title),
    ['破题切入口', '核心推演链', '核心知识点', '万能解题模板', '易错点与坑位']
  );

  // 五步拆解对未分析题目必须诚实返回空态，零假数据
  const five = readFiveStepAnatomy(bareBoss);
  assert.equal(five.hasData, false);
  assert.equal(five.filledCount, 0);
  assert.equal(five.steps.entry, '');
  assert.deepEqual(five.steps.chain, []);
  assert.deepEqual(five.steps.knowledge, []);
  assert.deepEqual(five.steps.template, []);
  assert.deepEqual(five.steps.pitfalls, []);

  // 旧 buildMasterAnatomyData 也不得再用 leadModel 生成假切片与假解法
  const legacyAna = buildMasterAnatomyData(bareBoss);
  assert.deepEqual(legacyAna.translations, []);
  assert.deepEqual(legacyAna.slices, []);
  assert.deepEqual(legacyAna.solutions, []);

  // 标签占位词拦截器验证
  assert.equal(isPlaceholderTagFiller('牛顿定律', '牛顿定律'), true);
  assert.equal(isPlaceholderTagFiller('识别主角模型【牛顿定律】', '牛顿定律'), true);
  assert.equal(isPlaceholderTagFiller('通法 · 牛顿定律标准主线', '牛顿定律'), true);
  assert.equal(isPlaceholderTagFiller('题眼「共速临界」表明摩擦力方向将发生反转', '牛顿定律'), false);
});

await test('免 API 五步助手：提示词带原题干+原始答案，支持 JSON 与 ①~⑤ 文本回填，且严格绑定 problemId', () => {
  const rec = {
    id: 'prob-boss-001',
    title: '磁场边界临界压轴题',
    subject: 'physics',
    data: {
      meta: { id: 'prob-boss-001', subject: 'physics' },
      problem: { sentences: [{ text: '粒子以初速度 $v=3\\,m/s$ 垂直射入匀强磁场 $B$。' }] },
    },
    mistakeCardExt: {
      leadModel: '带电粒子在磁场中运动',
      difficulty: 5,
      originalAnalysis: '<!--第5页-->\n> 由 $qvB = m\\frac{v^2}{R}$ 得 $R = \\frac{mv}{qB}$。',
    },
  };

  const prompt = buildFiveStepAiPrompt(rec);
  assert.ok(prompt.includes('$v=3\\,m/s$'), '提示词必须包含当前原题干');
  assert.ok(prompt.includes('$qvB = m\\frac{v^2}{R}$'), '提示词必须自动带入清洗后的原始答案');
  assert.equal(prompt.includes('<!--第5页-->'), false, '提示词中的原始答案应先剥离页码注释');

  // 1) JSON 回填（含 markdown 围栏）
  const parsedJson = parseFiveStepAiJson(
    '```json\n' +
      JSON.stringify({
        entry: '题眼「垂直射入」决定洛伦兹力充当向心力，$v=3\\,m/s$ 固定轨道半径 $R$。',
        chain: [
          '由左手定则确定圆心所在直线',
          '几何放缩找轨迹与边界相切的临界半径 $R_{\\min}$',
          '代入 $R=\\frac{mv}{qB}$ 反解磁场强度 $B$',
        ],
        knowledge: ['洛伦兹力公式 $f=qvB$（$v \\perp B$ 时取最大值）', '匀速圆周运动向心力 $F=m\\frac{v^2}{R}$'],
        template: ['第1步：找圆心（两垂线交点）', '第2步：画临界相切圆求半径', '第3步：由圆心角算运动时间 $t=\\frac{\\theta}{2\\pi}T$'],
        pitfalls: ['易漏判粒子带正负电导致偏转方向相反', '混淆偏转角与圆心角的二倍关系'],
      }) +
      '\n```',
    'prob-boss-001',
    '带电粒子在磁场中运动'
  );
  assert.equal(parsedJson.ok, true);
  assert.equal(parsedJson.data.problemId, 'prob-boss-001');
  assert.equal(parsedJson.data.filledCount, 5);
  assert.equal(parsedJson.data.steps.chain.length, 3);
  assert.equal(parsedJson.data.steps.template.length, 3);

  // 写回记录并检验严格按 problemId 绑定防串题
  const savedRec = applyMistakeCardPatch(rec, { fiveStepAnatomy: parsedJson.data });
  assert.equal(readFiveStepAnatomy(savedRec).hasData, true);
  assert.equal(readFiveStepAnatomy(savedRec).filledCount, 5);

  const foreignRec = { ...savedRec, id: 'prob-other-999' };
  assert.equal(readFiveStepAnatomy(foreignRec).hasData, false, '跨题 problemId 必须隔离，禁止串用他题五步拆解');

  // 2) 纯标签词假内容必须拒绝
  const junk = parseFiveStepAiJson(JSON.stringify({ entry: '牛顿定律', chain: ['牛顿定律'] }), 'prob-1', '牛顿定律');
  assert.equal(junk.ok, false);

  // 3) 容错解析外部 AI 非 JSON 的 ①~⑤ 分段回答
  const prose = [
    '① 破题切入口：抓住题干「恰好相切」翻译为圆心到边界距离等于半径 $R$。',
    '② 核心推演链：\n画轨迹确定圆心 → 列几何直角三角形求 $R$ → 代入 $R=mv/qB$',
    '③ 核心知识点：\n洛伦兹力不做功，速率恒定为 $v=3\\,m/s$',
    '④ 万能解题模板：\n1. 定圆心\n2. 求半径\n3. 算圆心角',
    '⑤ 易错点与坑位：\n忽略粒子从下边界提前射出的几何限制',
  ].join('\n');
  const parsedProse = parseFiveStepAiJson(prose, 'prob-boss-001');
  assert.equal(parsedProse.ok, true);
  assert.equal(parsedProse.data.filledCount, 5);
  assert.equal(parsedProse.data.steps.chain.length, 3);

  // 4) mergeMistakeCardExt 安全合并 fiveStepAnatomy 与 originalAnalysisImages 不丢失
  const olderExt = {
    originalAnalysis: '旧解析',
    originalAnalysisImages: [{ src: 'a.webp' }],
    fiveStepAnatomy: { problemId: 'prob-boss-001', steps: { entry: '旧切入口', pitfalls: ['旧坑点'] }, updatedAt: 100 },
  };
  const newerExt = {
    originalAnalysisImages: [{ src: 'b.webp' }],
    fiveStepAnatomy: { problemId: 'prob-boss-001', steps: { entry: '新切入口', chain: ['新推演'] }, updatedAt: 200 },
  };
  const merged = mergeMistakeCardExt(newerExt, olderExt);
  assert.equal(merged.originalAnalysis, '旧解析');
  assert.equal(merged.originalAnalysisImages.length, 2);
  assert.equal(merged.fiveStepAnatomy.steps.entry, '新切入口');
  assert.deepEqual(merged.fiveStepAnatomy.steps.pitfalls, ['旧坑点']);
});

console.log('\n[4] 全页 KaTeX 公式渲染验证（杜绝裸露 $v=3\\,m/s$ 源码）与红线核验');
await test('全页 KaTeX 渲染器正确渲染 $v=3\\,m/s$ 与 $$...$$，绝不裸露原始 $ 源码', () => {
  const prevWin = globalThis.window;
  globalThis.window = {
    katex: {
      renderToString(tex, opts) {
        return `<span class="katex" data-display="${Boolean(opts?.displayMode)}">${tex}</span>`;
      },
    },
  };
  try {
    const html = renderRichText(normalizeMasterRichText('> 物块初速度为 $v=3\\,m/s$，满足 \\[F=ma\\]'));
    assert.ok(html.includes('<span class="katex" data-display="false">v=3\\,m/s</span>'));
    assert.ok(html.includes('<span class="katex" data-display="true">F=ma</span>'));
    assert.equal(html.includes('$v=3'), false, '渲染后不得裸露原始 $v=3\\,m/s$ 源码');
    assert.equal(html.includes('&gt;'), false, '渲染后不得裸露原始 > 引用符');
  } finally {
    if (prevWin === undefined) delete globalThis.window;
    else globalThis.window = prevWin;
  }

  // 检查 detail.js：取消 ★4~★5 强制展开，改为顶部主动开关「开启五步深析 / 已开启五步深析」
  const detailSrc = read('src/views/library/detail.js');
  assert.equal(detailSrc.includes('curCard.difficulty >= 4 || curCard.isClassicMaster'), false, '必须取消按星级强制展开五步拆解');
  assert.ok(detailSrc.includes('toggle-deep-workbench') && detailSrc.includes('开启五步深析') && detailSrc.includes('已开启五步深析'));
  assert.ok(detailSrc.includes('renderFormulaHtml(rec.title)'), '详情页标题须走 KaTeX 渲染');

  // 红线复核：full_md_books.json SHA256 与 614 张原图零改动
  const bankBuf = fs.readFileSync(path.join(ROOT, 'assets/bank/full_md_books.json'));
  const sha = crypto.createHash('sha256').update(bankBuf).digest('hex').toUpperCase();
  assert.equal(sha, 'CAC2A631CFCFB1B41DB6B9292CEAF54493740FE150C7F80ED4579F2FB957D00F');
  const imgCount = fs.readdirSync(path.join(ROOT, 'assets/bank/images')).filter((f) => f.endsWith('.webp')).length;
  assert.equal(imgCount, 614);
});

console.log('\n[5] 历史物理动图与模型骨架还原 + 主动开启五步深析工作台');
await test('找回原版 15 套交互动图与模型骨架：物理题精准匹配原版 Canvas 模板，数学/非动画题优雅隐藏动图区', () => {
  // 1) 原版示范题（含 parametric 动图 + modelMap + sketch）完整还原
  const demoJson = JSON.parse(read('src/data/demos/demo-calc-arc-board.json'));
  const demoRec = { id: 'demo-calc-arc-board', title: demoJson.meta.title, subject: 'physics', data: demoJson };
  const demoVis = resolveInteractiveVisualForProblem(demoRec);
  assert.ok(demoVis && demoVis.source === 'stored' && demoVis.visual.template === 'block_board_slide');
  assert.ok(getVisualTemplate(demoVis.visual.template), 'block_board_slide 模板在注册表中可用');

  const demoSkel = buildModelSkeletonData(demoRec);
  assert.ok(demoSkel.leadModel.includes('板块相对滑动'));
  assert.ok(demoSkel.supporting.length >= 1);
  assert.ok(demoSkel.coupling.length > 0);
  assert.ok(demoSkel.events.length >= 3);
  assert.ok(demoSkel.freeConditions.length >= 2);
  assert.ok(demoSkel.subModules.length >= 2);
  assert.equal(demoSkel.hasSketch, true);

  // 2) 普通录入物理题（磁场 / 导体棒 / 圆周临界 / 动态平衡 / 机械波）自动匹配原版物理动图模板
  const cases = [
    { leadModel: '带电粒子在磁场中运动', stem: '带电粒子垂直进入匀强磁场做圆周运动', expectTpl: 'magnetic_dynamic_circle' },
    { leadModel: '导体棒切割磁感线', stem: '水平导轨上的金属杆受恒力切割磁感线求收尾速度', expectTpl: 'rod_cutting_terminal' },
    { leadModel: '竖直面圆周运动', stem: '轻绳系小球在竖直圆最高点恰好通过', expectTpl: 'circular_critical' },
    { leadModel: '共点力动态平衡', stem: '缓慢拉动轻绳使小球平衡，分析三力受力三角形', expectTpl: 'force_dynamic_triangle' },
    { leadModel: '机械波传播', stem: '简谐横波沿 x 轴正方向传播，判断质点振动方向', expectTpl: 'wave_shift' },
  ];
  for (const c of cases) {
    const rec = {
      id: `p-${c.expectTpl}`,
      subject: 'physics',
      title: c.leadModel,
      data: { problem: { sentences: [{ text: c.stem }] } },
      mistakeCardExt: { leadModel: c.leadModel, difficulty: 4 },
    };
    const vis = resolveInteractiveVisualForProblem(rec);
    assert.ok(vis && vis.visual.template === c.expectTpl, `${c.leadModel} 应匹配 ${c.expectTpl}`);
    assert.ok(getVisualTemplate(vis.visual.template), `${c.expectTpl} 必须真实存在于 registry.js`);
  }

  // 3) 数学题与无对应动图的物理题返回 null → 自动优雅隐藏动图区，保留模型骨架
  const mathRec = {
    id: 'm-deriv-1',
    subject: 'math',
    title: '导数单调性讨论',
    data: { problem: { sentences: [{ text: '已知 $f(x)=\\ln x - ax$，讨论单调性。' }] } },
    mistakeCardExt: { leadModel: '含参函数单调性', difficulty: 5 },
  };
  assert.equal(resolveInteractiveVisualForProblem(mathRec), null, '无图形数学题必须返回 null 优雅隐藏动图区');
  const mathSkel = buildModelSkeletonData(mathRec);
  assert.equal(mathSkel.leadModel, '含参函数单调性');
  assert.deepEqual(mathSkel.events, [], '未拆解题目严禁用标签词捏造骨架事件点');

  const atomicRec = {
    id: 'p-atomic-1',
    subject: 'physics',
    title: '原子核衰变方程',
    data: { problem: { sentences: [{ text: '写出铀核发生一次 $\\alpha$ 衰变的核反应方程。' }] } },
    mistakeCardExt: { leadModel: '原子物理', difficulty: 2 },
  };
  assert.equal(resolveInteractiveVisualForProblem(atomicRec), null, '非动画物理题应优雅隐藏动图区');

  // 4) 主动开启开关默认关闭（含 ★5 压轴题），点击开启后持久化并可随时收起
  assert.equal(normalizeMistakeCard(mathRec).deepWorkbenchEnabled, false, '★5 压轴题默认不得强制展开五步深析');
  const opened = applyMistakeCardPatch(mathRec, { deepWorkbenchEnabled: true });
  assert.equal(normalizeMistakeCard(opened).deepWorkbenchEnabled, true);
  const closed = applyMistakeCardPatch(opened, { deepWorkbenchEnabled: false });
  assert.equal(normalizeMistakeCard(closed).deepWorkbenchEnabled, false);

  // 5) 组件接线检查：five-step-anatomy.js 正确复用原版 renderVisual & createSketchBoard
  const fsCompSrc = read('src/components/five-step-anatomy.js');
  assert.ok(fsCompSrc.includes("from '../visual/visual-router.js'"));
  assert.ok(fsCompSrc.includes("from '../engines/calc/sketch.js'"));
  assert.ok(fsCompSrc.includes('dw-visual-pane') && fsCompSrc.includes('dw-skeleton-pane') && fsCompSrc.includes('is-skeleton-only'));
});

console.log(`\n通过 ${passed} 项 V1.6.4 动图/模型骨架还原、主动五步深析与失误统计清理验收断言`);
