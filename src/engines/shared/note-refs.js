/**
 * 「引用笔记」胶囊（APP_SPEC §9.4）：在对应解题步骤 / 选项旁挂出，点击原地弹窗查看原笔记片段
 */
import { h } from '../../core/dom.js';
import { db } from '../../core/db.js';
import { renderRichText } from '../../core/tex.js';
import { openModal } from '../../components/modal.js';

export function createNoteRefPills(refs) {
  const ids = Array.isArray(refs) ? refs.filter(Boolean) : [];
  if (!ids.length) return null;
  const box = h('span', { className: 'noteref-box' });
  (async () => {
    for (const raw of ids) {
      const id = typeof raw === 'object' ? raw.noteId : raw;
      const paraId = typeof raw === 'object' ? raw.paragraphId : null;
      const note = await db.get('notes', id).catch(() => null);
      if (!note) continue; // 笔记已被删除则静默跳过
      box.appendChild(
        h(
          'button',
          {
            type: 'button',
            className: 'pill pill-pine noteref-pill',
            title: '查看引用的个人笔记',
            onClick: () => {
              const paras = note.paragraphs || [];
              const hit = paraId ? paras.filter((p) => p.id === paraId) : paras;
              openModal({
                title: `引用笔记：${note.title}`,
                body: h('div', { className: 'stack' }, h('div', { className: 'case-tags' }, ...(note.tags || []).map((t) => h('span', { className: 'pill' }, t))), ...(hit.length ? hit : paras).map((p) => h('div', { className: 'kb-snip', html: renderRichText(p.text) }))),
                actions: [{ label: '关闭', variant: 'btn-primary' }],
              });
            },
          },
          `引用笔记 · ${note.title}`
        )
      );
    }
  })();
  return box;
}
