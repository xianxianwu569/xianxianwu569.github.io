/**
 * 单篇文言文「红灯区排雷总结 + 当天快刷」详情页（#/read/passage/:id）
 * 严格遵循：过滤白区、只列三类红灯区、不使用表格、题目陷阱默认折叠。
 */
import { h, clear } from '../../core/dom.js';
import { db } from '../../core/db.js';
import { RED_CATEGORIES, isPointDue, addPointToPassage } from '../../core/classical.js';
import { icon } from '../../components/icons.js';
import { toast } from '../../components/toast.js';
import { openLightbox } from '../../components/lightbox.js';
import { renderRedPointCard, createFlashcardStage } from './shared.js';

export async function renderPassageDetailView(rootEl, { id }) {
  const urls = [];
  let drilling = false;
  let drillMode = 'day0'; // 'day0' | 'all'

  async function load() {
    const [passage, allPts] = await Promise.all([
      db.get('passages', id),
      db.getAll('classicalPoints'),
    ]);
    const points = allPts.filter((p) => p.passageId === id);
    return { passage, points };
  }

  const host = h('div', { className: 'container read-page' });
  rootEl.appendChild(host);

  async function render() {
    clear(host);
    const { passage, points } = await load();
    if (!passage) {
      host.appendChild(
        h(
          'div',
          { className: 'card empty-card', style: { marginTop: '32px' } },
          h('h2', null, '没有找到这篇文言文记录'),
          h('a', { href: '#/read/archive', className: 'btn btn-primary' }, '返回已精读篇目')
        )
      );
      return;
    }

    const day0Pending = points.filter((p) => !p.day0Done);
    const duePending = points.filter((p) => isPointDue(p));

    const head = h(
      'div',
      { className: 'page-head' },
      h('a', { href: '#/read/archive', className: 'back-link' }, h('span', { html: icon('arrowLeft'), style: { display: 'inline-flex' } }), '返回已精读篇目'),
      h(
        'div',
        { className: 'row' },
        day0Pending.length
          ? h(
              'button',
              {
                type: 'button',
                className: 'btn btn-primary btn-sm',
                'data-testid': 'passage-drill-btn',
                onClick: () => {
                  drillMode = 'day0';
                  drilling = true;
                  render();
                },
              },
              `立即当天快刷（${day0Pending.length} 条）`
            )
          : h(
              'div',
              { className: 'row', style: { gap: '8px' } },
              h('a', { href: '#/library/review?subject=chinese', className: 'btn btn-outline btn-sm', 'data-testid': 'passage-goto-review' }, '去 4 轮复习（语文）'),
              h(
                'button',
                {
                  type: 'button',
                  className: 'btn btn-primary btn-sm',
                  'data-testid': 'passage-drill-btn',
                  onClick: () => {
                    drillMode = duePending.length ? 'due' : 'all';
                    drilling = true;
                    render();
                  },
                },
                duePending.length ? `复刷到期考点（${duePending.length} 条）` : `自由抽背本篇（${points.length} 条）`
              )
            )
      )
    );

    const titleBlock = h(
      'div',
      { style: { marginBottom: '16px' } },
      h(
        'div',
        { className: 'case-tags', style: { marginBottom: '8px' } },
        h('span', { className: 'pill pill-pine' }, '文言文排雷'),
        passage.source ? h('span', { className: 'pill' }, passage.source) : null,
        day0Pending.length === 0 && points.length > 0
          ? h('span', { className: 'pill pill-pine', 'data-testid': 'passage-day0-status' }, '✓ 当天已快刷')
          : h('span', { className: 'pill pill-apricot', 'data-testid': 'passage-day0-status' }, `当天待快刷 ${day0Pending.length} 条`),
        passage.isDemo ? h('span', { className: 'pill pill-line' }, '公开示范篇') : null
      ),
      h('h1', { className: 'detail-title', style: { margin: '0 0 8px' } }, passage.title),
      passage.summary ? h('p', { style: { margin: '0 0 6px', fontSize: '15px', lineHeight: 1.7, color: 'var(--ink)' } }, passage.summary) : null,
      passage.whiteZoneNote
        ? h('div', { className: 'cl-rule-strip' }, `白区过滤：${passage.whiteZoneNote}`)
        : null
    );

    host.appendChild(head);
    host.appendChild(titleBlock);

    // 当天快刷提示横幅或正在进行的闪卡舞台
    if (drilling) {
      const targetItems =
        drillMode === 'day0'
          ? day0Pending
          : drillMode === 'due'
            ? duePending
            : points;
      const stage = createFlashcardStage({
        items: targetItems,
        modeLabel: drillMode === 'day0' ? '当天快刷' : drillMode === 'due' ? '到期复刷' : '本篇抽背',
        practiceOnly: drillMode === 'all',
        onClose: () => {
          drilling = false;
          render();
        },
      });
      host.appendChild(stage);
    } else if (day0Pending.length > 0) {
      host.appendChild(
        h(
          'section',
          { className: 'cl-drill-hero', 'data-testid': 'passage-day0-banner' },
          h(
            'div',
            null,
            h('h2', null, `本篇锁定 ${points.length} 个红灯考点，当天先快速刷一遍`),
            h('p', null, '不看解释先口头回忆 3 秒，卡壳的会自动插回队尾，全刷顺即完成当天打卡。')
          ),
          h(
            'button',
            {
              type: 'button',
              className: 'btn btn-primary',
              'data-testid': 'passage-start-day0',
              onClick: () => {
                drillMode = 'day0';
                drilling = true;
                render();
              },
            },
            `立即快刷本篇（${day0Pending.length} 条）`
          )
        )
      );
    }

    // 三大红灯区精炼总结（严禁表格）
    for (const cat of RED_CATEGORIES) {
      const list = points.filter((p) => p.category === cat.key);
      if (!list.length) continue;
      host.appendChild(
        h(
          'section',
          { className: 'cl-group', dataset: { category: cat.key } },
          h(
            'div',
            { className: 'cl-group-head' },
            h('span', { className: `cl-pill is-${cat.tone}` }, cat.dot),
            h('h3', null, `${cat.label}（${list.length}）`),
            h('span', { className: 'muted', style: { fontSize: '13px' } }, cat.desc)
          ),
          h('div', { className: 'cl-point-list' }, ...list.map((pt) => renderRedPointCard(pt)))
        )
      );
    }

    // 手动补录遗漏考点折叠区
    const mCat = h(
      'select',
      { className: 'input', style: { width: 'auto', minWidth: '150px' } },
      ...RED_CATEGORIES.map((rc) => h('option', { value: rc.key }, rc.label))
    );
    const mTerm = h('input', { type: 'text', className: 'input', placeholder: '红灯字词/句段（如：鄙）' });
    const mSentence = h('input', { type: 'text', className: 'input', placeholder: '所在文言原句' });
    const mMeaning = h('input', { type: 'text', className: 'input', placeholder: '正确意思 / 译法（必填）' });
    const mMisconception = h('input', { type: 'text', className: 'input', placeholder: '（可选）易错点' });
    host.appendChild(
      h(
        'details',
        { className: 'cl-traps-fold', 'data-testid': 'passage-manual-add-fold' },
        h('summary', null, '+ 发现遗漏？手动补录一条考点到本篇'),
        h(
          'div',
          { style: { display: 'grid', gap: '8px', marginTop: '12px' } },
          h('div', { style: { display: 'grid', gap: '8px', gridTemplateColumns: 'repeat(auto-fit, minmax(180px, 1fr))' } }, mCat, mTerm),
          mSentence,
          mMeaning,
          mMisconception,
          h(
            'div',
            null,
            h(
              'button',
              {
                type: 'button',
                className: 'btn btn-primary btn-sm',
                onClick: async () => {
                  const term = mTerm.value.trim();
                  const meaning = mMeaning.value.trim();
                  if (!term || !meaning) {
                    toast('请填写「红灯字词/句段」和「正确意思 / 译法」', 'info');
                    return;
                  }
                  await addPointToPassage(passage.id, {
                    category: mCat.value,
                    term,
                    sentence: mSentence.value.trim() || term,
                    meaning,
                    misconception: mMisconception.value.trim(),
                    hook: '',
                  });
                  toast(`已补录「${term}」，加入本篇当天待快刷`, 'ok', 2800);
                  render();
                },
              },
              '保存到本篇'
            )
          )
        )
      )
    );

    // 折叠区：题目踩了哪个红灯陷阱（默认收起，不喧宾夺主）
    if (Array.isArray(passage.questionTraps) && passage.questionTraps.length) {
      host.appendChild(
        h(
          'details',
          { className: 'cl-traps-fold', 'data-testid': 'passage-traps-fold' },
          h('summary', null, `题目红灯陷阱速览（${passage.questionTraps.length} 条 · 点开核对题目踩了哪个雷）`),
          h(
            'ul',
            { className: 'cl-traps-list' },
            ...passage.questionTraps.map((t) =>
              h(
                'li',
                null,
                h('strong', { style: { color: 'var(--ink)' } }, `${t.label}：`),
                t.trap,
                t.linkedTerm ? h('span', { className: 'pill', style: { marginLeft: '6px', height: '20px', fontSize: '11px' } }, `关联：${t.linkedTerm}`) : null
              )
            )
          )
        )
      );
    }

    // 原图预览折叠区
    if (Array.isArray(passage.imageIds) && passage.imageIds.length) {
      const imgList = [];
      for (const imgId of passage.imageIds) {
        const rec = await db.get('images', imgId).catch(() => null);
        if (rec?.blob) {
          const u = URL.createObjectURL(rec.blob);
          urls.push(u);
          imgList.push(u);
        }
      }
      if (imgList.length) {
        host.appendChild(
          h(
            'details',
            { className: 'cl-traps-fold' },
            h('summary', null, `查看上传的文言文原图（${imgList.length} 张）`),
            h(
              'div',
              { className: 'cl-thumbs', style: { marginTop: '12px' } },
              ...imgList.map((src, i) =>
                h(
                  'div',
                  { className: 'cl-thumb', style: { cursor: 'zoom-in' }, onClick: () => openLightbox(src, `${passage.title} 原图 ${i + 1}`) },
                  h('img', { src, alt: `原图 ${i + 1}` })
                )
              )
            )
          )
        );
      }
    }
  }

  await render();
  return () => {
    urls.forEach((u) => URL.revokeObjectURL(u));
  };
}
