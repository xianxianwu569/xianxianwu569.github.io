/**
 * 双池检索与死代码修复 —— 回归测试
 * 验证：SOURCE_TYPES 补齐、储备题视图同构、findSimilarPastPapers 不再抛 ReferenceError、
 *       吞错空 catch 已移除、储备题永不写入任何表。
 * 运行：node tests/past-papers-dualpool.test.mjs
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { SOURCE_TYPES, reserveItemToPaperView, findSimilarPastPapers, buildQueryFromProblem } from '../src/core/past-papers.js';
import { RESERVE_SOURCE_TYPE, normalizeReserveItem, buildStemIndex } from '../src/core/reserve-bank.js';

let pass = 0;
function t(name, fn) {
  try {
    fn();
    pass++;
    console.log(`  ✓ ${name}`);
  } catch (e) {
    console.error(`  ✗ ${name}\n    ${e.message}`);
    process.exitCode = 1;
  }
}
async function at(name, fn) {
  try {
    await fn();
    pass++;
    console.log(`  ✓ ${name}`);
  } catch (e) {
    console.error(`  ✗ ${name}\n    ${e.message}`);
    process.exitCode = 1;
  }
}

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const SRC = fs.readFileSync(path.join(__dirname, '../src/core/past-papers.js'), 'utf8');
const BOOKS = JSON.parse(fs.readFileSync(path.join(__dirname, '../assets/bank/full_md_books.json'), 'utf8'));
const PHY = BOOKS.find((b) => b.subject === 'physics');

console.log('\n[1] 来源类型补齐（任务 1.3）');
t('SOURCE_TYPES 含「曾经做过的练习题」并与既有三类并列', () => {
  assert.deepEqual(SOURCE_TYPES, ['历年真题', '同步练习', '教辅精选', '曾经做过的练习题']);
  assert.equal(RESERVE_SOURCE_TYPE, '曾经做过的练习题');
  assert.equal(SOURCE_TYPES.includes(RESERVE_SOURCE_TYPE), true);
});
t('SOURCE_TYPES 与 reserve-bank 的常量同源（不重复硬编码字符串）', () => {
  assert.ok(SRC.includes("import { getReservePool, RESERVE_SOURCE_TYPE } from './reserve-bank.js'"));
});

console.log('\n[2] 死代码已修复（任务 1.1）');
/** 取 findSimilarPastPapers 函数体，并剥掉注释（避免把「已修复」说明文字误判为残留代码） */
function fnBody() {
  const start = SRC.indexOf('export async function findSimilarPastPapers');
  const m = SRC.slice(start).match(/\/\*\*\s*\r?\n\s*\*\s*导入由 MinerU/);
  const end = m ? start + m.index : -1;
  const raw = SRC.slice(start, end > start ? end : undefined);
  return raw.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/.*$/gm, '');
}
t('findSimilarPastPapers 内不再引用未定义的 subj 变量', () => {
  assert.equal(/\bsubj\b/.test(fnBody()), false, '仍存在未定义的 subj 引用');
});
t('findSimilarPastPapers 内不再引用未定义的 query 变量', () => {
  const body = fnBody();
  // 允许 query 作为局部对象名存在，但不得出现裸 query?.fingerprint / query.topic 这类原死代码写法
  assert.equal(/query\?\.fingerprint/.test(body), false);
  assert.equal(/query\.topic/.test(body), false);
});
t('吞错的空 catch 已改为 console.warn', () => {
  const body = fnBody();
  assert.equal(/catch\s*\{\s*\}/.test(body), false, '仍存在吞错空 catch');
  assert.ok(body.includes('console.warn'), '缺少 console.warn 告警');
});
t('已不再从 problems 表捞指纹（687 条本就不在那张表里）', () => {
  assert.equal(fnBody().includes("db.getAll('problems')"), false);
});
t('检索函数确实接入了 reserve-bank 双池', () => {
  assert.ok(SRC.includes('await getReservePool({ subject })'));
  assert.ok(SRC.includes('reserveItemToPaperView(it)'));
});
t('检索时排除原题本身（selfId / excludeIds）', () => {
  const body = fnBody();
  assert.ok(body.includes('excludeIds'));
  assert.ok(body.includes('selfId'));
});

