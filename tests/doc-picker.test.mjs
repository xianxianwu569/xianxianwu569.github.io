/**
 * 「从已有文档选取」统一三步选取核心纯函数 —— 单元测试
 * 验证：
 * ① 学科书目过滤（物理只出物理书、数学只出数学书、文言文/现代文只出语文书，无跨科混排）；
 * ② 起止页码区间筛选（单页、多页区间、越界处理）；
 * ③ 物理、数学、文言文在指定页码区间内均可正确列出具体可选题目，并载入对应书名/页码/题号元数据。
 *
 * 【红线】全部只读解析 full_md_books.json，绝不写入、绝不触碰 614 张原图、绝不破坏 merge.js。
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import * as dp from '../src/core/doc-picker.js';
import { queryMdBookSlice } from '../src/core/md-books.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const BOOKS = JSON.parse(fs.readFileSync(path.join(ROOT, 'assets/bank/full_md_books.json'), 'utf8'));
const phy = BOOKS.find((b) => b.subject === 'physics');
const math = BOOKS.find((b) => b.subject === 'math');
const cn = BOOKS.find((b) => b.subject === 'chinese');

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

console.log('\n[1] 学科书目过滤（杜绝跨科混排）');
t('三本书均能准确归类到标准键', () => {
  assert.equal(dp.classifyBookSubject(phy), 'physics');
  assert.equal(dp.classifyBookSubject(math), 'math');
  assert.equal(dp.classifyBookSubject(cn), 'chinese');
});
t('缺省 subject 字段时按书名关键词精准归类', () => {
  assert.equal(dp.classifyBookSubject({ bookName: '高中物理经典名题精解精析' }), 'physics');
  assert.equal(dp.classifyBookSubject({ bookName: '数心引力一轮第二册·导数' }), 'math');
  assert.equal(dp.classifyBookSubject({ bookName: '2026陈焕文高考语文135' }), 'chinese');
  assert.equal(dp.classifyBookSubject({ bookName: '陈焕文语文·文言文专项' }), 'chinese');
  assert.equal(dp.classifyBookSubject({ bookName: '现代文阅读精选' }), 'chinese');
});
t('物理切页只出物理书', () => {
  const ids = dp.getBooksForSubjectTab(BOOKS, 'physics').map((b) => b.id);
  assert.deepEqual(ids, ['mdbook-full-phy-jingdian']);
});
t('数学切页只出数学书', () => {
  const ids = dp.getBooksForSubjectTab(BOOKS, 'math').map((b) => b.id);
  assert.deepEqual(ids, ['mdbook-full-math-daoshu']);
});
t('文言文 / 现代文切页只出语文书', () => {
  for (const tab of ['classical', 'modern']) {
    const ids = dp.getBooksForSubjectTab(BOOKS, tab).map((b) => b.id);
    assert.deepEqual(ids, ['mdbook-cn-135-full']);
  }
});
t('无跨科混排：各学科书目互不重叠', () => {
  const phyIds = new Set(dp.getBooksForSubjectTab(BOOKS, 'physics').map((b) => b.id));
  const mathIds = new Set(dp.getBooksForSubjectTab(BOOKS, 'math').map((b) => b.id));
  const cnIds = new Set(dp.getBooksForSubjectTab(BOOKS, 'classical').map((b) => b.id));
  for (const id of phyIds) assert.equal(mathIds.has(id) || cnIds.has(id), false, `物理书 ${id} 不应混入其他学科`);
  for (const id of mathIds) assert.equal(cnIds.has(id), false, `数学书 ${id} 不应混入语文`);
});

console.log('\n[2] 起止页码区间筛选（单页 / 多页 / 越界）');
t('只填起始页按单页处理（结束页 = 起始页）', () => {
  const r = dp.resolvePageRange(phy, '156', '');
  assert.equal(r.ok, true);
  assert.deepEqual([r.start, r.end], [156, 156]);
  assert.equal(r.clamped, false);
});
t('只填结束页同样按单页处理', () => {
  const r = dp.resolvePageRange(phy, '', '156');
  assert.equal(r.ok, true);
  assert.deepEqual([r.start, r.end], [156, 156]);
});
t('多页区间 156-158', () => {
  const r = dp.resolvePageRange(phy, '156', '158');
  assert.deepEqual([r.start, r.end], [156, 158]);
});
t('起止倒置自动归一为升序', () => {
  const r = dp.resolvePageRange(phy, '158', '156');
  assert.deepEqual([r.start, r.end], [156, 158]);
});
t('单页越界收拢到有效范围并打上 clamped 标记', () => {
  const r = dp.resolvePageRange(phy, '999', '');
  assert.equal(r.clamped, true);
  assert.deepEqual([r.start, r.end], [570, 570]);
});
t('全越界区间收拢到全书范围', () => {
  const r = dp.resolvePageRange(math, '1', '999');
  assert.equal(r.clamped, true);
  assert.deepEqual([r.start, r.end], [4, 144]);
});
t('起止都留空时返回 empty 且不崩溃', () => {
  const r = dp.resolvePageRange(phy, '', '');
  assert.equal(r.ok, false);
  assert.equal(r.reason, 'empty');
});

console.log('\n[3] 物理 / 数学 / 文言文按页码区间列出具体题目并载入元数据');
t('物理第136页列出题100，书名/页码/题号元数据正确且带原图与原答', () => {
  const list = dp.listQuestionsInRange(phy, 136, 136);
  assert.equal(list.length, 1);
  const e = list[0];
  assert.equal(e.page, 136);
  assert.equal(e.qNum, '100');
  assert.ok(e.source.includes('高中物理经典名题精解精析'), 'source 应含书名');
  assert.ok(e.source.includes('第136页'), 'source 应含页码');
  assert.ok(e.source.includes('第100题'), 'source 应含题号');
  assert.equal(e.hasImage, true);
  assert.equal(e.hasAnswer, true);
  assert.equal(e.item.bookName.includes('高中物理经典名题精解精析'), true);
  assert.equal(e.item.printedPage, 136);
});
t('物理多页区间 136-138 列出 3 道题且页码递增', () => {
  const list = dp.listQuestionsInRange(phy, 136, 138);
  assert.deepEqual(list.map((e) => e.qNum), ['100', '101', '102']);
  assert.deepEqual(list.map((e) => e.page), [136, 137, 138]);
});
t('数学第4页列出题2、题3，页码=4 不再串页（修正按题号全局碰撞）', () => {
  const list = dp.listQuestionsInRange(math, 4, 4);
  assert.deepEqual(list.map((e) => e.qNum), ['2', '3']);
  for (const e of list) {
    assert.equal(e.page, 4, `题${e.qNum} 页码应为 4`);
    assert.ok(e.source.includes('数心引力'), 'source 应含书名');
    assert.ok(e.source.includes('第4页'), 'source 应含页码');
  }
  assert.ok(list[0].source.includes('第2题'));
  assert.ok(list[1].source.includes('第3题'));
});
t('数学第130页题2带原图标记且绑定 5 张原图', () => {
  const list = dp.listQuestionsInRange(math, 130, 130);
  const q2 = list.find((e) => e.qNum === '2');
  assert.ok(q2, '第130页应能列出第2题');
  assert.equal(q2.hasImage, true);
  assert.equal(q2.item.images.length, 5);
});
t('文言文（语文书）第4页列出第2~5题并可逐题载入正文', () => {
  const list = dp.listQuestionsInRange(cn, 4, 4);
  assert.deepEqual(list.map((e) => e.qNum), ['2', '3', '4', '5']);
  for (const e of list) {
    assert.ok(e.source.includes('2026陈焕文高考语文135'), 'source 应含书名');
    assert.ok(e.source.includes('第4页'), 'source 应含页码');
    assert.ok(e.source.includes(`第${e.qNum}题`), 'source 应含题号');
  }
  const res = queryMdBookSlice(cn, { pageExpr: '4', questionNum: '2' });
  assert.equal(res.ok, true);
  assert.ok(res.text.includes('下列关于材料内容与论述的理解和分析'));
});
t('语文书页区间内同时给出「选段」入口与可选题目', () => {
  const entries = dp.listEntriesInRange(cn, 2, 3);
  const passages = entries.filter((e) => e.kind === 'passage');
  const questions = entries.filter((e) => e.kind === 'question');
  assert.ok(passages.length >= 1, '应至少有一个选段入口');
  assert.ok(questions.length >= 1, '应至少有一道可选题目');
  assert.deepEqual(questions.map((e) => e.qNum), ['1']);
});
t('题干预览不超过 25 字且已清洗行首题号', () => {
  const e = dp.listQuestionsInRange(phy, 136, 136)[0];
  assert.ok(e.stemPreview.length <= 25);
  assert.equal(e.stemPreview.startsWith('100'), false);
});

console.log(`\n通过 ${pass} 项断言`);
if (pass < 20) {
  console.error(`断言数低于预期：${pass}`);
  process.exitCode = 1;
}
