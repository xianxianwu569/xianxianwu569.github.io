/**
 * 外置只读覆盖层 10 字段白名单扩容 + 687 题批量标签升级脚本 —— 单元测试
 * 运行：node --test tests/bank-overlay-and-upgrade.test.mjs
 */
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import {
  DICTIONARY_VERSION,
  BANK_OVERLAY_FIELDS,
  createEmptyOverlayEntry,
  isClosedTag,
  BANNED_FAULT_WORDS,
  PHYSICS_BANNED_VAGUE_FIRST_BLADES,
  MATH_BANNED_HINDSIGHT_WORDS,
} from '../src/core/taxonomy-dictionary.js';

import {
  applyTaxonomyOverlay,
  fetchTaxonomyOverlay,
  TAXONOMY_OVERLAY_URLS,
} from '../src/core/reserve-bank.js';

import { scoreCandidate, DIM_WEIGHTS } from '../src/core/similarity.js';

import {
  parseCliArgs,
  validateAndSanitizeResult,
  processBatchWithRetry,
  loadProgressJsonl,
  appendProgressJsonl,
  buildOverlayFilePayload,
  buildAuditCsv,
  AUDIT_CSV_HEADERS,
  runUpgradePipeline,
  DEFAULT_BANK_PATH,
  VERTEX_EXPRESS_BASE_URL,
  isVertexExpressKey,
  buildGeminiEndpoint,
  resolveApiConfig,
  postJsonWithOptionalProxy,
  resolveProxyUrl,
  normalizeGeminiDevKey,
  DEFAULT_MODEL,
} from '../scripts/upgrade-bank-tags.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');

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

console.log('\n[1] BANK_OVERLAY_FIELDS 10 字段扩容与 applyTaxonomyOverlay 兼容/防误覆盖');
await t('BANK_OVERLAY_FIELDS 扩容为 10 项且包含 pitfalls / triggerSignals / examOrigin', async () => {
  assert.equal(BANK_OVERLAY_FIELDS.length, 10);
  for (const required of [
    'topicDomain',
    'leadModel',
    'supportModels',
    'tools',
    'knowledgePoints',
    'pitfalls',
    'triggerSignals',
    'difficulty',
    'skeleton',
    'examOrigin',
  ]) {
    assert.ok(BANK_OVERLAY_FIELDS.includes(required), `缺少白名单字段：${required}`);
  }
  const empty = createEmptyOverlayEntry();
  assert.deepEqual(Object.keys(empty).sort(), [...BANK_OVERLAY_FIELDS].sort());
  assert.deepEqual(empty.pitfalls, []);
  assert.deepEqual(empty.triggerSignals, []);
  assert.equal(empty.examOrigin, null);
});

await t('applyTaxonomyOverlay 正确归一化合并 pitfalls / triggerSignals / examOrigin，且不以空值覆盖原库非空值', async () => {
  const items = [
    {
      id: 'PHY-TEST-001',
      bookId: 'mdbook-full-phy-jingdian',
      qKey: '100',
      subject: 'physics',
      skeletonMissing: true,
      fingerprint: {
        leadModel: '竖直面圆周',
        supportModels: ['临界条件'],
        tools: ['向心力方程'],
        knowledgePoints: [],
        pitfalls: ['原有易错坑点'],
        triggerSignals: ['原有触发信号'],
        examOrigin: '原有出处',
        difficulty: 3,
        skeleton: '',
      },
    },
    {
      id: 'PHY-TEST-002',
      bookId: 'mdbook-full-phy-jingdian',
      qKey: '101',
      subject: 'physics',
      fingerprint: {
        leadModel: '传送带',
        pitfalls: ['原坑点保留'],
        triggerSignals: ['原信号保留'],
        examOrigin: '2023全国乙卷',
        difficulty: 3,
      },
    },
  ];

  // 1) 新覆盖层：按 id 映射，字符串/数组类型归一化，写入 3 个新字段
  const overlayJson = {
    schemaVersion: 'v2',
    _meta: { dictionaryVersion: DICTIONARY_VERSION, upgradedCount: 2 },
    entries: {
      'PHY-TEST-001': {
        pitfalls: ['共速瞬间滑动摩擦力突变易漏判', '共速瞬间滑动摩擦力突变易漏判', '  '],
        triggerSignals: '物体轻放于匀速倾斜传送带顶端',
        examOrigin: '2025年新课标卷物理第24题',
        knowledgePoints: ['牛顿第二定律与传送带临界'],
        skeleton: '小物块轻放于匀速倾斜传送带，判断共速后摩擦方向与位移',
        difficulty: 4,
      },
      // 2) 空数组/空字符串/null 不得抹掉原库已有非空值
      'PHY-TEST-002': {
        pitfalls: [],
        triggerSignals: ['   '],
        examOrigin: '  ',
        difficulty: '',
      },
    },
  };

  applyTaxonomyOverlay(items, overlayJson);

  assert.deepEqual(items[0].fingerprint.pitfalls, ['共速瞬间滑动摩擦力突变易漏判']);
  assert.deepEqual(items[0].fingerprint.triggerSignals, ['物体轻放于匀速倾斜传送带顶端']);
  assert.equal(items[0].fingerprint.examOrigin, '2025年新课标卷物理第24题');
  assert.deepEqual(items[0].fingerprint.knowledgePoints, ['牛顿第二定律与传送带临界']);
  assert.equal(items[0].fingerprint.difficulty, 4);
  assert.equal(items[0].skeletonMissing, false);

  // 原库非空值未被空覆盖层擦除
  assert.deepEqual(items[1].fingerprint.pitfalls, ['原坑点保留']);
  assert.deepEqual(items[1].fingerprint.triggerSignals, ['原信号保留']);
  assert.equal(items[1].fingerprint.examOrigin, '2023全国乙卷');
  assert.equal(items[1].fingerprint.difficulty, 3);
});

