/**
 * V2.0 Batch 3/3 — 物理与数学双引擎分家重铸 & 按学科归因统计验收测试
 *
 * 覆盖：
 * 1. 物理版与数学版 AI 诊断 / 五步深析 / 解题 Prompt 严格分流
 * 2. 物理 4 个核心工程字段（freeConditions / interfaceCoupling / processSegments / faultCode P1~P4）与泛词禁令、workbook.js 清理
 * 3. 数学 5 个核心工程字段（五格归因 + 10类运算/12+6最贵限定词 / conditionTrace未用条件即锚点 / triggerEntry三列 / decisionGap禁注意到 / verifyAction 10秒验算）
 * 4. 详情页物理/数学原生四格卡分家与旧错题数据向后兼容
 * 5. 复盘统计页按学科切分真实归因分布（物理 P1~P4 + 25+1 / 数学五格 + 本月第N次算力故障 / 现代文 A~J + R1~R9盲区）
 * 6. 红线核验：full_md_books.json SHA256 与 614 张原图完好无损
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';

import {
  PHYSICS_MODEL_GROUPS,
  NO_MODEL_SUBFAMILIES,
  MATH_FIVE_GRIDS,
  MATH_CALC_FAULTS,
  MATH_EXPENSIVE_QUALIFIERS,
  isVaguePhysicsFirstBlade,
  findMathHindsightWord,
} from '../src/core/taxonomy-dictionary.js';
import {
  buildPhysicsDiagPrompt,
  buildMathDiagPrompt,
  buildAiPreDiagPrompt,
  parseScienceDiagnosisJson,
  saveQuickMistakeCard,
} from '../src/core/quick-capture.js';
import {
  normalizeMistakeCard,
  applyMistakeCardPatch,
} from '../src/core/mistake-card.js';
import {
  buildPhysicsFiveStepPrompt,
  buildMathFiveStepPrompt,
  buildFiveStepAiPrompt,
} from '../src/core/master-anatomy.js';
import { buildSolvePrompt } from '../src/core/prompts.js';
import { buildStemFingerprintPrompt } from '../src/core/workbook.js';
import { buildSubjectAttributionStats } from '../src/core/weakness-stats.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const read = (rel) => fs.readFileSync(path.join(ROOT, rel), 'utf8');

function createFakeDb() {
  const stores = { problems: new Map(), reviews: new Map(), images: new Map(), cards: new Map() };
  return {
    stores,
    async get(s, id) { return stores[s]?.get(id); },
    async put(s, obj) { stores[s].set(obj.id || obj.problemId, obj); return obj; },
    async saveProblem(data, opts = {}) {
      const id = data?.meta?.id || `p-${Date.now()}`;
      const rec = { id, title: data?.meta?.title || '', subject: data?.meta?.subject || 'physics', data, files: opts.files || [], isReserve: false, createdAt: Date.now(), updatedAt: Date.now() };
      stores.problems.set(id, rec);
      stores.reviews.set(id, { problemId: id, inReview: true, round: 0, nextDue: Date.now() });
      return rec;
    },
  };
}

let passed = 0;
async function test(name, fn) {
  await fn();
  passed += 1;
  console.log(`  ✓ ${name}`);
}

console.log('[1] 物理与数学 Prompt 严格分流与工程规范');

await test('物理版与数学版诊断 Prompt 严格分流，内容互不污染', () => {
  const pPrompt = buildPhysicsDiagPrompt('一导体棒在光滑导轨上切割磁感线');
  const mPrompt = buildMathDiagPrompt('已知函数 f(x) = e^x - a ln x >= 0 恒成立');
  assert.equal(buildAiPreDiagPrompt('physics', '一导体棒在光滑导轨上切割磁感线'), pPrompt);
  assert.equal(buildAiPreDiagPrompt('math', '已知函数 f(x) = e^x - a ln x >= 0 恒成立'), mPrompt);

  // 物理 Prompt 核验：25+1 + 主配角 + 无模型题 3 子家族 + 4 个核心物理字段 + 泛词禁令
  for (const g of PHYSICS_MODEL_GROUPS) {
    assert.ok(pPrompt.includes(g.label), `物理 Prompt 应包含分组 ${g.label}`);
  }
  for (const sub of NO_MODEL_SUBFAMILIES) {
    assert.ok(pPrompt.includes(sub), `物理 Prompt 应包含无模型子家族 ${sub}`);
  }
  for (const field of ['freeConditions', 'interfaceCoupling', 'processSegments', 'eventTrigger', 'askedTarget', 'singleLaw', 'faultCode', 'P1_model', 'P2_process', 'P3_tool', 'P4_calc']) {
    assert.ok(pPrompt.includes(field), `物理 Prompt 缺少字段/规范：${field}`);
  }
  assert.ok(pPrompt.includes('牛顿定律') && pPrompt.includes('严禁'), '物理 Prompt 必须明文禁止只写牛顿定律等泛词');
  assert.equal(isVaguePhysicsFirstBlade('牛顿定律'), true);
  assert.equal(isVaguePhysicsFirstBlade('先画入射点速度垂线 + 左手判向定圆心侧'), false);

  // 数学 Prompt 核验：彻底去物理 P1~P4 与主角模型外壳，含五格 + 12+6限定词 + 5 工程字段 + 禁注意到/粗心
  assert.equal(mPrompt.includes('P1_model'), false, '数学 Prompt 严禁混入物理 P1_model');
  assert.equal(mPrompt.includes('主角模型'), false, '数学 Prompt 严禁沿用物理「主角模型」外壳');
  for (const g of MATH_FIVE_GRIDS) {
    assert.ok(mPrompt.includes(g.key), `数学 Prompt 应包含五格键 ${g.key}`);
  }
  assert.equal(MATH_EXPENSIVE_QUALIFIERS.explicit12.length, 12);
  assert.equal(MATH_EXPENSIVE_QUALIFIERS.implicit6.length, 6);
  for (const field of ['mathGrid', 'mathFaultDetail', 'expensiveQualifiers', 'conditionTrace', '未用条件即锚点', 'triggerEntry', 'failSignal', 'decisionGap', 'myFirstBlade', 'stuckAt', 'rightBlade', 'gapAnchor', 'verifyAction', '注意到', '粗心']) {
    assert.ok(mPrompt.includes(field), `数学 Prompt 缺少字段/规范：${field}`);
  }
  assert.equal(findMathHindsightWord('注意到原式可变形为同构'), '注意到');
  assert.equal(findMathHindsightWord('看到 e^x 与 ln x 同现，尝试移项同构'), null);
});

await test('五步深析 Prompt、解题 Prompt 与 workbook.js 同步分家与去泛词', () => {
  const phyRec = { id: 'p1', subject: 'physics', title: '导轨双棒', data: { meta: { subject: 'physics' } } };
  const mathRec = { id: 'm1', subject: 'math', title: '导数同构', data: { meta: { subject: 'math' } } };

  const p5 = buildFiveStepAiPrompt(phyRec);
  const m5 = buildFiveStepAiPrompt(mathRec);
  assert.equal(p5, buildPhysicsFiveStepPrompt(phyRec));
  assert.equal(m5, buildMathFiveStepPrompt(mathRec));
  assert.ok(p5.includes('白送') && p5.includes('事件点') && p5.includes('一段一定律'));
  assert.ok(m5.includes('未用条件即锚点') && m5.includes('活工具箱') && m5.includes('10 秒固定验算') && m5.includes('注意到'));

  const sp = buildSolvePrompt({ subject: 'physics' });
  const sm = buildSolvePrompt({ subject: 'math' });
  assert.ok(sp.includes('freeConditions') && sp.includes('interfaceCoupling') && sp.includes('processSegments'));
  assert.ok(sm.includes('未用条件即锚点') && sm.includes('decisionGap') && sm.includes('verifyAction'));

  const wbPrompt = buildStemFingerprintPrompt({ bookName: '测试教辅', subject: 'physics', questions: [] });
  assert.equal(wbPrompt.includes('["牛顿定律", "动能定理"]'), false, 'workbook.js 不得再示范泛词 tools');
  assert.ok(wbPrompt.includes('严禁只写「牛顿定律」'));
});

console.log('[2] 物理 4 工程字段 & 数学 5 工程字段解析、存储、补丁与旧数据兼容');

await test('物理工程字段完整解析、入库、补丁与泛词预警', async () => {
  const phyJson = JSON.stringify({
    category: 'B',
    title: '双杆切割磁感线',
    leadModel: '导轨棒与线框',
    supportModels: ['动量守恒'],
    faultCode: 'P2_process',
    difficulty: 4,
    freeConditions: ['双杆合外力为零，系统动量守恒', '最终共速时回路电流为零'],
    interfaceCoupling: '加速末速度 v1 传给后续匀减速段作初速度',
    processSegments: [
      {
        eventTrigger: '杆1以初速v0滑入磁场至两杆共速',
        askedTarget: '求发热量 Q → 倒推需先求末态共速 v_共',
        singleLaw: '对双杆系统列动量守恒与能量转化方程',
      },
    ],
    wrongChain: '对单杆硬套匀减速公式',
    rightChain: '先判断双杆合外力是否为零，再以共速为事件点联立动量守恒与能量方程',
    triggerSignals: ['光滑双杆', '无外力'],
  });
  const parsed = parseScienceDiagnosisJson(phyJson, 'physics');
  assert.equal(parsed.ok, true);
  assert.equal(parsed.data.faultCode, 'P2_process');
  assert.equal(parsed.data.pathology, 'P2_process');
  assert.equal(parsed.data.freeConditions.length, 2);
  assert.ok(parsed.data.interfaceCoupling.includes('v1'));
  assert.equal(parsed.data.processSegments.length, 1);
  assert.equal(parsed.data.vagueFirstBladeWarning, '');

  // 泛词检测
  const vagueParsed = parseScienceDiagnosisJson(JSON.stringify({ category: 'B', rightChain: '牛顿定律' }), 'physics');
  assert.ok(vagueParsed.data.vagueFirstBladeWarning.includes('牛顿定律'));

  // 落库与读取
  const dbRef = createFakeDb();
  const saved = await saveQuickMistakeCard({ subject: 'physics', stem: '测试题干', ...parsed.data }, { dbRef });
  const card = normalizeMistakeCard(saved);
  assert.equal(card.freeConditions.length, 2);
  assert.equal(card.processSegments[0].singleLaw, '对双杆系统列动量守恒与能量转化方程');
  assert.equal(card.interfaceCoupling, '加速末速度 v1 传给后续匀减速段作初速度');

  // 补丁更新
  const patched = applyMistakeCardPatch(saved, { freeConditions: ['新增白送条件'], interfaceCoupling: '新接口传递量' });
  const card2 = normalizeMistakeCard(patched);
  assert.deepEqual(card2.freeConditions, ['新增白送条件']);
  assert.equal(card2.interfaceCoupling, '新接口传递量');
});

await test('数学工程字段完整解析、拦截物理P1~P4、同步mathBook、马后炮检测与旧数据兼容', async () => {
  const mathJson = JSON.stringify({
    category: 'B',
    title: '指对同构求参范围',
    leadModel: '导数同构与指对放缩',
    mathGrid: 'retrieval',
    mathFaultDetail: '走两步卡住未换刀',
    expensiveQualifiers: ['恒成立', '对数真数 > 0'],
    pathology: 'P2_process', // 故意塞入物理码，解析器必须剥离
    difficulty: 4,
    conditionTrace: [
      { condition: 'x > 0', translation: '定义域限制真数为正', unused: false },
      { condition: 'a > 0 且 e^x - a ln x >= 0', translation: '同构为 x e^x >= a ln a', unused: true },
    ],
    triggerEntry: {
      see: 'e^x 与 ln x 同时出现且含单参数 a',
      firstMove: '两边同乘/移项把 x 与 a 分别配成 t e^t 或 t + ln t 结构',
      cost: '短',
      failSignal: '直接求导后出现超越方程无法显式求零点则立刻止损换同构',
    },
    decisionGap: {
      myFirstBlade: '直接对原式求导讨论极值点',
      stuckAt: '导函数 e^x - a/x = 0 无法解出显式零点，硬卡超过 3 分钟',
      rightBlade: '立刻止损改用指对同构构造 g(t) = t + ln t',
      gapAnchor: '忽略了 e^x 与 ln x 共现的裸题同构信号',
    },
    verifyAction: '代 x=1 验证边界值，并核对取等条件是否在 x>0 区间内',
  });
  const parsed = parseScienceDiagnosisJson(mathJson, 'math');
  assert.equal(parsed.ok, true);
  assert.equal(parsed.data.pathology, 'B_retrieval', '数学解析必须彻底剥离物理 P1~P4 并由五格映射正确病灶');
  assert.equal(parsed.data.mathGrid, 'retrieval');
  assert.equal(parsed.data.conditionTrace.filter((c) => c.unused).length, 1);
  assert.equal(parsed.data.triggerEntry.cost, '短');
  assert.equal(parsed.data.decisionGap.rightBlade.includes('同构'), true);
  assert.ok(parsed.data.verifyAction.includes('x=1'));
  assert.equal(parsed.data.hindsightWarning, '');

  // 马后炮词预警
  const hsParsed = parseScienceDiagnosisJson(JSON.stringify({ category: 'B', decisionGap: { rightBlade: '注意到可配成完全平方' } }), 'math');
  assert.ok(hsParsed.data.hindsightWarning.includes('注意到'));

  // 入库并自动同步 mathBook
  const dbRef = createFakeDb();
  const saved = await saveQuickMistakeCard({ subject: 'math', stem: '测试数学题干', ...parsed.data }, { dbRef });
  const card = normalizeMistakeCard(saved);
  assert.equal(card.mathGrid, 'retrieval');
  assert.equal(card.mathGridMeta.label, '检索决策');
  assert.equal(card.conditionTrace.length, 2);
  assert.equal(card.triggerEntry.see.includes('e^x'), true);
  assert.equal(card.verifyAction.includes('x=1'), true);
  assert.ok(saved.data.mathBook && saved.data.mathBook.anchors.length === 2, '数学入库应同步写通 data.mathBook');

  // 旧错题记录向后兼容（无任何 V2.0 新字段不报错）
  const legacyCard = normalizeMistakeCard({
    id: 'old-1',
    subject: 'math',
    title: '旧数学题',
    mistakeCardExt: { leadModel: '导数含参分类讨论', wrongChain: '漏讨论 a=0', rightChain: '先判最高次系数是否为零' },
  });
  assert.equal(legacyCard.mathGrid, '');
  assert.deepEqual(legacyCard.conditionTrace, []);
  assert.equal(legacyCard.triggerEntry, null);
  assert.equal(legacyCard.wrongChain, '漏讨论 a=0');
});

console.log('[3] 详情页物理/数学原生四格 UI + 复盘统计按学科归因分布');

await test('详情页已落地物理与数学两套原生四格卡结构', () => {
  const detailSrc = read('src/views/library/detail.js');
  // 物理四格标题
  for (const s of ['模型归类与白送条件', '过程切分与卡点定位', '红绿核心对比', '硬触发信号', 'fg-phy-free-conditions', 'fg-phy-process-segments']) {
    assert.ok(detailSrc.includes(s), `detail.js 缺少物理四格元素：${s}`);
  }
  // 数学原生四格标题
  for (const s of ['五格归因与条件溯源', '活工具箱与触发表条目', '前向决策链对比', '10 秒验算固定动作', 'fg-math-condition-trace', 'fg-math-trigger-entry', 'fg-math-verify-action', '⚠ 未用锚点']) {
    assert.ok(detailSrc.includes(s), `detail.js 缺少数学原生四格元素：${s}`);
  }
});

await test('复盘统计按学科切分真实归因分布：物理 P1~P4+25+1 / 数学五格+本月第N次算力故障 / 现代文 A~J+R1~R9盲区', () => {
  const now = new Date('2026-12-14T15:00:00+08:00').getTime();
  const lastMonth = new Date('2026-11-10T10:00:00+08:00').getTime();
  const stats = buildSubjectAttributionStats({
    now,
    problems: [
      { id: 'p1', subject: 'physics', updatedAt: now, mistakeCardExt: { leadModel: '碰撞', pathology: 'P2_process' } },
      { id: 'p2', subject: 'physics', updatedAt: now, mistakeCardExt: { leadModel: '导轨棒与线框', pathology: 'P1_model' } },
      { id: 'm1', subject: 'math', updatedAt: now, mistakeCardExt: { leadModel: '导数同构与指对放缩', mathGrid: 'calc', mathFaultDetail: '掉负号', verifyAction: '代 x=1 验算' } },
      { id: 'm2', subject: 'math', updatedAt: lastMonth, mistakeCardExt: { leadModel: '椭圆联立与弦长', mathGrid: 'calc', mathFaultDetail: '掉负号', verifyAction: '查 Δ>0' } },
      { id: 'm3', subject: 'math', updatedAt: now, mistakeCardExt: { leadModel: '数列', mathGrid: 'writing', mathFaultDetail: '缺n=1' } },
    ],
    actionLogs: [
      { subject: 'math', action: '掉负号', count: 2, updatedAt: now },
      { subject: 'physics', pathology: 'P4_calc', count: 1, updatedAt: now },
    ],
    modernEssays: [
      {
        id: 'e1',
        readingFaults: [{ code: 'B', name: '没看见反常' }, { code: 'H', name: '跑出画线范围' }],
        annotations: [
          { anomalyCode: 'R1', source: 'ai' },
          { anomalyCode: 'R3', source: 'user' },
        ],
      },
    ],
  });

  // 物理
  assert.equal(stats.physics.totalProblems, 2);
  assert.equal(stats.physics.faults.find((f) => f.code === 'P2_process').count, 1);
  assert.equal(stats.physics.faults.find((f) => f.code === 'P4_calc').count, 1);
  assert.equal(stats.physics.modelDistribution.length, 26);
  assert.equal(stats.physics.modelDistribution.find((m) => m.name === '碰撞').count, 1);

  // 数学：五格 + 10 类运算故障（含本月第 N 次）+ 10 秒验算小卡纸
  assert.equal(stats.math.totalProblems, 3);
  assert.equal(stats.math.fiveGrids.find((g) => g.key === 'calc').count, 4); // 2 题 + 2 次日志
  assert.equal(stats.math.fiveGrids.find((g) => g.key === 'writing').count, 1);
  const dropMinus = stats.math.calcFaults.find((c) => c.name === '掉负号');
  assert.equal(dropMinus.totalCount, 4); // m1(1) + m2(1) + log(2)
  assert.equal(dropMinus.monthCount, 3); // m1(1) + log(2)，m2 属于上月不计入本月
  assert.equal(stats.math.calcFaults.length, MATH_CALC_FAULTS.length);
  assert.equal(stats.math.verifyActions.length, 2);

  // 现代文：A~J + R1~R9 盲区
  assert.equal(stats.modern.readingFaults.find((f) => f.code === 'B').count, 1);
  const r1 = stats.modern.anomalyCoverage.find((a) => a.code === 'R1');
  assert.equal(r1.isBlindSpot, true, 'AI 筛出但用户未自划的 R1 应标为盲区');
  const r3 = stats.modern.anomalyCoverage.find((a) => a.code === 'R3');
  assert.equal(r3.isBlindSpot, false);

  // model-bank.js 接线核验
  const mbSrc = read('src/views/library/model-bank.js');
  for (const s of ['stats-subject-attribution', 'stats-tab-${tab.key}', '物理归因', '数学五格', '现代文盲区', 'stats-math-calc-faults', '本月第 ${cf.monthCount} 次']) {
    assert.ok(mbSrc.includes(s), `model-bank.js 缺少按学科归因面板元素：${s}`);
  }
});

console.log('[4] 红线核验');

await test('full_md_books.json SHA256 与 614 张原图完好无损', () => {
  const buf = fs.readFileSync(path.join(ROOT, 'assets/bank/full_md_books.json'));
  const sha = crypto.createHash('sha256').update(buf).digest('hex').toUpperCase();
  assert.equal(sha, 'CAC2A631CFCFB1B41DB6B9292CEAF54493740FE150C7F80ED4579F2FB957D00F');
  const imgs = fs.readdirSync(path.join(ROOT, 'assets/bank/images')).filter((f) => f.endsWith('.webp'));
  assert.equal(imgs.length, 614);
});

console.log(`通过 ${passed} 项 V2.0 Batch 3 验收断言`);
