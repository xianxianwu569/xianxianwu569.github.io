/**
 * 语文精读室 V1 单元测试（Task 6）
 *
 * 覆盖：
 * 1. 阅读层封闭词典规模与交付层默认折叠（作文十类错因只读）
 * 2. 文言文左文右骨：文本片段精准锚定 + 点正文/点节点双向联动
 * 3. 30 秒释义抽背：保留原句高亮考点词、倒计时显示、跳过自检直通 1/3/7/15 天
 * 4. 现代文停顿句：当场零分析收录、7 天提醒、还原法三步与盲区统计
 * 5. 现代文盲读找句：整卡遮罩、逐条独立揭晓、左侧原文联动高亮与总控
 * 6. 390px 窄屏、路由接线与红线（不触碰理科题库 / 相似度 / merge）
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { installIdbShim } from './helpers/idb-shim.mjs';

installIdbShim();

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const read = (p) => fs.readFileSync(path.join(ROOT, p), 'utf8');

const { db } = await import('../src/core/db.js');
const { DAY, startOfDay } = await import('../src/core/review.js');
const { SNAPSHOT_KEY } = await import('../src/core/review-snapshot.js');
const {
  BLIND_SECONDS,
  READING_ANOMALIES,
  CLASSICAL_ARCHETYPES,
  DELIVERY_FAULTS,
  DELIVERY_LAYER_COLLAPSED,
  deriveThesisBar,
  deriveSkeletonNodes,
  buildAlignedSegments,
  linkStateFromText,
  linkStateFromNode,
  highlightTermInSentence,
  formatCountdown,
  skipBlindSelfCheck,
  createPauseNote,
  loadPauseNotes,
  savePauseNotes,
  isPauseNoteDue,
  applyRestore,
  summarizeBlindSpots,
} = await import('../src/core/chinese-study.js');

let pass = 0;
let fail = 0;
async function t(name, fn) {
  try {
    await fn();
    pass++;
    console.log(`  ✓ ${name}`);
  } catch (e) {
    fail++;
    console.error(`  ✗ ${name}\n    ${e.message}`);
  }
}

await db.init();

console.log('=== 1. 封闭词典与交付层折叠 ===');
await t('阅读层 9 大语言反常 / 文言 5 大论证结构 / 现代文阅读 A~J 十类错因', () => {
  assert.equal(READING_ANOMALIES.length, 9);
  assert.equal(CLASSICAL_ARCHETYPES.length, 5);
  assert.deepEqual(
    CLASSICAL_ARCHETYPES.map((g) => g.key),
    ['total_parallel', 'refute_establish', 'contrast', 'story_to_reason', 'progressive']
  );
  assert.equal(DELIVERY_FAULTS.length, 10);
  assert.deepEqual(DELIVERY_FAULTS.map((f) => f.code), [...'ABCDEFGHIJ']);
  assert.equal(DELIVERY_FAULTS[0].name, '没读懂');
  assert.equal(DELIVERY_FAULTS[1].name, '没看见反常');
});
await t('交付层常量保持折叠锁定，且精读库底部已清理无关「交付层·作文十类错因」折叠条', () => {
  assert.equal(DELIVERY_LAYER_COLLAPSED, true);
  const src = read('src/views/read/study-room.js');
  assert.equal(src.includes('cn-layer-delivery'), false, '精读库底部不得渲染无关的交付层折叠条');
});

console.log('=== 2. 左文右骨双向联动 ===');
const passage = {
  id: 'p-study-1',
  title: '《邹忌讽齐王纳谏》节选',
  rawText: '吾妻之美我者，私我也。忌不自信，而复问其妾曰。群臣吏民，能面刺寡人之过者，受上赏。',
  summary: '以照镜比美类比纳谏。',
  thesis: '广开言路才能不被蒙蔽',
  locator: '吾妻之美我者，私我也。',
  thread: '比美受蔽 → 入朝进谏 → 纳谏强国',
  outline: [
    { id: 'node-1', role: 'thesis', label: '论点 · 1', anchor: '吾妻之美我者，私我也。', pointIds: ['pt-1'] },
    { id: 'node-2', role: 'evidence', label: '论据 · 2', anchor: '忌不自信，而复问其妾曰。', pointIds: ['pt-2'] },
    { id: 'node-3', role: 'hinge', label: '枢纽 · 3', anchor: '群臣吏民，能面刺寡人之过者，受上赏。', pointIds: ['pt-3'] },
  ],
};
const pts = [
  { id: 'pt-1', passageId: 'p-study-1', term: '私', sentence: '吾妻之美我者，私我也。', meaning: '偏爱', category: 'shici' },
  { id: 'pt-2', passageId: 'p-study-1', term: '忌不自信', sentence: '忌不自信，而复问其妾曰。', meaning: '不相信自己', category: 'syntax' },
  { id: 'pt-3', passageId: 'p-study-1', term: '面刺', sentence: '群臣吏民，能面刺寡人之过者，受上赏。', meaning: '当面指责', category: 'huoyong' },
];
const nodes = deriveSkeletonNodes(passage, pts);
const segments = buildAlignedSegments(passage.rawText, nodes, pts);

await t('顶部全篇总纲条：总论点 / 定位句 / 一行脉络三栏齐全', () => {
  const bar = deriveThesisBar(passage, pts);
  assert.equal(bar.thesis, '广开言路才能不被蒙蔽');
  assert.equal(bar.locator, '吾妻之美我者，私我也。');
  assert.equal(bar.thread, '比美受蔽 → 入朝进谏 → 纳谏强国');
});
await t('骨架节点仅从显式 outline 生成（缺失 outline 时绝不按 i%3 取模伪造）', () => {
  assert.equal(nodes.length, 3);
  assert.deepEqual(nodes.map((n) => n.roleClass), ['is-thesis', 'is-evidence', 'is-hinge']);
  assert.ok(nodes.every((n) => n.anchor && passage.rawText.includes(n.anchor)));
  assert.deepEqual(deriveSkeletonNodes({ id: 'no-outline', title: '无大纲篇目' }, pts), []);
});
await t('原文按真实文本片段精准锚定，逻辑底色与朱砂字词虚线可叠加', () => {
  assert.equal(segments.length, 3);
  const anchored = segments.filter((s) => s.pointIds.length);
  assert.equal(anchored.length, 3);
  assert.ok(anchored.every((s) => s.roleClass.startsWith('is-')));
  assert.ok(anchored.every((s) => s.isTerm === true));
  const withGaps = buildAlignedSegments('开头铺垫。吾妻之美我者，私我也。结尾收束。', nodes, [pts[0]]);
  assert.equal(withGaps.length, 3);
  assert.equal(withGaps[0].pointIds.length, 0);
  assert.equal(withGaps[1].pointIds[0], 'pt-1');
  assert.equal(withGaps[2].pointIds.length, 0);
});
await t('点正文 → 亮右侧节点；点节点 → 定位原文片段', () => {
  const fromText = linkStateFromText(segments, 1);
  const fromNode = linkStateFromNode(segments, fromText.nodeId);
  assert.equal(fromText.nodeId, 'node-2');
  assert.equal(fromNode.segmentId, 'seg-2');
  assert.equal(fromNode.nodeId, fromText.nodeId);
});
await t('自定义 outline 优先，缺失锚点不伪造内容', () => {
  const custom = deriveSkeletonNodes({ outline: [{ id: 'n1', label: '起', role: '论点', anchor: '吾妻之美我者' }] }, pts);
  assert.equal(custom.length, 1);
  assert.equal(custom[0].role, 'thesis');
  assert.equal(custom[0].anchor, '吾妻之美我者');
  const empty = deriveThesisBar({}, []);
  assert.ok(empty.thesis.includes('未标注'));
  assert.ok(empty.locator.includes('未标注'));
});

console.log('=== 3. 30 秒释义抽背（不强制拦截） ===');
await t('原句完整保留，目标考点词以暖琥珀底纹高亮，倒计时按 30 秒上限格式化', () => {
  const html = highlightTermInSentence('吾妻之美我者，私我也。', '私');
  assert.equal(html, '吾妻之美我者，<mark class="cn-term-highlight">私</mark>我也。');
  assert.ok(!html.includes('□'), '不得再用方框挖空考点词');
  assert.equal(highlightTermInSentence('无匹配', 'X'), '无匹配');
  const view = read('src/views/read/study-room.js');
  assert.ok(view.includes('请口头说出高亮词在句中的意思或译法'), '提示文案须改为高亮词');
  assert.ok(!view.includes('请口头说出空缺处'), '不得保留旧挖空提示文案');
  assert.ok(read('assets/css/chinese-study.css').includes('.cn-term-highlight'));
  assert.equal(BLIND_SECONDS, 30);
  assert.equal(formatCountdown(30), '00:30');
  assert.equal(formatCountdown(0), '00:00');
  assert.equal(formatCountdown(99), '00:30');
});
await t('跳过自检直通 1/3/7/15 天，复用统一入队与快照', async () => {
  const now = Date.now();
  await db.put('classicalPoints', {
    id: 'skip-pt-1',
    passageId: 'skip-passage-1',
    term: '私',
    sentence: '吾妻之美我者，私我也。',
    meaning: '偏爱',
    day0Done: false,
    round: 0,
    totalRounds: 4,
    startAt: now - DAY,
    nextDue: now,
    history: [],
  });
  await db.put('passages', { id: 'skip-passage-1', title: '测试篇', pointIds: ['skip-pt-1'], todayDrilled: false, createdAt: now });
  const out = await skipBlindSelfCheck('skip-pt-1', now);
  assert.equal(out.day0Done, true);
  assert.equal(out.round, 0);
  assert.equal(out.nextDue, startOfDay(now) + DAY);
  assert.equal(out.skippedBlind, true);
  assert.equal(out.isReserve, false);
  assert.equal(out[SNAPSHOT_KEY].kind, 'skip-blind');
  assert.equal(out.history.at(-1).result, 'skip');
  const p = await db.get('passages', 'skip-passage-1');
  assert.equal(p.todayDrilled, true);
});
await t('跳过直通按钮常驻且不被禁用，原有单轮盲考函数仍复用', () => {
  const view = read('src/views/read/study-room.js');
  assert.ok(view.includes("'data-testid': 'cn-blind-skip'"));
  assert.ok(view.includes("'data-testid': 'cn-blind-skip-all'"));
  assert.ok(view.includes('跳过自检，直接入 4 轮'));
  assert.ok(view.includes('passPoint(pt.id)'));
  assert.ok(view.includes('failPoint(pt.id)'));
  assert.ok(view.includes('skipBlindSelfCheck(pt.id)'));
  const core = read('src/core/chinese-study.js');
  assert.ok(core.includes("from './review-enroll.js'"));
  assert.ok(core.includes('enrollToFourRoundReview(base, now)'));
});
await t('V1 视图不含被废弃的「简要概括 / 核心考点快刷」', () => {
  const view = read('src/views/read/study-room.js');
  assert.ok(!view.includes('简要概括'));
  assert.ok(!view.includes('核心考点快刷'));
});

console.log('=== 4. 现代化停顿句 · 还原法 ===');
function fakeStorage() {
  const map = new Map();
  return {
    getItem: (k) => (map.has(k) ? map.get(k) : null),
    setItem: (k, v) => map.set(k, String(v)),
  };
}
await t('当场只摘录句子与出处，零分析负担；7 天后才提醒回看', () => {
  const now = Date.now();
  const note = createPauseNote({ text: '.infinite 的重复', source: '《文言例话》P12' }, now);
  assert.equal(note.text, '.infinite 的重复');
  assert.equal(note.source, '《文言例话》P12');
  assert.equal(note.reviewDueAt, now + 7 * DAY);
  assert.equal(note.stage, 'collected');
  assert.equal(note.anomalyCode, null);
  assert.equal(isPauseNoteDue(note, now + 6 * DAY), false);
  assert.equal(isPauseNoteDue(note, now + 7 * DAY), true);
});
await t('还原法三步闭环：替换平话 → 对比损失 → 命名 9 类反常', () => {
  const now = Date.now();
  const note = createPauseNote({ text: '句子', source: '出处' }, now);
  const restored = applyRestore(note, { plainRewrite: '普通说法', loss: '丢了节奏', anomalyCode: 'R3' }, now + 7 * DAY);
  assert.equal(restored.stage, 'restored');
  assert.equal(restored.plainRewrite, '普通说法');
  assert.equal(restored.loss, '丢了节奏');
  assert.equal(restored.anomalyCode, 'R3');
  const invalid = applyRestore(note, { anomalyCode: 'X9' }, now + 7 * DAY);
  assert.equal(invalid.stage, 'collected');
});
await t('停顿句独立持久化，个人识别盲区按反常编码汇总', () => {
  const store = fakeStorage();
  const now = Date.now();
  const a = applyRestore(createPauseNote({ text: 'A' }, now), { plainRewrite: 'a', loss: 'x', anomalyCode: 'R1' }, now);
  const b = applyRestore(createPauseNote({ text: 'B' }, now), { plainRewrite: 'b', loss: 'y', anomalyCode: 'R1' }, now);
  const c = applyRestore(createPauseNote({ text: 'C' }, now), { plainRewrite: 'c', loss: 'z', anomalyCode: 'R5' }, now);
  savePauseNotes([a, b, c], store);
  const loaded = loadPauseNotes(store);
  assert.equal(loaded.length, 3);
  const spots = summarizeBlindSpots(loaded);
  assert.equal(spots[0].code, 'R1');
  assert.equal(spots[0].count, 2);
  assert.equal(spots[1].code, 'R5');
});

console.log('=== 5. 现代文盲读找句：整卡遮罩与逐条联动 ===');
await t('盲读模式整卡遮盖、逐条独立揭晓、重新遮盖与顶部联动总控齐全', () => {
  const view = read('src/views/read/study-room.js');
  for (const s of [
    'blindRevealedAnnIds',
    'cn-mod-blind-card',
    "'data-blind': 'true'",
    '盲读中 · 请先在左侧原文中找出，点击核对本条',
    'cn-mod-remask',
    'cn-mod-blind-control',
    '已揭晓 ${blindRevealedAnnIds.size}/${annTotal}',
    'cn-mod-blind-reveal-all',
    'cn-mod-blind-mask-all',
    'modernBlindMode ? blindRevealedAnnIds.has(tok.ann.id) : activeAnnId === tok.ann.id',
    "modernBlindMode && !isAct ? ' is-hidden-mark' : ''",
  ]) {
    assert.ok(view.includes(s), `study-room.js 缺少盲读找句关键实现：${s}`);
  }
  assert.ok(!view.includes('盲读遮罩 · 点击揭晓本条原句位置'), '不得再只遮原句行、暴露批注内容');
  assert.ok(!view.includes("modernBlindMode ? ' is-hidden-mark' : ''"), '不得再一律隐藏左侧高亮');

  const css = read('assets/css/chinese-study.css');
  for (const s of ['.cn-mod-blind-card', '.cn-mod-blind-hint', '.cn-mod-blind-control', '.cn-term-highlight']) {
    assert.ok(css.includes(s), `chinese-study.css 缺少样式：${s}`);
  }
});

console.log('=== 6. 接线、窄屏与红线 ===');
await t('路由可达：#/read/study 位于通用 /read/:tab 之前，入口按钮已挂', () => {
  const main = read('src/main.js');
  const studyIdx = main.indexOf("pattern: /^\\/read\\/study\\/?$/");
  const genericIdx = main.indexOf("pattern: /^\\/read(?:\\/(?<tab>[a-z]+))?\\/?$/");
  assert.ok(studyIdx > -1 && genericIdx > -1 && studyIdx < genericIdx);
  const list = read('src/views/read/index.js');
  assert.ok(list.includes("'data-testid': 'cl-goto-study-room'"));
  assert.ok(list.includes("href: '#/read/study'"));
});
await t('390px 窄屏：左文右骨纵向折叠且零横向溢出', () => {
  const css = read('assets/css/chinese-study.css');
  assert.ok(css.includes('@media (max-width: 390px)'));
  assert.ok(css.includes('.cn-reading-grid { grid-template-columns: 1fr; }'));
  assert.ok(css.includes('min-width: 0'));
  assert.ok(read('index.html').includes('assets/css/chinese-study.css?v=35'));
});
await t('红线：不写理科题库 / 相似度 / merge，也不写历史别名字段', () => {
  const core = read('src/core/chinese-study.js');
  const view = read('src/views/read/study-room.js');
  for (const forbidden of ['full_md_books.json', "from './similarity.js'", "from './merge.js'", 'nextReviewAt', 'reviewRound', 'maxRounds']) {
    assert.ok(!core.includes(forbidden), `core 含禁用项 ${forbidden}`);
    assert.ok(!view.includes(forbidden), `view 含禁用项 ${forbidden}`);
  }
  assert.ok(core.includes("from './classical.js'"));
});

console.log(`=== 结果: ${pass} 通过, ${fail} 失败 ===`);
if (fail) process.exitCode = 1;
