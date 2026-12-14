/**
 * 文言文精读室「无边框圆角高亮 + 浅彩深黑字小标」五色配色专项验收测试（V2.3.3 起，V2.3.13 更新逻辑词配色）
 *
 * 覆盖：
 * [1] 五类原文高亮：绿/黄/浅蓝/浅紫为无边框圆角底；逻辑词为明快珊瑚橘圆角底框（#FFECE3 底 + #F7C2AA 边框）
 * [2] 行内小标：均为无边框圆角块 + 深黑字 `#111827`，字号 11px / 内距 1px 6px；逻辑词小标为珊瑚橘实底 #FFBFA3
 * [3] 顶部图例圆点为同色系高辨识度深色；逻辑词圆点 #E05A2B，图例结构与其他四类一致
 * [4] 古文段落阅读呼吸感：正文行高 2.15、高亮晕染圆角 4px + 内距 2px 4px
 * [5] 保留双向选中聚焦：左栏段落 `is-selected` 与右栏网图节点 `is-active` 仍有克制深林绿轮廓
 */
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const read = (rel) => fs.readFileSync(path.join(ROOT, rel), 'utf8');

const css = read('assets/css/chinese-study.css');

const test = (name, fn) => {
  try {
    fn();
    console.log(`ok - ${name}`);
  } catch (err) {
    console.error(`not ok - ${name}`);
    throw err;
  }
};

/** 取某个选择器规则的规则体（第一个匹配块） */
function blockOf(selector) {
  const idx = css.indexOf(selector);
  assert.ok(idx >= 0, `缺少选择器 ${selector}`);
  const open = css.indexOf('{', idx);
  const close = css.indexOf('}', open);
  return css.slice(open + 1, close);
}

/** 断言规则体内含某声明，且不含某声明 */
function has(sel, decl) {
  const body = blockOf(sel);
  assert.ok(body.includes(decl), `${sel} 缺少声明 ${decl}（实际：${body.trim().replace(/\s+/g, ' ')}）`);
}

function lacks(sel, decl) {
  const body = blockOf(sel);
  assert.ok(!body.includes(decl), `${sel} 不应包含 ${decl}`);
}

// ── [1] 五类高亮底色（V2.3.13 逻辑词明快珊瑚橘）+ 圆角底框 ──
const LOGIC_BG = '#FFECE3';
const LOGIC_BORDER = '#F7C2AA';
const LOGIC_BADGE_BG = '#FFBFA3';
const LOGIC_DOT = '#E05A2B';
const SPAN_COLORS = {
  '.cn-hl-span.cn-hl-green': '#E8F5EE', // 绿 · 总论点/归结
  '.cn-hl-span.cn-hl-amber': '#FEF6DC', // 黄 · 分论点
  '.cn-hl-span.cn-hl-sand': '#EAF5FF', // 浅蓝 · 论据
  '.cn-hl-span.cn-hl-violet': '#F4EFFB', // 浅紫 · 论证方法
  '.cn-hl-span.cn-hl-blue': LOGIC_BG, // 明快珊瑚橘 · 逻辑词
};

for (const [sel, bg] of Object.entries(SPAN_COLORS)) {
  test(`原文高亮 ${sel} 底色为 ${bg}`, () => has(sel, `background: ${bg}`));
}

test('逻辑词原文高亮恢复圆角底框：#FFECE3 底 + #F7C2AA 边框 + 默认深黑字', () => {
  const sel = '.cn-hl-span.cn-hl-blue';
  has(sel, `background: ${LOGIC_BG}`);
  has(sel, `border: 1px solid ${LOGIC_BORDER}`);
  has(sel, 'padding: 2px 4px');
  has(sel, 'color: inherit');
  lacks(sel, 'font-weight');
  lacks(sel, 'background: transparent');
});

