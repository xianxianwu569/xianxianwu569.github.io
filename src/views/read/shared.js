/**
 * 「带我精读」共用 UI 组件：
 * - 安全高亮句中红灯字词（无 innerHTML 注入）
 * - 精炼红灯排雷卡片（严格禁表格）
 * - 闪卡遮罩速刷舞台（支持当天快刷 + 1/3/7/15 天自适应，卡壳自动插回队尾）
 */
import { h, clear } from '../../core/dom.js';
import {
  RED_CAT_MAP,
  isPointDue,
  isPointFinished,
  pointStageInfo,
  fmtPointDue,
  makeDefaultPrompt,
  passPoint,
  failPoint,
} from '../../core/classical.js';
import { fmtDate } from '../../core/review.js';
import { toast } from '../../components/toast.js';
import { snackbar } from '../../components/snackbar.js';
import { icon } from '../../components/icons.js';
import { undoLastCheckin } from '../../core/review-undo.js';

/**
 * 在文言原句中安全高亮红灯字词
 */
export function renderHighlightedSentence(sentence, term, tone = 'red') {
  const text = String(sentence || '');
  const key = String(term || '').trim();
  if (!key || !text.includes(key)) {
    return h('span', null, text || key);
  }
  const parts = text.split(key);
  const frag = document.createDocumentFragment();
  parts.forEach((part, idx) => {
    if (part) frag.appendChild(document.createTextNode(part));
    if (idx < parts.length - 1) {
      frag.appendChild(h('mark', { className: `cl-hl is-${tone}` }, key));
    }
  });
  return frag;
}

/**
 * 单条红灯区排雷卡片（无表格）
 */
export function renderRedPointCard(pt, { showPassageLink = false, hideCategory = false } = {}) {
  const cat = RED_CAT_MAP[pt.category] || RED_CAT_MAP.shici;
  const stage = pointStageInfo(pt);
  const dueNow = isPointDue(pt);
  const finished = isPointFinished(pt);
  const jumped = Array.isArray(pt.skippedRounds) && pt.skippedRounds.length > 0;

  const leftLabel = hideCategory
    ? '易产生的误解 / 陷阱'
    : pt.category === 'shici'
      ? '易产生的误解'
      : pt.category === 'syntax'
        ? '表面结构 / 易错点'
        : '表面词性（伪装前）';
  const rightLabel = hideCategory
    ? '准确意思 / 译法'
    : pt.category === 'shici'
      ? '语境真义'
      : pt.category === 'syntax'
        ? '还原语序与主谓逻辑'
        : '活用类型与准确译法';

  return h(
    'article',
    {
      className: `cl-point-card${hideCategory ? '' : ` is-${cat.tone}`}`,
      'data-testid': 'cl-point-card',
      dataset: { id: pt.id, category: pt.category },
    },
    h(
      'div',
      { className: 'cl-point-meta' },
      h(
        'div',
        { className: 'case-tags' },
        hideCategory
          ? h('span', { className: 'pill' }, `文言文考点 · ${pt.term}`)
          : h('span', { className: `cl-pill is-${cat.tone}` }, `${cat.label} · ${pt.term}`),
        !pt.day0Done
          ? h('span', { className: 'pill pill-apricot' }, '当天待快刷')
          : finished
            ? h('span', { className: 'pill pill-pine' }, '✓ 已彻底掌握')
            : dueNow
              ? h('span', { className: 'pill pill-apricot' }, `今日待刷 · ${stage.short || stage.label}`)
              : h('span', { className: 'pill' }, `下次：${fmtPointDue(pt)}`),
        jumped ? h('span', { className: 'pill pill-pine' }, '第3天秒懂 · 直跳第15天') : null,
        pt.r2Failed && !finished ? h('span', { className: 'pill pill-amber' }, '第3天曾错 · 走 7→15 天') : null
      ),
      showPassageLink && pt.passageId
        ? h(
            'a',
            {
              href: `#/read/study?id=${encodeURIComponent(pt.passageId)}`,
              className: 'muted',
              style: { fontSize: '12.5px', textDecoration: 'underline' },
            },
            pt.passageTitle || '查看原篇'
          )
        : null
    ),
    h('div', { className: 'cl-point-quote' }, renderHighlightedSentence(pt.sentence, pt.term, hideCategory ? 'blind' : cat.tone)),
    h(
      'div',
      { className: 'cl-point-grid' },
      h('div', { className: 'cl-point-cell' }, h('strong', null, '正确'), pt.meaning),
      pt.misconception
        ? h('div', { className: 'cl-point-cell' }, h('strong', null, '易错'), pt.misconception)
        : null
    )
  );
}

/**
 * 交互式闪卡速刷舞台
 * @param {{ items: Array, modeLabel: string, practiceOnly?: boolean, onClose?: Function, onUpdated?: Function }} opts
 */
