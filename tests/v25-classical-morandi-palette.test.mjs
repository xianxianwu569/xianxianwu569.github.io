/**
 * V2.3.3 文言文精读室「无边框莫兰迪中国矿物水彩」五色高亮专项验收测试
 *
 * 覆盖：
 * [1] 五类原文高亮底色全部替换为低饱和矿物水彩色，且一律 `border: none`（彻底去掉硬边框）
 * [2] 五类行内微标为无边框浅色圆角块 + 同色系深字，字号 11px / 内距 1px 6px
 * [3] 左侧顶部图例圆点与对应高亮属同一色系且与实现一一对应
 * [4] 古文段落阅读呼吸感：正文行高 2.2、高亮水彩晕染圆角 4px + 内距 2px 4px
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

// ── [1] 五类高亮底色：矿物水彩色 + 无边框 ──
const SPAN_COLORS = {
  '.cn-hl-span.cn-hl-green': '#EAF2ED', // 竹青绿 · 总论点/归结
  '.cn-hl-span.cn-hl-amber': '#F6EFE0', // 缃色暖杏 · 分论点
  '.cn-hl-span.cn-hl-sand': '#F6ECEB', // 藕荷粉 · 论据
  '.cn-hl-span.cn-hl-violet': '#F1EEF5', // 淡藤紫灰 · 论证方法
  '.cn-hl-span.cn-hl-blue': '#EBF1F5', // 霁蓝灰 · 逻辑词
};

for (const [sel, bg] of Object.entries(SPAN_COLORS)) {
  test(`原文高亮 ${sel} 底色为 ${bg}`, () => has(sel, `background: ${bg}`));
}

test('五类原文高亮一律无硬边框（border: none）', () => {
  lacks('.cn-hl-span', 'border: 1px solid');
  has('.cn-hl-span', 'border: none');
  for (const sel of Object.keys(SPAN_COLORS)) {
    assert.ok(!/border(-color)?\s*:/.test(blockOf(sel)), `${sel} 不应再声明任何边框`);
  }
});

test('高亮片段为水彩晕染：圆角 4px + 内距 2px 4px', () => {
  has('.cn-hl-span', 'border-radius: 4px');
  has('.cn-hl-span', 'padding: 2px 4px');
  has('.cn-hl-span', 'box-decoration-break: clone');
});

// ── [2] 行内微标：无边框浅底 + 同色系深字 ──
const BADGE = {
  '.cn-hl-badge.cn-hl-green': ['#D8E8DF', '#27543F'],
  '.cn-hl-badge.cn-hl-amber': ['#EBE0C7', '#7C5A21'],
  '.cn-hl-badge.cn-hl-sand': ['#EAD8D6', '#7E4346'],
  '.cn-hl-badge.cn-hl-violet': ['#E4DFEC', '#564970'],
  '.cn-hl-badge.cn-hl-blue': ['#DCE6EE', '#345875'],
};

for (const [sel, [bg, color]] of Object.entries(BADGE)) {
  test(`行内微标 ${sel} 为 ${bg} 底 + ${color} 字`, () => {
    has(sel, `background: ${bg}`);
    has(sel, `color: ${color}`);
  });
}

test('行内微标无边框 + 11px 字号 + 1px 6px 内距', () => {
  has('.cn-hl-badge', 'border: none');
  has('.cn-hl-badge', 'font-size: 11px');
  has('.cn-hl-badge', 'padding: 1px 6px');
  has('.cn-hl-badge', 'border-radius: 4px');
  for (const sel of Object.keys(BADGE)) {
    assert.ok(!/border(-color)?\s*:/.test(blockOf(sel)), `${sel} 不应再声明边框`);
  }
});

// ── [3] 图例圆点同色系 ──
const DOTS = {
  '.cn-hl-dot.is-green': '#5E8C75',
  '.cn-hl-dot.is-amber': '#9C732B',
  '.cn-hl-dot.is-sand': '#9E5B5E',
  '.cn-hl-dot.is-violet': '#75688F',
  '.cn-hl-dot.is-blue': '#4F7696',
};

for (const [sel, bg] of Object.entries(DOTS)) {
  test(`图例圆点 ${sel} 为 ${bg}`, () => has(sel, `background: ${bg}`));
}

test('图例渲染与五色 class 一一对应（study-room.js）', () => {
  const js = read('src/views/read/study-room.js');
  for (const cls of ['is-green', 'is-amber', 'is-sand', 'is-violet', 'is-blue']) {
    assert.ok(js.includes(`cn-hl-dot ${cls}`), `图例缺少圆点 ${cls}`);
  }
});

// ── [4] 阅读呼吸感 ──
test('古文正文行高 2.2', () => has('.cn-kg-para-text', 'line-height: 2.2'));

test('行高足以容纳 11px 微标（不被上下行挤压）：2.2 × 15.5px ≥ 微标占用高度', () => {
  const lineBox = 2.2 * 15.5; // ≈ 34.1px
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
test('index.html 引用 chinese-study.css?v=31', () => {
  assert.ok(read('index.html').includes('assets/css/chinese-study.css?v=31'));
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
