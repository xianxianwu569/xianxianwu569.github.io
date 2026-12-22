// 确定性合并脚本：把三份 Claude 审校报告 + Gemini 仲裁增量补丁，按字段级合并进 progress.jsonl，
// 并重新导出 bank_taxonomy_overlay.json 与 upgrade_audit.csv。
// 红线：绝不触碰 assets/bank/full_md_books.json、614 张 .webp 原图与 src/core/merge.js。
import fs from 'node:fs';
import path from 'node:path';
import {
  writeOverlayFile,
  writeAuditCsv,
  DEFAULT_PROGRESS_PATH,
  DEFAULT_OVERLAY_PATH,
  DEFAULT_CSV_PATH,
} from '../../scripts/upgrade-bank-tags.mjs';
import { BANK_OVERLAY_FIELDS } from '../../src/core/taxonomy-dictionary.js';

const ROOT = path.resolve(import.meta.dirname, '../..');
const OUT = path.join(ROOT, 'data/tag-upgrade');

// 记录空 patch / 无效 patch 的题目 ID（仅登记到 method_cards_49.json，绝不覆盖已有修订）
const emptyPatchIds = new Set();

// 判断 patch 是否为空对象 {} 或无效值
function isEmptyPatch(patch) {
  return !patch || typeof patch !== 'object' || Array.isArray(patch) || Object.keys(patch).length === 0;
}

// 1. 读取三份 Claude 报告（issues 数组），提取 id -> patch 映射（同题多条非空 patch 按字段级合并，空 patch 跳过）
function loadClaudeReport(file) {
  const p = path.join(OUT, file);
  const obj = JSON.parse(fs.readFileSync(p, 'utf8'));
  const map = new Map();
  for (const issue of obj.issues || []) {
    if (!issue || !issue.id) continue;
    const id = String(issue.id);
    const patch = issue.patch;
    if (isEmptyPatch(patch)) {
      emptyPatchIds.add(id);
      continue;
    }
    map.set(id, { ...(map.get(id) || {}), ...patch });
  }
  return map;
}

// 2. 读取 Gemini 仲裁补丁（直接 id -> patch 映射，同样按字段级合并并跳过空 patch）
function loadGeminiFixes(file) {
  const p = path.join(OUT, file);
  const obj = JSON.parse(fs.readFileSync(p, 'utf8'));
  const map = new Map();
  for (const [rawId, patch] of Object.entries(obj)) {
    const id = String(rawId);
    if (isEmptyPatch(patch)) {
      emptyPatchIds.add(id);
      continue;
    }
    map.set(id, { ...(map.get(id) || {}), ...patch });
  }
  return map;
}

// 按顺序收集补丁源；同一 id 后续源在字段级覆盖前序源
const patchLayers = [
  { name: 'claude_1to2', patches: loadClaudeReport('report_claude_1to2.json') },
  { name: 'claude_p1to4', patches: loadClaudeReport('report_claude_p1to4.json') },
  { name: 'claude_p5to8', patches: loadClaudeReport('report_claude_p5to8.json') },
];
if (fs.existsSync(path.join(OUT, 'web_fixes_part1.json'))) {
  patchLayers.push({ name: 'web_fixes_part1', patches: loadGeminiFixes('web_fixes_part1.json') });
}
patchLayers.push({ name: 'gemini_arbitrated', patches: loadGeminiFixes('gemini_arbitrated_fixes.json') });

// 3. 归并：id -> { patches: [patch,...] }，按顺序字段级覆盖
const merged = new Map(); // id -> { patch, order }
for (const layer of patchLayers) {
  for (const [id, patch] of layer.patches) {
    if (isEmptyPatch(patch)) {
      // 空 patch 只登记 ID（用于 method_cards_49.json），不参与字段覆盖
      if (!merged.has(id)) merged.set(id, { patch: {}, emptyOnly: true, emptyLayers: [layer.name] });
      else if (merged.get(id).emptyOnly) merged.get(id).emptyLayers.push(layer.name);
      continue;
    }
    const cur = merged.get(id);
    if (!cur) {
      merged.set(id, { patch: { ...patch }, emptyOnly: false, emptyLayers: [] });
    } else {
      cur.patch = { ...cur.patch, ...patch };
      cur.emptyOnly = false;
    }
  }
}

