import fs from 'node:fs';
import {
  loadBankItems,
  validateAndSanitizeResult,
  loadProgressJsonl,
  writeOverlayFile,
  writeAuditCsv,
  DEFAULT_PROGRESS_PATH,
  DEFAULT_OVERLAY_PATH,
  DEFAULT_CSV_PATH,
} from '../../scripts/upgrade-bank-tags.mjs';
import { isDegenerateSkeleton } from '../../src/core/reserve-bank.js';

// 7 道题的精准精修内容
const fixes = {
  'PHY-phy_jingdian_mingti-Q149': {
    skeleton: '活塞上提管内水面升、管外水面降h₂=h₁/3；液面差达10m下成真空F转恒力，两阶段：W₁=水重力势能增量、W₂=p₀πr²(H−h₁)。',
    triggerSignals: [
      '管内、外水面面积可比，管外水面必下降且体积守恒h₂/h₁=r²/(R²−r²)=1/3',
      '液面差达p₀/(ρg)=10m时活塞下方成真空、拉力转为恒力',
      '分段求功：先变力段用重力势能增量、后恒力段F=πr²p₀',
    ],
  },
  'PHY-phy_jingdian_mingti-Q187': { supportModels: ['临界条件'] },
  'PHY-phy_jingdian_mingti-Q195': { supportModels: ['临界条件'] },
  'PHY-phy_jingdian_mingti-Q198': { supportModels: ['临界条件'] },
  'PHY-phy_jingdian_mingti-Q257': { supportModels: ['临界条件'] },
  'PHY-phy_jingdian_mingti-Q303': { supportModels: ['临界条件'] },
  'MATH-math_sxyl_daoshu-P121-T1-Q05-169': {
    triggerSignals: [
      '第一问证f≥0用cosx≥1−x²/2放缩为二次式(a−1/2)x²',
      '第二问逐项放缩cos(1/k)≥1−1/(2k²)并累加',
      '尾和Σ1/k²需估上界<2/3得常数−4/3',
    ],
  },
};

const allItems = loadBankItems();
const byId = new Map(allItems.map((it) => [it.id, it]));

// 读取 progress.jsonl 全部原始行（保持顺序）
const rawLines = fs.readFileSync(DEFAULT_PROGRESS_PATH, 'utf8').split(/\r?\n/);
const records = [];
for (const line of rawLines) {
  const t = line.trim();
  if (!t) continue;
  records.push(JSON.parse(t));
}

// 应用精修并校验
let changed = 0;
const problems = [];
for (const rec of records) {
  if (!fixes[rec.id]) continue;
  const item = byId.get(rec.id);
  if (!item) { problems.push(rec.id + ' no item'); continue; }
  const f = fixes[rec.id];
  // 合并精修字段到 newTags 与 overlay
  const newTags = { ...rec.newTags, ...f };
  const overlay = { ...rec.overlay, ...f };
  // 用 validateAndSanitizeResult 重新校验（传入完整 newTags）
  const res = validateAndSanitizeResult(item, { id: item.id, ...newTags });
  if (!res.ok) problems.push(rec.id + ' sanitize fail: ' + JSON.stringify(res.retryReasons));
  // 骨架长度检查
  if (res.newTags.skeleton && (res.newTags.skeleton.length < 18 || res.newTags.skeleton.length > 70)) {
    problems.push(rec.id + ' skeleton len ' + res.newTags.skeleton.length);
  }
  if (isDegenerateSkeleton(res.newTags.skeleton)) problems.push(rec.id + ' degenerate skeleton');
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

// 回写 progress.jsonl（保持顺序）
fs.writeFileSync(DEFAULT_PROGRESS_PATH, records.map((r) => JSON.stringify(r)).join('\n') + '\n', 'utf8');

// 重导出 overlay + csv
const payload = writeOverlayFile(records, DEFAULT_OVERLAY_PATH);
writeAuditCsv(records, DEFAULT_CSV_PATH);

console.log('refined', changed, 'records');
console.log('total', records.length, 'overlay upgradedCount', payload._meta.upgradedCount);
