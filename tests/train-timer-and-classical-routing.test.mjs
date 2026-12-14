/**
 * V2.0.3 单元测试与集成验证：
 * 1. 「裸题快辨」与「动作特训」手动点开始才计时 + 分层默认限时（45s/60s/90s/120s/不限时）+ 暂停/温和超时；
 * 2. 文言文多材料切分器 splitClassicalMaterials（材料一/材料二、【甲】/【乙】、真实书库 P155/P156 绝不合并）；
 * 3. 文言文入库严格分流（非议论文不进 passages 仅收考点卡、议论文独立进 passages 带结构与语义图、Day 0 快刷 / Day 1 第 1 轮边界）。
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { installIdbShim } from './helpers/idb-shim.mjs';

installIdbShim();

/* -------------------- 极简浏览器环境桩（供真实挂载 renderTrainView 实测） -------------------- */
const memStorage = new Map();
globalThis.localStorage = {
  getItem: (k) => (memStorage.has(String(k)) ? memStorage.get(String(k)) : null),
  setItem: (k, v) => { memStorage.set(String(k), String(v)); },
  removeItem: (k) => { memStorage.delete(String(k)); },
  clear: () => { memStorage.clear(); },
  key: (i) => [...memStorage.keys()][i] ?? null,
  get length() { return memStorage.size; },
};

class FakeNode {
  constructor(nodeType) { this.nodeType = nodeType; this.childNodes = []; this.parentNode = null; }
  get firstChild() { return this.childNodes[0] || null; }
  appendChild(c) {
    if (!c) return c;
    if (c.parentNode) c.parentNode.removeChild(c);
    c.parentNode = this;
    this.childNodes.push(c);
    return c;
  }
  removeChild(c) {
    const i = this.childNodes.indexOf(c);
    if (i >= 0) this.childNodes.splice(i, 1);
    c.parentNode = null;
    return c;
  }
  get parentElement() { return this.parentNode && this.parentNode.nodeType === 1 ? this.parentNode : null; }
  get textContent() { return this.childNodes.map((n) => (n.nodeType === 3 ? n.data : n.textContent)).join(''); }
  set textContent(v) { this.childNodes = []; if (v !== '' && v != null) this.appendChild(new FakeText(String(v))); }
}
class FakeText extends FakeNode { constructor(d) { super(3); this.data = String(d); } }
class FakeElement extends FakeNode {
  constructor(tag) {
    super(1);
    this.tagName = String(tag).toUpperCase();
    this.className = '';
    this.attributes = {};
    this.style = {};
    this.dataset = {};
    this.listeners = {};
    this._innerHTML = '';
    this.value = '';
    this.checked = false;
    this.disabled = false;
  }
  setAttribute(k, v) { this.attributes[k] = String(v); if (k === 'class') this.className = String(v); if (k === 'id') this.id = String(v); }
  getAttribute(k) { return k === 'class' ? this.className : (k in this.attributes ? this.attributes[k] : null); }
  hasAttribute(k) { return k in this.attributes; }
  removeAttribute(k) { delete this.attributes[k]; }
  addEventListener(t, fn) { (this.listeners[t] ||= []).push(fn); }
  removeEventListener(t, fn) { const a = this.listeners[t]; if (a) { const i = a.indexOf(fn); if (i >= 0) a.splice(i, 1); } }
  click() { (this.listeners.click || []).slice().forEach((fn) => fn({ type: 'click', target: this, preventDefault() {}, stopPropagation() {} })); }
  set innerHTML(v) { this._innerHTML = String(v ?? ''); this.childNodes = []; }
  get innerHTML() { return this._innerHTML; }
  get classList() {
    const self = this;
    const names = () => String(self.className || '').split(/\s+/).filter(Boolean);
    return {
      add(...xs) { self.className = [...new Set([...names(), ...xs])].join(' '); },
      remove(...xs) { const s = new Set(names()); xs.forEach((x) => s.delete(x)); self.className = [...s].join(' '); },
      contains(x) { return names().includes(x); },
      toggle(x, force) { const on = force === undefined ? !this.contains(x) : Boolean(force); if (on) this.add(x); else this.remove(x); return on; },
    };
  }
  querySelectorAll(sel) {
    const out = [];
    const match = (el, s) => {
      const mAttr = s.match(/^\[([\w-]+)=["']?([^\]"']+)["']?\]$/);
      if (mAttr) return String(el.getAttribute(mAttr[1])) === mAttr[2];
      const mCls = s.match(/^\.([\w-]+)$/);
      if (mCls) return el.classList.contains(mCls[1]);
      return false;
    };
    const walk = (node) => {
      for (const c of node.childNodes) {
        if (c.nodeType === 1) {
          if (match(c, sel.trim())) out.push(c);
          walk(c);
        }
      }
    };
    walk(this);
    return out;
  }
  querySelector(sel) { return this.querySelectorAll(sel)[0] || null; }
}