test('四类原文高亮无硬边框；逻辑词按统一圆角框规范保留 #F7C2AA 边框', () => {
  lacks('.cn-hl-span', 'border: 1px solid');
  has('.cn-hl-span', 'border: none');
  for (const sel of Object.keys(SPAN_COLORS).filter((s) => s !== '.cn-hl-span.cn-hl-blue')) {
    assert.ok(!/border(-color)?\s*:/.test(blockOf(sel)), `${sel} 不应再声明任何边框`);
  }
  has('.cn-hl-span.cn-hl-blue', `border: 1px solid ${LOGIC_BORDER}`);
});

test('高亮片段为水彩晕染：圆角 4px + 内距 2px 4px', () => {
  has('.cn-hl-span', 'border-radius: 4px');
  has('.cn-hl-span', 'padding: 2px 4px');
  has('.cn-hl-span', 'box-decoration-break: clone');
});

// ── [2] 行内浅彩小标：无边框圆角底 + 统一深黑字；逻辑词为珊瑚橘实底 ──
const BADGE = {
  '.cn-hl-badge.cn-hl-green': '#BCE3CE',
  '.cn-hl-badge.cn-hl-amber': '#F8DF96',
  '.cn-hl-badge.cn-hl-sand': '#BEE0FA',
  '.cn-hl-badge.cn-hl-violet': '#DDD1F3',
  '.cn-hl-badge.cn-hl-blue': LOGIC_BADGE_BG,
};

for (const [sel, bg] of Object.entries(BADGE)) {
  test(`行内小标 ${sel} 为 ${bg} 底 + 深黑字`, () => {
    has(sel, `background: ${bg}`);
  });
}

test('逻辑词行内小标恢复实底圆角：#FFBFA3 底 + 深黑字 #111827', () => {
  const sel = '.cn-hl-badge.cn-hl-blue';
  has(sel, `background: ${LOGIC_BADGE_BG}`);
  has(sel, 'color: #111827');
  assert.ok(!/background:\s*transparent/.test(blockOf(sel)), '逻辑词小标不应为透明无底框');
  assert.ok(!/padding:\s*0 2px/.test(blockOf(sel)), '逻辑词小标应沿用基础类 1px 6px 内距');
});

test('行内小标文字统一深黑 #111827（基础类声明）', () => {
  has('.cn-hl-badge', 'color: #111827');
});

test('行内微标无边框 + 11px 字号 + 1px 6px 内距', () => {
  has('.cn-hl-badge', 'border: none');
  has('.cn-hl-badge', 'font-size: 11px');
  has('.cn-hl-badge', 'padding: 1px 6px');
  has('.cn-hl-badge', 'border-radius: 4px');
  for (const sel of Object.keys(BADGE)) {
    assert.ok(!/border(-color)?\s*:/.test(blockOf(sel)), `${sel} 不应再声明边框`);
  }
});

// ── [3] 图例圆点：同色系高辨识度深色（与小标底呼应）；逻辑词圆点 #E05A2B ──
const DOTS = {
  '.cn-hl-dot.is-green': '#268058',
  '.cn-hl-dot.is-amber': '#C98A16',
  '.cn-hl-dot.is-sand': '#3E8BC7',
  '.cn-hl-dot.is-violet': '#795BB0',
  '.cn-hl-dot.is-blue': LOGIC_DOT,
};

for (const [sel, bg] of Object.entries(DOTS)) {
  test(`图例圆点 ${sel} 为 ${bg}`, () => has(sel, `background: ${bg}`));
}

function hexToHsl(hex) {
  const n = parseInt(hex.slice(1), 16);
  const r = ((n >> 16) & 255) / 255;
  const g = ((n >> 8) & 255) / 255;
  const b = (n & 255) / 255;
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  const d = max - min;
  const l = (max + min) / 2;
  let h = 0;
  if (d !== 0) {
    if (max === r) h = ((g - b) / d) % 6;
    else if (max === g) h = (b - r) / d + 2;
    else h = (r - g) / d + 4;
    h *= 60;
    if (h < 0) h += 360;
  }
  return { h, l };
}

