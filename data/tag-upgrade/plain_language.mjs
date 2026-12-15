import fs from 'node:fs';
import {
  loadBankItems,
  validateAndSanitizeResult,
  writeOverlayFile,
  writeAuditCsv,
  DEFAULT_PROGRESS_PATH,
  DEFAULT_OVERLAY_PATH,
  DEFAULT_CSV_PATH,
} from '../../scripts/upgrade-bank-tags.mjs';

// 大白话改写：消除生硬学术堆砌（尾和上界估值、分配上下界反代消参等）
const fixes = {
  'MATH-math_sxyl_daoshu-P121-T1-Q05-169': {
    triggerSignals: [
      '第一问证f≥0用cosx≥1−x²/2放缩为二次式(a−1/2)x²',
      '第二问逐项把cos(1/k)放大成1−1/(2k²)再相加',
      '后面Σ1/k²这一截要放大成2/3，才能凑出常数−4/3',
    ],
    pitfalls: [
      '余弦放缩符号写成cosx≤1−x²/2',
      '只证f≥0未用到第二问',
      '后面Σ1/k²这一截放大过头估成了1，常数会变成−3/2',
    ],
  },
  'MATH-math_sxyl_daoshu-P104-T5-Q03-150': {
    skeleton: '整体替换后化为一次不等式，移项解出x₁、x₂单侧边界同向作差；无提示时把含参分式拆开配给x₂上界、x₁下界，用f(x)代回消参。',
    triggerSignals: [
      '整体替换后出现一元一次不等式',
      '目标含复杂参数分式(4a²−2a−1)/(2a−1)',
      '要分别证x₂的上界和x₁的下界',
    ],
    knowledgePoints: [
      '整体替换后退化为一元一次不等式',
      '移项解出x₁、x₂单侧边界并同向作差',
      '无提示时把含参分式拆开，分别配给x₂的上界和x₁的下界，再把参数用f(x₁)、f(x₂)代回消掉',
    ],
  },
};

const allItems = loadBankItems();
const byId = new Map(allItems.map((it) => [it.id, it]));

const rawLines = fs.readFileSync(DEFAULT_PROGRESS_PATH, 'utf8').split(/\r?\n/);
const records = [];
for (const line of rawLines) {
  const t = line.trim();
  if (!t) continue;
  records.push(JSON.parse(t));
}

let changed = 0;
const problems = [];
for (const rec of records) {
  if (!fixes[rec.id]) continue;
  const item = byId.get(rec.id);
  if (!item) { problems.push(rec.id + ' no item'); continue; }
  const f = fixes[rec.id];
  const newTags = { ...rec.newTags, ...f };
  const overlay = { ...rec.overlay, ...f };
  const res = validateAndSanitizeResult(item, { id: item.id, ...newTags });
  if (!res.ok) problems.push(rec.id + ' sanitize fail: ' + JSON.stringify(res.retryReasons));
  if (res.newTags.skeleton && (res.newTags.skeleton.length < 18 || res.newTags.skeleton.length > 70)) {
    problems.push(rec.id + ' skeleton len ' + res.newTags.skeleton.length);
  }
  rec.newTags = res.newTags;
  rec.overlay = res.overlay;
  rec.updatedAt = new Date().toISOString();
  rec.retried = false;
  changed++;
}

if (problems.length) {
  console.log('PROBLEMS', problems.length);
  console.log(problems.join('\n'));
  process.exit(1);
}

fs.writeFileSync(DEFAULT_PROGRESS_PATH, records.map((r) => JSON.stringify(r)).join('\n') + '\n', 'utf8');
const payload = writeOverlayFile(records, DEFAULT_OVERLAY_PATH);
writeAuditCsv(records, DEFAULT_CSV_PATH);
console.log('refined', changed, 'records; total', records.length, 'overlay', payload._meta.upgradedCount);
