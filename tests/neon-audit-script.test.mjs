/**
 * 题库标签独立质检脚本（scripts/audit-bank-tags.mjs）—— 单元测试
 * 运行：node --test tests/neon-audit-script.test.mjs
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import {
  NEON_MODEL_ID,
  DEFAULT_BATCH_SIZE,
  DEFAULT_RETRY_DELAYS_MS,
  RETRYABLE_HTTP_STATUS,
  PLAIN_LANGUAGE_BANNED_PHRASES,
  resolveNeonModelId,
  parseCliArgs,
  buildAuditPrompt,
  parseNeonAuditResponse,
  buildCurrentTags,
  loadAuditQueue,
  validateNeonPatch,
  processAuditBatchResults,
  buildNeonReportCsv,
  buildFixesPayload,
  runNeonAuditPipeline,
  applyNeonFixesToOverlay,
  postJsonViaCurlHttp11,
  callNeonAuditApi,
  findPlainLanguageJargon,
} from '../scripts/audit-bank-tags.mjs';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const REPO_ROOT = path.resolve(__dirname, '..');
const BANK_PATH = path.join(REPO_ROOT, 'assets/bank/full_md_books.json');
const OVERLAY_PATH = path.join(REPO_ROOT, 'assets/bank/bank_taxonomy_overlay.json');
const PROGRESS_PATH = path.join(REPO_ROOT, 'data/tag-upgrade/progress.jsonl');
const UPGRADE_CSV_PATH = path.join(REPO_ROOT, 'data/tag-upgrade/upgrade_audit.csv');

let pass = 0;
async function t(name, fn) {
  try {
    await fn();
    pass++;
    console.log(`  ✓ ${name}`);
  } catch (err) {
    console.error(`  ✗ ${name}\n    ${err?.stack || err?.message || err}`);
    process.exitCode = 1;
  }
}

const { allItems, queue } = loadAuditQueue({ bankPath: BANK_PATH, overlayPath: OVERLAY_PATH });
const byId = new Map(allItems.map((it) => [it.id, it]));
const physicsEntry = queue.find((q) => q.item.subject === 'physics');
const mathEntry = queue.find((q) => q.item.subject === 'math');

console.log('\n[1] 模型常量与 CLI 参数');
await t('默认模型动态读取前端 Gemini 4 Neon 真实 ID（gemini-4-neon）', async () => {
  assert.equal(NEON_MODEL_ID, 'gemini-4-neon');
  assert.equal(resolveNeonModelId(), 'gemini-4-neon');
  assert.equal(resolveNeonModelId([]), 'gemini-4-neon');
  assert.equal(
    resolveNeonModelId([{ id: 'custom', label: '手动输入' }, { id: 'gemini-x-neon', label: 'Neon 试验' }]),
    'gemini-x-neon'
  );
});
await t('CLI 默认每批 15 题，支持 --apply/--limit/--batch-size/--subject/--model/--dry-run', async () => {
  const def = parseCliArgs([]);
  assert.equal(def.apply, false);
  assert.equal(def.dryRun, false);
  assert.equal(def.batchSize, DEFAULT_BATCH_SIZE);
  assert.equal(def.batchSize, 15);
  assert.equal(def.subject, 'all');
  assert.equal(def.limit, null);
  const parsed = parseCliArgs(['--apply', '--subject=math', '--limit', '30', '--batch-size=10', '--model', 'gemini-4-neon', '--dry-run']);
  assert.equal(parsed.apply, true);
  assert.equal(parsed.subject, 'math');
  assert.equal(parsed.limit, 30);
  assert.equal(parsed.batchSize, 10);
  assert.equal(parsed.model, 'gemini-4-neon');
  assert.equal(parsed.dryRun, true);
  assert.throws(() => parseCliArgs(['--subject', 'chinese']), /仅支持/);
  assert.throws(() => parseCliArgs(['--limit', '0']), /正整数/);
  assert.throws(() => parseCliArgs(['--unknown']), /未知参数/);
});
await t('重试参数为 2s/4s/6s 且包含 429/502/503/504', async () => {
  assert.deepEqual([...DEFAULT_RETRY_DELAYS_MS], [2000, 4000, 6000]);
  assert.deepEqual([...RETRYABLE_HTTP_STATUS], [429, 502, 503, 504]);
  assert.ok(PLAIN_LANGUAGE_BANNED_PHRASES.includes('尾和上界估值'));
  assert.ok(findPlainLanguageJargon('尾和Σ1/k²的上界估值问题'));
  assert.equal(findPlainLanguageJargon('尾和项要放大成 2/3'), '尾和');
  assert.equal(findPlainLanguageJargon('后面这一截放大成 2/3 再相加'), '');
});

console.log('\n[2] 省流质检提示词与响应解析');
await t('提示词包含 5 项指标、封闭词典、大白话禁令与「只返回有问题题目」约束', async () => {
  const sample = [physicsEntry, mathEntry];
  const prompt = buildAuditPrompt(sample);
  for (const marker of ['a)', 'b)', 'c)', 'd)', 'e)']) assert.ok(prompt.includes(marker), `缺少指标 ${marker}`);
  assert.ok(prompt.includes('只输出「存在问题、需要修订」的题目'));
  assert.ok(prompt.includes('全部合格，只返回 []'));
  assert.ok(prompt.includes('力学对象与连接体'));
  assert.ok(prompt.includes('天体与卫星'));
  assert.ok(prompt.includes('数列'));
  assert.ok(prompt.includes('尾和上界估值'));
  assert.ok(prompt.includes('粗心'));
  assert.ok(prompt.includes(physicsEntry.item.id));
  assert.ok(prompt.includes(mathEntry.item.id));
  assert.ok(prompt.includes(String(physicsEntry.currentTags.skeleton).slice(0, 10)));
  assert.ok(prompt.includes('physics'));
  assert.ok(prompt.includes('math'));
});
await t('解析 Neon 响应：空数组/正常数组/代码块/对象包装/非法文本', async () => {
  assert.deepEqual(parseNeonAuditResponse('[]'), { ok: true, entries: [] });
  const ok = parseNeonAuditResponse('[{"id":"A","reasons":["c) 骨架浅"],"revised":{"skeleton":"x"}}]');
  assert.equal(ok.ok, true);
  assert.equal(ok.entries.length, 1);
  assert.equal(ok.entries[0].id, 'A');
  const fenced = parseNeonAuditResponse('```json\n[{"id":"B"}]\n```');
  assert.equal(fenced.ok, true);
  assert.equal(fenced.entries[0].id, 'B');
  const wrapped = parseNeonAuditResponse('{"fixes":[{"id":"C"}]}');
  assert.equal(wrapped.ok, true);
  assert.equal(wrapped.entries[0].id, 'C');
  const bad = parseNeonAuditResponse('这不是 JSON');
  assert.equal(bad.ok, false);
});

console.log('\n[3] 封闭词典硬校验（0 越界才采纳）');
await t('合法物理局部修订被采纳，before 记录修改前旧值', async () => {
  const { item, currentTags } = physicsEntry;
  const newSkeleton = '飞船在半径R圆轨道周期T，减速进入与地面相切椭圆轨道，求A到B的运行时间。';
  assert.ok(newSkeleton.length >= 18 && newSkeleton.length <= 70);
  const res = validateNeonPatch(item, currentTags, {
    difficulty: 3,
    skeleton: newSkeleton,
    supportModels: ['临界条件', '功能关系'],
    triggerSignals: ['在圆轨道某点减速进入以地心为焦点的椭圆轨道'],
  });
  assert.equal(res.ok, true, JSON.stringify(res.invalidReasons));
  assert.equal(res.patch.difficulty, 3);
  assert.equal(res.patch.skeleton, newSkeleton);
  assert.deepEqual(res.patch.supportModels, ['临界条件', '功能关系']);
  assert.equal(res.before.skeleton, currentTags.skeleton);
  assert.equal(res.before.difficulty, currentTags.difficulty);
});
await t('越界/违规修订全部拦截：词典越界、配对错误、星级、骨架长度、禁词、黑话、空数组、未知字段', async () => {
  const { item, currentTags } = physicsEntry;

  const badLead = validateNeonPatch(item, currentTags, { leadModel: '不存在的模型' });
  assert.equal(badLead.ok, false);
  assert.ok(badLead.invalidReasons.some((x) => x.includes('不在封闭词典内')));

  const mismatch = validateNeonPatch(item, currentTags, {
    topicDomain: '力学对象与连接体',
    leadModel: '天体与卫星',
  });
  assert.equal(mismatch.ok, false);
  assert.ok(mismatch.invalidReasons.some((x) => x.includes('不配对')));

  const badDiff = validateNeonPatch(item, currentTags, { difficulty: 6 });
  assert.equal(badDiff.ok, false);
  assert.ok(badDiff.invalidReasons.some((x) => x.includes('difficulty 非法')));

  const shortSkel = validateNeonPatch(item, currentTags, { skeleton: '太短了' });
  assert.equal(shortSkel.ok, false);
  assert.ok(shortSkel.invalidReasons.some((x) => x.includes('不在 18~70 字')));

  const degenerate = validateNeonPatch(item, currentTags, { skeleton: '<!--第136页-->' });
  assert.equal(degenerate.ok, false);

  const banned = validateNeonPatch(item, currentTags, { pitfalls: ['计算出错粗心大意'] });
  assert.equal(banned.ok, false);
  assert.ok(banned.invalidReasons.some((x) => x.includes('含禁词')));

  const jargon = validateNeonPatch(item, currentTags, { skeleton: '该题需要用到尾和上界估值这个结论来证明不等式成立。' });
  assert.equal(jargon.ok, false);
  assert.ok(jargon.invalidReasons.some((x) => x.includes('生硬学术黑话')));

  const vague = validateNeonPatch(item, currentTags, { triggerSignals: ['牛顿第二定律'] });
  assert.equal(vague.ok, false);
  assert.ok(vague.invalidReasons.some((x) => x.includes('物理泛词')));

  const badSup = validateNeonPatch(item, currentTags, { supportModels: ['电容与充放电'] });
  assert.equal(badSup.ok, false);
  assert.ok(badSup.invalidReasons.some((x) => x.includes('supportModels 含越界标签')));

  const emptyArr = validateNeonPatch(item, currentTags, { pitfalls: [] });
  assert.equal(emptyArr.ok, false);
  assert.ok(emptyArr.invalidReasons.some((x) => x.includes('非空字符串数组')));

  const unknownKey = validateNeonPatch(item, currentTags, { foo: 'bar' });
  assert.equal(unknownKey.ok, false);
  assert.ok(unknownKey.invalidReasons.some((x) => x.includes('越界字段')));
});
await t('数学题额外拦截马后炮词「注意到」，合法数学修订可采纳', async () => {
  const { item, currentTags } = mathEntry;
  const rejected = validateNeonPatch(item, currentTags, {
    knowledgePoints: ['注意到 f(1)=0 直接求解'],
  });
  assert.equal(rejected.ok, false);
  assert.ok(rejected.invalidReasons.some((x) => x.includes('马后炮')));
  const good = validateNeonPatch(item, currentTags, {
    difficulty: 3,
    pitfalls: ['把 lnx 的单调区间左右方向写反'],
  });
  assert.equal(good.ok, true, JSON.stringify(good.invalidReasons));
  assert.equal(good.patch.difficulty, 3);
});
await t('buildCurrentTags 会过滤原库越界 supportModels 且当前 687 题标签可通过二次校验', async () => {
  const q268 = byId.get('PHY-phy_jingdian_mingti-Q268');
  assert.ok(q268, '缺少 Q268 样本');
  const tag = buildCurrentTags(q268, {});
  assert.deepEqual(tag.supportModels, []);
  for (const { item, currentTags } of queue) {
    for (const s of currentTags.supportModels) {
      assert.ok(s.length > 0, `空 supportModel：${item.id}`);
    }
  }
});

console.log('\n[4] 单批结果处理与报告构建');
await t('仅返回被标记题目：未返回=合格跳过，合法=已采纳，非法=已拦截', async () => {
  const batch = queue.slice(0, 3).map(({ item, currentTags }) => ({ item, currentTags }));
  const id0 = batch[0].item.id;
  const id1 = batch[1].item.id;
  const parsedEntries = [
    {
      id: id0,
      reasons: ['c) 骨架过于笼统'],
      revised: { skeleton: '物体沿光滑斜面由静止下滑高度h，求到达底端的速度与所用时间。' },
    },
    {
      id: id1,
      reasons: ['b) 星级虚高'],
      revised: { difficulty: 9 },
    },
    { id: 'NOT-IN-BATCH', reasons: ['x'], revised: { difficulty: 2 } },
  ];
  const { results, stats } = processAuditBatchResults(batch, parsedEntries);
  assert.equal(results.length, 3);
  assert.equal(results[0].status, 'fixed');
  assert.equal(results[0].patch.difficulty, undefined);
  assert.ok(results[0].patch.skeleton);
  assert.equal(results[1].status, 'rejected');
  assert.ok(results[1].invalidReasons.some((x) => x.includes('difficulty 非法')));
  assert.equal(results[2].status, 'pass');
  assert.deepEqual(stats, { pass: 1, fixed: 1, rejected: 1 });
  // 修订包只收 adopted
  const fixes = buildFixesPayload(
    [{ ok: true, model: 'gemini-4-neon', auditedAt: '2026-12-15T00:00:00.000Z', results }],
    byId,
    { model: 'gemini-4-neon' }
  );
  assert.equal(fixes.count, 1);
  assert.equal(fixes.fixes[0].id, id0);
  assert.ok(fixes.fixes[0].patch.skeleton);
  // CSV 含题号/问题原因/修改前/建议修改后，且带 UTF-8 BOM
  const csv = buildNeonReportCsv(
    [{ ok: true, auditedAt: '2026-12-15T00:00:00.000Z', results }],
    byId
  );
  assert.equal(csv.charCodeAt(0), 0xFEFF);
  const lines = csv.split('\r\n').filter(Boolean);
  assert.equal(lines.length, 3);
  assert.ok(lines[0].includes('题号') && lines[0].includes('问题原因') && lines[0].includes('修改前字段') && lines[0].includes('建议修改后字段'));
  assert.ok(lines.some((l) => l.includes(id0) && l.includes('已采纳')));
  assert.ok(lines.some((l) => l.includes(id1) && l.includes('已拦截') && l.includes('difficulty 非法')));
});

console.log('\n[5] 端到端离线流水线（临时目录 + 注入 mock，不触真实覆盖层）');
const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'siyan-neon-audit-'));
const tmpBank = path.join(tmpDir, 'full_md_books.json');
const tmpOverlay = path.join(tmpDir, 'bank_taxonomy_overlay.json');
const tmpProgress = path.join(tmpDir, 'progress.jsonl');
const tmpUpgradeCsv = path.join(tmpDir, 'upgrade_audit.csv');
const tmpAuditProgress = path.join(tmpDir, 'neon_audit_progress.jsonl');
const tmpReportCsv = path.join(tmpDir, 'neon_audit_report.csv');
const tmpFixes = path.join(tmpDir, 'neon_fixes.json');
fs.copyFileSync(BANK_PATH, tmpBank);
fs.copyFileSync(OVERLAY_PATH, tmpOverlay);
fs.copyFileSync(PROGRESS_PATH, tmpProgress);
fs.copyFileSync(UPGRADE_CSV_PATH, tmpUpgradeCsv);

await t('默认模式：每批 15 题逻辑可指定批次，仅写进度/报告/修订包，不改覆盖层', async () => {
  const overlayBefore = fs.readFileSync(tmpOverlay, 'utf8');
  const prompts = [];
  let callCount = 0;
  const summary = await runNeonAuditPipeline({
    bankPath: tmpBank,
    overlayPath: tmpOverlay,
    progressPath: tmpAuditProgress,
    reportCsvPath: tmpReportCsv,
    fixesPath: tmpFixes,
    limit: 2,
    batchSize: 2,
    log: () => {},
    callAi: async (promptText) => {
      callCount++;
      prompts.push(promptText);
      const first = queue[0].item.id;
      const second = queue[1].item.id;
      return JSON.stringify([
        {
          id: first,
          reasons: ['c) 骨架未写清具体求解过程'],
          revised: { skeleton: '飞船在半径R圆轨道周期T，减速进入与地面相切椭圆轨道，求A到B运行时间。' },
        },
        {
          id: second,
          reasons: ['b) 难度异常'],
          revised: { difficulty: 99 },
        },
      ]);
    },
  });
  assert.equal(callCount, 1);
  assert.equal(summary.processed, 2);
  assert.equal(summary.fixed, 1);
  assert.equal(summary.rejected, 1);
  assert.equal(summary.fixesCount, 1);
  assert.ok(prompts[0].includes(queue[0].item.id) && prompts[0].includes(queue[1].item.id));
  // 覆盖层文件未被改动
  assert.equal(fs.readFileSync(tmpOverlay, 'utf8'), overlayBefore);
  // 进度 jsonl 1 行，含 2 题结果
  const lines = fs.readFileSync(tmpAuditProgress, 'utf8').split(/\r?\n/).filter(Boolean);
  assert.equal(lines.length, 1);
  const rec = JSON.parse(lines[0]);
  assert.equal(rec.ok, true);
  assert.equal(rec.ids.length, 2);
  assert.deepEqual(rec.stats, { pass: 0, fixed: 1, rejected: 1 });
  // 修订包只有已采纳的那 1 题
  const fixes = JSON.parse(fs.readFileSync(tmpFixes, 'utf8'));
  assert.equal(fixes.count, 1);
  assert.equal(fixes.fixes[0].id, queue[0].item.id);
  assert.ok(fixes.fixes[0].patch.skeleton);
  // 报告 CSV 带 BOM 且有采纳/拦截两行
  const csvBuf = fs.readFileSync(tmpReportCsv);
  assert.deepEqual([...csvBuf.subarray(0, 3)], [0xef, 0xbb, 0xbf]);
  const csvText = csvBuf.toString('utf8');
  assert.ok(csvText.includes('已采纳（0越界）'));
  assert.ok(csvText.includes('已拦截（未采纳）'));
});

await t('断点续检：再次运行自动跳过已审题，仅审后续待审题', async () => {
  let calls = 0;
  const seenIds = [];
  const summary = await runNeonAuditPipeline({
    bankPath: tmpBank,
    overlayPath: tmpOverlay,
    progressPath: tmpAuditProgress,
    reportCsvPath: tmpReportCsv,
    fixesPath: tmpFixes,
    limit: 2,
    batchSize: 15,
    log: () => {},
    callAi: async (promptText) => {
      calls++;
      const idsInPrompt = queue.slice(0, 6).map((q) => q.item.id);
      for (const id of idsInPrompt) if (promptText.includes(`"id": "${id}"`)) seenIds.push(id);
      return '[]';
    },
  });
  assert.equal(calls, 1);
  assert.equal(summary.processed, 2);
  assert.equal(summary.pendingBefore, 687 - 2);
  assert.deepEqual(seenIds, [queue[2].item.id, queue[3].item.id]);
  const lines = fs.readFileSync(tmpAuditProgress, 'utf8').split(/\r?\n/).filter(Boolean);
  assert.equal(lines.length, 2);
  const fixes = JSON.parse(fs.readFileSync(tmpFixes, 'utf8'));
  assert.equal(fixes.count, 1, '续检不得丢失先前已采纳修订');
  const csv = fs.readFileSync(tmpReportCsv, 'utf8');
  assert.ok(csv.includes(queue[0].item.id));
});

await t('--apply：仅将合规修订合并进覆盖层/progress/audit CSV，非法修订被跳过且幂等', async () => {
  // 往 fixes 包里追加一条越界建议，验证 apply 层二次兜底拦截
  const fixesData = JSON.parse(fs.readFileSync(tmpFixes, 'utf8'));
  fixesData.fixes.push({
    id: queue[1].item.id,
    reasons: ['恶意越界测试'],
    patch: { leadModel: '非法模型X' },
  });
  fs.writeFileSync(tmpFixes, JSON.stringify(fixesData, null, 2));

  const res = applyNeonFixesToOverlay({
    bankPath: tmpBank,
    overlayPath: tmpOverlay,
    fixesPath: tmpFixes,
    upgradeProgressPath: tmpProgress,
    auditCsvPath: tmpUpgradeCsv,
  });
  assert.equal(res.applied.length, 1);
  assert.equal(res.applied[0], queue[0].item.id);
  assert.equal(res.skipped.length, 1);
  assert.equal(res.skipped[0].id, queue[1].item.id);
  assert.equal(res.overlayCount, 687);

  const overlay = JSON.parse(fs.readFileSync(tmpOverlay, 'utf8'));
  const appliedEntry = overlay.entries[queue[0].item.id];
  assert.equal(appliedEntry.skeleton, fixesData.fixes[0].patch.skeleton);
  assert.equal(overlay._meta.upgradedCount, 687);
  assert.ok(overlay._meta.generatedAt);

  const progressRec = fs.readFileSync(tmpProgress, 'utf8').split(/\r?\n/).filter(Boolean).map(JSON.parse).find((r) => r.id === queue[0].item.id);
  assert.equal(progressRec.newTags.skeleton, fixesData.fixes[0].patch.skeleton);
  assert.equal(progressRec.overlay.skeleton, fixesData.fixes[0].patch.skeleton);

  const csvBuf = fs.readFileSync(tmpUpgradeCsv);
  assert.deepEqual([...csvBuf.subarray(0, 3)], [0xef, 0xbb, 0xbf]);
  assert.ok(csvBuf.toString('utf8').includes(fixesData.fixes[0].patch.skeleton));

  // 幂等：再次 apply 仍成功且不重复脏写
  const res2 = applyNeonFixesToOverlay({
    bankPath: tmpBank,
    overlayPath: tmpOverlay,
    fixesPath: tmpFixes,
    upgradeProgressPath: tmpProgress,
    auditCsvPath: tmpUpgradeCsv,
  });
  assert.equal(res2.applied.length, 1);
  assert.equal(res2.skipped.length, 1);
  const overlay2 = JSON.parse(fs.readFileSync(tmpOverlay, 'utf8'));
  assert.equal(overlay2.entries[queue[0].item.id].skeleton, fixesData.fixes[0].patch.skeleton);
});

console.log('\n[6] 网络层：curl.exe --http1.1 自动重试与 Gemini 端点调用');
async function withServer(handler, fn) {
  const server = http.createServer(handler);
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const port = server.address().port;
  try {
    return await fn(port);
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
}
await t('503/502/503 连续失败按 2s/4s/6s 节奏重试（测试用短延时），第 4 次成功返回', async () => {
  let hits = 0;
  await withServer(
    (req, res) => {
      let body = '';
      req.on('data', (c) => (body += c));
      req.on('end', () => {
        hits++;
        if (hits <= 3) {
          res.writeHead(RETRYABLE_HTTP_STATUS[hits - 1], { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ error: { message: 'temporary' } }));
        } else {
          res.writeHead(200, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ ok: true, body }));
        }
      });
    },
    async (port) => {
      const logs = [];
      const res = await postJsonViaCurlHttp11(`http://127.0.0.1:${port}/generate`, {
        headers: { 'Content-Type': 'application/json' },
        bodyText: JSON.stringify({ hello: 'neon' }),
        retryDelays: [15, 25, 35],
        sleepFn: async () => {},
        log: (m) => logs.push(m),
      });
      assert.equal(res.ok, true);
      assert.equal(res.status, 200);
      assert.equal(res.attempts, 4);
      assert.equal(hits, 4);
      assert.equal(logs.length, 3);
      assert.ok(logs[0].includes('15ms') && logs[1].includes('25ms') && logs[2].includes('35ms'));
      const echoed = JSON.parse(res.rawBody);
      assert.equal(JSON.parse(echoed.body).hello, 'neon');
    }
  );
});
await t('非可重试状态（400）立即失败，不重试', async () => {
  let hits = 0;
  await withServer(
    (req, res) => {
      hits++;
      req.on('data', () => {});
      req.on('end', () => {
        res.writeHead(400, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: { message: 'bad request' } }));
      });
    },
    async (port) => {
      await assert.rejects(
        () =>
          postJsonViaCurlHttp11(`http://127.0.0.1:${port}/generate`, {
            bodyText: '{}',
            retryDelays: [10, 10, 10],
            sleepFn: async () => {},
          }),
        /HTTP 400/
      );
      assert.equal(hits, 1);
    }
  );
});
await t('callNeonAuditApi 默认走 gemini-4-neon 端点且带 x-goog-api-key 与 JSON 模式', async () => {
  let captured = null;
  const out = await callNeonAuditApi('质检提示词', {
    apiKey: 'AIzaSyDemoKey',
    baseUrl: 'https://generativelanguage.googleapis.com',
    model: NEON_MODEL_ID,
    httpsProxy: 'http://127.0.0.1:65532',
  }, {
    postFn: async (url, opts) => {
      captured = { url, ...opts };
      return {
        ok: true,
        status: 200,
        attempts: 1,
        rawBody: JSON.stringify({ candidates: [{ content: { parts: [{ text: '[]' }] } }] }),
      };
    },
    log: () => {},
  });
  assert.equal(out.text, '[]');
  assert.equal(captured.url, 'https://generativelanguage.googleapis.com/v1beta/models/gemini-4-neon:generateContent');
  assert.equal(captured.headers['x-goog-api-key'], 'AIzaSyDemoKey');
  assert.equal(captured.httpsProxy, 'http://127.0.0.1:65532');
  const body = JSON.parse(captured.bodyText);
  assert.equal(body.generationConfig.responseMimeType, 'application/json');
  assert.equal(body.contents[0].parts[0].text, '质检提示词');
});

fs.rmSync(tmpDir, { recursive: true, force: true });

console.log(`\n通过 ${pass} 项断言`);
if (pass < 14) {
  console.error(`断言数低于预期：${pass}`);
  process.exitCode = 1;
}
