/**
 * 右上角「查看验算稿」调试弹窗（APP_SPEC §10.1）+ 「本题认知卡片」交互区块
 */
import { h } from '../../core/dom.js';
import { renderRichText } from '../../core/tex.js';
import { markTodayChecked } from '../../core/review.js';
import { openModal } from '../../components/modal.js';
import { toast } from '../../components/toast.js';
import { snackbar } from '../../components/snackbar.js';
import { undoLastCheckin } from '../../core/review-undo.js';

export function openVerifyModal(problemData) {
  const v = problemData.internalVerification || {};

  const renderList = (arr) =>
    Array.isArray(arr) && arr.length
      ? h('ul', null, ...arr.map((item) => h('li', { html: renderRichText(item) })))
      : h('span', { className: 'faint' }, '无');

  const body = h(
    'div',
    { className: 'verify' },
    h(
      'p',
      { className: 'muted', style: { fontSize: '13px', marginBottom: '14px' } },
      '以下为 JSON 首位 internalVerification 字段记录的硬验算轨迹，默认对学生隐藏，仅供核查公式、临界判据与量纲正确性。'
    ),
    h(
      'dl',
      null,
      h('dt', null, '1. 提取已知量'),
      h('dd', null, renderList(v.knowns)),
      h('dt', null, '2. 逐过程方程'),
      h('dd', null, renderList(v.processEquations)),
      h('dt', null, '3. 临界判据检验'),
      h('dd', null, renderList(v.criticalChecks)),
      h('dt', null, '4. 量纲与一致性核对'),
      h('dd', { html: renderRichText(`${v.dimensionCheck || '—'} ｜ 参考答案核准：${v.referenceConsistency || '未附参考答案'}`) }),
      h('dt', null, '5. 最终结果'),
      h('dd', null, renderList(v.finalAnswers))
    )
  );

  openModal({
    title: '后台硬验算草稿（internalVerification）',
    body,
    large: true,
    actions: [{ label: '关闭', variant: 'btn-primary' }],
  });
}

const CAT_CLASS = {
  '原理类': 'c-principle',
  '方法类': 'c-method',
  '思想动机类': 'c-motive',
};

/**
 * 渲染本题提炼的认知卡片（支持一键遮挡/展开 + 单卡点击翻开，完成检测即算当天回顾）
 */
export function createReviewCardsSection(cards = [], { problemId = null } = {}) {
  if (!Array.isArray(cards) || cards.length === 0) return null;
  let allOpen = false;
  let todayDone = false;
  const cardEls = [];

  const doneBtn = problemId
    ? h(
        'button',
        {
          type: 'button',
          className: 'btn btn-soft btn-sm',
          'data-testid': 'today-check-btn',
          onClick: async () => {
            await markTodayChecked(problemId);
            todayDone = true;
            doneBtn.textContent = '✓ 当天认知卡已回顾';
            doneBtn.disabled = true;
            toast('已完成当天思路与知识点回顾！后续将在第 2 / 3 / 7 / 15 天提醒 4 轮复习', 'ok', 3600);
            // 5 秒内可撤销；错过也可在错题详情页 / 复习列表点「撤销上次打卡」
            snackbar('已完成本次打卡', {
              actionLabel: '撤销',
              onAction: async () => {
                const res = await undoLastCheckin('problem', problemId);
                if (res.ok) {
                  todayDone = false;
                  doneBtn.textContent = '完成当天回顾打卡';
                  doneBtn.disabled = false;
                  toast('已撤销上次打卡', 'ok');
                } else {
                  toast('没有可撤销的打卡记录', 'info');
                }
              },
            });
          },
        },
        '完成当天回顾打卡'
      )
    : null;

  const toggleAllBtn = h(
    'button',
    {
      type: 'button',
      className: 'btn btn-outline btn-sm',
      onClick: () => {
        allOpen = !allOpen;
        toggleAllBtn.textContent = allOpen ? '一键遮住全部答案' : '展开全部答案';
        cardEls.forEach((c) => c.classList.toggle('is-open', allOpen));
        if (allOpen && problemId && !todayDone) {
          markTodayChecked(problemId).catch(() => {});
          todayDone = true;
          if (doneBtn) { doneBtn.textContent = '✓ 当天认知卡已回顾'; doneBtn.disabled = true; }
        }
      },
    },
    '展开全部答案'
  );

  const grid = h(
    'div',
    { className: 'rc-grid' },
    ...cards.map((rc) => {
      const btn = h(
        'button',
        {
          type: 'button',
          className: 'rc',
          onClick: () => {
            btn.classList.toggle('is-open');
            if (problemId && !todayDone) {
              markTodayChecked(problemId).catch(() => {});
              todayDone = true;
              if (doneBtn) { doneBtn.textContent = '✓ 当天认知卡已回顾'; doneBtn.disabled = true; }
            }
          },
        },
        h('div', { className: `rc-cat ${CAT_CLASS[rc.category] || 'c-method'}` }, rc.category || '方法类'),
        h('div', { className: 'rc-q', html: renderRichText(rc.q) }),
        h('div', { className: 'rc-a', html: renderRichText(rc.a) })
      );
      cardEls.push(btn);
      return btn;
    })
  );

  return h(
    'section',
    { className: 'card block-card' },
    h(
      'div',
      { className: 'block-head' },
      h('h2', { className: 'block-title' }, h('span', { className: 'block-no' }, '记'), '本题认知自测卡（当天回顾）'),
      h('div', { className: 'row', style: { gap: '8px' } }, doneBtn, toggleAllBtn)
    ),
    h(
      'div',
      { className: 'block-body' },
      h('p', { className: 'muted', style: { fontSize: '13px', marginBottom: '12px' } }, '翻开自测或点击打卡，即完成当天的知识点与思路回顾（后续按第 2 天 · 第 3 天 · 第 7 天 · 第 15 天进行 4 轮复习）。'),
      grid
    )
  );
}
