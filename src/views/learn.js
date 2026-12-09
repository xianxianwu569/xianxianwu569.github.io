/**
 * 精析学习页路由视图（APP_SPEC §5 & §6 & §8）
 * 支持：
 * - 按 meta.type 分发至计算大题或选择/填空小题引擎
 * - 定向意见修订后的原地局部更新 + 撤销栈（Undo）
 * - 图形重绘后的自动持久化至 IndexedDB
 * - 悬浮「卡壳追问」苏格拉底多轮对话抽屉
 */
import { h, clear } from '../core/dom.js';
import { db } from '../core/db.js';
import { bus } from '../core/bus.js';
import { normalizeProblem, inferSubject } from '../core/schema.js';
import { loadDemoProblems } from '../data/demos/index.js';
import { mountAskDrawer } from '../components/ask-drawer.js';
import { toast } from '../components/toast.js';
import { openModal } from '../components/modal.js';
import { hasResettableContent, resetAnswerAndMistakes } from '../core/answer-reset.js';
import { renderCalcEngine } from '../engines/calc/index.js?v=8';
import { renderChoiceEngine } from '../engines/choice/index.js?v=6';
import { renderMathEngine } from '../engines/math/index.js?v=2';

export async function renderLearnView(rootEl, { id }) {
  let cleanups = [];
  let askDrawer = null;
  let originalImageUrl = null;
  const undoStack = [];

  let record = await db.get('problems', id).catch(() => null);
  let problemData = record?.data || null;

  if (!problemData) {
    const demos = await loadDemoProblems().catch(() => []);
    problemData = demos.find((d) => d.meta.id === id) || null;
  }

  if (!problemData) {
    rootEl.appendChild(
      h(
        'div',
        { className: 'container', style: { paddingTop: '48px' } },
        h(
          'div',
          { className: 'card empty-card' },
          h('h2', null, '未找到这道题目'),
          h('p', null, '该题目可能已被删除，或链接地址不正确。'),
          h('a', { href: '#/', className: 'btn btn-primary' }, '返回首页查看公开案例')
        )
      )
    );
    return () => {};
  }

  const checked = normalizeProblem(problemData);
  if (!checked.ok) {
    rootEl.appendChild(
      h(
        'div',
        { className: 'container', style: { paddingTop: '48px' } },
        h(
          'div',
          { className: 'card empty-card' },
          h('h2', null, '题目数据结构异常'),
          h('p', null, checked.errors.join('；')),
          h('a', { href: '#/', className: 'btn btn-outline' }, '返回首页')
        )
      )
    );
    return () => {};
  }
  problemData = checked.data;

  // 若存在本地上传原图 Blob，创建临时预览 URL
  if (problemData.problem.originalImage) {
    const imgRec = await db.get('images', problemData.problem.originalImage).catch(() => null);
    if (imgRec?.blob) originalImageUrl = URL.createObjectURL(imgRec.blob);
  }
  if (!originalImageUrl) {
    const allImgs = await db.getAll('images').catch(() => []);
    const hit = allImgs.find((im) => im.problemId === id && im.blob);
    if (hit?.blob) originalImageUrl = URL.createObjectURL(hit.blob);
  }

  function runCleanups() {
    for (const fn of cleanups) {
      try { fn(); } catch { /* ignore */ }
    }
    cleanups = [];
    if (askDrawer) {
      askDrawer.destroy();
      askDrawer = null;
    }
  }

  async function persistCurrent() {
    await db.saveProblem(problemData, { isDemo: Boolean(problemData.meta.isDemo) }).catch(() => {});
  }

  async function mountEngine() {
    runCleanups();
    clear(rootEl);

    askDrawer = mountAskDrawer(problemData);
    const onAskStep = (stepLabel) => askDrawer.open(stepLabel);

    const onApplyProblem = async (nextData) => {
      undoStack.push(structuredClone(problemData));
      problemData = nextData;
      await persistCurrent();
      await mountEngine();
    };

    const onUndo = async () => {
      if (!undoStack.length) return;
      problemData = undoStack.pop();
      await persistCurrent();
      await mountEngine();
      toast('已撤销至上一版本', 'ok');
    };

    // 统一二次确认重置入口：顶部栏「重置作答与错因」与审题训练卡片内「重做训练」共用。
    // 重置范围含全部引导环节：已选选项 / 各小题 ✓ 完成标记 / 错因反馈 / 分模型进度 / 我的简图解锁进度。
    const requestResetWithConfirm = () =>
      openModal({
        title: '重置作答与错因？',
        body: h(
          'p',
          { className: 'muted', style: { fontSize: '14px' } },
          '将清空这道题的作答记录与错因归类，并一并清空「审题训练 / 引导式分页选择题」所有引导环节的进度：已选选项、各小题 ✓ 完成标记、错因反馈、分模型进度以及「我的简图」随答题解锁的绘制进度；重置后界面回到第 1 个引导环节的第 1 小题，可直接重新点选。题干与语义切分、原题配图、解析本体、结构指纹、书目出处和 4 轮复习队列进度保持不变。'
        ),
        actions: [
          { label: '取消', variant: 'btn-outline' },
          {
            label: '确认重置',
            variant: 'btn-danger',
            onClick: async () => {
              const res = await resetAnswerAndMistakes(id);
              if (res.ok) {
                toast('已重置作答与错因及全部引导训练进度，可重新作答', 'ok');
              } else {
                toast('这道题目前没有可重置的作答或错因', 'info');
              }
            },
          },
        ],
      });

    const opts = {
      problemData,
      originalImageUrl,
      onAskStep,
      cleanups,
      canUndo: undoStack.length > 0,
      onApplyProblem,
      onUndo,
      onPersist: persistCurrent,
      onRequestReset: requestResetWithConfirm,
    };

    const subj = inferSubject(problemData);
    const pageEl = subj === 'math'
      ? await renderMathEngine(opts)
      : problemData.meta.type === 'calculation'
        ? await renderCalcEngine(opts)
        : await renderChoiceEngine(opts);

    // 「重置作答与错因」：与「查看留档」详情页共用 answer-reset.js，
    // 直接在精析页顶部操作栏挂载，避免用户为了重置还要跳回留档页。
    // 按钮状态在每次 mountEngine() 时按最新 progress 重算，因此重置后自动变为禁用。
    const progress = await db.get('progress', id).catch(() => null);
    const canReset = hasResettableContent(progress);
    const resetBtn = h(
      'button',
      {
        type: 'button',
        className: 'btn btn-outline btn-sm learn-reset-btn',
        'data-testid': 'learn-reset-answer-mistakes',
        disabled: !canReset,
        title: canReset ? '清空作答与错因后重新作答（题干 / 配图 / 指纹 / 复习队列保留）' : '这道题目前没有作答或错因记录',
        onClick: requestResetWithConfirm,
      },
      '重置作答与错因'
    );
    const tools = pageEl.querySelector('.learn-head-tools');
    if (tools) tools.appendChild(resetBtn);

    rootEl.appendChild(pageEl);
  }

  await mountEngine();

  // 「重置作答与错因」/「撤销上次打卡」后必须整页重挂引擎：
  // 引擎在挂载时把 progress 读进内存（saved / selected / revealed），
  // 只清 IndexedDB 而不重挂，选项与错因标签会继续锁在旧的内存态上。
  const offReset = bus.on('progress:reset', (p) => {
    if (p?.problemId && p.problemId !== id) return;
    mountEngine().catch((err) => console.error('[learn] 重置后重挂引擎失败', err));
  });
  const offReview = bus.on('review:changed', (p) => {
    if (p?.id && p.id !== id) return;
    mountEngine().catch((err) => console.error('[learn] 撤销打卡后重挂引擎失败', err));
  });

  return () => {
    offReset();
    offReview();
    runCleanups();
    if (originalImageUrl) URL.revokeObjectURL(originalImageUrl);
  };
}
