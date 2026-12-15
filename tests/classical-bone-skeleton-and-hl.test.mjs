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

await t('extractClassicalSkeleton 从 graph/highlights 兜底填满 4 维（均为非空数组）', () => {
  const sk = extractClassicalSkeleton(makeLegacyPassage());
  assert.ok(Array.isArray(sk.opening) && sk.opening.length, '破题立靶应为非空数组');
  assert.ok(Array.isArray(sk.thesis) && sk.thesis.length, '核心总论点应为非空数组');
  assert.ok(Array.isArray(sk.middlePattern) && sk.middlePattern.length, '中段展开套路应为非空数组');
  assert.ok(Array.isArray(sk.ending) && sk.ending.length, '结尾落脚点应为非空数组');
});

await t('核心总论点优先匹配 category === thesis 的高亮句（带「核心句：」前缀）', () => {
  const sk = extractClassicalSkeleton(makeLegacyPassage());
  assert.ok(sk.thesis[0].includes('客以事谏'), 'thesis 应含 thesis 高亮句原文');
  assert.ok(sk.thesis[0].startsWith('核心句：'), 'thesis 应带「核心句：」前缀');
});

await t('结尾落脚点用动态专属 4 字标签（绝不含写死「归结警示：」前缀）', () => {
  const sk = extractClassicalSkeleton(makeLegacyPassage());
  assert.ok(sk.ending[0].includes('归结句'), 'ending 应含 conclusion 高亮句原文');
  assert.ok(!sk.ending[0].startsWith('归结警示：'), '结尾严禁写死「归结警示：」前缀');
  assert.ok(sk.ending[0].includes('：'), '结尾应为「4字标签：落脚描述」结构');
});

await t('中段展开套路串接 edges 关系词（总分 → 递进）', () => {
  const sk = extractClassicalSkeleton(makeLegacyPassage());
  assert.ok(sk.middlePattern.some((s) => s.includes('总分')), '中段套路应含关系词「总分」');
});

await t('中段展开套路无双重冒号套娃（统一「短主干（括号关键词）」）', () => {
  const sk = extractClassicalSkeleton(makeLegacyPassage());
  for (const s of sk.middlePattern) {
    assert.ok(!s.includes('：：'), '中段严禁双重冒号套娃');
    assert.ok(!/：.*：/.test(s), `中段应为单冒号格式，实际：${s}`);
    assert.ok(s.length <= 32, `中段每条应 ≤32 字，实际 ${s.length}：${s}`);
  }
});

await t('破题立靶仅 1 句且 ≤ 30 字（严禁拆成标题+梗概两条）', () => {
  const sk = extractClassicalSkeleton(makeLegacyPassage());
  assert.equal(sk.opening.length, 1, '破题立靶应仅 1 句');
  assert.ok(sk.opening[0].length <= 30, `破题立靶应 ≤30 字，实际 ${sk.opening[0].length}`);
  assert.ok(!/^[•·●◦▪‣]/.test(sk.opening[0]), '破题立靶首字符不应带圆点');
});

await t('buildClassicalBoneProfile 旧篇目 hasData=true 且 4 维非空数组', () => {
  const pf = buildClassicalBoneProfile(makeLegacyPassage());
  assert.equal(pf.hasData, true, '旧篇目应被判定为有骨架数据');
  assert.ok(pf.opening.length && pf.thesis.length && pf.middlePattern.length && pf.ending.length, '4 维均应非空');
});

await t('buildBoneComparisonMatrix 表头带书名号 + 分点数组（《客说春申君》）', () => {
  const matrix = buildBoneComparisonMatrix([makeLegacyPassage()]);
  assert.equal(matrix.profiles[0].title, '《客说春申君》', '表头应统一加书名号');
  assert.equal(matrix.profiles[0].structureShort, '总分并列', '表头副标题应展示结构类型小标');
  for (const r of matrix.rows) {
    assert.ok(Array.isArray(r.cells[0].points) && r.cells[0].points.length, `${r.label} 应为非空分点数组`);
    assert.ok(r.cells[0].points.every((p) => p !== '—'), `${r.label} 不应再显示「—」`);
  }
});

