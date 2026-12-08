/**
 * 方程渲染器（APP_SPEC §5.2.4 公式批注铁律）
 * - 仅对原始物理规律方程（kind === "law"）做逐项水平拆分（上 KaTeX 物理项，下 ≤8 字灰色批注，运算符居中对齐）
 * - 纯代数化简（algebra）与数值代入（numeric）严禁批注（前端强制保护）
 * - 每条规律方程正上方常驻浅灰胶囊「方程头标条」（对象 · 过程 · 基准/正方向），不受「公式批注」开关隐藏
 *
 * 健壮性（AI 输出容错）：
 * - 字段名兼容：term 的公式可能写作 tex/latex/expr/formula/math/symbol/term/content
 * - 批注键兼容：note/annotation/meaning/label/desc
 * - 多余 $ 定界符自动剥离（否则 KaTeX 报 katex-error 并把原始源码印到页面上）
 * - 兜底不吞空：渲染失败时降级显示原文，绝不渲染成一片空白
 * - 空壳防护：联立化简/代入求解确实没有内容时，不渲染空卡片
 */
import { h } from '../../core/dom.js';
import { safeRenderMath, renderRichText } from '../../core/tex.js';

/** 取第一个非空的字符串候选值 */
function firstText(...vals) {
  for (const v of vals) {
    if (v === null || v === undefined) continue;
    const s = String(v).trim();
    if (s) return s;
  }
  return '';
}

/**
 * 统一提取带批注方程的公式项字段（兼容多种 AI 输出键名）
 */
export function normalizeAnnotatedTerms(equationObj) {
  const list =
    equationObj?.terms ||
    equationObj?.parts ||
    equationObj?.items ||
    equationObj?.annotations ||
    equationObj?.components ||
    [];
  if (!Array.isArray(list)) return [];
  return list
    .filter((item) => item && typeof item === 'object')
    .map((item) => {
      const tex = firstText(
        item.tex,
        item.latex,
        item.expr,
        item.formula,
        item.math,
        item.symbol,
        item.term,
        item.content
      );
      const note = firstText(item.note, item.annotation, item.meaning, item.label, item.desc);
      const isOp =
        Boolean(item.isOperator ?? item.isOp ?? item.op) ||
        !note ||
        /^[=+\-×·÷≤≥<>≈±]$/.test(tex);
      return { tex, note, isOp };
    })
    .filter((t) => t.tex || t.note);
}

/**
 * 统一提取「联立化简 / 代入求解」内容，若确实为空则返回空数组（不渲染空壳卡片）
 */
export function extractDerivationLines(eq) {
  const raw =
    eq?.simplification ??
    eq?.algebra ??
    eq?.derivation ??
    eq?.substitution ??
    eq?.calcSteps ??
    eq?.steps ??
    eq?.lines;
  if (raw === null || raw === undefined) return [];

  if (typeof raw === 'string') {
    const s = raw.trim();
    return s ? [s] : [];
  }
  if (Array.isArray(raw)) {
    return raw
      .map((x) => {
        if (x === null || x === undefined) return '';
        if (typeof x === 'object') {
          return firstText(
            x.tex,
            x.latex,
            x.expr,
            x.formula,
            x.math,
            x.text,
            x.content,
            x.result
          );
        }
        return String(x).trim();
      })
      .filter(Boolean);
  }
  if (typeof raw === 'object') {
    const val = firstText(
      raw.tex,
      raw.latex,
      raw.expr,
      raw.formula,
      raw.math,
      raw.text,
      raw.content,
      raw.result
    );
    return val ? [val] : [];
  }
  return [];
}

/** 取一条方程的完整公式文本（兼容多种键名），取不到返回 '' */
function equationPlainText(eq) {
  const direct = firstText(
    eq?.tex,
    eq?.latex,
    eq?.expr,
    eq?.formula,
    eq?.math,
    eq?.content,
    eq?.text
  );
  if (direct) return direct;

  const terms = normalizeAnnotatedTerms(eq);
  if (terms.length) {
    return terms
      .map((t) => t.tex)
      .filter(Boolean)
      .join(' ');
  }
  return '';
}

export function renderEquation(eq) {
  if (!eq || typeof eq !== 'object') return h('div', { className: 'eq' });

  const minLevel = eq.level === 'full' ? 3 : 2;
  const box = h('div', { className: 'eq', dataset: { min: String(minLevel) } });

  // 常驻浅灰胶囊方程头标条（即使关闭公式批注也保持常显）
  if (eq.header && (eq.header.object || eq.header.process || eq.header.reference)) {
    const parts = [eq.header.object, eq.header.process, eq.header.reference].filter(Boolean);
    // 完整内容作为 title，单行省略后仍可查看
    const head = h('div', {
      className: 'eq-head',
      title: parts.map((p) => String(p)).join(' · '),
    });
    parts.forEach((p, idx) => {
      if (idx > 0) head.appendChild(h('span', { className: 'sep' }, '·'));
      // 头标文字可能含 $...$，走富文本渲染避免源码外泄
      const span = h('span');
      span.innerHTML = renderRichText(String(p));
      head.appendChild(span);
    });
    box.appendChild(head);
  }

  const terms = normalizeAnnotatedTerms(eq);
  const isLaw = eq.kind === 'law';
  const plainText = equationPlainText(eq);
  const derivationLines = extractDerivationLines(eq);

  // 「联立化简 / 代入求解」标签：仅在确有内容时渲染，避免空壳卡片
  if (eq.kind === 'algebra' || eq.kind === 'numeric') {
    const hasContent = Boolean(plainText.trim()) || derivationLines.length > 0;
    if (hasContent) {
      box.appendChild(
        h('div', { className: 'eq-kind' }, eq.kind === 'algebra' ? '联立化简' : '代入求解')
      );
    }
  }

  // 严格铁律：仅 kind === "law" 且提供 terms 时渲染逐项批注
  if (isLaw && terms.length > 0) {
    const grid = h('div', { className: 'eq-terms' });
    for (const term of terms) {
      const rawNote = term.isOp ? '' : term.note;
      // 批注按 APP_SPEC 限长（≤10 字），但被截断时必须显式加省略号，
      // 否则视觉上就是"右侧硬截断"；完整原文通过 title 提示保留。
      const noteText = rawNote.length > 10 ? `${rawNote.slice(0, 10)}…` : rawNote;
      grid.appendChild(h('div', { className: 'eq-tex', html: safeRenderMath(term.tex, false) }));
      grid.appendChild(
        h(
          'div',
          {
            className: `eq-note${term.isOp ? ' is-op' : ''}`,
            title: rawNote || undefined,
          },
          noteText || '\u00A0'
        )
      );
    }
    box.appendChild(h('div', { className: 'eq-scroll' }, grid));
    return box;
  }

  // 纯代数或数值（或未拆分 terms 的公式），严禁附带批注
  if (plainText.trim()) {
    box.appendChild(h('div', { className: 'eq-plain', html: safeRenderMath(plainText, true) }));
  } else if (derivationLines.length) {
    const wrap = h('div', { className: 'eq-plain' });
    for (const line of derivationLines) {
      wrap.appendChild(h('div', { className: 'eq-line', html: safeRenderMath(line, false) }));
    }
    box.appendChild(wrap);
  } else {
    // 兜底：确实没有内容时不渲染空卡片内容，但保留容器供后续定位
    box.appendChild(h('div', { className: 'eq-plain is-empty' }, '（该步无公式）'));
  }

  return box;
}
