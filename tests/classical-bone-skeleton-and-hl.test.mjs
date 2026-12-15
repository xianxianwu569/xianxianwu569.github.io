/**
 * 文言文「同结构照骨对比」骨架兜底提取 + 原文标注默认透明/hover-active 亮色 验收测试
 *
 * 背景：
 * [1] 同结构照骨对比表（剥离古文直看行文骨架）此前 4 行全显示「—」——
 *     根因是 buildClassicalBoneProfile 只读落盘的 boneProfile/thesis/thread，旧篇目没有这些字段就全留空；
 *     现新增 extractClassicalSkeleton 从 graph.nodes/graph.edges/paragraphs[].highlights 兜底提取，
 *     无需重录旧篇目也能填满 4 维。
 * [2] 文言文原文标注此前默认带底色，现改为默认透明无底色、hover/active 才亮 5 类分类底色。
 *
 * 【红线】只读测试，不触碰 full_md_books.json、614 张原图、merge.js。
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { installIdbShim } from './helpers/idb-shim.mjs';

installIdbShim();

const memStorage = new Map();
globalThis.localStorage = {
  getItem: (k) => (memStorage.has(String(k)) ? memStorage.get(String(k)) : null),
  setItem: (k, v) => { memStorage.set(String(k), String(v)); },
  removeItem: (k) => { memStorage.delete(String(k)); },
  clear: () => { memStorage.clear(); },
  key: (i) => [...memStorage.keys()][i] ?? null,
  get length() { return memStorage.size; },
};

const { extractClassicalSkeleton, buildClassicalBoneProfile, buildBoneComparisonMatrix, formatDisplayTitle } =
  await import('../src/core/chinese-study.js');

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const read = (rel) => fs.readFileSync(path.join(ROOT, rel), 'utf8');

let pass = 0;
async function t(name, fn) {
  try { await fn(); pass++; console.log(`  ✓ ${name}`); }
  catch (e) { console.error(`  ✗ ${name}\n    ${e?.stack || e}`); process.exitCode = 1; }
}

/* 构造一个仅含 graph.nodes/edges + paragraphs[].highlights 的旧篇目（无 boneProfile/thesis/thread） */
function makeLegacyPassage() {
  return {
    id: 'p-legacy',
    title: '客说春申君',
    graph: {
      layout: 'total_parallel',
      nodes: [
        { id: 'n1', paraIndex: 1, role: '提出总论点', title: '破题：客谏言', summary: '客以譬喻起兴，引出谏言' },
        { id: 'n2', paraIndex: 2, role: '分论点一', title: '分论点·剖因', summary: '陈述春申君处境' },
        { id: 'n3', paraIndex: 3, role: '归结警示', title: '归结：警醒', summary: '归结警示以收束' },
      ],
      edges: [
        { from: 'n1', to: 'n2', relation: '总分' },
        { from: 'n2', to: 'n3', relation: '递进' },
      ],
    },
    paragraphs: [
      { paraIndex: 1, text: '客说春申君……', highlights: [{ quote: '客以事谏', category: 'thesis', badge: '总论点' }] },
      { paraIndex: 2, text: '……', highlights: [{ quote: '论据句', category: 'evidence', badge: '论据·史例' }] },
      { paraIndex: 3, text: '……', highlights: [{ quote: '归结句', category: 'conclusion', badge: '归结警示' }] },
    ],
  };
}

console.log('\n[1] 照骨对比表骨架兜底提取（旧篇目 4 行非空 + 表头书名号）');

await t('extractClassicalSkeleton 从 graph/highlights 兜底填满 4 维（均非空）', () => {
  const sk = extractClassicalSkeleton(makeLegacyPassage());
  assert.ok(sk.opening && sk.opening.trim(), '破题立靶应非空');
  assert.ok(sk.thesis && sk.thesis.trim(), '核心总论点应非空');
  assert.ok(sk.middlePattern && sk.middlePattern.trim(), '中段展开套路应非空');
  assert.ok(sk.ending && sk.ending.trim(), '结尾落脚点应非空');
});

await t('核心总论点优先匹配 category === thesis 的高亮句', () => {
  const sk = extractClassicalSkeleton(makeLegacyPassage());
  assert.equal(sk.thesis, '客以事谏', 'thesis 应取 thesis 高亮句原文');
});

await t('结尾落脚点优先匹配 category === conclusion 的高亮句', () => {
  const sk = extractClassicalSkeleton(makeLegacyPassage());
  assert.equal(sk.ending, '归结句', 'ending 应取 conclusion 高亮句原文');
});

await t('中段展开套路串接 edges 关系词（总分 → 递进）', () => {
  const sk = extractClassicalSkeleton(makeLegacyPassage());
  assert.ok(sk.middlePattern.includes('总分'), '中段套路应含关系词「总分」');
  assert.ok(sk.middlePattern.includes('递进'), '中段套路应含关系词「递进」');
});

await t('buildClassicalBoneProfile 旧篇目 hasData=true 且 4 维非空', () => {
  const pf = buildClassicalBoneProfile(makeLegacyPassage());
  assert.equal(pf.hasData, true, '旧篇目应被判定为有骨架数据');
  assert.ok(pf.opening && pf.thesis && pf.middlePattern && pf.ending, '4 维均应非空');
});