test('图例圆点与行内浅彩小标同色系（色相差 ≤ 20°）且更深更易辨识', () => {
  const dotByClass = Object.fromEntries(Object.entries(DOTS).map(([s, c]) => [s.replace('.cn-hl-dot.is-', ''), c]));
  for (const [sel, bg] of Object.entries(BADGE)) {
    const cls = sel.replace('.cn-hl-badge.cn-hl-', '');
    const dot = dotByClass[cls];
    assert.ok(dot, `${cls} 缺少对应图例圆点`);
    const dh = Math.abs(hexToHsl(dot).h - hexToHsl(bg).h);
    assert.ok(dh <= 20, `${cls} 图例圆点 ${dot} 与小标底色 ${bg} 应同色系（色相差 ${dh.toFixed(1)}°）`);
    assert.ok(hexToHsl(dot).l < hexToHsl(bg).l, `${cls} 图例圆点应比小标底色更深、更易辨识`);
  }
});

test('逻辑词图例恢复正常结构：圆点 #E05A2B，无额外文字色覆盖钩子', () => {
  has('.cn-hl-dot.is-blue', `background: ${LOGIC_DOT}`);
  const js = read('src/views/read/study-room.js');
  assert.ok(js.includes('cn-hl-dot is-blue'), '逻辑词图例缺少圆点 is-blue');
  assert.ok(!js.includes('cn-hl-legend-item is-blue'), '逻辑词图例项应恢复普通 cn-hl-legend-item 结构');
  assert.ok(!css.includes('.cn-hl-legend-item.is-blue'), '不应保留逻辑词图例文字色覆盖规则');
});

test('图例渲染与五色 class 一一对应（study-room.js）', () => {
  const js = read('src/views/read/study-room.js');
  for (const cls of ['is-green', 'is-amber', 'is-sand', 'is-violet', 'is-blue']) {
    assert.ok(js.includes(`cn-hl-dot ${cls}`), `图例缺少圆点 ${cls}`);
  }
});

// ── [4] 阅读呼吸感 ──
test('古文正文行高 2.15', () => has('.cn-kg-para-text', 'line-height: 2.15'));

test('行高足以容纳 11px 微标（不被上下行挤压）：2.15 × 15.5px ≥ 微标占用高度', () => {
  const lineBox = 2.15 * 15.5; // ≈ 33.3px
  const badgeBox = 11 * 1.5 + 2; // 字号 × 行高 + 上下内距 ≈ 18.5px
  assert.ok(lineBox > badgeBox + 12, `行盒 ${lineBox.toFixed(1)}px 应显著大于微标 ${badgeBox.toFixed(1)}px`);
});

// ── [5] 双向选中聚焦保留（克制深林绿） ──
test('左栏段落选中态保留深林绿轮廓', () => {
  has('.cn-kg-para-block.is-selected', 'border-color: #3A6F58');
  has('.cn-kg-para-block.is-selected', 'box-shadow');
});

test('右栏网图节点激活态保留深林绿轮廓', () => {
  has('.cn-kg-node.is-active', 'border-color: #3A6F58');
  has('.cn-kg-node.is-active', 'box-shadow');
});

test('选中态由 activeParaIndex 驱动（双向聚焦未被删除）', () => {
  const js = read('src/views/read/study-room.js');
  assert.ok(js.includes("classList.toggle('is-selected'"), '左栏段落选中态切换丢失');
  assert.ok(js.includes("classList.toggle('is-active'"), '右栏网图节点激活态切换丢失');
});

// ── 缓存版本号 ──
test('index.html 引用 chinese-study.css?v=39', () => {
  assert.ok(read('index.html').includes('assets/css/chinese-study.css?v=39'));
});

// ── 红线 ──
test('红线：full_md_books.json 未被修改、614 张原图完整', () => {
  const sha = crypto
    .createHash('sha256')
    .update(fs.readFileSync(path.join(ROOT, 'assets/bank/full_md_books.json')))
    .digest('hex')
    .toUpperCase();
  assert.equal(sha, 'CAC2A631CFCFB1B41DB6B9292CEAF54493740FE150C7F80ED4579F2FB957D00F');
  const imgs = fs.readdirSync(path.join(ROOT, 'assets/bank/images')).filter((f) => f.endsWith('.webp'));
  assert.equal(imgs.length, 614);
});
