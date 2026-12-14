/**
 * V2.0.5 语文录入台瘦身与正文净化 —— 单元测试
 * 验证：
 * ① 单框页码解析（`12` 单页、`3-5` / `3—5` / `3~5` / `3至5` 区间、倒置归一、越界收拢）；
 * ② 篇首残题（P76 上半截 7/8/9 题）剔除 + 篇尾自带习题剥离 + Markdown 噪音清洗；
 * ③ `validateChineseBodyText` 正文校验：全习题页阻止载入；
 * ④ 真实标题提取（《左镰（节选）》/节选出处名），严禁把书名或「基础题组」当标题；
 * ⑤ 多材料段落编号：材料二从「第 1 段」重新起算；
 * ⑥ 现代文细读卡移除「★ 高价值妙句 / 命题偏好」徽章，只留纯中文反常标签 + AI/自划。
 *
 * 【红线】全部只读解析 full_md_books.json，绝不写入、绝不触碰 614 张原图、绝不破坏 merge.js。
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import * as dp from '../src/core/doc-picker.js';
import { computeClassicalParagraphNumbers, deriveClassicalParagraphTitle } from '../src/core/chinese-study.js';
import { splitClassicalMaterials } from '../src/core/classical.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const BOOKS = JSON.parse(fs.readFileSync(path.join(ROOT, 'assets/bank/full_md_books.json'), 'utf8'));
const phy = BOOKS.find((b) => b.subject === 'physics');
const cn = BOOKS.find((b) => b.subject === 'chinese');
const read = (rel) => fs.readFileSync(path.join(ROOT, rel), 'utf8');

let pass = 0;
function t(name, fn) {
  try {
    fn();
    pass++;
    console.log(`  ✓ ${name}`);
  } catch (e) {
    console.error(`  ✗ ${name}\n    ${e.message}`);
    process.exitCode = 1;
  }
}

console.log('\n[1] 单框页码解析（「页码」一个输入框，如 12 或 3-5）');
t('单页数字：12 → [12, 12]；带空白也识别', () => {
  assert.deepEqual(dp.parsePageExprInput('12'), { start: 12, end: 12 });
  assert.deepEqual(dp.parsePageExprInput('  76  '), { start: 76, end: 76 });
});
t('区间分隔符全兼容：- / — / – / ~ / ～ / 至', () => {
  for (const s of ['3-5', '3—5', '3–5', '3~5', '3～5', '3至5', '3 - 5']) {
    assert.deepEqual(dp.parsePageExprInput(s), { start: 3, end: 5 }, `解析失败：${s}`);
  }
});
t('倒置区间归一（5-3 → 3-5），空串与非法输入返回 null', () => {
  assert.deepEqual(dp.parsePageExprInput('5-3'), { start: 3, end: 5 });
  assert.equal(dp.parsePageExprInput(''), null);
  assert.equal(dp.parsePageExprInput('   '), null);
  assert.equal(dp.parsePageExprInput('abc'), null);
});
t('resolvePageRangeFromExpr：区间 / 单页 / 越界收拢均正确', () => {
  const r1 = dp.resolvePageRangeFromExpr(cn, '76-78');
  assert.deepEqual([r1.ok, r1.start, r1.end, r1.clamped], [true, 76, 78, false]);
  const r2 = dp.resolvePageRangeFromExpr(cn, '12');
  assert.deepEqual([r2.start, r2.end], [12, 12]);
  const r3 = dp.resolvePageRangeFromExpr(phy, '9999');
  assert.equal(r3.ok, true);
  assert.equal(r3.end, 570, '越界应收拢到全书最后一页');
  assert.equal(r3.clamped, true);
  const r4 = dp.resolvePageRangeFromExpr(cn, '');
  assert.equal(r4.ok, false);
  assert.equal(r4.reason, 'empty');
});
t('录入台已改为单框页码 + 题号下拉（不再平铺长列表、不再有起止页双框）', () => {
  const src = read('src/components/quick-capture-modal.js');
  assert.ok(src.includes("placeholder: '如 12 或 3-5'"), '页码框 placeholder 应为「如 12 或 3-5」');
  assert.ok(src.includes('qc-doc-page-input'), '应有单框页码输入框');
  assert.equal(src.includes('qc-doc-page-start'), false, '不应再保留起始页输入框');
  assert.equal(src.includes('qc-doc-page-end'), false, '不应再保留结束页输入框');
  assert.ok(src.includes('qc-doc-qno-select'), '应有紧凑的题号下拉框');
  assert.ok(src.includes('resolvePageRangeFromExpr'), '应使用单框页码解析');
  assert.equal(src.includes('renderEntryRow'), false, '应移除平铺展开的长列表渲染');
});

console.log('\n[2] 篇首残题剔除 + 篇尾习题剥离 + Markdown 清洗');
t('P76–78 只列《左镰（节选）》选段与本题组 6/7 题，绝不再出现在上篇 7/8/9 题', () => {
  const entries = dp.listEntriesInRange(cn, 76, 78);
  const passages = entries.filter((e) => e.kind === 'passage');
  assert.equal(passages.length, 1, '76–78 应只识别出一个真实篇目');
  assert.ok(/左镰/.test(passages[0].title));
  const qs = entries.filter((e) => e.kind === 'question');
  assert.deepEqual(qs.map((e) => `${e.page}:${e.qNum}`), ['78:6', '78:7']);
  assert.equal(entries.some((e) => e.page === 76 && ['7', '8', '9'].includes(e.qNum)), false, 'P76 篇首残题必须剔除');
});
t('载入正文彻底剥离篇尾自带习题与 ### / 6\\~9 等 Markdown 噪音', () => {
  const p = dp.listEntriesInRange(cn, 76, 78).find((e) => e.kind === 'passage');
  const pay = dp.extractChineseEntryPayload(cn, p);
  assert.equal(pay.ok, true);
  assert.ok(pay.text.includes('田奎'), '应载入《左镰》真正文');
  assert.equal(/###|6\\~9|下列对小说|A\.\s*鲁迅/.test(pay.text), false, '正文不得残留 ### / 6\\~9 / 习题选项');
});
t('单题载入只带该题与所属篇目，不串上篇', () => {
  const q = dp.listEntriesInRange(cn, 78, 78).find((e) => e.kind === 'question' && e.qNum === '6');
  assert.ok(q, 'P78 应能列出第 6 题');
  const pay = dp.extractChineseEntryPayload(cn, q);
  assert.equal(pay.ok, true);
  assert.equal(/鲁迅|墨子/.test(pay.pureProse), false, '单题载入不得串入上一篇文章');
  assert.ok(pay.questionText.includes('田千亩') || pay.questionText.includes('不正确的一项'));
});

console.log('\n[3] 正文校验：所选页码全是习题 / 答案时阻止载入');
t('validateChineseBodyText：真文章通过、纯习题文本不通过', () => {
  const essay = '那个手持左镰蹲在树林子割草的少年名叫田奎，是田千亩唯一的儿子。田奎比我大五岁，是我二哥的同班同学。'
    + '我二哥考上中学，到距家十八里的马店上学去了。田奎的学习本来比我二哥好，但他不上学了，每天割草。';
  const okRes = dp.validateChineseBodyText(essay);
  assert.equal(okRes.ok, true);
  assert.ok(okRes.bodyChars > 60);
  const exOnly = [
    '1. 下列对小说相关内容的理解，不正确的一项是（ ）（3分）',
    'A. 田千亩在第三节中虽并未正式出场。',
    'B. “我”和田奎都要割草兑换“工分”。',
    'C. “我”不愿跟姐姐去割草。',
    'D. 第六节详写“我”梦中的打铁情景。',
    '2. 下列对小说艺术技巧的理解与分析，不恰当的一项是（ ）（3分）',
    '3. 请结合文本简要分析作者是如何塑造人物形象的。（6分）',
  ].join('\n');
  const badRes = dp.validateChineseBodyText(exOnly);
  assert.equal(badRes.ok, false, '纯习题文本必须判定为无正文');
  assert.ok(badRes.exerciseChars > badRes.bodyChars);
});
t('只选纯习题页（P4）时 bodyValid=false，pickPassage / 提取全文均被拦截', () => {
  const onlyQ = dp.extractChineseRangeCleanText(cn, 4, 4);
  assert.equal(onlyQ.ok, true);
  assert.equal(onlyQ.bodyValid, false, 'P4 全是习题，应标记为无正文');
  const good = dp.extractChineseRangeCleanText(cn, 76, 78);
  assert.equal(good.bodyValid, true);
  const src = read('src/components/quick-capture-modal.js');
  assert.ok(src.includes('所选页码未检测到正文，请调整页码'), '应弹出「所选页码未检测到正文，请调整页码」提示');
  assert.ok(src.includes('guardChineseBody'), '载入前须经正文校验门禁');
});

console.log('\n[4] 真实标题提取（严禁书名 /「基础」当标题）');
t('《左镰（节选）》按真实标题提取', () => {
  const p = dp.listEntriesInRange(cn, 76, 78).find((e) => e.kind === 'passage');
  assert.equal(p.title, '左镰（节选）');
});
t('无标题时取节选出处名（《新唐书·李白传》/《战国策·楚策四》/《颜氏家训·勉学》）', () => {
  const titles = dp.segmentChineseBookPassages(cn)
    .filter((u) => u.prosePages.some((n) => n >= 152 && n <= 158))
    .map((u) => u.title);
  assert.ok(titles.includes('《新唐书·李白传》'), `应提取《新唐书·李白传》，实得 ${titles.join(' | ')}`);
  assert.ok(titles.includes('《战国策·楚策四》'), '应提取《战国策·楚策四》');
  assert.ok(titles.includes('《颜氏家训·勉学》'), '应提取《颜氏家训·勉学》');
  for (const ti of titles) {
    assert.equal(/^\d+$|^基础|题组|2026陈焕文高考语文135/.test(ti), false, `标题不得是书名/题组/页码：${ti}`);
  }
});
t('extractChinesePassageTitle：书名与「基础题组」一律不当标题', () => {
  const bookName = cn.bookName;
  const fallback = dp.extractChinesePassageTitle({
    proseLines: [{ isHeading: true, clean: '基础题组' }, { isHeading: true, clean: bookName }],
    pureLines: ['基础题组', bookName, '客说春申君曰：“汤以亳，武王以镐，皆不过百里，以有天下。'],
    startPage: 158,
    bookName,
  });
  assert.equal(fallback.startsWith(bookName), false, '严禁把书名当标题');
  assert.notEqual(fallback, '基础题组');
  assert.ok(fallback.length > 0);
});

console.log('\n[5] 多材料拆分：材料二段落编号从「第 1 段」重新起算');
t('splitClassicalMaterials 正确拆分材料一/材料二，不合并段落', () => {
  const raw = [
    '材料一：',
    '曹玮之守秦州也，州之西，立文盈关。',
    '关之所在，最为要害。',
    '材料二：',
    '夫将材有九：道之以德，齐之以礼。',
    '贵而不骄，胜而不恃。',
  ].join('\n');
  const mats = splitClassicalMaterials(raw);
  assert.equal(mats.length, 2);
  assert.equal(mats[0].label, '材料一');
  assert.equal(mats[1].label, '材料二');
  assert.ok(mats[0].text.includes('曹玮'));
  assert.equal(mats[0].text.includes('将材有九'), false, '材料一绝不可混入材料二正文');
  assert.ok(mats[1].text.startsWith('夫将材有九'));
});
t('computeClassicalParagraphNumbers：材料二首段编号为 1，而非接着材料一的第 5 段', () => {
  const blocks = [
    { kind: 'banner', subKind: 'material', text: '材料一' },
    { kind: 'prose', text: 'a1', layerIndex: 0 },
    { kind: 'prose', text: 'a2', layerIndex: 1 },
    { kind: 'prose', text: 'a3', layerIndex: 2 },
    { kind: 'prose', text: 'a4', layerIndex: 3 },
    { kind: 'banner', subKind: 'material', text: '材料二' },
    { kind: 'prose', text: 'b1', layerIndex: 4 },
    { kind: 'prose', text: 'b2', layerIndex: 5 },
  ];
  const map = computeClassicalParagraphNumbers(blocks);
  assert.deepEqual([map.get(0), map.get(1), map.get(3)], [1, 2, 4]);
  assert.equal(map.get(4), 1, '材料二首段必须重新从第 1 段起算');
  assert.equal(map.get(5), 2);
  assert.equal(deriveClassicalParagraphTitle('b1', 4, 6, {}, map.get(4)), '第1段');
  assert.equal(deriveClassicalParagraphTitle('b1', 4, 6, { layerTitles: [] }, 1), '第1段');
});

console.log('\n[6] 现代文细读卡顶栏瘦身（移除「★ 高价值妙句 / 命题偏好」徽章）');
t('study-room 细读卡只留纯中文反常标签 + AI/自划 来源小标', () => {
  const sr = read('src/views/read/study-room.js');
  assert.equal(sr.includes('cn-mod-high-value'), false, '不得再渲染高价值妙句徽章');
  assert.equal(sr.includes('★ 高价值妙句 / 命题偏好'), false, '不得再出现命题偏好徽章文案');
  assert.ok(sr.includes('cn-mod-src-tag'), '应保留 AI / 自划 来源小标');
  assert.ok(sr.includes('cn-mod-pill'), '应保留 4~5 字反常标签胶囊');
  assert.ok(sr.includes('computeClassicalParagraphNumbers'), '精读室段号须按材料独立编号');
});

console.log(`\n通过 ${pass} 项断言`);
if (pass < 16) {
  console.error(`断言数低于预期：${pass}`);
  process.exitCode = 1;
}