globalThis.Node = FakeNode;
globalThis.Element = FakeElement;
const bodyEl = new FakeElement('body');
globalThis.document = {
  head: new FakeElement('head'),
  body: bodyEl,
  documentElement: new FakeElement('html'),
  createElement: (t) => new FakeElement(t),
  createTextNode: (t) => new FakeText(t),
  getElementById: () => null,
  querySelector: (s) => bodyEl.querySelector(s),
  querySelectorAll: (s) => bodyEl.querySelectorAll(s),
  addEventListener() {},
  removeEventListener() {},
};
globalThis.window = {
  location: { hash: '#/train?mode=blind' },
  addEventListener() {},
  removeEventListener() {},
  scrollTo() {},
  requestAnimationFrame: (cb) => setTimeout(cb, 0),
};
globalThis.location = globalThis.window.location;
globalThis.requestAnimationFrame = globalThis.window.requestAnimationFrame;
globalThis.URL = { ...globalThis.URL, createObjectURL: () => 'blob:mock', revokeObjectURL: () => {} };

/* -------------------- 动态导入被测模块 -------------------- */
const { db } = await import('../src/core/db.js');
const { DAY, startOfDay } = await import('../src/core/review.js');
const {
  TRAIN_TIMER_PRESETS,
  getRecommendedBlindTimerSeconds,
  getRecommendedActionTimerSeconds,
  createManualTimerController,
  buildTodayFlashQueues,
  buildFourRoundMemoryQueues,
} = await import('../src/core/train-engine.js');
const {
  splitClassicalMaterials,
  buildClassicalPrompt,
  parseClassicalJSON,
  saveClassicalMaterialsBatch,
} = await import('../src/core/classical.js');
const { parseClassicalDiagnosisJson } = await import('../src/core/chinese-study.js');
const { listEntriesInRange, extractChineseEntryPayload } = await import('../src/core/doc-picker.js');
const { renderTrainView } = await import('../src/views/train/index.js');

await db.init();

let pass = 0;
async function t(name, fn) {
  try {
    await fn();
    pass++;
    console.log(`  ✓ ${name}`);
  } catch (err) {
    console.error(`  ✗ ${name}\n    ${err?.stack || err}`);
    process.exitCode = 1;
  }
}

/* ==================== 1. 裸题快辨与动作特训手动计时 + 分层默认时长 ==================== */
console.log('\n[1/3] 裸题快辨与动作特训：手动开始门禁 + 分层默认时长 + 暂停/温和超时');