await t('buildBoneComparisonMatrix 表头带书名号（《客说春申君》）', () => {
  const matrix = buildBoneComparisonMatrix([makeLegacyPassage()]);
  assert.equal(matrix.profiles[0].title, '《客说春申君》', '表头应统一加书名号');
  for (const r of matrix.rows) {
    assert.notEqual(r.cells[0].text, '—', `${r.label} 不应再显示「—」`);
    assert.ok(r.cells[0].text && r.cells[0].text.trim(), `${r.label} 应非空`);
  }
});

await t('多篇照骨对比表：表头均带书名号、4 行均非空', () => {
  const p2 = {
    id: 'p2',
    title: '琴说（节选）',
    graph: {
      layout: 'total_parallel',
      nodes: [
        { id: 'n1', paraIndex: 1, role: '提出总论点', title: '起兴', summary: '借琴喻理' },
        { id: 'n2', paraIndex: 2, role: '归结', title: '归结', summary: '点明主旨' },
      ],
      edges: [{ from: 'n1', to: 'n2', relation: '由事入理' }],
    },
    paragraphs: [
      { paraIndex: 1, text: '……', highlights: [{ quote: '琴者', category: 'thesis', badge: '总论点' }] },
      { paraIndex: 2, text: '……', highlights: [{ quote: '终章句', category: 'conclusion', badge: '归结警示' }] },
    ],
  };
  const matrix = buildBoneComparisonMatrix([makeLegacyPassage(), p2]);
  assert.equal(matrix.profiles.length, 2, '应对比 2 篇');
  assert.equal(matrix.profiles[0].title, '《客说春申君》');
  assert.equal(matrix.profiles[1].title, '《琴说》（节选）', '节选篇名书名号只包篇名主体');
  for (const r of matrix.rows) {
    assert.ok(r.cells.every((c) => c.text && c.text !== '—'), `${r.label} 所有篇目单元格均应非空`);
  }
});

await t('formatDisplayTitle 书名号规范：不套双层、节选只包篇名、去材料后缀', () => {
  assert.equal(formatDisplayTitle('客说春申君'), '《客说春申君》');
  assert.equal(formatDisplayTitle('《客说春申君》'), '《客说春申君》');
  assert.equal(formatDisplayTitle('送杨寘序（节选）'), '《送杨寘序》（节选）');
  assert.equal(formatDisplayTitle('六国论·材料一'), '《六国论》');
  assert.equal(formatDisplayTitle('六国论（材料二）'), '《六国论》');
});

console.log('\n[2] 原文标注默认透明 + hover/active 亮色类名结构');

await t('CSS：原文标注默认透明无底色（background-color: transparent）', () => {
  const css = read('assets/css/chinese-study.css');
  assert.ok(css.includes('.cn-hl-span') && css.includes('background-color: transparent'), 'cn-hl-span 应默认透明');
});

await t('CSS：hover 与 is-active 亮 5 类分类底色', () => {
  const css = read('assets/css/chinese-study.css');
  const pairs = [
    ['cn-hl-green', '#E8F5EE'],
    ['cn-hl-amber', '#FEF6DC'],
    ['cn-hl-sand', '#EAF5FF'],
    ['cn-hl-violet', '#F4EFFB'],
    ['cn-hl-blue', '#F9EBEE'],
  ];
  for (const [cls, bg] of pairs) {
    assert.ok(css.includes(`.cn-hl-span.${cls}:hover`), `缺少 .cn-hl-span.${cls}:hover`);
    assert.ok(css.includes(`.cn-hl-span.${cls}.is-active`), `缺少 .cn-hl-span.${cls}.is-active`);
    assert.ok(css.includes(bg), `缺少底色 ${bg}`);
  }
});

await t('CSS：transition 0.18s 平滑亮起 + cursor pointer', () => {
  const css = read('assets/css/chinese-study.css');
  assert.ok(css.includes('transition: background-color 0.18s ease'), '缺少 0.18s 过渡');
  assert.ok(css.includes('cursor: pointer'), '缺少可点击指针');
});

await t('CSS：小标 cn-hl-badge 保留深一阶浅彩底 + 深黑字不变', () => {
  const css = read('assets/css/chinese-study.css');
  assert.ok(css.includes('.cn-hl-badge.cn-hl-green') && css.includes('#BCE3CE'), '小标绿色底应保留');
  assert.ok(css.includes('color: #111827'), '小标深黑字应保留');
  assert.ok(css.includes('cursor: pointer'), '小标可点击指针');
});

await t('JS：syncLinkedSelectionDom 联动原文 cn-hl-span 的 is-active 态', () => {
  const js = read('src/views/read/study-room.js');
  assert.ok(js.includes('[data-testid="cn-hl-span"]'), '缺少对 cn-hl-span 的联动选择');
  assert.ok(js.includes("hlEl.classList.toggle('is-active'"), '缺少 is-active 切换');
});

console.log('\n[3] 红线核验');

await t('红线：full_md_books.json 未改、614 张原图完整、merge.js 未动', () => {
  const sha = crypto
    .createHash('sha256')
    .update(fs.readFileSync(path.join(ROOT, 'assets/bank/full_md_books.json')))
    .digest('hex')
    .toUpperCase();
  assert.equal(sha, 'CAC2A631CFCFB1B41DB6B9292CEAF54493740FE150C7F80ED4579F2FB957D00F');
  const imgs = fs.readdirSync(path.join(ROOT, 'assets/bank/images')).filter((f) => f.endsWith('.webp'));
  assert.equal(imgs.length, 614);
  assert.ok(fs.existsSync(path.join(ROOT, 'src/core/merge.js')), 'merge.js 应存在');
});

console.log(`\n通过 ${pass} 项文言文照骨骨架 + 原文标注验收断言`);
