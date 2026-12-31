/**
 * 文言文录入「双勾选卡片 + 统一执行按钮 + 免 API 助手联动」纯逻辑层
 *
 * - 完全复用 chinese-study.js 中原有两套 Prompt 构造器与解析器，不改动任何落库 Schema；
 * - 提供：勾选模式文案、并发 Promise.allSettled 容错执行器、合并 Prompt、粘贴 JSON 自动格式识别。
 */
import { buildClassicalStructurePrompt, buildClassicalPointsPrompt } from './chinese-study.js';
import { parseTolerantJson } from './safe-json.js';

export const CLASSICAL_PARSE_LABELS = Object.freeze({
  both: 'AI 一键全解析（结构＋实词）',
  structure: 'AI 结构分析（生成网图入精读）',
  vocab: 'AI 抽核心实词（仅收词句卡）',
  none: 'AI 解析（请先选择解析内容）',
});

export const CLASSICAL_PARSE_SHORT = Object.freeze({
  both: '全解析（结构＋实词）',
  structure: '仅结构',
  vocab: '仅实词',
  none: '未选择',
});

export const CLASSICAL_PARSE_NONE_HINT = '请至少选择一项解析内容';
export const CLASSICAL_PARSE_BOTH_LOADING = '正在并发解析文章结构与核心实词…';

/** 根据两张卡片勾选态解析当前模式：'both' | 'structure' | 'vocab' | 'none' */
export function resolveClassicalParseMode(sel = {}) {
  const s = Boolean(sel.structure);
  const v = Boolean(sel.vocab);
  if (s && v) return 'both';
  if (s) return 'structure';
  if (v) return 'vocab';
  return 'none';
}

export function getClassicalParseButtonLabel(sel) {
  return CLASSICAL_PARSE_LABELS[resolveClassicalParseMode(sel)];
}

/** 免 API 助手标签（tab）与勾选模式的互转 */
export function noApiModeToSelection(mode) {
  if (mode === 'both') return { structure: true, vocab: true };
  if (mode === 'points' || mode === 'vocab') return { structure: false, vocab: true };
  return { structure: true, vocab: false };
}

export function selectionToNoApiMode(sel) {
  const m = resolveClassicalParseMode(sel);
  if (m === 'both') return 'both';
  if (m === 'vocab') return 'points';
  return 'structure';
}

/**
 * 并发执行已勾选的解析任务（Promise.allSettled）：
 * 1. fetch 阶段并发（互不影响）；
 * 2. apply 阶段按「结构 → 实词」确定性顺序回填；回填返回 false / 抛错同样记为该项失败；
 * 3. 部分成功时保留成功项，绝不整体回滚。
 */
export async function runClassicalParseTasks({ selection, structure, vocab } = {}) {
  const mode = resolveClassicalParseMode(selection);
  const defs = [
    ['structure', structure],
    ['vocab', vocab],
  ].filter(([key]) => (key === 'structure' ? selection?.structure : selection?.vocab));

  const out = {
    mode,
    structure: { status: 'skipped', error: '' },
    vocab: { status: 'skipped', error: '' },
  };

  const settled = await Promise.allSettled(
    defs.map(([, task]) => Promise.resolve().then(() => task.fetch()))
  );

  for (let i = 0; i < defs.length; i++) {
    const [key, task] = defs[i];
    const r = settled[i];
    if (r.status === 'rejected') {
      out[key] = { status: 'rejected', error: String(r.reason?.message || r.reason || '请求失败') };
      continue;
    }
    try {
      const ok = await task.apply(r.value);
      out[key] = ok === false
        ? { status: 'rejected', error: '返回内容无法解析为有效 JSON 结果' }
        : { status: 'fulfilled', error: '' };
    } catch (err) {
      out[key] = { status: 'rejected', error: String(err?.message || err || '回填失败') };
    }
  }

  const keys = defs.map(([k]) => k);
  const okKeys = keys.filter((k) => out[k].status === 'fulfilled');
  const failedKeys = keys.filter((k) => out[k].status === 'rejected');
  out.okKeys = okKeys;
  out.failedKeys = failedKeys;
  out.allOk = keys.length > 0 && failedKeys.length === 0;
  out.partial = okKeys.length > 0 && failedKeys.length > 0;
  out.allFailed = keys.length > 0 && okKeys.length === 0;
  return out;
}

const ITEM_NAME = { structure: '文章结构分析', vocab: '核心实词' };

/** 生成面向用户的结果摘要（level: ok | info | err） */
export function summarizeClassicalParseOutcome(result) {
  if (!result || !result.okKeys) return { level: 'info', message: '' };
  if (result.allOk) {
    return {
      level: 'ok',
      message: result.okKeys.length > 1
        ? '文章结构分析与核心实词均已完成'
        : `${ITEM_NAME[result.okKeys[0]]}已完成`,
    };
  }
  if (result.partial) {
    const failed = result.failedKeys[0];
    const ok = result.okKeys[0];
    return {
      level: 'err',
      message: `${ITEM_NAME[ok]}已完成并保留；${ITEM_NAME[failed]}失败（${result[failed].error}）。可取消勾选「${ITEM_NAME[ok]}」后仅重试${ITEM_NAME[failed]}`,
    };
  }
  const f = result.failedKeys[0];
  return { level: 'err', message: `${ITEM_NAME[f]}失败（${result[f].error}）` };
}

/**
 * 全解析合并 Prompt：复用原有两套提示词，要求外部 AI 输出
 * `{"structure": <原结构分析 JSON>, "vocab": <原核心实词 JSON>}`。
 */