await t('分层推荐默认限时：裸题 ★1~3=60s / ★4~5=90s；动作 转译/狙击=45s / 首步=90s / 数学纯变形=120s', async () => {
  assert.deepEqual(TRAIN_TIMER_PRESETS.map((p) => p.seconds), [45, 60, 90, 120, 0]);
  assert.equal(getRecommendedBlindTimerSeconds(1), 60);
  assert.equal(getRecommendedBlindTimerSeconds({ difficulty: 3 }), 60);
  assert.equal(getRecommendedBlindTimerSeconds({ difficulty: 4 }), 90);
  assert.equal(getRecommendedBlindTimerSeconds({ meta: { difficulty: 5 } }), 90);

  assert.equal(getRecommendedActionTimerSeconds({ subTab: 'translate', subject: 'physics' }), 45);
  assert.equal(getRecommendedActionTimerSeconds({ subTab: 'pitfall_sniper', subject: 'math' }), 45);
  assert.equal(getRecommendedActionTimerSeconds({ subTab: 'trigger_quick', subject: 'physics' }), 45);
  assert.equal(getRecommendedActionTimerSeconds({ subTab: 'first_step', subject: 'physics' }), 90);
  assert.equal(getRecommendedActionTimerSeconds({ subTab: 'switch_blade', subject: 'math' }), 90);
  assert.equal(getRecommendedActionTimerSeconds({ subTab: 'process_segment', subject: 'physics' }), 90);
  assert.equal(getRecommendedActionTimerSeconds({ subTab: 'single_drill', subject: 'physics', actionName: '受力分析' }), 90);
  assert.equal(getRecommendedActionTimerSeconds({ subTab: 'single_drill', subject: 'math', actionName: '同构变形' }), 120);
  assert.equal(getRecommendedActionTimerSeconds({ subTab: 'math_transform', subject: 'math' }), 120);
});

await t('createManualTimerController：构造不自动计时、点击 start 才走表、支持暂停/继续/不限时与温和超时', async () => {
  let intervalCreates = 0;
  let intervalClears = 0;
  let lastCb = null;
  const fakeSetInterval = (cb) => { intervalCreates += 1; lastCb = cb; return intervalCreates; };
  const fakeClearInterval = () => { intervalClears += 1; };

  const ctrl = createManualTimerController({
    limitSeconds: 3,
    setIntervalFn: fakeSetInterval,
    clearIntervalFn: fakeClearInterval,
  });

  // 刚创建严格处于待机态，绝不调用 setInterval
  assert.equal(intervalCreates, 0, '进入页面构造计时器时绝不可自动启动 setInterval');
  assert.equal(ctrl.getState().started, false);
  assert.equal(ctrl.getState().running, false);

  // 手动启动
  ctrl.start();
  assert.equal(intervalCreates, 1);
  assert.equal(ctrl.getState().running, true);
  assert.equal(ctrl.getState().displayText, '00:03');

  // 倒计时 3 秒至 0，再多走 2 秒进入温和超时
  lastCb(); assert.equal(ctrl.getState().remainSeconds, 2);
  ctrl.pause();
  assert.equal(ctrl.getState().paused, true);
  assert.ok(ctrl.getState().displayText.includes('已暂停'));
  ctrl.resume();
  assert.equal(ctrl.getState().paused, false);

  lastCb(); // remain = 1
  lastCb(); // remain = 0
  lastCb(); // overtime = 1
  lastCb(); // overtime = 2
  assert.equal(ctrl.getState().isOvertime, true);
  assert.equal(ctrl.getState().overtimeSeconds, 2);
  assert.equal(ctrl.getState().displayText, '已超时 +2s');

  // 切换为不限时
  ctrl.setLimit(0);
  assert.equal(ctrl.getState().isOvertime, false);
  assert.ok(ctrl.getState().displayText.startsWith('不限时'));

  ctrl.stop();
  assert.ok(intervalClears >= 2);
});