console.log('\n[3] 储备题视图同构');
const item = normalizeReserveItem('001', PHY.questionMeta['001'], PHY, buildStemIndex(PHY));
const view = reserveItemToPaperView(item);

t('视图字段与 pastPapers 记录同构', () => {
  for (const k of ['id', 'subject', 'year', 'region', 'tier', 'topic', 'title', 'stem', 'modelRole', 'pitfalls', 'toolSkeleton', 'anchors', 'idea']) {
    assert.ok(k in view, `缺少字段 ${k}`);
  }
});
t('视图 isReserve 恒为 true 且标记为 transient（纯内存，不落库）', () => {
  assert.equal(view.isReserve, true);
  assert.equal(view.transient, true);
  assert.equal(view.sourceType, '曾经做过的练习题');
});
t('主角模型 / 配角 / 触发信号映射正确', () => {
  assert.equal(view.modelRole.main, '斜面滑块');
  assert.deepEqual(view.modelRole.freeConditions, item.fingerprint.triggerSignals);
  assert.deepEqual(view.pitfalls, item.fingerprint.pitfalls);
  assert.deepEqual(view.toolSkeleton, item.fingerprint.tools);
  assert.equal(view.topic, '斜面滑块');
});
t('tier 落在 1–3 区间（三阶讲义口径）', () => {
  assert.ok(view.tier >= 1 && view.tier <= 3);
});
t('退化骨架的题在视图里如实标记 skeletonMissing', () => {
  const deg = normalizeReserveItem('100', PHY.questionMeta['100'], PHY, buildStemIndex(PHY));
  assert.equal(reserveItemToPaperView(deg).skeletonMissing, true);
});
t('题干与原书解析一并带入（解析折叠展示，不剧透）', () => {
  assert.ok(view.stem.length > 0);
  assert.ok(view.analysis.length > 0);
  assert.equal(view.stem.includes('思路分析'), false);
});

console.log('\n[4] 检索入参');
t('buildQueryFromProblem 带 selfId（用于排除原题本身）', () => {
  const q = buildQueryFromProblem({
    meta: { id: 'prob-1', subject: 'physics', title: '斜面滑块静摩擦', modules: ['斜面滑块'] },
    fingerprint: { leadModel: '斜面滑块', pitfalls: ['漏F'], knowledgePoints: ['共点力平衡'] },
  });
  assert.equal(q.selfId, 'prob-1');
  assert.deepEqual(q.knowledgePoints, ['共点力平衡']);
});
t('knowledgePoints 三路兜底（指纹 / mathBook / 选择题方法总结）', () => {
  const q = buildQueryFromProblem({
    meta: { id: 'p', subject: 'math', modules: ['导数'] },
    mathBook: { knowledgePoints: ['切线方程'] },
    choice: { methodSummary: { knowledge: ['导数几何意义'] } },
  });
  assert.deepEqual(q.knowledgePoints, ['切线方程', '导数几何意义']);
});
t('无 id 时 selfId 为空串而非 undefined', () => {
  assert.equal(buildQueryFromProblem({ meta: { subject: 'physics' } }).selfId, '');
});

console.log('\n[5] 运行期不抛错');
await at('node 环境下调用检索不抛 ReferenceError（内存库为空，返回空数组）', async () => {
  const hits = await findSimilarPastPapers({ subject: 'physics', topic: '斜面滑块', queryText: '斜面' });
  assert.ok(Array.isArray(hits));
});
await at('带 fingerprint 与 excludeIds 同样不抛错', async () => {
  const hits = await findSimilarPastPapers({
    subject: 'physics',
    fingerprint: { leadModel: '斜面滑块', pitfalls: ['漏F'] },
    excludeIds: ['self'],
    limit: 0,
    boost: { pitfalls: new Set(['漏F']) },
  });
  assert.ok(Array.isArray(hits));
});

console.log(`\n通过 ${pass} 项断言`);
if (pass < 17) {
  console.error(`断言数低于预期：${pass}`);
  process.exitCode = 1;
}
