/**
 * 富文本里的 HTML 表格安全渲染（白名单沙箱）
 *
 * 【背景】MinerU 拆解出的 `pages[].bodyText` 里含 `<table><tr><td>…</td></tr></table>`，
 * 而 `tex.js: renderRichText()` 的管线是「先遮罩公式 → 再 `escapeHTML()` 全文转义」，
 * 表格标签会被转义成 `&lt;table&gt;` 原样印在题卡上（物理 [184] 弹簧与振动 等题）。
 *
 * 【设计红线】
 * 1. 只放行标准表格标签，且**只放行 `rowspan` / `colspan` / `align` 三个属性**；
 *    任何 `on*` 事件属性、`style`、`href`、`src` 一律丢弃，XSS 无从注入。
 * 2. 非白名单标签一律**剥离**（`<script>` / `<style>` 连同内容整块删除），
 *    绝不让它们成为活动 DOM。
 * 3. 白名单标签以外的 `<` 一律按纯文本转义 —— 正文里的 `v<t`、`a<b 且 c>d`
 *    这类不等式写法不会被误当成标签吃掉（它们不在白名单正则的匹配范围内）。
 * 4. 本模块只做字符串级净化，**不依赖 DOM**，可在 Node 里直接单测。
 */
import { escapeHTML } from './dom.js';

/** 允许原样输出的标签 */
export const ALLOWED_TABLE_TAGS = Object.freeze([
  'table', 'thead', 'tbody', 'tfoot', 'tr', 'th', 'td', 'caption',
]);

/** 允许保留的属性（其余一律剥离） */
export const ALLOWED_TABLE_ATTRS = Object.freeze(['rowspan', 'colspan', 'align']);

/** 整块连内容一起删除的危险容器 */
const DANGEROUS_CONTAINERS = ['script', 'style', 'iframe', 'object', 'embed', 'svg', 'math', 'template'];

/** 只删标签、保留其内部文本的危险标签 */
const DANGEROUS_VOID = [
  'img', 'a', 'link', 'meta', 'base', 'form', 'input', 'button', 'textarea', 'select',
  'video', 'audio', 'source', 'frame', 'frameset', 'applet', 'marquee', 'body', 'html', 'head',
];

const ALLOWED_RE = new RegExp(`</?(${ALLOWED_TABLE_TAGS.join('|')})\\b([^<>]*)>`, 'gi');
const CONTAINER_RE = new RegExp(`<(${DANGEROUS_CONTAINERS.join('|')})\\b[\\s\\S]*?<\\/\\1\\s*>`, 'gi');
const VOID_RE = new RegExp(`</?(?:${DANGEROUS_VOID.join('|')})\\b[^<>]*>`, 'gi');
const COMMENT_RE = /<!--[\s\S]*?-->/g;
const ATTR_RE = /([a-zA-Z][a-zA-Z0-9:_-]*)\s*(?:=\s*("([^"]*)"|'([^']*)'|([^\s"'>/]+)))?/g;

/** 仅用于「先解码再转义」的安全实体白名单 */
const SAFE_ENTITIES = {
  amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: '\u00a0',
};

/**
 * 解码少量安全 HTML 实体（MinerU 会把撇号写成 `M&#x27;`）。
 * 解码后由调用方重新 `escapeHTML()`，因此 `&lt;script&gt;` 不会变成活动标签。
 * @param {string} s
 * @returns {string}
 */
export function decodeSafeEntities(s) {
  return String(s ?? '').replace(/&(#x?[0-9a-fA-F]+|[a-zA-Z]+);/g, (m, body) => {
    if (body[0] === '#') {
      const hex = body[1] === 'x' || body[1] === 'X';
      const code = parseInt(hex ? body.slice(2) : body.slice(1), hex ? 16 : 10);
      if (!Number.isFinite(code) || code < 32 || code > 0x10ffff) return m;
      try {
        return String.fromCodePoint(code);
      } catch {
        return m;
      }
    }
    const key = body.toLowerCase();
    return Object.prototype.hasOwnProperty.call(SAFE_ENTITIES, key) ? SAFE_ENTITIES[key] : m;
  });
}

