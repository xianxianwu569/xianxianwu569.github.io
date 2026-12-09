/**
 * 富文本表格安全渲染 —— 单元测试
 *
 * 事故：MinerU 拆出的 `pages[].bodyText` 里含 `<table><tr><td>…</td></tr></table>`，
 * 而 `renderRichText()` 先遮罩公式、再对全文 `escapeHTML()`，表格标签被转义成源码印在题卡上
 * （物理 [184] 弹簧与振动 等题）。
 *
 * 验证：① 表格渲染为真实 DOM 结构而非源码；② 单元格内公式仍走 KaTeX；
 *       ③ 事件属性与非白名单标签被剥离（XSS 防护）；④ 正文里的 `<` 不等式写法不丢字。
 *
 * 运行：node tests/rich-text-table.test.mjs
 */
import assert from 'node:assert/strict';
import { renderRichText } from '../src/core/tex.js';
import {
  ALLOWED_TABLE_TAGS,
  ALLOWED_TABLE_ATTRS,
  sanitizeTableHtml,
  sanitizeTableAttrs,
  decodeSafeEntities,
  hasTableTag,
  maskTableBlocks,
} from '../src/core/safe-html.js';

let pass = 0;
function t(name, fn) {
  try {
    fn();
    pass++;
    console.log(`  ✓ ${name}`);
  } catch (e) {
    console.error(`  ✗ ${name}\n    ${e.message}`);
    process.exitCode = 1;
  }
}

console.log('\n[1] 白名单口径');
t('只放行标准表格标签与三个属性', () => {
  assert.deepEqual([...ALLOWED_TABLE_TAGS].sort(), ['caption', 'table', 'tbody', 'td', 'tfoot', 'th', 'thead', 'tr']);
  assert.deepEqual([...ALLOWED_TABLE_ATTRS], ['rowspan', 'colspan', 'align']);
});

console.log('\n[2] 表格渲染为真实结构');
t('题干里的 <table> 不再被转义成源码', () => {
  const html = renderRichText('<table><tr><td>物理量</td><td>T/4</td></tr></table>');
  assert.ok(html.includes('<table>'), `未渲染为表格：${html}`);
  assert.ok(html.includes('<td>物理量</td>'));
  assert.equal(html.includes('&lt;table'), false, '仍存在被转义的标签源码');
  assert.equal(html.includes('&lt;td'), false);
});
t('外层带横向滚动包裹容器（390px 不撑破卡片）', () => {
  const html = renderRichText('<table><tr><td>甲</td></tr></table>');
  assert.ok(html.startsWith('<div class="rt-table-wrap">'), html);
  assert.ok(html.endsWith('</div>'));
});
t('thead / tbody / th / caption 一并保留', () => {
  const html = renderRichText('<table><caption>表1</caption><thead><tr><th>时刻</th></tr></thead><tbody><tr><td>0</td></tr></tbody></table>');
  for (const tag of ['<caption>', '<thead>', '<tbody>', '<th>', '<td>']) {
    assert.ok(html.includes(tag), `丢失 ${tag}`);
  }
});
t('rowspan / colspan / align 保留，非法取值丢弃', () => {
  const html = renderRichText('<table><tr><td rowspan="2" colspan="3" align="center">甲</td></tr></table>');
  assert.ok(html.includes('rowspan="2"'));
  assert.ok(html.includes('colspan="3"'));
  assert.ok(html.includes('align="center"'));
  const bad = renderRichText('<table><tr><td rowspan="abc" colspan="0" align="middle">甲</td></tr></table>');
  assert.equal(bad.includes('rowspan'), false, `非法 rowspan 未丢弃：${bad}`);
  assert.equal(bad.includes('colspan'), false, `非法 colspan 未丢弃：${bad}`);
  assert.equal(bad.includes('align'), false, `非法 align 未丢弃：${bad}`);
});
t('未闭合的 <table> 也不会把标签源码漏到页面上', () => {
  const html = renderRichText('题干：<table><tr><td>甲</td></tr>');
  assert.equal(html.includes('&lt;table'), false, html);
  assert.ok(html.includes('<td>甲</td>'));
});

console.log('\n[3] 单元格内公式仍走 KaTeX');
t('表格单元格里的 $x$ / $v$ / $T/4$ 正常渲染，不再是源码', () => {
  const html = renderRichText('<table><tr><td>$x$</td><td>$v$</td><td>$T/4$</td></tr></table>');
  assert.equal(html.includes('$x$'), false, `公式源码外泄：${html}`);
  assert.equal(html.includes('$T/4$'), false);
  // Node 环境无 window.katex → 降级为可见源码而不是空白
  assert.ok(html.includes('T/4'), '公式内容丢失');
  assert.ok(/tex-fallback|katex/.test(html), '公式未经过 KaTeX 渲染管线');
});
t('表格外的公式与加粗不受影响', () => {
  const html = renderRichText('周期 $T$：<table><tr><td>甲</td></tr></table>**结论**');
  assert.ok(html.includes('<strong>结论</strong>'));
  assert.ok(html.includes('<table>'));
  assert.equal(html.includes('$T$'), false);
});

