/**
 * KaTeX 渲染器（本地优先 + 降级源码保护）
 * 先占位保护 $...$ / $$...$$ 公式，再对整段文本解析 **加粗** 与换行，确保跨公式加粗（如 **$v-t$ 图像**）也能正确渲染。
 */
import { escapeHTML } from './dom.js';
import { maskTableBlocks } from './safe-html.js';

/**
 * 剥离一层多余的行内/行间数学定界符。
 * AI 输出的公式常自带 $...$ / $$...$$ / \(...\) / \[...\]，
 * 直接喂给 KaTeX 会触发 katex-error，把带 $ 的原始源码印到页面上。
 */
export function stripMathDelimiters(raw) {
  let tex = String(raw ?? '').trim();
  if (!tex) return '';
  // 成对定界符：优先长配对（$$ > $），避免先剥掉 $$ 的单侧
  const pairs = [
    [/^\$\$([\s\S]*?)\$\$$/, '$1'],
    [/^\\\(([\s\S]*?)\\\)$/, '$1'],
    [/^\\\[([\s\S]*?)\\\]$/, '$1'],
    [/^\$([\s\S]*?)\$$/, '$1'],
  ];
  for (const [re, rep] of pairs) {
    const m = tex.match(re);
    if (m) {
      tex = m[1].trim();
      break;
    }
  }
  return tex;
}

/**
 * 安全渲染单条 KaTeX 公式：
 * - 去掉多余 $ 定界符
 * - 出错时不吞空，降级为可见的源码文本（而不是渲染成一片空白）
 */
export function safeRenderMath(raw, displayMode = false) {
  if (raw === null || raw === undefined) return '';
  const tex = stripMathDelimiters(raw);
  if (!tex) return '';
  if (typeof window !== 'undefined' && window.katex) {
    try {
      return window.katex.renderToString(tex, {
        displayMode,
        throwOnError: false,
        strict: 'ignore',
        trust: false,
      });
    } catch (err) {
      // eslint-disable-next-line no-console
      console.warn('[KaTeX fallback]', tex, err);
    }
  }
  // 降级：显示原文而不是空白
  return `<code class="tex-fallback">${escapeHTML(tex)}</code>`;
}

export function renderTeX(tex, displayMode = false) {
  const clean = String(tex ?? '').trim();
  if (!clean) return '';
  if (typeof window !== 'undefined' && window.katex) {
    try {
      return window.katex.renderToString(clean, {
        displayMode,
        throwOnError: false,
        strict: 'ignore',
        trust: false,
      });
    } catch {
      // 降级
    }
  }
  return `<code class="tex-fallback">${escapeHTML(clean)}</code>`;
}

/**
 * 将含 $...$ / $$...$$ / **加粗** / <table> 的混排文本转为安全 HTML
 *
 * 管线顺序（不可调换）：
 * 1. 遮罩公式 → KaTeX 渲染进 slots；
 * 2. 遮罩 `<table>…</table>` → `safe-html.js` 白名单净化后进 slots；
 * 3. 剩余文本整体 `escapeHTML()`；
 * 4. `**加粗**` → `<strong>`、换行 → `<br>`；
 * 5. 回填公式与表格 slots。
 * 因此表格单元格里的 `$x$`、`$v$`、`$T/4$` 仍走第 1 步的 KaTeX，不会被转义成源码。
 */
export function renderRichText(text) {
  const src = String(text ?? '');
  if (!src) return '';

  const slots = [];
  let masked = '';
  let i = 0;
  const n = src.length;

  while (i < n) {
    const ch = src[i];
    if (ch === '\\' && src[i + 1] === '$') {
      masked += '$';
      i += 2;
      continue;
    }
    if (ch === '$') {
      const isDisplay = src[i + 1] === '$';
      const delim = isDisplay ? '$$' : '$';
      const start = i + delim.length;
      let end = -1;
      let j = start;
      while (j < n) {
        if (src[j] === '\\') {
          j += 2;
          continue;
        }
        if (isDisplay) {
          if (src[j] === '$' && src[j + 1] === '$') {
            end = j;
            break;
          }
        } else {
          if (src[j] === '$') {
            end = j;
            break;
          }
        }
        j += 1;
      }
      if (end > start) {
        const idx = slots.length;
        slots.push(renderTeX(src.slice(start, end), isDisplay));
        masked += `\uE000${idx}\uE001`;
        i = end + delim.length;
        continue;
      }
    }
    masked += ch;
    i += 1;
  }

  // 表格块：先净化成安全 HTML 再遮罩，避免随后被 escapeHTML 转义成标签源码
  const maskedTables = maskTableBlocks(masked, slots);

  let html = escapeHTML(maskedTables);
  html = html.replace(/\*\*([\s\S]+?)\*\*/g, '<strong>$1</strong>');
  html = html.replace(/\n/g, '<br>');
  // 回填 slots：表格 slot 内部还嵌着公式 slot，必须多轮回填（String.replace 不会重扫替换结果）
  for (let pass = 0; pass < 5 && /\uE000\d+\uE001/.test(html); pass++) {
    html = html.replace(/\uE000(\d+)\uE001/g, (_, idx) => slots[Number(idx)] ?? '');
  }
  return html;
}
export function setRichHTML(el, text) {
  el.innerHTML = renderRichText(text);
  return el;
}
