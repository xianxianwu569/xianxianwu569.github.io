/**
 * 方程渲染器（APP_SPEC §5.2.4 公式批注铁律）
 * - 仅对原始物理规律方程（kind === "law"）做逐项水平拆分（上 KaTeX 物理项，下 ≤8 字灰色批注，运算符居中对齐）
 * - 纯代数化简（algebra）与数值代入（numeric）严禁批注（前端强制保护）
 * - 每条规律方程正上方常驻浅灰胶囊「方程头标条」（对象 · 过程 · 基准/正方向），不受「公式批注」开关隐藏
 */
import { h } from '../../core/dom.js';
import { renderTeX } from '../../core/tex.js';

export function renderEquation(eq) {
  const minLevel = eq.level === 'full' ? 3 : 2;
  const box = h('div', { className: 'eq', dataset: { min: String(minLevel) } });

  // 常驻浅灰胶囊方程头标条（即使关闭公式批注也保持常显）
  if (eq.header && (eq.header.object || eq.header.process || eq.header.reference)) {
    const parts = [eq.header.object, eq.header.process, eq.header.reference].filter(Boolean);
    const head = h('div', { className: 'eq-head' });
    parts.forEach((p, idx) => {
      if (idx > 0) head.appendChild(h('span', { className: 'sep' }, '·'));
      head.appendChild(h('span', null, p));
    });
    box.appendChild(head);
  } else if (eq.kind === 'algebra' || eq.kind === 'numeric') {
    box.appendChild(
      h('div', { className: 'eq-kind' }, eq.kind === 'algebra' ? '联立化简' : '代入求解')
    );
  }

  // 严格铁律：仅 kind === 'law' 且提供 terms 时渲染逐项批注
  if (eq.kind === 'law' && Array.isArray(eq.terms) && eq.terms.length > 0) {
    const grid = h('div', { className: 'eq-terms' });
    for (const term of eq.terms) {
      const isOp = Boolean(term.op) || !term.note;
      const noteText = isOp ? '' : String(term.note).slice(0, 10);
      grid.appendChild(h('div', { className: 'eq-tex', html: renderTeX(term.tex, false) }));
      grid.appendChild(h('div', { className: `eq-note${isOp ? ' is-op' : ''}` }, noteText || '\u00A0'));
    }
    box.appendChild(h('div', { className: 'eq-scroll' }, grid));
  } else {
    // 纯代数或数值（或未拆分 terms 的公式），严禁附带批注
    const tex = eq.tex || (Array.isArray(eq.terms) ? eq.terms.map((t) => t.tex).join(' ') : '');
    box.appendChild(h('div', { className: 'eq-plain', html: renderTeX(tex, true) }));
  }

  return box;
}