await t('100% 向后兼容旧 7 字段覆盖层文件，且 fetchTaxonomyOverlay 在文件不存在时静默返回空对象', async () => {
  const legacyItems = [
    {
      id: 'OLD-1',
      bookId: 'phy_bk',
      qKey: '001',
      subject: 'physics',
      fingerprint: { leadModel: '旧模型', difficulty: 3 },
    },
  ];
  // 模拟旧版仅 7 字段、按 bookId::qKey 映射、不含 pitfalls/triggerSignals/examOrigin 的覆盖层
  applyTaxonomyOverlay(legacyItems, {
    'phy_bk::001': {
      topicDomain: '力学对象与连接体',
      leadModel: '传送带',
      supportModels: ['相对运动'],
      tools: ['动能定理'],
      knowledgePoints: ['摩擦力做功'],
      difficulty: 4,
      skeleton: '滑块冲上逆向传送带后折返，求划痕长度与生热',
    },
  });
  assert.equal(legacyItems[0].fingerprint.leadModel, '传送带');
  assert.deepEqual(legacyItems[0].fingerprint.pitfalls, []);
  assert.deepEqual(legacyItems[0].fingerprint.triggerSignals, []);
  assert.equal(legacyItems[0].fingerprint.examOrigin, '');

  // 模拟 404 不存在文件时静默跳过不抛错
  const origFetch = globalThis.fetch;
  try {
    globalThis.fetch = async () => ({ ok: false, status: 404, json: async () => ({}) });
    const missingRes = await fetchTaxonomyOverlay();
    assert.deepEqual(missingRes, {});

    // 模拟网络异常也静默返回 {}
    globalThis.fetch = async () => {
      throw new Error('ENOENT');
    };
    const errRes = await fetchTaxonomyOverlay();
    assert.deepEqual(errRes, {});
  } finally {
    globalThis.fetch = origFetch;
  }

  // 验证仓库中已存在与 reserve-bank.js 约定的外置覆盖层文件且合法可读
  const diskOverlayPath = path.join(ROOT, TAXONOMY_OVERLAY_URLS[0].replace(/^\.\//, ''));
  assert.ok(fs.existsSync(diskOverlayPath), `约定覆盖层文件不存在：${diskOverlayPath}`);
  const parsedDisk = JSON.parse(fs.readFileSync(diskOverlayPath, 'utf8'));
  assert.ok(Array.isArray(parsedDisk.overlayFields) && parsedDisk.overlayFields.length === 10);
});

console.log('\n[2] 覆盖层 pitfalls / triggerSignals 直接参与 similarity.js 35 分权重打分');
await t('applyTaxonomyOverlay 写入 pitfalls & triggerSignals 后，similarity.js 坑点/信号 35 分权重完整生效', async () => {
  assert.equal(DIM_WEIGHTS.pitfall, 35);

  const query = {
    fingerprint: {
      leadModel: '带电粒子在磁场圆周',
      supportModels: ['磁场找圆心'],
      pitfalls: ['带电粒子在圆形边界磁场中沿半径入射必沿半径出射易忘', '洛伦兹力方向左手定则漏判负电荷'],
      triggerSignals: ['粒子垂直射入圆形匀强磁场区域', '求粒子在磁场中运动的最长时间'],
      tools: ['几何找圆心', '周期公式'],
      knowledgePoints: ['洛伦兹力充当向心力'],
      difficulty: 4,
    },
  };

  const cand = {
    id: 'PHY-SIM-001',
    bookId: 'mdbook-full-phy-jingdian',
    qKey: '210',
    subject: 'physics',
    fingerprint: {
      leadModel: '带电粒子在磁场圆周',
      supportModels: ['磁场找圆心'],
      pitfalls: ['无关的旧模板坑点'],
      triggerSignals: ['第八章 磁场'],
      tools: ['几何找圆心', '周期公式'],
      knowledgePoints: ['洛伦兹力充当向心力'],
      difficulty: 4,
    },
  };

  const before = scoreCandidate(query, cand);
  assert.equal(before.dims.pitfall.pct, 0, '叠加覆盖层前坑点/信号维度应为 0 分');
  assert.equal(before.matchPct, 65, '叠加前仅模型35+方法20+难度10=65分');

  // 叠加外置覆盖层，补入精准 pitfalls / triggerSignals / examOrigin
  applyTaxonomyOverlay([cand], {
    'PHY-SIM-001': {
      pitfalls: ['带电粒子在圆形边界磁场中沿半径入射必沿半径出射易忘', '洛伦兹力方向左手定则漏判负电荷'],
      triggerSignals: ['粒子垂直射入圆形匀强磁场区域', '求粒子在磁场中运动的最长时间'],
      examOrigin: '2024年山东高考物理第16题',
    },
  });

  const after = scoreCandidate(query, cand);
  assert.equal(after.dims.pitfall.weight, 35);
  assert.equal(after.dims.pitfall.pct, 35, '叠加覆盖层后坑点/信号维度 35 分权重必须拉满');
  assert.equal(after.matchPct, 100, '四维总分应由 65 提升至 100');
  assert.equal(cand.fingerprint.examOrigin, '2024年山东高考物理第16题');

  // 验证顽固坑点加权也能命中覆盖层注入的 pitfalls
  const partialQuery = {
    fingerprint: {
      leadModel: '带电粒子在磁场圆周',
      pitfalls: ['完全不同的查询坑点'],
      triggerSignals: ['完全不同的触发信号'],
      tools: [],
      knowledgePoints: [],
      difficulty: 4,
    },
  };
  const boosted = scoreCandidate(partialQuery, cand, {
    boost: { pitfalls: new Set(['洛伦兹力方向左手定则漏判负电荷']) },
  });
  assert.equal(boosted.dims.pitfall.boosted, true);
  assert.equal(boosted.dims.pitfall.pct, 35);
});

console.log('\n[3] 批量升级脚本：封闭词典拦截、禁词拦截与 1 次纠偏重试');
await t('validateAndSanitizeResult 严格拦截非法 leadModel / supportModels / 退化骨架 / 禁词 / 越界星级', async () => {
  const phyItem = {
    id: 'PHY-VAL-1',
    subject: 'physics',
    bookName: '高中物理经典名题精解精析（全本·1–571页）',
    printedPage: 136,
    qKey: '100',
    questionNo: '100',
    rawSkeleton: '<!--第136页-->',
    fingerprint: {
      leadModel: '竖直面圆周',
      supportModels: [],
      tools: ['运动学公式'],
      knowledgePoints: [],
      pitfalls: ['原坑点'],
      triggerSignals: ['第五章 万有引力定律'],
      difficulty: 3,
      skeleton: '',
      examOrigin: '',
    },
  };

  const badPhyAi = {
    id: 'PHY-VAL-1',
    difficulty: 9, // 越界，需夹取为 5 并告警
    topicDomain: '瞎编大专题',
    leadModel: '自造不存在物理模型', // 非封闭词典，必须拦截且绝不写入 overlay
    supportModels: ['临界条件', '瞎编配角接口'], // 仅放行合法的「临界条件」
    tools: ['向心力方程', '粗心大意算错'], // 拦截全局禁词
    knowledgePoints: ['万有引力与圆周临界'],
    pitfalls: ['学生粗心漏看最高点最小速度', '轻绳与轻杆最高点临界速度条件混淆'], // 拦截含「粗心」项
    triggerSignals: ['受力分析', '第五章 万有引力定律', '轻杆连接小球在竖直面做圆周过最高点'], // 拦截物理泛词「受力分析」与章节名
    skeleton: '<!--第136页-->', // 退化页码骨架必须拦截
    examOrigin: '无',
  };

  const res = validateAndSanitizeResult(phyItem, badPhyAi);
  assert.equal(res.ok, false);
  assert.ok(res.retryReasons.length >= 5);
  assert.equal(res.overlay.leadModel, undefined, '非法 leadModel 绝不能写入 overlay');
  assert.equal(res.newTags.leadModel, '竖直面圆周', '非法 leadModel 应保留原值');
  assert.deepEqual(res.overlay.supportModels, ['临界条件'], '非法 supportModels 项必须被剔除');
  assert.equal(res.overlay.difficulty, 5, 'difficulty=9 必须被 DIFFICULTY_SCALE 夹取为 5');
  assert.equal(res.overlay.skeleton, undefined, '退化骨架绝不能写入 overlay');
  assert.deepEqual(res.overlay.pitfalls, ['轻绳与轻杆最高点临界速度条件混淆']);
  assert.deepEqual(res.overlay.triggerSignals, ['轻杆连接小球在竖直面做圆周过最高点']);
  assert.ok(res.warnings.some((w) => w.includes('leadModel')));
  assert.ok(res.warnings.some((w) => w.includes('粗心') || w.includes('全局禁词')));
  assert.ok(res.warnings.some((w) => w.includes('物理泛词')));

  // 确认测试覆盖的禁词来自词典本身（非硬编码）
  assert.ok(BANNED_FAULT_WORDS.includes('粗心'));
  assert.ok(PHYSICS_BANNED_VAGUE_FIRST_BLADES.includes('受力分析'));
  assert.ok(MATH_BANNED_HINDSIGHT_WORDS.includes('注意到'));

  // 数学马后炮禁词拦截
  const mathItem = {
    id: 'MATH-VAL-1',
    subject: 'math',
    bookName: '数心引力一轮第二册·导数',
    printedPage: 4,
    qKey: '4:2',
    questionNo: '2',
    rawSkeleton: '已知 f(x)=e^x-ax，求恒成立参数范围',
    fingerprint: {
      leadModel: '导数-恒成立与能成立',
      supportModels: [],
      tools: ['构造函数'],
      knowledgePoints: [],
      pitfalls: ['端点漏讨论'],
      triggerSignals: ['恒成立'],
      difficulty: 3,
      skeleton: '已知 f(x)=e^x-ax，求恒成立参数范围',
      examOrigin: '',
    },
  };

  const badMathAi = {
    id: 'MATH-VAL-1',
    difficulty: 4,
    topicDomain: '导数与不等式',
    leadModel: '导数恒成立与能成立',
    supportModels: ['参数分离'],
    tools: ['求导判单调'],
    knowledgePoints: ['利用导数研究函数恒成立'],
    pitfalls: ['不难发现端点处导数为零易漏判'], // 含数学马后炮禁词「不难发现」
    triggerSignals: ['注意到式子含 e^x 与 x 同构'], // 含数学马后炮禁词「注意到」
    skeleton: '易知令 g(x)=e^x-ax 求最值', // 含数学马后炮禁词「易知」
    examOrigin: '2024 福建优质大联考 19',
  };

  const mRes = validateAndSanitizeResult(mathItem, badMathAi);
  assert.equal(mRes.ok, false);
  assert.equal(mRes.overlay.leadModel, '导数恒成立与能成立');
  assert.equal(isClosedTag('math', 'leadModel', mRes.overlay.leadModel), true);
  assert.equal(mRes.overlay.pitfalls, undefined, '全部命中马后炮禁词的 pitfalls 绝不能写入');
  assert.equal(mRes.overlay.triggerSignals, undefined, '全部命中马后炮禁词的 triggerSignals 绝不能写入');
  assert.equal(mRes.overlay.skeleton, undefined, '含马后炮禁词的 skeleton 绝不能写入');
  assert.equal(mRes.overlay.examOrigin, '2024 福建优质大联考 19');
  assert.ok(mRes.warnings.some((w) => w.includes('马后炮')));
});

await t('processBatchWithRetry 对越界题自动重试纠偏 1 次；仍违规的字段绝不写入并记入 _warnings', async () => {
  const itemFixable = {
    id: 'PHY-R-1',
    subject: 'physics',
    bookName: '物理书',
    printedPage: 10,
    qKey: '10',
    questionNo: '10',
    rawSkeleton: '<!--第10页-->',
    fingerprint: { leadModel: '无模型', supportModels: [], tools: [], knowledgePoints: [], pitfalls: [], triggerSignals: [], difficulty: 3, skeleton: '' },
  };
  const itemStillBad = {
    id: 'PHY-R-2',
    subject: 'physics',
    bookName: '物理书',
    printedPage: 11,
    qKey: '11',
    questionNo: '11',
    rawSkeleton: '<!--第11页-->',
    fingerprint: { leadModel: '传送带', supportModels: [], tools: [], knowledgePoints: [], pitfalls: [], triggerSignals: [], difficulty: 3, skeleton: '' },
  };

  const calls = [];
  const mockAi = async (prompt, meta) => {
    calls.push({ attempt: meta.attempt, ids: meta.items.map((x) => x.id), prompt });
    if (meta.attempt === 1) {
      // 两题首轮都出越界 leadModel
      return JSON.stringify([
        {
          id: 'PHY-R-1',
          difficulty: 2,
          topicDomain: '原子物理与无模型专项',
          leadModel: '无模型', // 旧称越界，应为「无模型题」
          supportModels: ['图像斜率'],
          tools: ['v-t图像分析'],
          knowledgePoints: ['匀变速直线运动图像'],
          pitfalls: ['忽略速度反向点导致位移与路程混淆'],
          triggerSignals: ['题目给出 v-t 图像且出现折返'],
          skeleton: '由分段 v-t 图像求物体折返时刻与总位移',
          examOrigin: '',
        },
        {
          id: 'PHY-R-2',
          difficulty: 3,
          topicDomain: '力学对象与连接体',
          leadModel: '非法自造传送带模型',
          supportModels: ['非法配角'],
          tools: ['牛顿第二定律'],
          knowledgePoints: ['滑动摩擦力突变'],
          pitfalls: ['共速后漏判静摩擦方向'],
          triggerSignals: ['物块以初速度冲上倾斜传送带'],
          skeleton: '物块滑上倾斜传送带，求共速前后加速度与划痕长度',
          examOrigin: '',
        },
      ]);
    }
    // Attempt 2: PHY-R-1 修正成功；PHY-R-2 依然返回非法 leadModel
    assert.ok(prompt.includes('纠偏重试模式'));
    assert.ok(prompt.includes('无模型题'));
    return JSON.stringify([
      {
        id: 'PHY-R-1',
        difficulty: 2,
        topicDomain: '原子物理与无模型专项',
        leadModel: '无模型题',
        supportModels: ['图像斜率'],
        tools: ['v-t图像分析'],
        knowledgePoints: ['匀变速直线运动图像'],
        pitfalls: ['忽略速度反向点导致位移与路程混淆'],
        triggerSignals: ['题目给出 v-t 图像且出现折返'],
        skeleton: '由分段 v-t 图像求物体折返时刻与总位移',
        examOrigin: '',
      },
      {
        id: 'PHY-R-2',
        difficulty: 3,
        topicDomain: '力学对象与连接体',
        leadModel: '还是非法模型名',
        supportModels: ['相对运动'],
        tools: ['牛顿第二定律'],
        knowledgePoints: ['滑动摩擦力突变'],
        pitfalls: ['共速后漏判静摩擦方向'],
        triggerSignals: ['物块以初速度冲上倾斜传送带'],
        skeleton: '物块滑上倾斜传送带，求共速前后加速度与划痕长度',
        examOrigin: '',
      },
    ]);
  };

  const records = await processBatchWithRetry('physics', [itemFixable, itemStillBad], mockAi);
  assert.equal(calls.length, 2, '只应重试纠偏 1 次（共 2 次调用）');
  assert.deepEqual(calls[1].ids, ['PHY-R-1', 'PHY-R-2']);

  const r1 = records.find((r) => r.id === 'PHY-R-1');
  assert.equal(r1.retried, true);
  assert.equal(r1.overlay.leadModel, '无模型题');
  assert.deepEqual(r1._warnings, []);

  const r2 = records.find((r) => r.id === 'PHY-R-2');
  assert.equal(r2.retried, true);
  assert.equal(r2.overlay.leadModel, undefined, '重试仍不合规的 leadModel 绝不能写入 overlay');
  assert.equal(r2.newTags.leadModel, '传送带', '重试仍不合规的 leadModel 必须保留原值');
  assert.deepEqual(r2.overlay.supportModels, ['相对运动'], '重试修正后的合法 supportModels 应生效');
  assert.ok(r2._warnings.length > 0 && r2._warnings.some((w) => w.includes('leadModel')));
});

console.log('\n[4] 断点续传去重、CLI 解析与双份导出（Overlay JSON + UTF-8 BOM CSV）');
await t('断点续传 progress.jsonl 去重跳过已完成 id，且导出 Overlay JSON 与 UTF-8 BOM CSV 格式完全正确', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'siyan-tag-upgrade-'));
  try {
    const progressPath = path.join(tmpDir, 'progress.jsonl');
    const overlayPath = path.join(tmpDir, 'bank_taxonomy_overlay.json');
    const csvPath = path.join(tmpDir, 'upgrade_audit.csv');

    // 先写入 1 条已完成进度 + 1 条损坏半行，验证容错与去重跳过
    const existingId = 'PHY-phy_jingdian_mingti-Q100';
    appendProgressJsonl(
      [
        {
          id: existingId,
          subject: 'physics',
          bookId: 'mdbook-full-phy-jingdian',
          bookName: '高中物理经典名题精解精析（全本·1–571页）',
          printedPage: 136,
          qKey: '100',
          questionNo: '100',
          oldTags: { difficulty: 3, leadModel: '竖直面圆周' },
          newTags: {
            difficulty: 4,
            topicDomain: '抛体与圆周运动',
            leadModel: '竖直面圆周',
            supportModels: ['临界条件'],
            tools: ['机械能守恒', '向心力方程'],
            knowledgePoints: ['竖直面圆周最高点临界'],
            pitfalls: ['轻绳与轻杆临界条件混淆，含"引号"和,逗号'],
            triggerSignals: ['最高点恰好通过'],
            skeleton: '小球沿竖直圆轨道运动，求最高点临界速度与支持力',
            examOrigin: '2024模拟卷',
          },
          overlay: {
            difficulty: 4,
            topicDomain: '抛体与圆周运动',
            leadModel: '竖直面圆周',
            supportModels: ['临界条件'],
            tools: ['机械能守恒', '向心力方程'],
            knowledgePoints: ['竖直面圆周最高点临界'],
            pitfalls: ['轻绳与轻杆临界条件混淆，含"引号"和,逗号'],
            triggerSignals: ['最高点恰好通过'],
            skeleton: '小球沿竖直圆轨道运动，求最高点临界速度与支持力',
            examOrigin: '2024模拟卷',
          },
          _warnings: [],
          updatedAt: '2026-12-15T00:00:00.000Z',
        },
      ],
      progressPath
    );
    fs.appendFileSync(progressPath, '{"id":"BROKEN_HALF_LINE"\n', 'utf8');

    const loaded = loadProgressJsonl(progressPath);
    assert.equal(loaded.completedIds.size, 1);
    assert.ok(loaded.completedIds.has(existingId));

    // 跑 --subject physics --limit 2 --batch-size 2：应跳过已完成的 Q100，只处理后续 2 题
    const aiSeenIds = [];
    const mockAi = async (_prompt, meta) => {
      aiSeenIds.push(...meta.items.map((x) => x.id));
      return JSON.stringify(
        meta.items.map((it) => ({
          id: it.id,
          difficulty: 3,
          topicDomain: '抛体与圆周运动',
          leadModel: '天体与卫星',
          supportModels: ['临界条件'],
          tools: ['万有引力提供向心力'],
          knowledgePoints: ['万有引力与航天变轨'],
          pitfalls: ['忽略轨道半径与离地高度之和导致周期算错'],
          triggerSignals: ['同步卫星变轨进入椭圆轨道'],
          skeleton: '卫星由近地圆轨道经椭圆转移轨道变轨至高轨，求周期与速度比',
          examOrigin: '',
        }))
      );
    };

    const opts = parseCliArgs([
      '--subject', 'physics',
      '--limit', '2',
      '--batch-size', '2',
      '--only-weak',
      '--progress', progressPath,
      '--overlay-out', overlayPath,
      '--csv-out', csvPath,
    ]);
    assert.equal(opts.subject, 'physics');
    assert.equal(opts.limit, 2);
    assert.equal(opts.batchSize, 2);
    assert.equal(opts.onlyWeak, true);

    const runRes = await runUpgradePipeline(opts, {
      callAiFn: mockAi,
      logger: { log() {} },
    });

    assert.equal(aiSeenIds.includes(existingId), false, '断点续传必须自动跳过已完成 id');
    assert.equal(aiSeenIds.length, 2);
    assert.equal(runRes.processedCount, 2);
    assert.equal(runRes.totalUpgraded, 3);

    // 验证外置覆盖层 JSON 产物
    const overlayOnDisk = JSON.parse(fs.readFileSync(overlayPath, 'utf8'));
    assert.equal(overlayOnDisk.readOnly, true);
    assert.equal(overlayOnDisk._meta.dictionaryVersion, DICTIONARY_VERSION);
    assert.equal(overlayOnDisk._meta.upgradedCount, 3);
    assert.ok(overlayOnDisk._meta.generatedAt);
    assert.equal(Object.keys(overlayOnDisk.entries).length, 3);
    assert.ok(overlayOnDisk.entries[existingId]);

    // 验证 UTF-8 BOM CSV 产物与 18 列严格列序
    const rawCsv = fs.readFileSync(csvPath, 'utf8');
    assert.equal(rawCsv.charCodeAt(0), 0xfeff, 'CSV 必须以 UTF-8 BOM (\\uFEFF) 开头');
    const lines = rawCsv.slice(1).trim().split(/\r?\n/);
    assert.equal(lines[0], AUDIT_CSV_HEADERS.join(','));
    assert.equal(AUDIT_CSV_HEADERS.length, 18);
    assert.equal(lines.length, 4, '应含 1 行表头 + 3 行数据');
    // 含逗号与双引号的单元格必须按 RFC-4180 转义
    assert.ok(rawCsv.includes('"轻绳与轻杆临界条件混淆，含""引号""和,逗号"'));

    // 验证 buildOverlayFilePayload 过滤非白名单键
    const payload = buildOverlayFilePayload([
      { id: 'X1', overlay: { leadModel: '碰撞', pitfalls: ['p1'], illegalKey: 'drop_me' } },
    ]);
    assert.equal(payload.entries.X1.illegalKey, undefined);
    assert.deepEqual(payload.entries.X1.pitfalls, ['p1']);

    // 验证 buildAuditCsv 独立调用带 BOM
    assert.ok(buildAuditCsv([]).startsWith('\uFEFF' + AUDIT_CSV_HEADERS.join(',')));
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

console.log('\n[5] 严格红线守卫');
await t('full_md_books.json SHA256 与 src/core/merge.js 完好无损', async () => {
  const bankHash = crypto
    .createHash('sha256')
    .update(fs.readFileSync(DEFAULT_BANK_PATH))
    .digest('hex')
    .toUpperCase();
  assert.equal(
    bankHash,
    'CAC2A631CFCFB1B41DB6B9292CEAF54493740FE150C7F80ED4579F2FB957D00F',
    '严禁修改 assets/bank/full_md_books.json'
  );
  const mergeHash = crypto
    .createHash('sha256')
    .update(fs.readFileSync(path.join(ROOT, 'src/core/merge.js')))
    .digest('hex')
    .toUpperCase();
  assert.equal(
    mergeHash,
    'F7A3F211CD99A3DD4921DBB2D8E8FE8AB1DC0FD5B173827704E42DC978B23567',
    '严禁修改 src/core/merge.js'
  );
});

console.log('\n[6] AQ. Vertex AI Express 路由、.env.local 读取与 HTTPS_PROXY 支持');
await t('自动识别 AQ. 密钥走 aiplatform.googleapis.com/v1/publishers/google/models/... 并兼容 AIzaSy 与自定义 Base URL', async () => {
  assert.equal(isVertexExpressKey('AQ.Ab8RN6TestKey'), true);
  assert.equal(isVertexExpressKey('AIzaSyTestKey'), false);

  const epAqDefault = buildGeminiEndpoint({
    apiKey: 'AQ.Ab8RN6TestKey',
    model: 'gemini-2.5-flash',
  });
  assert.equal(epAqDefault.mode, 'vertex-express');
  assert.equal(epAqDefault.baseUrl, VERTEX_EXPRESS_BASE_URL);
  assert.equal(
    epAqDefault.url,
    'https://aiplatform.googleapis.com/v1/publishers/google/models/gemini-2.5-flash:generateContent?key=AQ.Ab8RN6TestKey'
  );
  assert.equal(epAqDefault.headers['x-goog-api-key'], undefined);

  // 即使默认传入 generativelanguage.googleapis.com，AQ. 密钥也应自动切到 aiplatform.googleapis.com
  const epAqFallback = buildGeminiEndpoint({
    apiKey: 'AQ.Ab8RN6TestKey',
    baseUrl: 'https://generativelanguage.googleapis.com',
    model: 'gemini-2.5-flash',
  });
  assert.equal(epAqFallback.baseUrl, VERTEX_EXPRESS_BASE_URL);

  // 自定义代理 GEMINI_BASE_URL 时保留自定义前缀
  const epAqProxy = buildGeminiEndpoint({
    apiKey: 'AQ.Ab8RN6TestKey',
    baseUrl: 'https://vertex-proxy.example.com/',
    model: 'gemini-2.5-flash',
  });
  assert.equal(
    epAqProxy.url,
    'https://vertex-proxy.example.com/v1/publishers/google/models/gemini-2.5-flash:generateContent?key=AQ.Ab8RN6TestKey'
  );

  // 标准 AIzaSy 密钥走 v1beta + x-goog-api-key
  const epStd = buildGeminiEndpoint({
    apiKey: 'AIzaSyDemo123',
    model: 'gemini-2.5-flash',
  });
  assert.equal(epStd.mode, 'gemini-dev');
  assert.equal(
    epStd.url,
    'https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash:generateContent'
  );
  assert.equal(epStd.headers['x-goog-api-key'], 'AIzaSyDemo123');
});

await t('resolveApiConfig 从 .env.local 与环境变量读取 GEMINI_API_KEY / HTTPS_PROXY，且命令行 env 优先', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'siyan-env-'));
  try {
    fs.writeFileSync(
      path.join(tmpDir, '.env.local'),
      'GEMINI_API_KEY="AQ.FromEnvLocal"\nHTTPS_PROXY=http://127.0.0.1:7890\nGEMINI_MODEL=gemini-2.5-flash\n',
      'utf8'
    );

    const fromFile = resolveApiConfig({ rootDir: tmpDir, env: {} });
    assert.equal(fromFile.apiKey, 'AQ.FromEnvLocal');
    assert.equal(fromFile.isVertexExpress, true);
    assert.equal(fromFile.baseUrl, VERTEX_EXPRESS_BASE_URL);
    assert.equal(fromFile.httpsProxy, 'http://127.0.0.1:7890');
    assert.equal(fromFile.model, 'gemini-2.5-flash');

    const overridden = resolveApiConfig({
      rootDir: tmpDir,
      env: {
        GEMINI_API_KEY: 'AIzaSyOverride',
        HTTPS_PROXY: 'http://127.0.0.1:10809',
        GEMINI_BASE_URL: 'https://custom.proxy.local',
      },
    });
    assert.equal(overridden.apiKey, 'AIzaSyOverride');
    assert.equal(overridden.isVertexExpress, false);
    assert.equal(overridden.baseUrl, 'https://custom.proxy.local');
    assert.equal(overridden.httpsProxy, 'http://127.0.0.1:10809');
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

await t('postJsonWithOptionalProxy 配置 HTTPS_PROXY 时通过 CONNECT 隧道发起请求', async () => {
  const connectTargets = [];
  const server = http.createServer();
  server.on('connect', (req, clientSocket) => {
    connectTargets.push(req.url);
    clientSocket.write('HTTP/1.1 502 Bad Gateway\r\n\r\n');
    clientSocket.end();
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  try {
    const { port } = server.address();
    await assert.rejects(
      () =>
        postJsonWithOptionalProxy(
          'https://aiplatform.googleapis.com/v1/publishers/google/models/gemini-2.5-flash:generateContent?key=AQ.Test',
          {
            headers: { 'Content-Type': 'application/json' },
            bodyText: '{}',
            httpsProxy: `http://127.0.0.1:${port}`,
            timeoutMs: 3000,
          }
        ),
      /代理隧道建立失败/
    );
    assert.deepEqual(connectTargets, ['aiplatform.googleapis.com:443']);
  } finally {
    server.close();
  }
});

console.log('\n[7] Gemini 4 Hydrogen 默认模型、混合密钥归一化与代理环境变量兜底');
await t('默认模型同步前端 gemini-4-hydrogen，且支持 AIzaSyAQ. 混合密钥与 HTTPS_PROXY 环境变量', async () => {
  assert.equal(DEFAULT_MODEL, 'gemini-4-hydrogen');
  assert.equal(
    resolveApiConfig({ rootDir: path.join(os.tmpdir(), 'siyan-no-env-'), env: {} }).model,
    'gemini-4-hydrogen'
  );
  assert.equal(
    buildGeminiEndpoint({ apiKey: 'AQ.Demo', model: 'gemini-4-neon' }).url,
    'https://aiplatform.googleapis.com/v1/publishers/google/models/gemini-4-neon:generateContent?key=AQ.Demo'
  );
  assert.equal(normalizeGeminiDevKey('AIzaSyAQ.Demo'), 'AQ.Demo');
  assert.equal(normalizeGeminiDevKey('AIzaSyDemo'), 'AIzaSyDemo');
  assert.equal(
    buildGeminiEndpoint({ apiKey: 'AIzaSyAQ.Demo', model: DEFAULT_MODEL }).headers['x-goog-api-key'],
    'AQ.Demo'
  );
  assert.equal(resolveProxyUrl('', { HTTPS_PROXY: 'http://127.0.0.1:65532' }), 'http://127.0.0.1:65532');
  assert.equal(resolveProxyUrl('http://127.0.0.1:1', { HTTPS_PROXY: 'http://127.0.0.1:65532' }), 'http://127.0.0.1:1');
});

console.log(`\n通过 ${pass} 项断言`);
if (pass < 11) {
  console.error(`断言数低于预期：${pass}`);
  process.exitCode = 1;
}