await t('真实挂载 renderTrainView：裸题快辨与动作特训初始进入均为待机门禁态（0 次 setInterval），点击开始后才计时', async () => {
  // 写入 1 道到期的 ★4 物理错题供裸题快辨第 1 轮 + 动作特训使用
  const now = Date.now();
  const probId = 'P-TIMER-GATE-1';
  await db.put('problems', {
    id: probId,
    subject: 'physics',
    title: '磁场偏转计时门禁测试题',
    createdAt: now - 2 * DAY,
    updatedAt: now - 2 * DAY,
    isReserve: false,
    data: {
      meta: { id: probId, subject: 'physics', title: '磁场偏转计时门禁测试题' },
      problem: { sentences: [{ text: '带电粒子以速度 v 垂直进入光滑匀强磁场，求圆周轨道半径。' }] },
    },
    mistakeCardExt: {
      subject: 'physics',
      leadModel: '带电粒子在磁场圆周',
      supportModels: ['磁场找圆心'],
      pathology: 'P1_model',
      difficulty: 4,
      cardStatus: 'active',
      wrongChain: '误将边界长度当直径',
      rightChain: '先作入射速度垂线定圆心，再用弦切角算圆心角',
      triggerSignals: ['匀强磁场', '垂直进入'],
      relaySteps: ['画速度垂线定圆心', '由洛伦兹力提供向心力求 R'],
    },
  });
  await db.put('reviews', {
    problemId: probId,
    round: 0,
    nextDue: startOfDay(now) - 1000,
    track: 'retrieval',
    inReview: true,
    reviewStatus: 'active',
  });

  // 劫持全局 setInterval 监控是否偷偷自动走表
  const origSetInterval = globalThis.setInterval;
  const origClearInterval = globalThis.clearInterval;
  let timerCount = 0;
  globalThis.setInterval = (cb, ms) => { timerCount += 1; return origSetInterval(cb, ms); };
  globalThis.clearInterval = (id) => origClearInterval(id);

  try {
    // 1) 进入「裸题快辨」：必须处于待机门禁态，0 次 setInterval，且推荐限时为 ★4 → 90s
    const hostBlind = new FakeElement('div');
    location.hash = '#/train?mode=blind&subject=physics';
    const cleanupBlind = await renderTrainView(hostBlind, { mode: 'blind' });

    assert.equal(timerCount, 0, '进入裸题快辨时绝不能自动启动计时器');
    const gate = hostBlind.querySelector('[data-testid="train-ready-gate"]');
    assert.ok(gate, '裸题快辨首屏必须呈现待开始门禁卡片');
    assert.equal(hostBlind.querySelector('[data-testid="blind-stem-body"]'), null, '点击开始前题目应处于待揭晓状态');
    assert.ok(hostBlind.querySelector('[data-testid="train-ready-recommended"]').textContent.includes('90 秒'), '★4 压轴题推荐限时应为 90 秒');

    // 点击「开始计时训练 →」后，才显示题目并启动计时器
    const startBtn = hostBlind.querySelector('[data-testid="train-start-btn"]');
    assert.ok(startBtn);
    startBtn.click();
    assert.equal(timerCount, 1, '点击开始计时训练后必须启动计时器');
    assert.ok(hostBlind.querySelector('[data-testid="blind-stem-body"]'), '点击开始后应揭晓第 1 题');
    assert.ok(hostBlind.querySelector('[data-testid="timer-pause-btn"]'), '答题中必须提供暂停/继续按钮');
    cleanupBlind?.();

    // 2) 进入「动作特训 · 审题转译」：初始同样 0 次新 setInterval，推荐 45s
    timerCount = 0;
    const hostAction = new FakeElement('div');
    location.hash = '#/train?mode=action&sub=translate&subject=physics';
    const cleanupAction = await renderTrainView(hostAction, { mode: 'action' });
    assert.equal(timerCount, 0, '进入动作特训时绝不能自动启动计时器');
    const actionGate = hostAction.querySelector('[data-testid="train-ready-gate"]');
    assert.ok(actionGate, '动作特训首屏必须处于待开始门禁态');
    assert.ok(hostAction.querySelector('[data-testid="train-ready-recommended"]').textContent.includes('45 秒'), '审题转译默认推荐 45 秒');

    hostAction.querySelector('[data-testid="train-start-btn"]').click();
    assert.equal(timerCount, 1, '动作特训点击开始后才启动计时器');
    assert.ok(hostAction.querySelector('[data-testid="action-translate-card"]'), '点击开始后应展示第 1 句转译卡');
    cleanupAction?.();
  } finally {
    globalThis.setInterval = origSetInterval;
    globalThis.clearInterval = origClearInterval;
  }
});

