/**
 * 4 轮过关复习执行页（融合《数学解题大法》10.2 改造版间隔做题法）：
 * - 第 1 轮（第 2 天）：「60 秒检索训练 · 裸题只说路线」
 *   剥离学科/专题/章节标签（去掉上帝视角），60 秒倒计时自问「锚点是什么？用什么工具？分几步？」，
 *   想完再点开折叠核对区，核对路线、决策处方与锚点复盘卡，无需重抄长计算！
 * - 第 2–4 轮（第 3 / 7 / 15 天）：「无剧透重测」模式 —— 独立限时完整重做。
 */
import { h } from '../../core/dom.js';
import { db } from '../../core/db.js';
import { passRound, resetRound, fmtDate, scheduleOf, getTotalRounds } from '../../core/review.js';
import {
  TRACK_RETRIEVAL,
  CONSECUTIVE_CLEAR_TARGET,
  readExamSprintFromSettings,
  passRetrievalReview,
  failRetrievalReview,
  recordPureCalcCheckin,
} from '../../core/dual-track-review.js';
import { createProblemCard } from '../../engines/shared/problem-card.js';
import { createReviewCardsSection } from '../../engines/shared/verify-sheet.js';
import { renderRichText } from '../../core/tex.js';
import { icon } from '../../components/icons.js';
import { toast } from '../../components/toast.js';
import { snackbar } from '../../components/snackbar.js';
import { undoLastCheckin } from '../../core/review-undo.js';
import { refreshCurrentView } from '../../core/view-refresh.js';

function extractIdeaBullets(problemData, progress) {
  const out = [];
  const mb = problemData?.mathBook;
  if (progress?.decisionLog?.prescription) {
    out.push(`**你自己写下的处方**：${progress.decisionLog.prescription}`);
  }
  if (mb?.anchors?.length) {
    out.push(`**锚点信号**：${mb.anchors.map((a) => `「${a.cue}」→ ${a.translation}`).join(' ； ')}`);
  }
  if (mb?.toolbox?.length) {
    const primary = mb.toolbox.find((t) => t.role === 'primary') || mb.toolbox[0];
    out.push(`**首选工具**：${primary.name}（代价：${primary.cost}；止损红线：${primary.failSignal}）`);
  }
  if (mb?.knowledgePoints?.length) {
    out.push(`**涉及知识点**：${mb.knowledgePoints.join('、')}`);
  }
  const steps = problemData?.calculation?.derivation?.steps || [];
  steps.forEach((s, i) => {
    out.push(`**第 ${i + 1} 步路线**：${s.title}${s.skeleton ? ` — ${s.skeleton}` : ''}`);
  });
  const ch = problemData?.choice;
  if (!mb?.toolbox?.length && ch?.modeling?.motherModel) out.push(`**核心模型**：${ch.modeling.motherModel}`);
  if (Array.isArray(ch?.methodSummary?.strategy) && ch.methodSummary.strategy.length) {
    out.push(`**解题策略**：${ch.methodSummary.strategy[0]}`);
  }
  return out;
}