/**
 * 净化单个标签上的属性串，只保留白名单属性。
 * @param {string} attrText
 * @returns {string} 形如 ` rowspan="2" colspan="3"`；无合法属性时为空串
 */
export function sanitizeTableAttrs(attrText) {
  const raw = String(attrText ?? '');
  if (!raw.trim()) return '';
  const out = [];
  const seen = new Set();
  ATTR_RE.lastIndex = 0;
  let m;
  while ((m = ATTR_RE.exec(raw))) {
    const name = m[1].toLowerCase();
    if (!ALLOWED_TABLE_ATTRS.includes(name) || seen.has(name)) continue;
    const value = m[3] ?? m[4] ?? m[5] ?? '';
    let safe = '';
    if (name === 'rowspan' || name === 'colspan') {
      const n = Number.parseInt(String(value).trim(), 10);
      if (!Number.isFinite(n) || n < 1 || n > 1000) continue;
      safe = String(n);
    } else if (name === 'align') {
      const v = String(value).trim().toLowerCase();
      if (!['left', 'center', 'right'].includes(v)) continue;
      safe = v;
    }
    if (!safe) continue;
    seen.add(name);
    out.push(` ${name}="${safe}"`);
  }
  return out.join('');
}

/**
 * 把一段含表格的 HTML 片段净化为安全 HTML。
 *
 * 文本节点一律「解码安全实体 → 重新转义」，因此：
 * - `M&#x27;` 正确显示为 `M'`；
 * - `<img src=x onerror=alert(1)>` 被整块剥离；
 * - `v<t` 这类不等式文本被转义保留，不会丢字。
 *
 * @param {string} fragment
 * @param {{wrap?: boolean}} [opts] wrap=true 时外包一层横向滚动容器
 * @returns {string}
 */
export function sanitizeTableHtml(fragment, { wrap = true } = {}) {
  let src = String(fragment ?? '');
  if (!src) return '';

  // 1) 先摘掉危险容器（含内容）与危险空标签
  src = src.replace(COMMENT_RE, '');
  src = src.replace(CONTAINER_RE, '');
  src = src.replace(VOID_RE, '');

  // 2) 逐段处理：白名单标签原样重建，其余按文本转义
  const parts = [];
  let last = 0;
  ALLOWED_RE.lastIndex = 0;
  let m;
  const pushText = (text) => {
    if (!text) return;
    parts.push(escapeHTML(decodeSafeEntities(text)).replace(/\n/g, '<br>'));
  };
  while ((m = ALLOWED_RE.exec(src))) {
    pushText(src.slice(last, m.index));
    const isClose = m[0][1] === '/';
    const tag = m[1].toLowerCase();
    parts.push(isClose ? `</${tag}>` : `<${tag}${sanitizeTableAttrs(m[2])}>`);
    last = m.index + m[0].length;
  }
  pushText(src.slice(last));

  const table = parts.join('');
  return wrap ? `<div class="rt-table-wrap">${table}</div>` : table;
}

/** 匹配一个完整的 `<table>…</table>` 块 */
export const TABLE_BLOCK_RE = /<table\b[\s\S]*?<\/table\s*>/gi;

/**
 * 文本里是否存在（哪怕未闭合的）表格起始标签。
 * @param {string} text
 * @returns {boolean}
 */
export function hasTableTag(text) {
  return /<table\b/i.test(String(text ?? ''));
}

/**
 * 把文本中的表格块替换为占位符，并把净化后的 HTML 推入 `slots`。
 *
 * @param {string} masked 已完成公式遮罩的文本（公式占位符为 `\uE000N\uE001`）
 * @param {Array<string>} slots 净化结果追加到这里，调用方负责回填
 * @returns {string} 替换后的文本
 */
export function maskTableBlocks(masked, slots) {
  const src = String(masked ?? '');
  if (!hasTableTag(src)) return src;
  const put = (block) => {
    const idx = slots.length;
    slots.push(sanitizeTableHtml(block));
    return `\uE000${idx}\uE001`;
  };
  let out = src.replace(TABLE_BLOCK_RE, put);
  // MinerU 截断导致 </table> 缺失时：把剩余部分整体当作表格，避免标签源码外泄
  if (hasTableTag(out)) out = out.replace(/<table\b[\s\S]*$/i, put);
  return out;
}