// 4. 读取 progress.jsonl，按 id 字段级 Object.assign
const rows = fs.readFileSync(DEFAULT_PROGRESS_PATH, 'utf8')
  .split(/\r?\n/)
  .filter((l) => l.trim())
  .map((l) => JSON.parse(l));

const byId = new Map(rows.map((r) => [String(r.id), r]));
const appliedIds = [];
const skippedIds = []; // 补丁 id 不在 progress.jsonl 中
const methodCardIdSet = new Set();

for (const id of emptyPatchIds) {
  if (byId.has(id)) methodCardIdSet.add(id);
}

for (const [id, { patch, emptyOnly }] of merged) {
  const rec = byId.get(id);
  if (!rec) {
    skippedIds.push(id);
    continue;
  }
  if (emptyOnly) {
    // 空 patch：仅登记 ID，不覆盖任何字段
    methodCardIdSet.add(id);
    continue;
  }
  // 字段级合并进 newTags 与 overlay（10 字段白名单）
  const fields = new Set([...BANK_OVERLAY_FIELDS, 'knowledgePoints', 'tools']);
  for (const field of Object.keys(patch)) {
    if (!fields.has(field)) continue;
    const val = patch[field];
    // newTags 与 overlay 都同步更新（若 rec 中该字段存在）
    if (rec.newTags && typeof rec.newTags === 'object') {
      rec.newTags[field] = val;
    }
    if (rec.overlay && typeof rec.overlay === 'object') {
      rec.overlay[field] = val;
    }
  }
  // 标记来源，便于审计
  rec._mergedFrom = rec._mergedFrom || [];
  rec._mergedFrom.push({ layer: 'cross_audit', fields: Object.keys(patch) });
  rec.updatedAt = new Date().toISOString();
  appliedIds.push(id);
}

const methodCardIds = [...methodCardIdSet];

// 5. 重写 progress.jsonl（保持原有顺序）
const outLines = rows.map((r) => JSON.stringify(r)).join('\n') + '\n';
fs.writeFileSync(DEFAULT_PROGRESS_PATH, outLines, 'utf8');

// 6. 写出 method_cards_49.json（空 patch + 合并中遇到的 method 讲解卡/非例题 ID）
const methodCards = { note: '空 patch 与移库建议的题目 ID（method 讲解卡 / 非例题，仅登记不覆盖字段）', ids: [...methodCardIds] };
fs.writeFileSync(path.join(OUT, 'method_cards_49.json'), JSON.stringify(methodCards, null, 2), 'utf8');

// 7. 重新导出 overlay（保留 _meta 语义）与 CSV（UTF-8 BOM）
const ordered = [];
const seen = new Set();
for (const rec of rows) {
  if (rec && rec.id) { ordered.push(rec); seen.add(rec.id); }
}
const payload = writeOverlayFile(ordered, DEFAULT_OVERLAY_PATH);
writeAuditCsv(ordered, DEFAULT_CSV_PATH);

// 8. 汇报
console.log('=== 合并汇报 ===');
console.log('补丁层顺序:', patchLayers.map((l) => l.name).join(' -> '));
console.log('合并后唯一补丁 ID 数:', merged.size);
console.log('字段级覆盖生效题目数:', appliedIds.length);
console.log('空 patch（仅登记 method_cards）数:', methodCardIds.length);
console.log('补丁 ID 未命中 progress.jsonl 数:', skippedIds.length, skippedIds.length ? skippedIds.slice(0, 20) : '');
console.log('overlay._meta.upgradedCount:', payload._meta.upgradedCount, 'entries:', Object.keys(payload.entries).length);
console.log('progress.jsonl 总行数:', rows.length);
