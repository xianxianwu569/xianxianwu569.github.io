/**
 * 计算大题五步互动精析引擎总装（APP_SPEC §5）
 * 一 · 审题训练（5 步一体：画简图 | 查物体 | 标几何 | 看接触 | 分模型 + 动态生长「我的简图」）
 * 二 · 解题推演（三档变焦 + 常驻方程头标 + 逐项公式批注 + 淡琥珀临界检验卡 + AI 巧妙视角）
 * 记 · 本题认知自测卡
 */
import { db } from '../../core/db.js';
import { withClearedFields, stampAnswerReset } from '../../core/merge.js';
import { inferSubject } from '../../core/schema.js';
import { createProblemCard } from '../shared/problem-card.js';
import { createSplitLayout } from '../shared/split-layout.js';
import { createReviewCardsSection } from '../shared/verify-sheet.js';
import { createMistakeRemedySection } from '../shared/mistake-remedy.js';
import { jumpToBlock } from '../shared/scroll-to-block.js';
import { createWhiteboard } from './whiteboard.js?v=3';
import { createAuditSection } from './audit.js?v=5';
import { createDerivationSection } from './derivation.js?v=4';

export async function renderCalcEngine({
  problemData,
  originalImageUrl = null,
  onAskStep,
  cleanups = [],
  canUndo = false,
  onApplyProblem = null,
  onUndo = null,
  onPersist = null,
  onRequestReset = null,
}) {
  const pid = problemData.meta.id;
  const isMath = inferSubject(problemData) === 'math';
  const saved = (await db.get('progress', pid)) || {
    problemId: pid,
    solvedAudit: [],
    mistakes: [],
    solvedModules: [],
    zoomLevel: isMath ? 3 : 2,
  };

  // 每次落盘都盖时间戳：progress 记录靠 updatedAt 判新旧，缺失会被合并引擎当成最旧记录
  const persist = () => {
    saved.updatedAt = Date.now();
    return db.put('progress', saved).catch(() => {});
  };

  // 1. 原题卡
  const problemCard = createProblemCard(problemData, { originalImageUrl });

  // 恢复之前已命中的高亮句子
  const preHitSentences = [];
  for (const st of problemData.calculation?.audit || []) {
    for (const q of st.questions || []) {
      if (saved.solvedAudit.includes(q.id) && Array.isArray(q.answerSentenceIds)) {
        preHitSentences.push(...q.answerSentenceIds);
      }
    }
  }
  if (preHitSentences.length) problemCard.highlightSentences(preHitSentences);

  // 2. 动态「我的审题白板」
  const whiteboard = createWhiteboard(problemData, { initialSolvedIds: saved.solvedAudit });

  // 3. 审题训练（5 步一体：画简图 / 查物体 / 标几何 / 看接触 / 分模型 + 动态「我的简图」）
  // 「进入解题演推 →」直接注入下方解题推演区块，避免只靠 DOM 文本猜测而落空。
  let derivationSection = null;
  const auditSection = createAuditSection(problemData, {
    progress: saved,
    problemCard,
    cleanups,
    onPersist,
    onSolved: (qid, sourceEl) => {
      if (!saved.solvedAudit.includes(qid)) saved.solvedAudit.push(qid);
      whiteboard.light(qid, sourceEl);
      persist();
    },
    onMistake: (mistakes) => {
      saved.mistakes = mistakes;
      remedySection?.sync(saved.mistakes);
      persist();
    },
    onModuleSolved: (mid) => {
      if (!saved.solvedModules.includes(mid)) saved.solvedModules.push(mid);
      persist();
    },
    onRequestReset,
    onJumpToDerivation: () => jumpToBlock(derivationSection),
    onResetAll: () => {
      const now = Date.now();
      saved.solvedAudit = [];
      saved.mistakes = [];
      saved.solvedModules = [];
      // 显式清空必须打清空意图标记，否则云端旧值会在下次合并时补齐回来
      saved.clearedFields = withClearedFields(saved, ['solvedAudit', 'mistakes', 'solvedModules'], now).clearedFields;
      // 领域时间戳防回弹：把「从头审题」也纳入 answerResetAt 保护，
      // 否则云端旧进度（已完成的勾 / 已解锁的简图层）会在下次合并时复活。
      Object.assign(saved, stampAnswerReset(saved, now));
      whiteboard.reset();
      remedySection?.sync([]);
      persist();
    },
  });

  // 4. 解题推演
  derivationSection = createDerivationSection(problemData, {
    progress: saved,
    cleanups,
    onAskStep,
    onZoomChange: (lv) => {
      saved.zoomLevel = lv;
      persist();
    },
  });

  // 5. 错因归类与针对性改进处方（物理同时启用四格卡决策回写）
  const remedySection = createMistakeRemedySection(problemData, {
    initialMistakes: saved.mistakes,
    initialDecision: saved.decision || null,
    enableDecisionLog: true,
    onAddMistake: (entry) => {
      saved.mistakes = Array.isArray(saved.mistakes) ? [...saved.mistakes, entry] : [entry];
      persist();
    },
    onRemoveMistake: (_removed, idx) => {
      if (Array.isArray(saved.mistakes)) {
        saved.mistakes.splice(idx, 1);
        persist();
      }
    },
    onDecisionChange: (decision) => {
      saved.decision = decision;
      persist();
    },
  });

  // 6. 认知自测卡片（当天回顾）
  const reviewSection = createReviewCardsSection(problemData.reviewCards, { problemId: pid });

  const rightBlocks = [auditSection, derivationSection, remedySection.el];
  if (reviewSection) rightBlocks.push(reviewSection);

  return createSplitLayout({
    problemData,
    leftBlocks: [problemCard.el, whiteboard.el],
    rightBlocks,
    cleanups,
    canUndo,
    onApplyProblem,
    onUndo,
  });
}
