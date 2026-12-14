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
  formatMistakeTitle,
  shortBookName,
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

t('同一 problemId 重复写入时按 id 去重，列表条数与攻克中水位 100% 一致', () => {
  const p1 = makeProb('p1', { leadModel: '碰撞' });
  const dup = { ...p1 }; // 同 id 的完全重复卡片（模拟重复入库）
  const p2 = makeProb('p2', { leadModel: '传送带' });

  const idx = buildModelIndex([p1, dup, p2], { subject: 'physics', status: 'active' });
  assert.equal(idx.activeWatermark, 2, '重复的 p1 不得重复计入攻克中水位');
  assert.equal(idx.statusCounts.active, 2);
  assert.equal(idx.visibleLeadCards.length, 2, '列表渲染条数必须去重，不出现两条相同卡片');
  assert.equal(idx.byModel.get('碰撞').leadCards.length, 1);
  assert.equal(idx.byModel.get('传送带').leadCards.length, 1);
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

console.log('\n[4b] 错题标题「书名 · 页码 · 题号」精准定位格式化');
t('书本题含页码 → 《简称》 P页码 · 第X题；缺页码优雅降级无 Pundefined', () => {
  const phy = { id: 'p1', title: '[100] 竖直面圆周 · 第五章 万有引力定律', source: '高中物理经典名题精解精析 · 第136页 题100', data: { meta: { source: '高中物理经典名题精解精析 · 第136页 题100' } } };
  assert.equal(formatMistakeTitle(phy), '《经典名题》 · P136 · 第100题');

  const math = { id: 'm1', title: '[P4·第2题] 导数-切线与公切线', source: '数心引力导数 · 第4页', data: { meta: { source: '数心引力导数 · 第4页' } } };
  assert.equal(formatMistakeTitle(math), '《新高掌》 · P4 · 第2题');

  const noPage = { id: 'p2', title: '[144] 传送带', source: '高中物理经典名题精解精析 · 题144', data: { meta: { source: '高中物理经典名题精解精析 · 题144' } } };
  const noPageTitle = formatMistakeTitle(noPage);
  assert.equal(noPageTitle, '《经典名题》 · 第144题');
  assert.ok(!noPageTitle.includes('Pundefined') && !noPageTitle.includes('undefined'), '严禁出现 Pundefined 或空占位');
});

t('自录题：有出处显示「出处 · 第X题」，无出处显示「自录 · 日期 · 题干前12字」', () => {
  const withSrc = { id: 's1', title: '求小球速度', source: '2026深圳冲刺卷 · 第8题', data: { meta: { source: '2026深圳冲刺卷 · 第8题' } } };
  assert.equal(formatMistakeTitle(withSrc), '2026深圳冲刺卷 · 第8题');

  const noSrc = {
    id: 's2',
    title: '传送带共速瞬间的摩擦力如何突变？',
    createdAt: new Date('2026-12-09T08:00:00').getTime(),
    data: { meta: { createdAt: new Date('2026-12-09T08:00:00').getTime() }, problem: { sentences: [{ text: '木块放在足够长匀速传送带上' }] } },
  };
  assert.equal(formatMistakeTitle(noSrc), '自录 · 12月09日 · 木块放在足够长匀速传送带');
});

t('书名简称映射：已知教辅命中简称，未知书名走通用截断', () => {
  assert.equal(shortBookName('高中物理经典名题精解精析（全本·1–571页）'), '经典名题');
  assert.equal(shortBookName('数心引力一轮第二册·导数（全本·1–144页）'), '新高掌');
  assert.ok(shortBookName('任意未知名教辅教材全解').length > 0, '未知书名也必须给出非空简称');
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
  // 默认直接展开：初始 relay 为 browse 全开态，顶部按钮默认显示「进入盲测」，盲测会话内三态联动
  assert.ok(detailSrc.includes("createRelayMaskState(card.relaySteps, { mode: 'browse' })"), '进入详情页四格默认全部展开');
  assert.ok(detailSrc.includes('blindSession'), '须以独立会话标志区分默认展开与盲测中全开两种全开态');
  assert.ok(detailSrc.includes("'进入盲测'") && detailSrc.includes("'退出盲测'") && detailSrc.includes('全部揭晓（已开'), '顶部总控须按会话状态三态联动');
  assert.ok(detailSrc.includes('relay.maskAllCells()') && detailSrc.includes('relay.resetSteps()'), '点击进入盲测须 4 格全遮并复位逐行接力');
  assert.equal(detailSrc.includes('全部遮盖 · 进入盲测'), false, '旧「全部遮盖 · 进入盲测」文案应被「进入盲测」取代');
  assert.ok(detailSrc.includes('点击揭晓本格') && detailSrc.includes('fg-remask-btn'), '遮罩须可点击且单格可重新遮盖');
  assert.ok(detailSrc.includes('fg-stem-source'), '出处行须以独立浅灰小字渲染');

  const css = fs.readFileSync('./assets/css/model-bank.css', 'utf8');
  assert.ok(css.includes('.fg-grid'));
  assert.ok(css.includes('.fg-dual-cols'));
  assert.ok(css.includes('@media (max-width: 640px)'));
  assert.ok(css.includes('.fg-blind-mask') && css.includes('cursor: pointer') && css.includes('.fg-blind-mask:hover'), '遮罩须有 hover 柔和态');
  assert.ok(css.includes('.fg-remask-btn') && css.includes('.fg-stem-source'));
});

console.log('\n[6c] 四格默认展开 + 通用性自检复选框移除');
t('详情页不再渲染「通用性自检」复选框；红绿双链与绿框标题保留', () => {
  const detailSrc = fs.readFileSync('./src/views/library/detail.js', 'utf8');
  assert.equal(detailSrc.includes('fg-generalizable-cb'), false, '通用性自检复选框必须彻底移除');
  assert.equal(detailSrc.includes('通用性自检'), false, '「通用性自检」文案必须彻底移除');
  assert.equal(detailSrc.includes('fg-gen-check'), false, '自检复选框样式类引用必须清理');
  assert.ok(detailSrc.includes('✓ 正确触发路径（通用念头）'), '绿框轻量提醒标题必须保留');
  assert.ok(detailSrc.includes('✗ 我当时想错了（惯性错路）'), '红框标题必须保留');

  // 旧本地数据静默兼容：normalizeMistakeCard 仍读取 generalizable，历史错题不报错不丢失
  const legacy = normalizeMistakeCard({
    id: 'legacy-1',
    title: '旧数据题',
    subject: 'physics',
    mistakeCardExt: { generalizable: true, wrongChain: '错在漏算摩擦力', rightChain: '先判摩擦方向' },
  });
  assert.equal(legacy.generalizable, true, '旧 generalizable 字段须静默兼容读取');
  assert.equal(legacy.wrongChain, '错在漏算摩擦力');

  const libCss = fs.readFileSync('./assets/css/library.css', 'utf8');
  assert.ok(/\.lib-page\s*\{[^}]*safe-area-inset-bottom/.test(libCss), '详情页底部留白须含 safe-area 避让五宫格导航');
});

console.log('\n[6b] 列表卡片瘦身：标签精简零剧透 + 标题单行截断');
t('列表卡仅留 2~3 枚高价值标签，移除错路/第一刀/触发词等剧透胶囊', () => {
  const bankSrc = fs.readFileSync('./src/views/library/model-bank.js', 'utf8');
  // 深度诊断信息已收拢至详情页，列表不再渲染错路 / 第一刀 / 触发词胶囊
  assert.equal(bankSrc.includes('mb-row-chain'), false, '列表卡不得再渲染「错路/第一刀」决策链胶囊');
  assert.equal(bankSrc.includes('mb-row-sigs'), false, '列表卡不得再渲染孤立触发词小胶囊');
  assert.equal(bankSrc.includes('mb-path-badge'), false, '列表卡不得再渲染泛化病灶标签');
  assert.equal(bankSrc.includes('card.pathologyMeta.label'), false, '列表卡不得展示泛化病灶标签文字');
  assert.ok(bankSrc.includes("formatMistakeTitle(rec)"), '普通列表卡标题须走统一标题格式化');
  assert.ok(bankSrc.includes('formatMistakeTitle(mRec)'), '置顶经典母题卡标题须走统一标题格式化');
  assert.ok(bankSrc.includes('★ 经典母题'), '经典母题胶囊保留');
  assert.ok(bankSrc.includes('压轴'), '精简星级胶囊保留压轴标记');
});

console.log(`\n通过 ${pass} 项断言`);
if (pass < 14) {
  console.error(`断言数低于预期：${pass}`);
  process.exitCode = 1;
}