export function buildMergedClassicalPrompt(rawText = '', options = {}) {
  const structurePrompt = buildClassicalStructurePrompt(rawText, options);
  const vocabPrompt = buildClassicalPointsPrompt(rawText);
  return [
    '你需要对同一份文言文同时完成【任务 A：文章结构分析】与【任务 B：核心实词抽取】两项相互独立的工作，并把两份结果合并输出为**一个** JSON 对象：',
    '{ "structure": <任务 A 的完整 JSON 对象>, "vocab": <任务 B 的完整 JSON 对象> }',
    '要求：只输出这一个合法 JSON（不要 Markdown 围栏与多余解释）；`structure` 内严格沿用任务 A 的字段格式（不含实词卡），`vocab` 内严格沿用任务 B 的字段格式（不含结构分析）；两项互不依赖，任何一项无法完成时该键输出 null。',
    '',
    '================ 任务 A：文章结构分析（结果放入 "structure" 键） ================',
    structurePrompt,
    '',
    '================ 任务 B：核心实词抽取（结果放入 "vocab" 键） ================',
    vocabPrompt,
    '',
    '【最终输出示例骨架】',
    '{ "structure": { ...任务 A 的 JSON... }, "vocab": { "materials": [ ...任务 B 的 JSON... ] } }',
  ].join('\n');
}

const STRUCTURE_KEYS = [
  'graph', 'paragraphs', 'layers', 'layerTitles', 'thesis', 'thesisQuote', 'flowChain', 'flowSummary',
  'structureType', 'structureModel', 'diagram', 'argumentGraph', 'boneProfile', 'physicalParagraphs',
  'isArgumentative', 'skeleton', 'structure',
  // V3 文言精读台结构字段
  'schemaVersion', 'genre', 'layout', 'argType', 'blocks', 'edges', 'multiOverview', 'memorialContext', 'examTip',
];

function hasOwn(obj, key) {
  return obj && typeof obj === 'object' && Object.prototype.hasOwnProperty.call(obj, key);
}

function looksLikeStructure(obj) {
  if (!obj || typeof obj !== 'object' || Array.isArray(obj)) return false;
  if (STRUCTURE_KEYS.some((k) => hasOwn(obj, k) && obj[k] != null && obj[k] !== '')) return true;
  return Array.isArray(obj.materials) && obj.materials.some((m) => looksLikeStructure(m));
}

function pointsCount(obj) {
  if (Array.isArray(obj)) return obj.length;
  if (!obj || typeof obj !== 'object') return 0;
  let n = 0;
  for (const k of ['points', 'corePoints', 'keyPoints']) {
    if (Array.isArray(obj[k])) n += obj[k].length;
  }
  if (Array.isArray(obj.materials)) n += obj.materials.reduce((a, m) => a + pointsCount(m), 0);
  return n;
}

function structureNonEmpty(part) {
  return Boolean(part) && typeof part === 'object' && !Array.isArray(part) && Object.keys(part).length > 0;
}

/**
 * 粘贴 JSON 自动格式识别（不依赖当前勾选状态）：
 * - merged：含 structure / vocab 顶层键，自动拆分并标注缺失/空项；
 * - structure：旧版单结构 JSON；
 * - vocab：旧版单实词 JSON（含纯数组）；
 * - unknown / invalid。
 */
export function detectClassicalPasteFormat(rawText) {
  const res = parseTolerantJson(rawText, { expect: 'any', label: '外部 AI 返回 JSON' });
  if (!res.ok) return { kind: 'invalid', error: res.error, structure: null, vocab: null, warnings: [] };
  const parsed = res.data;

  if (Array.isArray(parsed)) {
    return { kind: 'vocab', structure: null, vocab: parsed, warnings: [] };
  }
  if (!parsed || typeof parsed !== 'object') {
    return { kind: 'unknown', structure: null, vocab: null, warnings: [] };
  }

  if (hasOwn(parsed, 'structure') || hasOwn(parsed, 'vocab')) {
    // 注意：旧版结构 JSON 的材料项里也可能有 structure 键，但顶层同时有 vocab 才算合并结构
    const isLegacyStructureWithInner = hasOwn(parsed, 'structure') && !hasOwn(parsed, 'vocab')
      && (hasOwn(parsed, 'materials') || STRUCTURE_KEYS.some((k) => k !== 'structure' && hasOwn(parsed, k)));
    if (!isLegacyStructureWithInner) {
      const warnings = [];
      let structure = parsed.structure ?? null;
      let vocab = parsed.vocab ?? null;
      if (!structureNonEmpty(structure)) {
        warnings.push(hasOwn(parsed, 'structure') && structure != null
          ? '返回的 structure（结构分析）为空，已仅回填核心实词'
          : '返回内容缺少 structure（结构分析）部分，已仅回填核心实词');
        structure = null;
      }
      if (pointsCount(vocab) === 0) {
        warnings.push(hasOwn(parsed, 'vocab') && vocab != null
          ? '返回的 vocab（核心实词）为空，已仅回填文章结构'
          : '返回内容缺少 vocab（核心实词）部分，已仅回填文章结构');
        vocab = null;
      }
      if (!structure && !vocab) {
        return { kind: 'merged', structure: null, vocab: null, warnings: ['合并 JSON 中 structure 与 vocab 均为空，未回填任何内容'] };
      }
      return { kind: 'merged', structure, vocab, warnings };
    }
  }

  if (looksLikeStructure(parsed)) return { kind: 'structure', structure: parsed, vocab: null, warnings: [] };
  if (pointsCount(parsed) > 0 || hasOwn(parsed, 'points') || hasOwn(parsed, 'materials')) {
    return { kind: 'vocab', structure: null, vocab: parsed, warnings: [] };
  }
  return { kind: 'unknown', structure: null, vocab: null, warnings: [] };
}
