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
import { normalizeProblem, inferSubject } from '../core/schema.js';
import { loadDemoProblems } from '../data/demos/index.js';
import { mountAskDrawer } from '../components/ask-drawer.js';
import { toast } from '../components/toast.js';
import { renderCalcEngine } from '../engines/calc/index.js?v=7';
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

    const opts = {
      problemData,
      originalImageUrl,
      onAskStep,
      cleanups,
      canUndo: undoStack.length > 0,
      onApplyProblem,
      onUndo,
      onPersist: persistCurrent,
    };

    const subj = inferSubject(problemData);
    const pageEl = subj === 'math'
      ? await renderMathEngine(opts)
      : problemData.meta.type === 'calculation'
        ? await renderCalcEngine(opts)
        : await renderChoiceEngine(opts);

    rootEl.appendChild(pageEl);
  }

  await mountEngine();

  return () => {
    runCleanups();
    if (originalImageUrl) URL.revokeObjectURL(originalImageUrl);
  };
}
