/**
 * 多题 OCR 清单勾选与排队生成弹窗（APP_SPEC §4.2.4）
 */
import { h } from '../core/dom.js';
import { retrieveSnippets, getKbIndex } from '../core/kb.js';
import { inferTagsFromText } from '../core/boards.js';
import { SUBJECTS, inferSubject } from '../core/schema.js';
import { generateProblemViaApi } from '../core/gemini.js';
import { ingestProblem } from '../core/ingest.js';
import { icon } from './icons.js';
import { toast } from './toast.js';

export function openQueueModal({ questions = [], items = [], refImage = null }) {
  return new Promise((resolve) => {
    const root = document.getElementById('overlay-root') || document.body;
    let running = false;
    let aborted = false;
    let abortCtrl = null;

    const states = questions.map((q, idx) => ({
      checked: true,
      q: { ...q },
      status: 'pending', // pending | running | done | error
      problemId: null,
      error: '',
      idx,
    }));

    const rowsEl = h('div', { className: 'stack' });
    const progressEl = h('div', { className: 'muted', style: { fontSize: '13.5px', marginBottom: '10px' } }, `共识别到 ${questions.length} 道题目，请勾选需要生成剥茧精析的题目（可调整题型）：`);

    const startBtn = h('button', { type: 'button', className: 'btn btn-primary' }, `开始排队生成（${questions.length} 题）`);
    const cancelBtn = h('button', { type: 'button', className: 'btn btn-outline' }, '取消');

    function renderRows() {
      rowsEl.innerHTML = '';
      let checkedCount = 0;
      for (const st of states) {
        if (st.checked) checkedCount++;
        const cb = h('input', {
          type: 'checkbox',
          checked: st.checked,
          disabled: running,
          style: { width: '18px', height: '18px', accentColor: 'var(--pine)', marginTop: '3px', flex: 'none' },
          onChange: () => {
            st.checked = cb.checked;
            syncStartBtn();
          },
        });

        const curSubj = inferSubject(st.q);
        st.q.subject = curSubj;
        const subjSel = h(
          'select',
          {
            className: 'select',
            disabled: running,
            'aria-label': '学科',
            style: { width: 'auto', minHeight: '36px', padding: '4px 10px', fontSize: '13px' },
            onChange: () => { st.q.subject = subjSel.value; },
          },
          ...SUBJECTS.map((s) => h('option', { value: s.key, selected: curSubj === s.key }, s.label))
        );

        const typeSel = h(
          'select',
          {
            className: 'select',
            disabled: running,
            'aria-label': '题型',
            style: { width: 'auto', minHeight: '36px', padding: '4px 10px', fontSize: '13px' },
            onChange: () => { st.q.type = typeSel.value; },
          },
          h('option', { value: 'calculation', selected: st.q.type === 'calculation' }, '解答大题'),
          h('option', { value: 'choice', selected: st.q.type === 'choice' }, '选择小题'),
          h('option', { value: 'fill', selected: st.q.type === 'fill' }, '填空小题')
        );

        const badge =
          st.status === 'running'
            ? h('span', { className: 'pill pill-apricot' }, '拆解中…')
            : st.status === 'done'
              ? h('a', { href: `#/learn/${encodeURIComponent(st.problemId)}`, className: 'pill pill-pine', onClick: () => close(st.problemId) }, '✓ 已归档 · 查看')
              : st.status === 'error'
                ? h('span', { className: 'pill pill-err', title: st.error }, '✕ 失败')
                : null;

        rowsEl.appendChild(
          h(
            'div',
            {
              className: 'card',
              style: {
                padding: '12px 14px',
                background: st.status === 'done' ? 'var(--pine-soft)' : 'var(--paper-2)',
                display: 'flex',
                gap: '10px',
                alignItems: 'flex-start',
              },
            },
            cb,
            h(
              'div',
              { className: 'grow', style: { minWidth: 0 } },
              h(
                'div',
                { className: 'row-between', style: { gap: '8px' } },
                h('strong', { style: { fontSize: '14.5px' } }, `第 ${st.idx + 1} 题 · ${st.q.title || '未命名题目'}`),
                h('div', { className: 'row', style: { gap: '6px' } }, subjSel, typeSel, badge)
              ),
              st.q.ocrText
                ? h('p', { className: 'muted', style: { fontSize: '12.5px', marginTop: '4px', display: '-webkit-box', WebkitLineClamp: '2', WebkitBoxOrient: 'vertical', overflow: 'hidden' } }, st.q.ocrText)
                : null,
              st.error ? h('p', { style: { fontSize: '12px', color: 'var(--err)', marginTop: '4px' } }, st.error) : null
            )
          )
        );
      }
      if (!running) {
        startBtn.disabled = checkedCount === 0;
        startBtn.textContent = `开始排队生成（${checkedCount} 题）`;
      }
    }

    function syncStartBtn() {
      const n = states.filter((s) => s.checked).length;
      startBtn.disabled = n === 0;
      startBtn.textContent = `开始排队生成（${n} 题）`;
    }

    const scrim = h('div', { className: 'scrim' });
    const modal = h(
      'div',
      { className: 'modal modal-lg', role: 'dialog', 'aria-modal': 'true', 'aria-label': '多题识别与排队生成' },
      h(
        'div',
        { className: 'modal-head' },
        h('h3', { className: 'modal-title' }, '识别到多道题目 · 勾选排队生成'),
        h('button', { type: 'button', className: 'btn btn-ghost btn-icon', 'aria-label': '关闭', html: icon('close'), onClick: () => close(null) })
      ),
      h('div', { className: 'modal-body' }, progressEl, rowsEl),
      h('div', { className: 'modal-foot' }, cancelBtn, startBtn)
    );
    const wrap = h('div', { className: 'modal-wrap' }, modal);

    function close(firstId) {
      aborted = true;
      abortCtrl?.abort();
      scrim.classList.remove('is-open');
      modal.classList.remove('is-open');
      setTimeout(() => {
        scrim.remove();
        wrap.remove();
      }, 210);
      resolve(firstId);
    }

    cancelBtn.addEventListener('click', () => close(null));
    scrim.addEventListener('click', () => { if (!running) close(null); });

    startBtn.addEventListener('click', async () => {
      const queue = states.filter((s) => s.checked);
      if (!queue.length) return;
      running = true;
      startBtn.disabled = true;
      cancelBtn.textContent = '中止队列';
      renderRows();

      let firstSuccessId = null;
      let doneCount = 0;

      for (let i = 0; i < queue.length; i++) {
        if (aborted) break;
        const st = queue[i];
        st.status = 'running';
        progressEl.textContent = `正在按队列拆解第 ${i + 1} / ${queue.length} 题：${st.q.title}…`;
        renderRows();

        const targetImgs = Array.isArray(st.q.imageIndices) && st.q.imageIndices.length
          ? st.q.imageIndices.map((idx) => items[idx]).filter(Boolean)
          : items;
        const usedItems = targetImgs.length ? targetImgs : items;

        const subj = inferSubject(st.q);
        const hintTags = Array.from(new Set([...(st.q.modules || []), ...inferTagsFromText(st.q.ocrText || st.q.title, subj)]));
        const [kbSnippets, subjKbIndex] = await Promise.all([
          retrieveSnippets({ subject: subj, tags: hintTags, text: `${st.q.title || ''} ${st.q.ocrText || ''}` }),
          getKbIndex(12, subj),
        ]);

        abortCtrl = new AbortController();
        const res = await generateProblemViaApi({
          images: usedItems.map((it) => it.blob),
          refImage: refImage?.blob || null,
          text: st.q.ocrText || '',
          subject: subj,
          questionHint: st.q,
          kbSnippets,
          kbIndex: subjKbIndex,
          signal: abortCtrl.signal,
        });

        if (aborted) break;
        if (res.ok) {
          const pid = await ingestProblem(res.data, usedItems, { source: 'API 多题队列' });
          st.status = 'done';
          st.problemId = pid;
          if (!firstSuccessId) firstSuccessId = pid;
          doneCount++;
        } else {
          st.status = 'error';
          st.error = res.error || '生成失败';
        }
        renderRows();
      }

      running = false;
      progressEl.textContent = `队列完成：成功归档 ${doneCount} / ${queue.length} 题。`;
      cancelBtn.textContent = '关闭';
      if (firstSuccessId) {
        startBtn.disabled = false;
        startBtn.textContent = doneCount > 1 ? '前往我的题库查看全部' : '立即打开精析页 →';
        startBtn.onclick = () => {
          close(firstSuccessId);
          location.hash = doneCount > 1 ? '#/library/bank' : `#/learn/${encodeURIComponent(firstSuccessId)}`;
        };
        toast(`多题队列完成，已归档 ${doneCount} 题`, 'ok');
      }
    });

    root.appendChild(scrim);
    root.appendChild(wrap);
    renderRows();
    requestAnimationFrame(() => {
      scrim.classList.add('is-open');
      modal.classList.add('is-open');
    });
  });
}