export async function renderRetestView(rootEl, { id }) {
  const [rec, rev, prog] = await Promise.all([
    db.get('problems', id),
    db.get('reviews', id),
    db.get('progress', id).catch(() => null),
  ]);
  const urls = [];
  let timerId = null;

  if (!rec || !rev) {
    rootEl.appendChild(h('div', { className: 'container', style: { paddingTop: '48px' } }, h('div', { className: 'card empty-card' }, h('h2', null, '没有找到这道题的复习计划'), h('a', { href: '#/library/review', className: 'btn btn-primary' }, '返回复习列表'))));
    return () => {};
  }

  let imgUrl = null;
  if (rec.data?.problem?.originalImage) {
    const im = await db.get('images', rec.data.problem.originalImage).catch(() => null);
    if (im?.blob) {
      imgUrl = URL.createObjectURL(im.blob);
      urls.push(imgUrl);
    }
  }

  const isRetrieval = rev.reviewTrack === TRACK_RETRIEVAL;
  const examSprint = readExamSprintFromSettings();
  const total = getTotalRounds(rev);
  const round = Math.min(rev.round || 0, total);
  const consecutive = Number(rev.consecutivePasses) || 0;
  const isFirstIdeaRound = round === 0; // 第 1 天：60 秒裸题思路检索，不算只说路线
  const isDay3Round = !isRetrieval && round === 1; // 记忆轨第 3 天：从头到尾重做一遍，做对直跳第 15 天
  const card = createProblemCard(rec.data, { originalImageUrl: imgUrl });

  const passBtn = h(
    'button',
    { type: 'button', className: 'btn btn-primary', 'data-testid': 'pass-btn' },
    isRetrieval
      ? isFirstIdeaRound
        ? '60 秒挑刀过关 · 进入第 7 天整题验收'
        : consecutive + 1 >= CONSECUTIVE_CLEAR_TARGET || round + 1 >= total
          ? '独立全对 · 触发自动清出归档'
          : `独立全对 · 进入 ${examSprint ? '第 15 天冲刺' : '第 30 天抽查'}`
      : isFirstIdeaRound
        ? '思路已回顾 · 进入第 3 天'
        : isDay3Round
          ? (!rev.r2Failed ? '第 3 天做对了 · 直跳第 15 天' : '第 3 天过关 · 进入第 7 天')
          : '独立做对 · 过关 +1'
  );
  const stuckBtn = h(
    'button',
    { type: 'button', className: 'btn btn-outline', 'data-testid': 'stuck-btn' },
    isRetrieval
      ? '卡壳 / 做错 · 退回第 1 天'
      : isFirstIdeaRound
        ? '思路卡壳 · 重置本轮'
        : isDay3Round
          ? '第 3 天做错 / 卡壳 · 走 7→15 天'
          : '卡壳 / 做错 · 重置本轮'
  );

  // 打卡后 5 秒内可撤销；错过也没关系，错题详情页与复习列表都有「撤销上次打卡」
  const offerUndo = () => {
    snackbar('已完成本次打卡', {
      actionLabel: '撤销',
      onAction: async () => {
        const res = await undoLastCheckin('problem', id);
        toast(res.ok ? '已撤销上次打卡，复习轮次与排期已恢复' : '没有可撤销的打卡记录', res.ok ? 'ok' : 'info');
        if (res.ok) refreshCurrentView();
      },
    });
  };

  // 轻量执行失误把关：草稿纸规范勾选 + 10 分钟纯计算打卡
  const draftCheckCb = h('input', { type: 'checkbox', checked: true, 'data-testid': 'retest-draft-cb' });
  const calcCheckBtn = h(
    'button',
    {
      type: 'button',
      className: 'btn btn-outline btn-sm',
      'data-testid': 'retest-calc-checkin',
      onClick: () => {
        recordPureCalcCheckin({
          subject: rec.subject || 'physics',
          minutes: 10,
          draftClean: draftCheckCb.checked,
          problemId: id,
        });
        calcCheckBtn.disabled = true;
        calcCheckBtn.textContent = '✓ 已记 10 分钟纯计算打卡';
        toast('已记录本次 10 分钟纯计算打卡与草稿纸规范自检', 'ok');
      },
    },
    '10 分钟纯计算打卡'
  );
  const cHabitBar = h(
    'div',
    { className: 'card card-pad row-between', style: { marginTop: '14px', flexWrap: 'wrap', gap: '10px', background: '#FAF8F3' }, 'data-testid': 'retest-c-habit' },
    h('label', { className: 'row', style: { gap: '8px', fontSize: '13px', cursor: 'pointer' } }, draftCheckCb, h('span', null, '草稿纸规范自检（分区书写 · 单位/符号核对，防执行失误）')),
    calcCheckBtn
  );

  passBtn.addEventListener('click', async () => {
    passBtn.disabled = true;
    stuckBtn.disabled = true;
    if (isRetrieval) {
      const res = await passRetrievalReview(id, { independent: !isFirstIdeaRound, examSprint });
      if (res?.autoCleared) {
        toast(`《${rec.title}》已攻克，转入「已掌握」`, 'ok', 4200);
      } else if (res?.record) {
        toast(`检索轨推进至 ${res.record.round}/${total} 轮，下次检视 ${fmtDate(res.record.nextDue)}`, 'ok', 3600);
      }
    } else {
      const next = await passRound(id);
      if (next && (next.round || 0) >= total) {
        toast(`四轮全部过关！《${rec.title}》已彻底掌握`, 'ok', 4200);
      } else if (next?.jumpedToFinal) {
        toast(`第 3 天一次做对！已跳过第 7 天，直达第 15 天复习（${fmtDate(next.nextDue)}）`, 'ok', 4000);
      } else if (next) {
        toast(`过关 +1（${next.round}/${total} 轮），下次复习 ${fmtDate(next.nextDue)}`, 'ok', 3600);
      }
    }
    offerUndo();
    location.hash = '#/library/review';
  });

  stuckBtn.addEventListener('click', async () => {
    passBtn.disabled = true;
    stuckBtn.disabled = true;
    if (isRetrieval) {
      await failRetrievalReview(id, { reason: 'fail', examSprint });
      toast('已退回第 1 天重新检索，先回错题卡核对双链触发词', 'info', 3800);
    } else {
      await resetRound(id);
      toast(
        isDay3Round
          ? '已记录第 3 天做错：明天重测过关后将按第 7 天和第 15 天完整巩固，先回精析页核对要点'
          : '已重置本轮（明天再练一次），先回精析页核对锚点与工具箱',
        'info',
        3800
      );
    }
    offerUndo();
    location.hash = `#/learn/${encodeURIComponent(id)}`;
  });

  // 60 秒检索倒计时小组件（仅第 2 天第 1 轮出现）
  let secs = 60;
  let running = false;
  let timerBox = null;
  if (isFirstIdeaRound) {
    const timeVal = h('strong', { className: 'timer-num', 'data-testid': 'timer-num' }, '60s');
    const toggleTimerBtn = h('button', { type: 'button', className: 'btn btn-soft btn-sm', 'data-testid': 'timer-btn' }, '开始 60 秒计时');
    const resetTimerBtn = h('button', { type: 'button', className: 'btn btn-ghost btn-sm' }, '重置');

    const stopTimer = () => {
      running = false;
      if (timerId) { clearInterval(timerId); timerId = null; }
      toggleTimerBtn.textContent = secs <= 0 ? '重新计时' : '继续计时';
    };

    toggleTimerBtn.addEventListener('click', () => {
      if (running) {
        stopTimer();
      } else {
        if (secs <= 0) secs = 60;
        running = true;
        toggleTimerBtn.textContent = '暂停';
        timeVal.textContent = `${secs}s`;
        timerId = setInterval(() => {
          secs = Math.max(0, secs - 1);
          timeVal.textContent = `${secs}s`;
          if (secs <= 0) {
            stopTimer();
            toast('60 秒到！现在展开下方核对你的锚点与路线吧', 'info', 3000);
          }
        }, 1000);
      }
    });
    resetTimerBtn.addEventListener('click', () => {
      stopTimer();
      secs = 60;
      timeVal.textContent = '60s';
      toggleTimerBtn.textContent = '开始 60 秒计时';
    });

    timerBox = h(
      'div',
      { className: 'card card-pad timer-box', 'data-testid': 'retrieval-drill' },
      h(
        'div',
        { className: 'row-between', style: { gap: '10px', flexWrap: 'wrap' } },
        h(
          'div',
          null,
          h('div', { style: { fontWeight: 800, fontSize: '14.5px', color: 'var(--pine)' } }, '60 秒检索自问（不算，只说路线）'),
          h('div', { className: 'muted', style: { fontSize: '13px', marginTop: '2px' } }, '① 这道裸题的锚点是什么？ ② 该用工具箱哪把刀？ ③ 大致分几步？')
        ),
        h('div', { className: 'row', style: { gap: '8px' } }, timeVal, toggleTimerBtn, resetTimerBtn)
      )
    );
  }

  const sched = scheduleOf(rev);
  const ideaBullets = isFirstIdeaRound ? extractIdeaBullets(rec.data, prog) : [];
  const ideaReviewSection = isFirstIdeaRound && ideaBullets.length
    ? h(
        'details',
        { className: 'card card-pad fold', style: { marginTop: '14px' }, 'data-testid': 'idea-check-fold' },
        h('summary', { style: { fontWeight: 800, fontSize: '15px', cursor: 'pointer', color: 'var(--pine)' } }, '想好路线了吗？点此展开核对「锚点 · 首选工具 · 思路步骤」'),
        h('ul', { style: { margin: '10px 0 0', paddingLeft: '18px', display: 'grid', gap: '6px', lineHeight: 1.8 } }, ...ideaBullets.map((b) => h('li', { html: renderRichText(b) })))
      )
    : null;

  const anchorCardsData = (rec.data?.mathBook?.anchorCards || []).map((ac) => ({
    category: '触发信号表',
    q: ac.signal,
    a: ac.tool,
  }));
  const cardsToShow = anchorCardsData.length ? anchorCardsData : (rec.data?.reviewCards || []);
  const reviewCards = isFirstIdeaRound ? createReviewCardsSection(cardsToShow) : null;

  rootEl.appendChild(
    h(
      'div',
      { className: 'container lib-page retest-page' },
      h(
        'div',
        { className: 'page-head' },
        h('a', { href: '#/library/review', className: 'back-link' }, h('span', { html: icon('arrowLeft'), style: { display: 'inline-flex' } }), '返回复习列表'),
        h('span', { className: 'pill pill-pine', 'data-testid': 'retest-round' }, `第 ${Math.min(round + 1, total)} / ${total} 轮`)
      ),
      h(
        'div',
        { className: 'retest-banner' },
        h('strong', null, isFirstIdeaRound ? '第 1 天 · 60 秒裸题思路检索（只复盘思路，已隐藏专题标签）' : '无剧透从头重做模式（第 3 / 7 / 15 天 · 从头到尾做一遍）'),
        h(
          'span',
          null,
          isFirstIdeaRound
            ? `已剥离“上帝视角”专题提示。先花 60 秒口头/草稿写出锚点与路线，再点开下方核对（不训练计算）。计划日：${fmtDate(sched[0])}`
            : `已隐藏专题、解析与答案，仅保留裸题面。限时独立做完再点击过关。本轮计划日：${fmtDate(sched[Math.min(round, total - 1)])}`
        )
      ),
      // 裸题模式：不显示泄露解法的章节标题或专题标签，只给编号提示
      h('h1', { className: 'detail-title', style: { margin: '14px 0 12px' } }, isFirstIdeaRound ? '裸题检索挑战' : '无剧透重测题面'),
      timerBox,
      h('div', { style: { marginTop: '12px' } }, card.el),
      ideaReviewSection,
      reviewCards ? h('div', { style: { marginTop: '14px' } }, reviewCards) : null,
      cHabitBar,
      h('div', { className: 'retest-actions' }, passBtn, stuckBtn)
    )
  );

  return () => {
    if (timerId) clearInterval(timerId);
    urls.forEach((u) => URL.revokeObjectURL(u));
  };
}
