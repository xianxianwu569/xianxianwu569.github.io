import fs from 'node:fs';
import { loadBankItems, validateAndSanitizeResult } from '../../scripts/upgrade-bank-tags.mjs';
import {
  isClosedTag,
  findBannedFaultWord,
  findMathHindsightWord,
  isVaguePhysicsFirstBlade,
  DIFFICULTY_LEVELS,
  getSubjectDictionary,
} from '../../src/core/taxonomy-dictionary.js';
import { isDegenerateSkeleton } from '../../src/core/reserve-bank.js';

const all = loadBankItems();
const byId = new Map(all.map((it) => [it.id, it]));
const rows = fs.readFileSync('data/tag-upgrade/progress.jsonl', 'utf8').split(/\r?\n/).filter(Boolean).map(JSON.parse);
let prob = 0;
for (const r of rows) {
  const item = byId.get(r.id);
  const sub = item.subject === 'math' ? 'math' : 'physics';
  const dict = getSubjectDictionary(sub);
  const t = r.newTags;
  if (!t) { prob++; console.log(r.id, 'no newTags'); continue; }
  if (!DIFFICULTY_LEVELS.includes(t.difficulty)) { prob++; console.log(r.id, 'bad difficulty', t.difficulty); }
  if (!isClosedTag(sub, 'leadModel', t.leadModel)) { prob++; console.log(r.id, 'bad lead', t.leadModel); }
  if (!dict.topics.some((x) => x.name === t.topicDomain)) { prob++; console.log(r.id, 'bad topic', t.topicDomain); }
  const tl = dict.topics.find((x) => x.name === t.topicDomain);
  if (!tl || !tl.leadModels.includes(t.leadModel)) { prob++; console.log(r.id, 'topic-lead mismatch', t.topicDomain, '/', t.leadModel); }
  for (const s of t.supportModels || []) if (!isClosedTag(sub, 'supportModels', s)) { prob++; console.log(r.id, 'bad sup', s); }
  for (const k of ['tools', 'knowledgePoints', 'pitfalls', 'triggerSignals']) {
    if (!Array.isArray(t[k]) || t[k].length === 0) { prob++; console.log(r.id, 'empty', k); continue; }
    for (const e of t[k]) {
      if (findBannedFaultWord(e)) { prob++; console.log(r.id, 'banned', k, e); }
      if (sub === 'math' && findMathHindsightWord(e)) { prob++; console.log(r.id, 'hindsight', k, e); }
      if (sub === 'physics' && (k === 'pitfalls' || k === 'triggerSignals') && isVaguePhysicsFirstBlade(e)) { prob++; console.log(r.id, 'vague', k, e); }
    }
  }
  if (isDegenerateSkeleton(t.skeleton)) { prob++; console.log(r.id, 'degenerate sk'); }
  if (!t.skeleton || t.skeleton.length < 18 || t.skeleton.length > 70) { prob++; console.log(r.id, 'sk len', t.skeleton && t.skeleton.length); }
}
console.log('全库校验 problems =', prob, '/', rows.length);

const ov = JSON.parse(fs.readFileSync('assets/bank/bank_taxonomy_overlay.json', 'utf8'));
console.log('overlay._meta.upgradedCount', ov._meta.upgradedCount, 'entries', Object.keys(ov.entries).length);
const csv = fs.readFileSync('data/tag-upgrade/upgrade_audit.csv');
console.log('csv BOM', csv[0] === 0xEF && csv[1] === 0xBB && csv[2] === 0xBF, 'lines', csv.toString('utf8').split(/\r?\n/).filter(Boolean).length);