export function createFlashcardStage({ items, modeLabel = '文言文速刷', practiceOnly = false, onClose, onUpdated }) {
  const host = h('section', { className: 'cl-stage', 'data-testid': 'cl-drill-stage' });
  const queue = items.map((x) => ({ ...x }));
  const totalCount = queue.length;
  const requeuedSet = new Set();
  let passedCount = 0;
  let revealed = false;
  // 4 轮过关复习（day0Done=true 且非自由抽背）为单轮盲考：答错只记录排期，不插回队尾二刷。
  // 当天快刷（day0Done=false）与自由抽背（practiceOnly=true）的二刷机制原样保留。
  const isFourRoundDrill = !practiceOnly && items.length > 0 && items.every((x) => Boolean(x.day0Done));

  /**
   * 打卡后给出 5 秒撤销窗口；撤销成功就把这条考点放回队首，恢复到打卡前的状态。
   * @param {'pass'|'fail'} mode 本次打卡类型
   * @param {object} pt 打卡的那条考点
   */
  function offerUndo(mode, pt) {
    snackbar('已完成本次打卡', {
      actionLabel: '撤销',
      onAction: async () => {
        const res = await undoLastCheckin('classical', pt.id);
        if (!res.ok) {
          toast('没有可撤销的打卡记录', 'info');
          return;
        }
        const idx = queue.findIndex((x) => x.id === pt.id);
        if (idx >= 0) queue.splice(idx, 1);
        queue.unshift(res.record);
        if (mode === 'pass') passedCount = Math.max(0, passedCount - 1);
        requeuedSet.delete(pt.id);
        revealed = false;
        render();
        toast('已撤销上次打卡，该考点已退回待刷', 'ok');
        if (onUpdated) await onUpdated();
      },
    });
  }

  function render() {
    clear(host);
    if (!queue.length) {
      host.appendChild(
        h(
          'div',
          { style: { textAlign: 'center', padding: '18px 8px', display: 'grid', gap: '12px', justifyItems: 'center' } },
          h('span', { html: icon('check'), style: { display: 'inline-flex', color: 'var(--pine)' } }),
          h('h3', { style: { fontFamily: 'var(--serif)', fontSize: '21px', margin: 0 } }, `本轮 ${totalCount} 条考点全部过关！`),
          h(
            'p',
            { className: 'muted', style: { margin: 0, fontSize: '14px' } },
            practiceOnly
              ? '自由抽背完成（本次未改动原有间隔排期）。'
              : isFourRoundDrill
                ? '单轮盲考已完成，答错的已按排期进入后续复习。'
                : '答错的已通过「当天二刷」巩固过关；第 3 天答对的直跳第 15 天，第 3 天答错的已安排第 7、15 天巩固。'
          ),
          h(
            'button',
            {
              type: 'button',
              className: 'btn btn-primary',
              'data-testid': 'cl-drill-done-btn',
              onClick: () => { if (onClose) onClose(true); },
            },
            '完成返回'
          )
        )
      );
      return;
    }

    const pt = queue[0];
    const cat = RED_CAT_MAP[pt.category] || RED_CAT_MAP.shici;
    const stage = pointStageInfo(pt);
    const pct = totalCount ? Math.round((passedCount / totalCount) * 100) : 0;
    const isFourRound = Boolean(pt.day0Done) && !practiceOnly;
    const isDay3 = Boolean(pt.day0Done) && (pt.round || 0) === 1;
    const isSecondPass = requeuedSet.has(pt.id) && !isFourRound;

    const passLabel = practiceOnly
      ? '答对了 · 下一条 ✓'
      : !pt.day0Done
        ? '答对了 ✓'
        : isDay3
          ? (!pt.r2Failed ? '答对了 · 第 3 天直跳第 15 天 ✓' : '答对了 · 进入第 7 天 ✓')
          : '答对了 · 过关 +1 ✓';

    const failLabel = practiceOnly
      ? '答错了 · 加入本轮二刷'
      : isFourRound
        ? '答错了 · 已记录，下次排期见'
        : isDay3
          ? '答错了 · 加入当天二刷（后续走 7→15 天）'
          : '答错了 · 加入当天二刷';

    const leftLabel =
      pt.category === 'shici'
        ? '易产生的误解'
        : pt.category === 'syntax'
          ? '表面结构 / 易错点'
          : '表面词性（伪装前）';
    const rightLabel =
      pt.category === 'shici'
        ? '语境真义'
        : pt.category === 'syntax'
          ? '还原语序与主谓逻辑'
          : '活用类型与准确译法';

    const head = h(
      'div',
      { className: 'cl-stage-head' },
      h(
        'div',
        { className: 'case-tags' },
        revealed
          ? h('span', { className: `cl-pill is-${cat.tone}`, 'data-testid': 'cl-revealed-cat' }, cat.label)
          : h('span', { className: 'pill', 'data-testid': 'cl-blind-tag' }, '盲考意思 / 翻译'),
        isSecondPass ? h('span', { className: 'pill pill-apricot', 'data-testid': 'cl-second-pass-tag' }, '当天二刷') : null,
        h('span', { className: 'pill pill-pine', 'data-testid': 'cl-stage-badge' }, practiceOnly ? '自由抽背' : stage.label),
        pt.passageTitle ? h('span', { className: 'pill' }, pt.passageTitle) : null
      ),
      h(
        'div',
        { className: 'row', style: { gap: '10px' } },
        h('span', { className: 'muted', style: { fontSize: '13px', fontWeight: 700 }, 'data-testid': 'cl-drill-progress' }, `${passedCount} / ${totalCount}（剩 ${queue.length}）`),
        h(
          'button',
          {
            type: 'button',
            className: 'btn btn-ghost btn-sm',
            onClick: () => { if (onClose) onClose(false); },
          },
          '先退出'
        )
      )
    );

    const progressBar = h(
      'div',
      { className: 'cl-progress-track', role: 'progressbar', 'aria-valuenow': String(pct), 'aria-valuemin': '0', 'aria-valuemax': '100' },
      h('div', { className: 'cl-progress-fill', style: { width: `${pct}%` } })
    );

    const sentenceBox = h(
      'div',
      { className: `cl-sentence-box${revealed ? ` is-${cat.tone}` : ''}` },
      h('p', { className: 'cl-sentence' }, renderHighlightedSentence(pt.sentence, pt.term, revealed ? cat.tone : 'blind')),
      h('p', { className: 'cl-prompt' }, `盲考：${makeDefaultPrompt(pt)}`)
    );

    const answerBox = revealed
      ? h(
          'div',
          { className: `cl-answer-box is-${cat.tone}`, 'data-testid': 'cl-answer-box' },
          h('div', { className: 'cl-kv' }, h('span', { className: 'cl-kv-label' }, '正确'), h('div', { className: 'cl-kv-val is-strong' }, pt.meaning)),
          pt.misconception
            ? h('div', { className: 'cl-kv' }, h('span', { className: 'cl-kv-label' }, '易错'), h('div', { className: 'cl-kv-val' }, pt.misconception))
            : null
        )
      : null;

    const actions = !revealed
      ? h(
          'div',
          { className: 'cl-stage-actions' },
          h(
            'button',
            {
              type: 'button',
              className: 'btn btn-primary',
              'data-testid': 'cl-reveal-btn',
              onClick: () => {
                revealed = true;
                render();
              },
            },
            `想好了，点开核对（${modeLabel}）`
          )
        )
      : h(
          'div',
          { className: 'cl-stage-actions' },
          h(
            'button',
            {
              type: 'button',
              className: 'btn btn-primary',
              'data-testid': 'cl-pass-btn',
              onClick: async () => {
                if (!practiceOnly) {
                  const res = await passPoint(pt.id);
                  if (res?.completedDay0) {
                    toast(`✓ 「${pt.term}」当天快刷过关，已排入第 1 天（${fmtDate(res.nextDue)}）`, 'ok', 2800);
                  } else if (res?.jumpedToFinal) {
                    toast(`「${pt.term}」第 3 天秒懂！跳过第 7 天，直跳第 15 天（${fmtDate(res.nextDue)}）`, 'ok', 3400);
                  } else if (res && res.round >= (res.totalRounds || 4)) {
                    toast(`「${pt.term}」四轮全部掌握！`, 'ok', 3000);
                  } else if (res) {
                    toast(`✓ 「${pt.term}」过关 +1，下次复刷 ${fmtDate(res.nextDue)}`, 'ok', 2800);
                  }
                  if (onUpdated) await onUpdated();
                  offerUndo('pass', pt);
                }
                queue.shift();
                passedCount++;
                revealed = false;
                render();
              },
            },
            passLabel
          ),
          h(
            'button',
            {
              type: 'button',
              className: 'btn btn-outline',
              'data-testid': 'cl-fail-btn',
              onClick: async () => {
                let updated = pt;
                if (!practiceOnly) {
                  const res = await failPoint(pt.id);
                  if (res) updated = res;
                  // 4 轮单轮盲考：答错仍写排期标记（r2Failed 分流保留），但不插回队尾重刷
                  if (isFourRound) {
                    toast(
                      res?.markedDay3Fail
                        ? `已标记「${pt.term}」第 3 天答错：后续将走第 7 天和第 15 天`
                        : `「${pt.term}」已记录答错，下次排期见`,
                      'info',
                      3200
                    );
                  } else {
                    requeuedSet.add(pt.id);
                    toast(
                      res?.markedDay3Fail
                        ? `已标记「${pt.term}」第 3 天答错：已加入当天二刷，过关后将走第 7 天和第 15 天`
                        : `「${pt.term}」已加入当天二刷队列，稍后再过一遍`,
                      'info',
                      3200
                    );
                  }
                  if (onUpdated) await onUpdated();
                  offerUndo('fail', pt);
                } else {
                  requeuedSet.add(pt.id);
                  toast(`「${pt.term}」已加入本轮二刷队列`, 'info', 2200);
                }
                queue.shift();
                // 仅 Day0 / 自由抽背把答错条目插回队尾二刷；4 轮阶段本条即结束
                if (!isFourRound) queue.push(updated);
                revealed = false;
                render();
              },
            },
            failLabel
          )
        );

    host.appendChild(head);
    host.appendChild(progressBar);
    host.appendChild(sentenceBox);
    if (answerBox) host.appendChild(answerBox);
    host.appendChild(actions);
  }

  render();
  return host;
}