/* ==================== 2. 文言文多材料切分器 + Prompt ==================== */
console.log('\n[2/3] 文言文多材料边界自动切分器 splitClassicalMaterials 与多材料 Prompt');

await t('splitClassicalMaterials 精准拆分「材料一/材料二」「【甲】/【乙】」「文本一/文本二」「（一）/（二）」与单篇兜底', async () => {
  const m1 = splitClassicalMaterials('材料一：\n李白字太白，兴圣皇帝九世孙。\n(节选自《新唐书·李白传》)\n\n材料二：\n夫将材有九，道之以德。\n(节选自《将苑·将材》)');
  assert.equal(m1.length, 2, '应严格拆分为 2 份独立材料');
  assert.equal(m1[0].label, '材料一');
  assert.equal(m1[0].title, '《新唐书·李白传》');
  assert.equal(m1[0].text.includes('夫将材有九'), false, '材料一严禁混入材料二内容');
  assert.equal(m1[1].label, '材料二');
  assert.equal(m1[1].title, '《将苑·将材》');
  assert.equal(m1[1].text.includes('李白字太白'), false, '材料二严禁混入材料一内容');

  const m2 = splitClassicalMaterials('【甲】\n自古明王圣帝，犹须勤学。\n\n【乙】\n学问之道无穷，而总以有恒为主。');
  assert.equal(m2.length, 2);
  assert.equal(m2[0].label, '【甲】');
  assert.equal(m2[1].label, '【乙】');

  const m3 = splitClassicalMaterials('〔甲〕秦以攻取之外，小则获邑。\n〔乙〕仁义不施而攻守之势异也。');
  assert.equal(m3.length, 2);

  const m4 = splitClassicalMaterials('文本一：\n曹玮守秦州。\n文本二：\n论用兵之道。');
  assert.equal(m4.length, 2);

  const single = splitClassicalMaterials('六国破灭，非兵不利，战不善，弊在赂秦。');
  assert.equal(single.length, 1);
  assert.equal(single[0].label, '全文');

  // 真实书库 P155（甲/乙）与 P156（材料一/材料二）实测
  const books = JSON.parse(fs.readFileSync(path.resolve('assets/bank/full_md_books.json'), 'utf8'));
  const cnBook = books.find((b) => b.id === 'mdbook-cn-135-full');
  const p155 = extractChineseEntryPayload(cnBook, listEntriesInRange(cnBook, 155, 155).find((e) => e.kind === 'passage'));
  assert.equal(p155.materials.length, 2, '真实书库 P155 应拆分为甲、乙 2 份独立材料');
  assert.ok(p155.materials[0].title.includes('颜氏家训'));
  assert.ok(p155.materials[1].title.includes('曾国藩家书'));

  const p156 = extractChineseEntryPayload(cnBook, listEntriesInRange(cnBook, 156, 156).find((e) => e.kind === 'passage'));
  assert.equal(p156.materials.length, 2, '真实书库 P156 应拆分为材料一、材料二 2 份独立材料');
  assert.ok(p156.materials[0].title.includes('龙川别志'));
  assert.ok(p156.materials[1].title.includes('将苑'));
});

await t('buildClassicalPrompt 分段传入多材料、严禁合并，并明确界定 isArgumentative 分流标准', async () => {
  const prompt = buildClassicalPrompt('材料一：\n李白字太白。\n材料二：\n弊在赂秦也。');
  assert.ok(prompt.includes('已自动切分为 2 份独立文言材料'));
  assert.ok(prompt.includes('isArgumentative'));
  assert.ok(prompt.includes('"structure": null'));
  assert.ok(prompt.includes('"materials"'));
});

/* ==================== 3. 混合双材料与双议论材料严格入库分流 ==================== */
console.log('\n[3/3] 文言文入库严格分流（非议论文不进精读库仅收考点卡 / 议论文独立入精读库）');

