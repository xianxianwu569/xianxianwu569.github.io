import fs from 'node:fs';
import {
  loadBankItems,
  validateAndSanitizeResult,
  appendProgressJsonl,
  loadProgressJsonl,
  writeOverlayFile,
  writeAuditCsv,
  DEFAULT_PROGRESS_PATH,
  DEFAULT_OVERLAY_PATH,
  DEFAULT_CSV_PATH,
} from '../../scripts/upgrade-bank-tags.mjs';
import {
  isClosedTag,
  findBannedFaultWord,
  findMathHindsightWord,
  isVaguePhysicsFirstBlade,
  DIFFICULTY_LEVELS,
  PHYSICS,
  MATH,
  getSubjectDictionary,
} from '../../src/core/taxonomy-dictionary.js';
import { isDegenerateSkeleton } from '../../src/core/reserve-bank.js';

const APPLY = process.argv.includes('--apply');
const slice = JSON.parse(fs.readFileSync('data/tag-upgrade/current_slice.json', 'utf8'));
const filesArg = process.argv.find((a) => a.startsWith('--files='));
const files = (filesArg
  ? filesArg.slice('--files='.length).split(',')
  : ['184', '194', '204', '214', '224']
).map((n) => `data/tag-upgrade/batch_rows_${n}.json`);
let rows = [];
for (const f of files) rows = rows.concat(JSON.parse(fs.readFileSync(f, 'utf8')));
if (rows.length !== slice.length) throw new Error(`rows ${rows.length} != slice ${slice.length}`);
rows.forEach((r, i) => {
  const sl = slice[i];
  if (Number(sl.questionNo) !== r.no) throw new Error(`no mismatch ${r.no} vs ${sl.questionNo}`);
});
fs.writeFileSync('data/tag-upgrade/current_ai_rows.json', JSON.stringify(rows, null, 2));

const allItems = loadBankItems();
const byId = new Map(allItems.map((it) => [it.id, it]));
const problems = [];
const records = [];
const fields = ['difficulty', 'topicDomain', 'leadModel', 'supportModels', 'tools', 'knowledgePoints', 'pitfalls', 'triggerSignals', 'skeleton', 'examOrigin'];

for (let i = 0; i < rows.length; i++) {
  const r = rows[i];
  const sl = slice[i];
  const item = byId.get(sl.id);
  const subject = item.subject === 'math' ? 'math' : 'physics';
  const dict = getSubjectDictionary(subject);
  const topicLead = new Map(dict.topics.map((t) => [t.name, new Set(t.leadModels)]));
  const res = validateAndSanitizeResult(item, { id: item.id, ...r });
  if (!res.ok || res.warnings.length) problems.push(`Q${r.no} ${JSON.stringify({ retry: res.retryReasons, warn: res.warnings })}`);
  for (const f of fields) if (!(f in r)) problems.push(`Q${r.no} missing ${f}`);
  if (!DIFFICULTY_LEVELS.includes(r.difficulty)) problems.push(`Q${r.no} bad difficulty ${r.difficulty}`);
  if (!isClosedTag(subject, 'leadModel', r.leadModel)) problems.push(`Q${r.no} bad leadModel ${r.leadModel}`);
  if (!dict.topics.some((t) => t.name === r.topicDomain)) problems.push(`Q${r.no} bad topic ${r.topicDomain}`);
  const allowed = topicLead.get(r.topicDomain);
  if (!allowed || !allowed.has(r.leadModel)) problems.push(`Q${r.no} topic-lead mismatch ${r.topicDomain}/${r.leadModel}`);
  for (const s of r.supportModels || []) if (!isClosedTag(subject, 'supportModels', s)) problems.push(`Q${r.no} bad support ${s}`);
  for (const k of ['tools', 'knowledgePoints', 'pitfalls', 'triggerSignals']) {
    if (!Array.isArray(r[k]) || r[k].length === 0) problems.push(`Q${r.no} empty ${k}`);
    for (const entry of r[k] || []) {
      if (findBannedFaultWord(entry)) problems.push(`Q${r.no} banned ${k}: ${entry}`);
      if (subject === 'math' && findMathHindsightWord(entry)) problems.push(`Q${r.no} hindsight ${k}: ${entry}`);
      if (subject === 'physics' && (k === 'pitfalls' || k === 'triggerSignals') && isVaguePhysicsFirstBlade(entry)) problems.push(`Q${r.no} vague ${k}: ${entry}`);
    }
  }
  if (isDegenerateSkeleton(r.skeleton)) problems.push(`Q${r.no} degenerate skeleton`);
  if (r.skeleton.length < 18 || r.skeleton.length > 70) problems.push(`Q${r.no} skeleton len ${r.skeleton.length}`);
  if (!APPLY) {
    records.push({ id: item.id, subject: item.subject, bookId: item.bookId, bookName: item.bookName, printedPage: item.printedPage ?? '', qKey: item.qKey, questionNo: item.questionNo || item.qKey, oldTags: res.oldTags, newTags: res.newTags, overlay: res.overlay, _warnings: res.warnings, retried: false, updatedAt: new Date().toISOString() });
  } else {
    records.push({ id: item.id, subject: item.subject, bookId: item.bookId, bookName: item.bookName, printedPage: item.printedPage ?? '', qKey: item.qKey, questionNo: item.questionNo || item.qKey, oldTags: res.oldTags, newTags: res.newTags, overlay: res.overlay, _warnings: res.warnings, retried: false, updatedAt: new Date().toISOString() });
  }
}

console.log('rows', rows.length, 'problems', problems.length);
if (problems.length) {
  console.log(problems.slice(0, 30).join('\n'));
  process.exit(1);
}
if (!APPLY) {
  console.log('VALIDATION_OK range Q' + rows[0].no + '-Q' + rows[rows.length - 1].no);
  process.exit(0);
}

const before = loadProgressJsonl(DEFAULT_PROGRESS_PATH);
for (const sl of slice) if (before.completedIds.has(sl.id)) throw new Error('already done: ' + sl.id);
appendProgressJsonl(records, DEFAULT_PROGRESS_PATH);
const progress = loadProgressJsonl(DEFAULT_PROGRESS_PATH);
const ordered = [];
const seen = new Set();
for (const it of allItems) {
  const rec = progress.byId.get(it.id);
  if (rec) { ordered.push(rec); seen.add(it.id); }
}
for (const [id, rec] of progress.byId.entries()) if (!seen.has(id)) ordered.push(rec);
const payload = writeOverlayFile(ordered, DEFAULT_OVERLAY_PATH);
writeAuditCsv(ordered, DEFAULT_CSV_PATH);
const done = new Set(ordered.map((x) => x.id));
const pending = allItems.filter((it) => !done.has(it.id));
console.log('appended', records.length, 'total', ordered.length, 'overlay upgradedCount', payload._meta.upgradedCount, 'remaining', pending.length);
console.log('next', pending[0] ? pending[0].id + ' Q' + pending[0].questionNo + ' ' + pending[0].subject : 'NONE');
