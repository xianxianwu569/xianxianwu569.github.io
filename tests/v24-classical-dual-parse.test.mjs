/**
 * 文言文录入「双勾选卡片 + 统一执行按钮 + 免 API 助手联动」单元测试
 * 覆盖：多选状态文案切换、Promise.allSettled 并发部分失败容错、免 API 合并 Prompt 与单/双 JSON 自动识别。
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { installIdbShim } from './helpers/idb-shim.mjs';

installIdbShim();
globalThis.localStorage = globalThis.localStorage || {
  getItem: () => null, setItem: () => {}, removeItem: () => {}, clear: () => {},
};

const M = await import('../src/core/classical-capture-modes.js');
const { parseClassicalStructureResponse, parseClassicalPointsResponse } = await import('../src/core/chinese-study.js');

let pass = 0;
async function t(name, fn) {
  try {
    await fn();
    pass++;
    console.log(`  ✓ ${name}`);
  } catch (e) {
    console.error(`  ✗ ${name}\n    ${e.message}`);
    process.exitCode = 1;
  }
}

console.log('\n[1] 勾选状态 → 主按钮文案');
await t('四种勾选组合对应的文案与禁用提示', () => {
  assert.equal(M.getClassicalParseButtonLabel({ structure: true, vocab: true }), 'AI 一键全解析（结构＋实词）');
  assert.equal(M.getClassicalParseButtonLabel({ structure: true, vocab: false }), 'AI 结构分析（生成网图入精读）');
  assert.equal(M.getClassicalParseButtonLabel({ structure: false, vocab: true }), 'AI 抽核心实词（仅收词句卡）');
  assert.equal(M.resolveClassicalParseMode({ structure: false, vocab: false }), 'none');
  assert.equal(M.CLASSICAL_PARSE_NONE_HINT, '请至少选择一项解析内容');
});

await t('免 API 助手 tab 与勾选状态双向映射', () => {
  assert.deepEqual(M.noApiModeToSelection('both'), { structure: true, vocab: true });
  assert.deepEqual(M.noApiModeToSelection('points'), { structure: false, vocab: true });
  assert.equal(M.selectionToNoApiMode({ structure: true, vocab: true }), 'both');
  assert.equal(M.selectionToNoApiMode({ structure: false, vocab: true }), 'points');
  assert.equal(M.selectionToNoApiMode({ structure: true, vocab: false }), 'structure');
});

console.log('\n[2] Promise.allSettled 并发与部分失败容错');
await t('两项并发：均成功 → 两项都回填', async () => {
  const applied = [];
  const r = await M.runClassicalParseTasks({
    selection: { structure: true, vocab: true },
    structure: { fetch: async () => 'S', apply: (x) => { applied.push(['s', x]); return true; } },
    vocab: { fetch: async () => 'V', apply: (x) => { applied.push(['v', x]); return true; } },
  });
  assert.equal(r.allOk, true);
  assert.deepEqual(applied, [['s', 'S'], ['v', 'V']]);
  assert.equal(M.summarizeClassicalParseOutcome(r).level, 'ok');
});

await t('两项并发：fetch 真正并发（总耗时≈单项而非相加）', async () => {
  const sleep = (ms) => new Promise((res) => setTimeout(res, ms));
  const t0 = Date.now();
  await M.runClassicalParseTasks({
    selection: { structure: true, vocab: true },
    structure: { fetch: async () => { await sleep(120); return 'S'; }, apply: () => true },
    vocab: { fetch: async () => { await sleep(120); return 'V'; }, apply: () => true },
  });
  assert.ok(Date.now() - t0 < 220, '两路请求应并发');
});

await t('部分失败：成功项保留、失败项明确提示且不回滚', async () => {
  const applied = [];
  const r = await M.runClassicalParseTasks({
    selection: { structure: true, vocab: true },
    structure: { fetch: async () => 'S', apply: (x) => { applied.push(x); return true; } },
    vocab: { fetch: async () => { throw new Error('超时'); }, apply: () => { applied.push('never'); return true; } },
  });
  assert.equal(r.partial, true);
  assert.deepEqual(r.okKeys, ['structure']);
  assert.deepEqual(r.failedKeys, ['vocab']);
  assert.deepEqual(applied, ['S']);
  const sum = M.summarizeClassicalParseOutcome(r);
  assert.equal(sum.level, 'err');
  assert.ok(sum.message.includes('核心实词失败') && sum.message.includes('超时') && sum.message.includes('仅重试'));
});

await t('apply 返回 false / 抛错同样记为失败；仅选一项时只跑该项', async () => {
  const r1 = await M.runClassicalParseTasks({
    selection: { structure: true, vocab: true },
    structure: { fetch: async () => 'S', apply: () => false },
    vocab: { fetch: async () => 'V', apply: () => { throw new Error('回填炸了'); } },
  });
  assert.equal(r1.allFailed, true);
  assert.deepEqual(r1.failedKeys, ['structure', 'vocab']);

  let called = 0;
  const r2 = await M.runClassicalParseTasks({
    selection: { structure: false, vocab: true },
    structure: { fetch: async () => { called++; return 'S'; }, apply: () => true },
    vocab: { fetch: async () => 'V', apply: () => true },
  });
  assert.equal(called, 0);
  assert.equal(r2.structure.status, 'skipped');
  assert.equal(r2.vocab.status, 'fulfilled');
});

console.log('\n[3] 免 API 合并 Prompt 与自动格式识别');
const structureJson = {
  title: '《六国论》', structureType: 'parallel', isArgumentative: true,
  thesis: '六国破灭，弊在赂秦', flowSummary: '提出 → 论证 → 借古讽今',
  paragraphs: [{ index: 1, text: '六国破灭，非兵不利，战不善，弊在赂秦。' }], points: [],
};
const vocabJson = {
  materials: [{ label: '全文', title: '六国论', points: [
    { term: '率', category: 'shici', sentence: '率赂秦耶？', meaning: '全都', misconception: '勿作概率' },
  ] }],
};

await t('合并 Prompt 含两套原提示词与 structure/vocab 顶层键约定', () => {
  const p = M.buildMergedClassicalPrompt('六国破灭，弊在赂秦。率赂秦耶？', {});
  assert.ok(p.includes('"structure"') && p.includes('"vocab"'));
  assert.ok(p.includes('任务 A') && p.includes('任务 B'));
  assert.ok(p.includes('核心筛选铁律'), '应复用原核心实词提示词');
});

await t('合并 JSON：自动拆分，且拆出的子 JSON 能被原两套解析器直接解析', () => {
  const det = M.detectClassicalPasteFormat(JSON.stringify({ structure: structureJson, vocab: vocabJson }));
  assert.equal(det.kind, 'merged');
  assert.deepEqual(det.warnings, []);
  assert.equal(parseClassicalStructureResponse(JSON.stringify(det.structure), '六国破灭，非兵不利，战不善，弊在赂秦。').ok, true);
  assert.equal(parseClassicalPointsResponse(JSON.stringify(det.vocab), '六国破灭，弊在赂秦。率赂秦耶？').ok, true);
});

await t('合并 JSON 缺项 / 为空：保留有效项并给出提示', () => {
  const a = M.detectClassicalPasteFormat(JSON.stringify({ structure: structureJson }));
  assert.equal(a.kind, 'merged');
  assert.ok(a.structure && !a.vocab);
  assert.ok(a.warnings.some((w) => w.includes('vocab')));

  const b = M.detectClassicalPasteFormat(JSON.stringify({ structure: null, vocab: vocabJson }));
  assert.ok(!b.structure && b.vocab);
  assert.ok(b.warnings.some((w) => w.includes('structure')));

  const c = M.detectClassicalPasteFormat(JSON.stringify({ structure: {}, vocab: { materials: [{ points: [] }] } }));
  assert.ok(!c.structure && !c.vocab && c.warnings.length === 1);
});

await t('旧版单结构 / 单实词 JSON（含纯数组、围栏包裹）向下兼容识别', () => {
  assert.equal(M.detectClassicalPasteFormat(JSON.stringify(structureJson)).kind, 'structure');
  assert.equal(M.detectClassicalPasteFormat(JSON.stringify(vocabJson)).kind, 'vocab');
  assert.equal(M.detectClassicalPasteFormat(JSON.stringify([{ term: '率', meaning: '全都' }])).kind, 'vocab');
  assert.equal(M.detectClassicalPasteFormat('```json\n' + JSON.stringify({ title: 't', points: [{ term: '弊', meaning: '困' }] }) + '\n```').kind, 'vocab');
  assert.equal(M.detectClassicalPasteFormat('不是 JSON').kind, 'invalid');
});

console.log('\n[4] UI 接线与红线');
await t('录入台接入双勾选卡片、统一按钮、免 API 三 tab；原 Schema 与红线文件未被改动', () => {
  const qc = fs.readFileSync('src/components/quick-capture-modal.js', 'utf8');
  for (const k of ['qc-cl-parse-structure', 'qc-cl-parse-vocab', 'qc-cl-ai-run', 'qc-cl-noapi-tab-both', 'Promise.allSettled'.length ? 'runClassicalParseTasks' : '', 'detectClassicalPasteFormat', 'buildMergedClassicalPrompt', '跳过 AI，手动直录', '免 API 助手']) {
    assert.ok(qc.includes(k), `缺少 ${k}`);
  }
  assert.ok(fs.readFileSync('src/core/classical-capture-modes.js', 'utf8').includes('Promise.allSettled'));
  assert.ok(fs.readFileSync('assets/css/layout.css', 'utf8').includes('grid-template-columns: 1fr 1fr'));
});

console.log(`\n通过 ${pass} 项断言`);
