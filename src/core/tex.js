/**
 * KaTeX 渲染器（本地优先 + 降级源码保护）
 * 先占位保护 $...$ / $$...$$ 公式，再对整段文本解析 **加粗** 与换行，确保跨公式加粗（如 **$v-t$ 图像**）也能正确渲染。
 */
import { escapeHTML } from './dom.js';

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
 * 将含 $...$ / $$...$$ / **加粗** 的混排文本转为安全 HTML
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

  let html = escapeHTML(masked);
  html = html.replace(/\*\*([\s\S]+?)\*\*/g, '<strong>$1</strong>');
  html = html.replace(/\n/g, '<br>');
  html = html.replace(/\uE000(\d+)\uE001/g, (_, idx) => slots[Number(idx)] ?? '');
  return html;
}

export function setRichHTML(el, text) {
  el.innerHTML = renderRichText(text);
  return el;
}
