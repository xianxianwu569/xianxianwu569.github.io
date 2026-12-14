/**
 * Task 2「模型错题库」—— 单元测试
 * 覆盖：四格决策卡规范化、主配角分层索引（配角不占水位 & 修改实时联动）、
 *       逐行遮罩接力状态机与遮罩隔离、《个人高频触发词总表》聚合与 A4 打印、
 *       深度审题入口保留与 390px 窄屏样式。
 * 运行：node --test tests/task2-model-bank.test.mjs
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {
  normalizeMistakeCard,
  applyMistakeCardPatch,
  buildModelIndex,
  createRelayMaskState,
  buildTriggerSignalsTable,
  buildTriggerTablePrintHtml,
} from '../src/core/mistake-card.js';
import { splitStemSourceQuote } from '../src/core/text-clean.js';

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

const makeProb = (id, ext = {}, extra = {}) => ({
  id,
  subject: 'physics',
  title: `错题 ${id}`,
  isReserve: false,
  mistakeCardExt: {
    cardStatus: 'active',
    pathology: 'B_retrieval',
    leadModel: '碰撞',
    supportModels: ['传送带'],
    wrongChain: '直接列动量守恒',
    rightChain: '传送带施外力，改相对运动',
    triggerSignals: ['匀速传送带'],
    relaySteps: ['判断系统外力', '求相对位移', '算摩擦生热'],
    difficulty: 4,
    ...ext,
  },
  data: {
    meta: { id, subject: 'physics', title: `错题 ${id}`, modules: [ext.leadModel || '碰撞'] },
    problem: { sentences: [{ id: 'S1', text: '题干' }] },
  },
  ...extra,
});

console.log('\n[1] 四格决策卡规范化与更新');
t('四格决策卡完整读取主配角、病灶、星级、双链、触发词与接力步', () => {
  const rec = makeProb('p1');
  const card = normalizeMistakeCard(rec);
  assert.equal(card.leadModel, '碰撞');
  assert.deepEqual(card.supportModels, ['传送带']);
  assert.equal(card.pathology, 'B_retrieval');
  assert.equal(card.difficultyMeta.star, '★4');
  assert.equal(card.relaySteps.length, 3);
});

t('存量老错题无 mistakeCardExt 时平滑兜底，不报错', () => {
  const legacy = {
    id: 'old1',
    subject: 'physics',
    title: '老斜面题',
    data: {
      meta: { id: 'old1', subject: 'physics', modules: ['斜面滑块'] },
      calculation: {
        pitfallSummary: ['漏写静摩擦力方向讨论'],
        derivation: { steps: [{ title: '受力分析', skeleton: '沿斜面建立坐标系' }] },
      },
    },
  };
  const card = normalizeMistakeCard(legacy);
  assert.equal(card.leadModel, '斜面滑块');
  assert.equal(card.wrongChain, '漏写静摩擦力方向讨论');
  assert.deepEqual(card.relaySteps, ['沿斜面建立坐标系']);
});

t('修改四格卡禁用“粗心/马虎”，并支持持久化通用性自检勾选', () => {
  const rec = makeProb('p1');
  assert.throws(() => applyMistakeCardPatch(rec, { wrongChain: '粗心漏了负号' }), /禁用/);
  const updated = applyMistakeCardPatch(rec, {
    supportModels: ['磁场找圆心', '临界条件'],
    generalizable: true,
    cardStatus: 'mastered',
  }, 123456);
  assert.deepEqual(updated.mistakeCardExt.supportModels, ['磁场找圆心', '临界条件']);
  assert.equal(updated.mistakeCardExt.generalizable, true);
  assert.equal(updated.mistakeCardExt.cardStatus, 'mastered');
  assert.equal(updated.updatedAt, 123456);
});

console.log('\n[2] 主配角分层索引（配角不占水位 & 修改实时联动）');
t('配角接口自动生成关联索引且绝不重复计入活性水位，储备题被排除', () => {
  const p1 = makeProb('p1', { leadModel: '碰撞', supportModels: ['传送带', '相对运动'] });
  const p2 = makeProb('p2', { leadModel: '传送带', supportModels: [], cardStatus: 'inbox' });
  const res = makeProb('r1', { leadModel: '碰撞', supportModels: ['传送带'] }, { isReserve: true });

  const idx = buildModelIndex([p1, p2, res], { subject: 'physics', status: 'active' });
  assert.equal(idx.activeWatermark, 1, '活性水位只计 1 道 active 主卡，不重复算配角索引');
  assert.equal(idx.statusCounts.inbox, 1);
  assert.equal(idx.byModel.get('碰撞').leadCards.length, 1);
  assert.equal(idx.byModel.get('传送带').leadCards.length, 0);
  assert.equal(idx.byModel.get('传送带').supportRefs.length, 1, '传送带下应挂 1 条轻量配角索引');
  assert.equal(idx.byModel.get('传送带').supportRefs[0].id, 'p1');
  assert.equal(idx.byModel.get('传送带').supportRefs[0].ownerLeadModel, '碰撞');

  // 实时联动：把 p1 的配角改为「弹簧与振动」后，索引立刻转移
  const p1Edited = applyMistakeCardPatch(p1, { supportModels: ['弹簧与振动'] });
  const idxAfter = buildModelIndex([p1Edited, p2], { subject: 'physics', status: 'active' });
  assert.equal(idxAfter.byModel.get('传送带')?.supportRefs?.length || 0, 0);
  assert.equal(idxAfter.byModel.get('弹簧与振动').supportRefs.length, 1);
  assert.equal(idxAfter.byModel.get('弹簧与振动').supportRefs[0].id, 'p1');
});

console.log('\n[3] 逐行遮罩接力与四格独立盲测状态');
t('建档态全展开；查库态四格全开、步骤逐行揭晓；盲测态四格全遮', () => {
  const steps = ['步1', '步2', '步3'];
  const createState = createRelayMaskState(steps, { mode: 'create' });
  assert.equal(createState.revealedCount, 3);
  assert.equal(createState.blindCard, false);
  assert.equal(createState.allCellsRevealed, true);

  const browseState = createRelayMaskState(steps, { mode: 'browse' });
  assert.equal(browseState.blindCard, false);
  assert.equal(browseState.allCellsRevealed, true);
  assert.equal(browseState.revealedCount, 0);
  assert.equal(browseState.isStepVisible(0), false);
  browseState.revealNext();
  assert.equal(browseState.isStepVisible(0), true);
  assert.equal(browseState.isStepVisible(1), false);
  browseState.revealNext();
  browseState.revealNext();
  assert.equal(browseState.allRevealed, true);
  browseState.resetSteps();
  assert.equal(browseState.revealedCount, 0);

  const blindState = createRelayMaskState(steps, { mode: 'blind' });
  assert.equal(blindState.blindCard, true);
  assert.equal(blindState.allCellsMasked, true);
  assert.equal(blindState.revealedCellCount, 0);
  assert.equal(blindState.revealedCount, 0);
});

t('四格独立揭晓/重新遮盖互不干扰，总控计数与全开/全遮联动', () => {
  const state = createRelayMaskState(['步1'], { mode: 'blind' });
  assert.deepEqual(state.blindCellKeys, ['model', 'pathology', 'chains', 'triggers']);

  state.revealCell('model');
  assert.equal(state.isCellRevealed('model'), true);
  assert.equal(state.isCellRevealed('chains'), false, '单格揭晓不得影响其余格子');
  assert.equal(state.revealedCellCount, 1);

  state.revealCell('chains');
  assert.equal(state.revealedCellCount, 2);
  state.maskCell('model');
  assert.equal(state.isCellRevealed('model'), false);
  assert.equal(state.revealedCellCount, 1, '单格重新遮盖只回退该格');

  state.revealAllCells();
  assert.equal(state.allCellsRevealed, true);
  assert.equal(state.revealedCellCount, 4);
  state.maskAllCells();
  assert.equal(state.allCellsMasked, true);
  assert.equal(state.revealedCellCount, 0);

  assert.equal(state.setBlindCard(false), false, '旧布尔入口仍可全开');
  assert.equal(state.allCellsRevealed, true);
  assert.equal(state.setBlindCard(true), true, '旧布尔入口仍可全遮');
  assert.equal(state.allCellsMasked, true);
});

console.log('\n[4] 题干开头 Markdown 引用出处行清洗');
t('去除开头「> 」标记并保留出处文本供次级浅灰小字渲染', () => {
  const part = splitStemSourceQuote('> 出处：2024·全国甲卷\n已知 $x>0$，求最值。');
  assert.equal(part.stem, '已知 $x>0$，求最值。');
  assert.deepEqual(part.sources, ['出处：2024·全国甲卷']);
  assert.deepEqual(splitStemSourceQuote('>出处：某教材第 12 页'), {
    stem: '',
    sources: ['出处：某教材第 12 页'],
  });
});

console.log('\n[5] 《个人高频触发词总表》聚合与 A4 打印');
t('按频次降序聚合前景触发词，排除储备题，支持常规与遮右栏 A4 打印', () => {
  const p1 = makeProb('p1', { triggerSignals: ['匀速传送带', '恰好不滑出'], rightChain: '列临界静摩擦与相对位移' });
  const p2 = makeProb('p2', { leadModel: '板块相对滑动', triggerSignals: ['恰好不滑出'], rightChain: '共速位置恰在板端' });
  const res = makeProb('r1', { triggerSignals: ['储备题信号'] }, { isReserve: true });

  const rows = buildTriggerSignalsTable([p1, p2, res]);
  assert.equal(rows.length, 2);
  assert.equal(rows[0].signal, '恰好不滑出');
  assert.equal(rows[0].count, 2);
  assert.ok(!rows.some((r) => r.signal === '储备题信号'));

  const htmlFull = buildTriggerTablePrintHtml(rows, { hideRight: false });
  assert.ok(htmlFull.includes('pr-trig-table'));
  assert.ok(htmlFull.includes('恰好不滑出'));
  assert.ok(htmlFull.includes('列临界静摩擦与相对位移'));

  const htmlBlind = buildTriggerTablePrintHtml(rows, { hideRight: true });
  assert.ok(htmlBlind.includes('遮右栏·考前默写版'));
  assert.ok(!htmlBlind.includes('列临界静摩擦与相对位移'));
});

console.log('\n[6] 详情页深度交互保留与 390px 窄屏样式静态核查');
t('detail.js 保留深度审题入口、逐格盲测与出处行；model-bank.css 含单列响应式', () => {
  const detailSrc = fs.readFileSync('./src/views/library/detail.js', 'utf8');
  assert.ok(detailSrc.includes('进入深度审题交互'), '必须保留深度审题交互入口');
  assert.ok(detailSrc.includes('#/learn/'), '深度审题入口必须直达 engines/calc & choice');
  assert.ok(detailSrc.includes('reset-answer-mistakes'), '必须保留重置作答与错因');
  assert.ok(detailSrc.includes('undo-last-checkin'), '必须保留撤销上次打卡');
  assert.ok(detailSrc.includes('relay-next-btn'), '必须具备逐行遮罩接力按钮');
  assert.ok(detailSrc.includes('全部揭晓（已开') && detailSrc.includes('全部遮盖 · 进入盲测'), '顶部总控须按已开格数双向联动');
  assert.ok(detailSrc.includes('点击揭晓本格') && detailSrc.includes('fg-remask-btn'), '遮罩须可点击且单格可重新遮盖');
  assert.ok(detailSrc.includes('fg-stem-source'), '出处行须以独立浅灰小字渲染');

  const css = fs.readFileSync('./assets/css/model-bank.css', 'utf8');
  assert.ok(css.includes('.fg-grid'));
  assert.ok(css.includes('.fg-dual-cols'));
  assert.ok(css.includes('@media (max-width: 640px)'));
  assert.ok(css.includes('.fg-blind-mask') && css.includes('cursor: pointer') && css.includes('.fg-blind-mask:hover'), '遮罩须有 hover 柔和态');
  assert.ok(css.includes('.fg-remask-btn') && css.includes('.fg-stem-source'));
});

console.log(`\n通过 ${pass} 项断言`);
if (pass < 9) {
  console.error(`断言数低于预期：${pass}`);
  process.exitCode = 1;
}
