/**
 * 「从已有文档选取」统一三步选取核心纯函数 —— 单元测试
 * 验证：
 * ① 学科书目过滤（物理只出物理书、数学只出数学书、文言文/现代文只出语文书，无跨科混排）；
 * ② 起止页码区间筛选（单页、多页区间、越界处理）；
 * ③ 物理、数学、文言文在指定页码区间内均可正确列出具体可选题目，并载入对应书名/页码/题号元数据；
 * ④ 四科选定书目后「默认首段有效页码区间」立即可列出题目 / 选段（无需手填页码）；
 * ⑤ UI 回归：起止页码同行不溢出（CSS 权重）、选书后自动套用默认区间（组件接线）。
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

console.log('\n[4] 四科选书后「默认首段有效区间」立即列出题目 / 选段（无需手填页码）');
t('物理默认区间从第 1 页起、至少列出 8 条题目且首条带页码/题号', () => {
  const d = dp.resolveDefaultPageRange(phy);
  assert.equal(d.start, 1);
  assert.ok(d.end > d.start, `默认区间应跨多页，实得 ${d.start}-${d.end}`);
  assert.equal(d.count >= 8, true, `默认条目数 ${d.count} 应 >= 8`);
  const list = dp.listEntriesInRange(phy, d.start, d.end);
  assert.equal(list.length, d.count, '默认区间条目数应与 count 一致');
  assert.equal(list.every((e) => e.kind === 'question'), true, '物理默认列表应全为题目');
  assert.ok(list[0].source.includes('第1页'), 'source 应含页码');
  assert.ok(list[0].source.includes('第1题'), 'source 应含题号');
});
t('数学默认区间跳过无题目的空页，起点为第 4 页', () => {
  const d = dp.resolveDefaultPageRange(math);
  assert.equal(d.start, 4, '数学书印页码从 4 起，默认起点不应是 1');
  assert.deepEqual([d.start, d.end], [4, 8]);
  assert.equal(d.count, 8);
  for (const e of dp.listEntriesInRange(math, d.start, d.end)) {
    assert.ok(e.page >= 4 && e.page <= 8, `页码 ${e.page} 应落在默认区间内`);
    assert.ok(new RegExp(`第${e.qNum}题`).test(e.source), `source 应含「第${e.qNum}题」`);
    assert.ok(e.source.includes(`第${e.page}页`), `source 应含「第${e.page}页」`);
  }
});
t('文言文默认区间同时列出「选段」与具体题号', () => {
  const d = dp.resolveDefaultPageRange(cn);
  assert.equal(d.start, 1);
  assert.ok(d.end >= 5, `默认区间应至少覆盖 5 页，实得 1-${d.end}`);
  const list = dp.listEntriesInRange(cn, d.start, d.end);
  assert.ok(list.some((e) => e.kind === 'passage'), '应有「选段」入口');
  const qs = list.filter((e) => e.kind === 'question');
  assert.ok(qs.length >= 4, `默认区间应至少列出 4 道题，实得 ${qs.length}`);
  assert.ok(
    qs.some((e) => e.source.includes('第4页') && e.source.includes(`第${e.qNum}题`)),
    '应有形如「…第4页 · 第2题」的元数据'
  );
});
t('现代文与文言文共用语文书，默认区间一致且同样有题可点', () => {
  const [b1] = dp.getBooksForSubjectTab(BOOKS, 'classical');
  const [b2] = dp.getBooksForSubjectTab(BOOKS, 'modern');
  assert.equal(b1.id, b2.id, '文言文 / 现代文应指向同一本语文书');
  const d1 = dp.resolveDefaultPageRange(b1);
  const d2 = dp.resolveDefaultPageRange(b2);
  assert.deepEqual(d2, d1, '两科默认区间应一致');
  const list2 = dp.listEntriesInRange(b2, d2.start, d2.end);
  assert.equal(list2.length, d1.count);
  assert.ok(list2.filter((e) => e.kind === 'question').length >= 4);
});
t('四科默认区间均不越界、start <= end 且必有条目', () => {
  for (const tab of ['physics', 'math', 'classical', 'modern']) {
    const books = dp.getBooksForSubjectTab(BOOKS, tab);
    assert.ok(books.length >= 1, `${tab} 应有可用书目`);
    for (const book of books) {
      const { min, max } = dp.getBookPageBounds(book);
      const d = dp.resolveDefaultPageRange(book);
      assert.ok(d.start >= min && d.end <= max, `${tab} 默认区间越界：${d.start}-${d.end} 超出 ${min}-${max}`);
      assert.ok(d.start <= d.end, `${tab} start 应 <= end`);
      assert.ok(d.count > 0, `${tab} 默认区间应至少有 1 条可选项`);
    }
  }
});
t('全书无任何条目时返回 empty 标记且不崩溃', () => {
  const empty = { id: 'x', bookName: '空书', subject: 'physics', pages: [], questionMeta: {} };
  const d = dp.resolveDefaultPageRange(empty);
  assert.equal(d.empty, true);
  assert.equal(d.count, 0);
  assert.equal(Number.isFinite(d.start) && Number.isFinite(d.end), true);
  assert.ok(d.start <= d.end);
});

console.log('\n[5] UI 回归：页码同行不溢出 + 选书后自动套用默认区间');
t('layout.css 用高权重选择器锁定单框页码宽度（压过 .qc-workbench-modal .input 的 width:100%）', () => {
  const css = fs.readFileSync(path.join(ROOT, 'assets/css/layout.css'), 'utf8');
  const sel = '.qc-workbench-modal .qc-doc-range-row .qc-page-input';
  assert.ok(css.includes(sel), '应存在高权重选择器');
  const block = css.slice(css.indexOf(sel));
  const body = block.slice(0, block.indexOf('}'));
  assert.ok(/width:\s*96px/.test(body), '单框页码应锁定紧凑宽度 width: 96px');
  assert.ok(/max-width:\s*104px/.test(body), '应锁定 max-width: 104px');
  assert.ok(/min-width:\s*0/.test(body), '应设 min-width: 0');
  assert.ok(/flex:\s*0 0 96px/.test(body), '应设 flex: 0 0 96px');
  assert.ok(/text-align:\s*center/.test(body), '应居中显示');
  assert.ok(css.includes('@media (max-width: 380px)'), '应覆盖 360px 级窄屏');
  assert.ok(css.includes('.qc-doc-qno-select'), '题号下拉应有紧凑样式');
});
t('教材页码 + 题号同行行容器可折行且不溢出卡片（flex-wrap / box-sizing / width:100%）', () => {
  const css = fs.readFileSync(path.join(ROOT, 'assets/css/layout.css'), 'utf8');
  const idx = css.indexOf('.qc-doc-inline-row,');
  assert.ok(idx >= 0, '应存在 .qc-doc-inline-row 行容器规则');
  const body = css.slice(css.indexOf('{', idx) + 1, css.indexOf('}', idx));
  assert.ok(/flex-wrap:\s*wrap/.test(body), '行容器应允许自动折行');
  assert.ok(/box-sizing:\s*border-box/.test(body), '行容器应使用 border-box');
  assert.ok(/width:\s*100%/.test(body), '行容器应锁定 100% 宽度');
});
t('题号标签不竖排挤扁、题号下拉 min-width:88px 且不溢出', () => {
  const css = fs.readFileSync(path.join(ROOT, 'assets/css/layout.css'), 'utf8');
  const labelIdx = css.indexOf('.qc-doc-qno-field > .field-label');
  assert.ok(labelIdx >= 0, '应为题号标签设置防竖排规则');
  const labelBody = css.slice(css.indexOf('{', labelIdx) + 1, css.indexOf('}', labelIdx));
  assert.ok(/white-space:\s*nowrap/.test(labelBody), '题号标签应禁止折行');
  assert.ok(/flex-shrink:\s*0/.test(labelBody), '题号标签应禁止压缩');
  const selIdx = css.indexOf('.qc-doc-qno-select {');
  assert.ok(selIdx >= 0, '应存在题号下拉规则');
  const selBody = css.slice(css.indexOf('{', selIdx) + 1, css.indexOf('}', selIdx));
  assert.ok(/min-width:\s*88px/.test(selBody), '题号下拉最小宽度 88px');
  assert.ok(/max-width:\s*100%/.test(selBody), '题号下拉最大宽度不超过容器');
});
t('教材书目下拉长书名省略不撑爆同行；行内字段覆盖 width:100% 防挤扁', () => {
  const css = fs.readFileSync(path.join(ROOT, 'assets/css/layout.css'), 'utf8');
  const bookIdx = css.indexOf('.qc-doc-book-field .select');
  assert.ok(bookIdx >= 0, '应为教材/书目下拉设置宽度约束');
  const bookBody = css.slice(css.indexOf('{', bookIdx) + 1, css.indexOf('}', bookIdx));
  assert.ok(/min-width:\s*0/.test(bookBody), '书目下拉 min-width: 0');
  assert.ok(/max-width:\s*100%/.test(bookBody), '书目下拉 max-width: 100%');
  assert.ok(/overflow:\s*hidden/.test(bookBody) && /text-overflow:\s*ellipsis/.test(bookBody), '长书名应溢出省略');
  const qIdx = css.indexOf('.qc-workbench-modal .qc-doc-inline-row .qc-doc-qno-field');
  assert.ok(qIdx >= 0, '应覆盖行内题号字段的 width:100%');
  const qBody = css.slice(css.indexOf('{', qIdx) + 1, css.indexOf('}', qIdx));
  assert.ok(/width:\s*auto/.test(qBody) && /flex:\s*1 1 160px/.test(qBody), '题号列应弹性分配而非占满整行');
  const pIdx = css.indexOf('.qc-workbench-modal .qc-doc-inline-row .qc-doc-page-field');
  assert.ok(pIdx >= 0 && /width:\s*auto/.test(css.slice(css.indexOf('{', pIdx) + 1, css.indexOf('}', pIdx))), '页码列应恢复自适应内容宽度');
});
t('quick-capture-modal.js 选书后自动填入并渲染默认页码区间', () => {
  const src = fs.readFileSync(path.join(ROOT, 'src/components/quick-capture-modal.js'), 'utf8');
  assert.ok(src.includes('resolveDefaultPageRange'), '应引入 resolveDefaultPageRange');
  assert.ok(src.includes('applyDefaultRange'), '应有 applyDefaultRange 自动填充逻辑');
  assert.ok(/const def = applyDefaultRange\(\)/.test(src), 'renderList 内应实际调用默认区间');
});

console.log(`\n通过 ${pass} 项断言`);
if (pass < 28) {
  console.error(`断言数低于预期：${pass}`);
  process.exitCode = 1;
}
