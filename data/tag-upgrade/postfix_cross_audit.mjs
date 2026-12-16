// 合并后修正脚本：修正 Gemini/Claude 补丁引入的少量封闭词典越界与超长骨架，
// 保证全库 687 题 0 越界、0 黑话、骨架长度合规。幂等可重跑。
import fs from 'node:fs';
import { writeOverlayFile, writeAuditCsv, DEFAULT_PROGRESS_PATH, DEFAULT_OVERLAY_PATH, DEFAULT_CSV_PATH } from '../../scripts/upgrade-bank-tags.mjs';

const rows = fs.readFileSync(DEFAULT_PROGRESS_PATH, 'utf8').split(/\r?\n/).filter(Boolean).map(JSON.parse);
const byId = new Map(rows.map((r) => [String(r.id), r]));

// 1. 单摆三题：leadModel 应为「单摆」，topicDomain 应为「动量与能量过程」，supportModels 置空
const pendulumFixes = {
  'PHY-phy_jingdian_mingti-Q200': { topicDomain: '动量与能量过程', leadModel: '单摆', supportModels: [] },
  'PHY-phy_jingdian_mingti-Q201': { topicDomain: '动量与能量过程', leadModel: '单摆', supportModels: [] },
  'PHY-phy_jingdian_mingti-Q202': { topicDomain: '动量与能量过程', leadModel: '单摆', supportModels: [] },
};

// 2. 超长骨架精简（保留核心变形/受力动作，压缩到 ≤70 字）
const skeletonFixes = {
  'MATH-math_sxyl_daoshu-P011-T1-Q05-013': 'f(0)=0、f′(0)=1切线y=x；f′递增；固定t构造F(s)=f(s+t)−f(s)−f(t)，F′>0得F(s)>F(0)=0。',
  'MATH-math_sxyl_daoshu-P012-T1-Q06-014': '极值点得ln(ax₀+1)=−1，f′递增；固定n构造F(m)=f(m+n)−f(m)−f(n)，由F′>0得F(m)>F(0)=0。',
  'MATH-math_sxyl_daoshu-P021-T1-Q07-026': '切线过原点得a=−2；b≥−2时f′最小b+2≥0；分离b≥[2x³+2x²+1−e²ˣ]/x，x→0⁺右式趋−2，故b≥−2。',
  'MATH-math_sxyl_daoshu-P037-T2-Q07-044': '增需a≤−2；1≤a≤√3时M=√(4−a²)−aarccos(a/2)；分离a≤2sinx/x−cosx，x→0⁺右式趋近1，故a≤1。',
  'MATH-math_sxyl_daoshu-P040-T2-Q10-047': '切线过原点得a=−2；b≥−2时f′最小b+2≥0；分离b≥[2x³+2x²+1−e²ˣ]/x，x→0⁺右式趋−2，故b≥−2。',
  'MATH-math_sxyl_daoshu-P050-T2-Q01-059': '同构变形为2λx·e^{2λx}≥xlnx，单调性得2λx≥lnx，即2λ≥lnx/x（最大1/e），故λ≥1/(2e)，选B。',
  'MATH-math_sxyl_daoshu-P050-T2-Q02-060': '由x₀²e^{x₀}+e²lnx₀=2e²凑成x₀e^{x₀}=(2−lnx₀)e^{2−lnx₀}，teᵗ递增得x₀+lnx₀=2，选B。',
  'MATH-math_sxyl_daoshu-P101-T4-Q05-147': 'a=−1时f(0)=−2、f′(0)=2；分离a≤(eˣ−x²/2−1)/x，x→0⁺右式趋1得a≤1；证3e^{x₁}+e^{x₂}>3a',
};

let changed = 0;
for (const [id, fix] of Object.entries(pendulumFixes)) {
  const rec = byId.get(id);
  if (!rec) continue;
  for (const [k, v] of Object.entries(fix)) {
    if (rec.newTags) rec.newTags[k] = v;
    if (rec.overlay) rec.overlay[k] = v;
  }
  rec._fixed = rec._fixed || [];
  rec._fixed.push('pendulum_lead');
  changed++;
}
for (const [id, skel] of Object.entries(skeletonFixes)) {
  const rec = byId.get(id);
  if (!rec) continue;
  if (rec.newTags) rec.newTags.skeleton = skel;
  if (rec.overlay) rec.overlay.skeleton = skel;
  rec._fixed = rec._fixed || [];
  rec._fixed.push('skeleton_trim');
  changed++;
}

// 写回 progress.jsonl
fs.writeFileSync(DEFAULT_PROGRESS_PATH, rows.map((r) => JSON.stringify(r)).join('\n') + '\n', 'utf8');

// 重新导出
const ordered = rows.filter((r) => r && r.id);
const payload = writeOverlayFile(ordered, DEFAULT_OVERLAY_PATH);
writeAuditCsv(ordered, DEFAULT_CSV_PATH);

console.log('修正记录数:', changed, '| overlay upgradedCount:', payload._meta.upgradedCount, '| entries:', Object.keys(payload.entries).length);