await t('混合双材料（材料一非议论传记 + 材料二议论）：非议论不进 passages 仅入考点卡，议论独立进 passages 且遵守 Day 0/Day 1 边界', async () => {
  const mixedJson = JSON.stringify({
    materials: [
      {
        label: '材料一',
        title: '《新唐书·李白传》',
        source: '新唐书',
        genre: 'biography',
        isArgumentative: false,
        points: [
          { term: '通', category: 'shici', sentence: '十岁通诗书', meaning: '通晓、精通', misconception: '非通过' },
          { term: '轻', category: 'huoyong', sentence: '轻财重施', meaning: '以……为轻（轻视）', misconception: '意动用法' },
          { term: '召', category: 'shici', sentence: '帝爱其才，数宴见召之', meaning: '征召', misconception: '非召唤' },
        ],
        structure: null,
      },
      {
        label: '材料二',
        title: '《将苑·将材》',
        source: '将苑',
        genre: 'argument',
        isArgumentative: true,
        points: [
          { term: '齐', category: 'huoyong', sentence: '齐之以礼', meaning: '使……整齐一致', misconception: '使动用法' },
          { term: '挠', category: 'shici', sentence: '不为利挠', meaning: '屈服、动摇', misconception: '非抓挠' },
        ],
        structure: {
          summary: '以仁义礼智信与步骑猛大九类将材界定统帅品格阶梯',
          thesis: '夫将材有九，宽而能刚、勇而多计方为大将',
          flowChain: ['总起将材有九', '五德定品格', '四勇定战能', '归结大将总纲'],
          layers: [
            { title: '五德立帅之本', core: '仁义礼智信构成将帅立身底线', sentenceLogic: '连用五组排比“此之谓……将”逐项界定五德。', hooks: '下启后四类作战专长将材', pitfalls: null, sentences: [{ quote: '夫将材有九：道之以德，齐之以礼', role: 'thesis', isCoreSkeleton: true }] },
          ],
          argumentGraph: {
            nodes: [
              { id: 'n1', label: '将材有九', type: 'thesis', layerIndex: 0 },
              { id: 'n2', label: '五德立本', type: 'evidence', layerIndex: 0 },
              { id: 'n3', label: '大将总纲', type: 'conclusion', layerIndex: 0 },
            ],
            edges: [
              { from: 'n1', to: 'n2', relation: '递进' },
              { from: 'n2', to: 'n3', relation: '因果' },
            ],
          },
        },
      },
    ],
  });

  const diag = parseClassicalDiagnosisJson(mixedJson);
  assert.equal(diag.ok, true, `多材料 JSON 应解析成功: ${diag.error}`);
  assert.equal(diag.data.isMultiMaterial, true);
  assert.equal(diag.data.materials.length, 2);
  assert.equal(diag.data.materials[0].isArgumentative, false);
  assert.equal(diag.data.materials[0].structure, null);
  assert.equal(diag.data.materials[0].includeInLibrary, false);
  assert.equal(diag.data.materials[1].isArgumentative, true);
  assert.equal(diag.data.materials[1].includeInLibrary, true);
  assert.ok(diag.data.materials[1].argumentGraph?.edges?.length === 2);

  // 同样核验 classical.js:parseClassicalJSON 兼容多材料
  const clParsed = parseClassicalJSON(mixedJson);
  assert.equal(clParsed.ok, true);
  assert.equal(clParsed.data.materials.length, 2);

  const beforePassages = (await db.getAll('passages')).length;
  const now = Date.now();
  const res = await saveClassicalMaterialsBatch(diag.data.materials, { now });

  assert.equal(res.savedPassages.length, 1, '仅 1 份议论文材料进入 passages 精读库');
  assert.equal(res.savedPassages[0].title, '《将苑·将材》');
  assert.ok(res.savedPassages[0].argumentGraph?.edges?.length === 2, '议论文应带完整语义有向图入库');
  assert.equal(res.savedPointsOnly.length, 3, '非议论文 3 个核心考点应仅以词句卡入库');
  assert.equal(res.totalPointsCount, 5);

  const afterPassages = await db.getAll('passages');
  assert.equal(afterPassages.length, beforePassages + 1, 'passages 表增量严格为 1');
  assert.equal(afterPassages.some((p) => p.title.includes('李白传')), false, '非议论文绝不能存入 passages 精读库');

  // 验证非议论文考点卡附带出处、无 passageId，且严格遵守 Day 0 当天快刷 / Day 1 第 1 轮到期边界
  const allPts = await db.getAll('classicalPoints');
  const nonArgPts = allPts.filter((p) => p.passageTitle === '《新唐书·李白传》');
  assert.equal(nonArgPts.length, 3);
  for (const pt of nonArgPts) {
    assert.equal(pt.passageId, '', '非议论文考点卡不关联精读库 passageId');
    assert.equal(pt.day0Done, false, 'Day 0 考点应进当天快刷');
    assert.equal(pt.nextDue, startOfDay(now) + DAY, '第 1 轮到期日必须严格为次日 (+1 天)');
  }

  const todayQ = buildTodayFlashQueues({ cards: [], problems: [], classicalPoints: allPts, now });
  const memQ = buildFourRoundMemoryQueues({ cards: [], problems: [], classicalPoints: allPts, now });
  assert.ok(todayQ.chinese.some((x) => x.pt.term === '轻'), '非议论文新录考点当天进「当天快刷」');
  assert.equal(memQ.chinese.some((x) => x.term === '轻'), false, 'Day 0 新录考点当天绝不进「4 轮记忆复习」');
});