console.log('\n[4] XSS 防护：事件属性与非白名单标签');
t('onload / onclick / onerror 等事件属性一律剥离', () => {
  const html = renderRichText('<table onload="alert(1)"><tr onmouseover="x"><td onclick="alert(2)">甲</td></tr></table>');
  for (const bad of ['onload', 'onclick', 'onmouseover', 'alert(']) {
    assert.equal(html.includes(bad), false, `仍残留 ${bad}：${html}`);
  }
  assert.ok(html.includes('<td>甲</td>'), '正常内容被误删');
});
t('<img onerror> / <script> / <iframe> 被剥离，脚本内容不残留', () => {
  const html = renderRichText('<table><tr><td><img src=x onerror="alert(1)"><script>alert(2)</script><iframe src="//evil"></iframe>甲</td></tr></table>');
  assert.equal(html.includes('<img'), false);
  assert.equal(html.includes('<script'), false);
  assert.equal(html.includes('<iframe'), false);
  assert.equal(html.includes('alert(1)'), false, `onerror 载荷残留：${html}`);
  assert.equal(html.includes('alert(2)'), false, `script 内容残留：${html}`);
  assert.ok(html.includes('甲'), '正常文本被误删');
});
t('style / href / src 属性一律不保留', () => {
  const html = renderRichText('<table style="position:fixed"><tr><td style="color:red" href="javascript:alert(1)" src="x">甲</td></tr></table>');
  assert.equal(html.includes('style='), false, html);
  assert.equal(html.includes('href'), false);
  assert.equal(html.includes('src'), false);
  assert.equal(html.includes('javascript:'), false);
});
t('非白名单但无害的标签（<b>）转义为文本，绝不成为活动 DOM', () => {
  const html = renderRichText('<table><tr><td><b>甲</b></td></tr></table>');
  assert.equal(html.includes('<b>'), false, `非白名单标签被放行：${html}`);
  assert.ok(html.includes('&lt;b&gt;'));
});
t('HTML 注释被删除', () => {
  const html = renderRichText('<table><!-- 隐藏注释 --><tr><td>甲</td></tr></table>');
  assert.equal(html.includes('隐藏注释'), false);
});

console.log('\n[5] 不误伤正文里的 < 不等式写法');
t('表格外的 v<t / a>b 原样保留', () => {
  const html = renderRichText('当 v<t 且 a>b 时成立');
  assert.ok(html.includes('v&lt;t'), html);
  assert.ok(html.includes('a&gt;b'), html);
});
t('表格单元格内的不等式写法也不丢字', () => {
  const html = renderRichText('<table><tr><td>v<t 且 a>b</td></tr></table>');
  assert.ok(html.includes('v&lt;t'), html);
  assert.ok(html.includes('a&gt;b'), html);
});
t('没有表格时 maskTableBlocks 原样返回', () => {
  const slots = [];
  assert.equal(maskTableBlocks('普通文本 $x$', slots), '普通文本 $x$');
  assert.equal(slots.length, 0);
  assert.equal(hasTableTag('普通文本'), false);
  assert.equal(hasTableTag('<table>'), true);
});

console.log('\n[6] 实体解码与工具函数');
t('M&#x27; 解码后再转义，不会二次转义成 &amp;#x27;', () => {
  const html = renderRichText('<table><tr><td>M&#x27;</td></tr></table>');
  assert.equal(html.includes('&amp;#x27;'), false, `二次转义：${html}`);
  assert.ok(html.includes('M&#39;') || html.includes("M'"), html);
});
t('&lt;script&gt; 解码后仍被重新转义，不会变成活动标签', () => {
  const html = renderRichText('<table><tr><td>&lt;script&gt;alert(1)&lt;/script&gt;</td></tr></table>');
  assert.equal(html.includes('<script'), false, html);
  assert.ok(html.includes('&lt;script&gt;'));
});
t('decodeSafeEntities 只认安全实体', () => {
  assert.equal(decodeSafeEntities('a&amp;b'), 'a&b');
  assert.equal(decodeSafeEntities('a&#39;b'), "a'b");
  assert.equal(decodeSafeEntities('a&unknownentity;b'), 'a&unknownentity;b');
});
t('sanitizeTableAttrs 忽略无值属性与重复属性', () => {
  assert.equal(sanitizeTableAttrs(' rowspan="2" rowspan="3" '), ' rowspan="2"');
  assert.equal(sanitizeTableAttrs(''), '');
  assert.equal(sanitizeTableAttrs('onclick="alert(1)"'), '');
});
t('sanitizeTableHtml 可关闭外层包裹', () => {
  const out = sanitizeTableHtml('<table><tr><td>甲</td></tr></table>', { wrap: false });
  assert.equal(out.startsWith('<table>'), true, out);
});

console.log(`\n通过 ${pass} 项断言`);
if (pass < 21) {
  console.error(`断言数低于预期：${pass}`);
  process.exitCode = 1;
}