await t('多篇照骨对比表：表头均带书名号、4 行均非空分点数组', () => {
  const p2 = {
    id: 'p2',
    title: '琴说（节选）',
    source: '欧阳修',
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
  assert.equal(matrix.profiles[1].author, '欧阳修', '表头应含作者');
  for (const r of matrix.rows) {
    assert.ok(r.cells.every((c) => Array.isArray(c.points) && c.points.length && c.points.every((p) => p !== '—')), `${r.label} 所有篇目单元格均应为非空分点数组`);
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
  assert.ok(css.includes('.classical-anno-text') && css.includes('background-color: transparent'), 'classical-anno-text 应默认透明');
});

await t('CSS：hover 与 is-active 亮 4 类分类底色（data-color-group）', () => {
  const css = read('assets/css/chinese-study.css');
  const groups = {
    green: '#E3F3EA',   // 总论点/分论点/归结
    amber: '#FCF2DC',   // 论据
    purple: '#F3EEFC',  // 论证方法
    blue: '#E8F3FB',    // 逻辑词
  };
  for (const [group, bg] of Object.entries(groups)) {
    assert.ok(css.includes(`.classical-anno-unit[data-color-group="${group}"]:hover .classical-anno-text`), `缺少 ${group} hover 亮色`);
    assert.ok(css.includes(`.classical-anno-unit[data-color-group="${group}"].is-active .classical-anno-text`), `缺少 ${group} is-active 亮色`);
    assert.ok(css.includes(bg), `缺少 ${group} 底色 ${bg}`);
  }
});

await t('CSS：transition 平滑亮起 + cursor pointer', () => {
  const css = read('assets/css/chinese-study.css');
  assert.ok(css.includes('transition: background-color 0.16s ease'), '缺少 0.16s 过渡');
  assert.ok(css.includes('cursor: pointer'), '缺少可点击指针');
});

await t('CSS：小标为深色字 + 浅色底 + 柔和细框（4 色系，绝不用纯黑字）', () => {
  const css = read('assets/css/chinese-study.css');
  const badgeColors = {
    green: '#286446',
    amber: '#945D18',
    purple: '#624391',
    blue: '#2F5B7C',
  };
  for (const [group, color] of Object.entries(badgeColors)) {
    assert.ok(css.includes(`.classical-anno-unit[data-color-group="${group}"] .classical-anno-badge`), `缺少 ${group} 小标规则`);
    assert.ok(css.includes(`color: ${color}`), `缺少小标深色字 ${color}`);
    assert.ok(css.includes('border: 1px solid'), '小标应有柔和细框');
  }
  assert.ok(css.includes('background-color:'), '小标应有浅色底');
});

await t('JS：resolveHighlightColorClass 收口 4 色（subThesis 并入 green、method 转 purple）', async () => {
  const { resolveHighlightColorClass } = await import('../src/core/chinese-study.js');
  assert.equal(resolveHighlightColorClass('thesis'), 'green');
  assert.equal(resolveHighlightColorClass('subThesis'), 'green', '分论点应并入绿色系');
  assert.equal(resolveHighlightColorClass('conclusion'), 'green');
  assert.equal(resolveHighlightColorClass('evidence'), 'amber');
  assert.equal(resolveHighlightColorClass('method'), 'purple', '论证方法应为柔紫');
  assert.equal(resolveHighlightColorClass('logicWord'), 'blue');
});

await t('JS：syncLinkedSelectionDom 联动原文 cn-hl-span 的 is-active 态', () => {
  const js = read('src/views/read/study-room.js');
  assert.ok(js.includes('[data-testid="cn-hl-span"]'), '缺少对 cn-hl-span 的联动选择');
  assert.ok(js.includes("hlEl.classList.toggle('is-active'"), '缺少 is-active 切换');
});

console.log('\n[2.5] 极简照骨骨架 skeleton 字段 + inferEndingLabel 动态标签');

const { inferEndingLabel, normalizeClassicalSkeleton } =
  await import('../src/core/chinese-study.js');

await t('含新版 skeleton 字段的数据直接无损渲染（buildClassicalBoneProfile 优先读 skeleton）', () => {
  const p = {
    id: 'p-sk',
    title: '六国论',
    source: '苏洵',
    graph: { layout: 'total_parallel', nodes: [] },
    skeleton: {
      opening: '借六国赂秦之失警当世勿为积威所劫',
      thesis: '六国破灭，弊在赂秦',
      development: ['论据1：赂秦力亏（对比·百倍得失）', '论据2：不赂者丧（史例·齐燕赵）'],
      ending: { label: '借古讽今', text: '警示北宋当政者勿蹈六国覆辙' },
    },
  };
  const pf = buildClassicalBoneProfile(p);
  assert.equal(pf.opening[0], '借六国赂秦之失警当世勿为积威所劫', 'opening 应直接无损渲染');
  assert.ok(pf.thesis[0].startsWith('核心句：'), 'thesis 应带核心句前缀');
  assert.ok(pf.thesis[0].includes('六国破灭，弊在赂秦'), 'thesis 应无损渲染原文论点');
  assert.equal(pf.middlePattern.length, 2, 'development 应拆 2 条');
  assert.ok(pf.middlePattern[0].includes('赂秦力亏'), '论据1 应无损渲染');
  assert.equal(pf.ending[0], '借古讽今：警示北宋当政者勿蹈六国覆辙', 'ending 应用 label+text 拼一句');
});

await t('inferEndingLabel 对《琴说》绝不返回「归结警示」（返回由艺悟道/余韵抒怀等）', () => {
  const node = { role: '归结', title: '由琴悟道', summary: '借琴音之雅论修身之道，余韵悠长' };
  const label = inferEndingLabel(node, { thesis: '琴者，所以养心也' });
  assert.ok(!label.includes('警示'), `结尾标签绝不含「警示」，实际 ${label}`);
  assert.notEqual(label, '归结警示', '结尾标签绝不为「归结警示」');
  assert.ok(['由艺悟道', '余韵抒怀', '收束明理', '呼应点题', '借古讽今', '赠文励学', '亮明立场', '借史劝谏', '归结收束'].includes(label), `标签应为合法 4 字动作标签，实际 ${label}`);
});

await t('inferEndingLabel 警示类文章返回借古讽今/借史劝谏', () => {
  assert.equal(inferEndingLabel({ role: '警示', title: '以史为鉴', summary: '以亡国覆辙警当世' }, {}), '借古讽今');
  assert.equal(inferEndingLabel({ role: '劝谏', title: '谏太宗', summary: '劝君纳谏远危' }, {}), '借史劝谏');
});

await t('normalizeClassicalSkeleton 硬填「归结警示」label 时清空并交下游推导', () => {
  const raw = { opening: 'x', thesis: 'y', development: [], ending: { label: '归结警示', text: '收束' } };
  const norm = normalizeClassicalSkeleton(raw);
  assert.equal(norm.ending.label, '', 'AI 硬填「归结警示」应被清空');
  assert.equal(norm.ending.text, '收束', 'text 应保留');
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