await t('双议论文材料（材料一议论 + 材料二议论）拆为两条独立精读库记录，绝不合并；并核验 UI 开关与红线', async () => {
  const dualArg = [
    {
      label: '材料一',
      title: '《劝学双篇》',
      genre: 'argument',
      isArgumentative: true,
      includeInLibrary: true,
      text: '自古明王圣帝，犹须勤学。',
      points: [{ term: '犹', category: 'xuci', sentence: '犹须勤学', meaning: '尚且' }],
      structure: { summary: '劝子弟勤学立业', thesis: '犹须勤学', flowChain: ['立论', '举例'], layers: [], argumentGraph: null },
    },
    {
      label: '材料二',
      title: '《劝学双篇》',
      genre: 'argument',
      isArgumentative: true,
      includeInLibrary: true,
      text: '学问之道无穷，而总以有恒为主。',
      points: [{ term: '恒', category: 'shici', sentence: '总以有恒为主', meaning: '持久坚持' }],
      structure: { summary: '治学首重日日有恒', thesis: '总以有恒为主', flowChain: ['立恒', '自例'], layers: [], argumentGraph: null },
    },
  ];
  const res = await saveClassicalMaterialsBatch(dualArg, { defaultTitle: '《劝学双篇》' });
  assert.equal(res.savedPassages.length, 2, '两份议论文必须拆成 2 条独立精读记录');
  assert.equal(res.savedPassages[0].title, '《劝学双篇》·材料一');
  assert.equal(res.savedPassages[1].title, '《劝学双篇》·材料二');

  // 核验 UI 预览卡与手动勾选覆盖开关存在
  const qcSrc = fs.readFileSync(path.resolve('src/components/quick-capture-modal.js'), 'utf8');
  assert.ok(qcSrc.includes('qc-cl-materials-preview'));
  assert.ok(qcSrc.includes('qc-cl-mat-lib-toggle'));
  assert.ok(qcSrc.includes('收入精读库'));
  assert.ok(qcSrc.includes('仅收') && qcSrc.includes('不入精读库'));

  // 红线核验
  const sha = crypto.createHash('sha256').update(fs.readFileSync(path.resolve('assets/bank/full_md_books.json'))).digest('hex').toUpperCase();
  assert.equal(sha, 'CAC2A631CFCFB1B41DB6B9292CEAF54493740FE150C7F80ED4579F2FB957D00F');
  assert.equal(fs.readdirSync(path.resolve('assets/bank/images')).filter((f) => f.endsWith('.webp')).length, 614);
});

console.log(`\n通过 ${pass} 项 V2.0.3 计时门禁与文言多材料分流验收断言`);
