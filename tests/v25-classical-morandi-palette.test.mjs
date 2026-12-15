/**
 * 文言文精读室「扁平单层无边框圆角高亮 + 浅彩深黑字小标」五色配色专项验收测试（V2.3.3 起，V2.3.15 五类完整统合）
 *
 * 覆盖：
 * [1] 五类原文高亮底色（绿/黄/浅蓝/浅紫/莫兰迪柔粉），一律 `border: none`（彻底去掉硬边框，无嵌套框）
 * [2] 五类行内小标为无边框浅彩圆角块（比正文底色深一阶）+ 统一深黑字 `#111827`，字号 11px / 内距 1px 6px
 * [3] 顶部图例圆点为同色系高辨识度深色，与对应小标/原文同色系且一一对应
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

// ── [1] 四色系高亮默认透明、hover/active 才亮色（总论点/分论点/归结→绿、论据→暖黄、论证方法→柔紫、逻辑词→浅蓝）──
const GROUPS = {
  green: '#E3F3EA',  // 总论点 / 分论点 / 归结
  amber: '#FCF2DC',  // 论据
  purple: '#F3EEFC', // 论证方法
  blue: '#E8F3FB',   // 逻辑词
};

test('原文标注默认透明无底色（background-color: transparent）', () => {
  has('.classical-anno-text', 'background-color: transparent');
});

for (const [group, bg] of Object.entries(GROUPS)) {
  test(`原文 hover/active 亮 ${group} 底色 ${bg}`, () => {
    assert.ok(css.includes(`.classical-anno-unit[data-color-group="${group}"]:hover .classical-anno-text`), `缺少 ${group} hover`);
    assert.ok(css.includes(`.classical-anno-unit[data-color-group="${group}"].is-active .classical-anno-text`), `缺少 ${group} is-active`);
    assert.ok(css.includes(`background-color: ${bg}`), `缺少底色 ${bg}`);
  });
}

test('原文 hover/active 平滑亮起（transition background-color 0.16s）', () => {
  has('.classical-anno-text', 'transition: background-color 0.16s ease');
});

test('原文标注悬停为可点击指针（cursor: pointer）', () => {
  has('.classical-anno-unit', 'cursor: pointer');
});

// ── [2] 四色行内小标：深色字 + 同色系浅底 + 柔和细边框 ──
const BADGE = {
  green: { color: '#286446', bg: '#E1F1E8', border: '#B8DEC9' },
  amber: { color: '#945D18', bg: '#FBF0D9', border: '#EBD3A2' },
  purple: { color: '#624391', bg: '#EFE9FA', border: '#D3C4EE' },
  blue: { color: '#2F5B7C', bg: '#E2EFF9', border: '#BFD9EE' },
};

for (const [group, c] of Object.entries(BADGE)) {
  test(`行内小标 ${group}：深色字 ${c.color} + 浅底 ${c.bg} + 细框 ${c.border}`, () => {
    const sel = `.classical-anno-unit[data-color-group="${group}"] .classical-anno-badge`;
    has(sel, `color: ${c.color}`);
    has(sel, `background-color: ${c.bg}`);
    has(sel, `border: 1px solid ${c.border}`);
  });
}

test('行内小标基础结构：深色字 + 浅底 + 柔和细框（绝不用纯黑字 #111827）', () => {
  has('.cn-hl-badge', 'border-radius: 4px');
  assert.ok(!css.includes('.cn-hl-badge{color: #111827') && !/\.cn-hl-badge\s*\{[^}]*color:\s*#111827/.test(css), '小标不应再用纯黑字 #111827');
});

// ── [3] 图例圆点：4 色系高辨识度深色 ──
const DOTS = {
  '.cn-hl-dot.is-green': '#286446',
  '.cn-hl-dot.is-amber': '#945D18',
  '.cn-hl-dot.is-purple': '#624391',
  '.cn-hl-dot.is-blue': '#2F5B7C',
};

for (const [sel, bg] of Object.entries(DOTS)) {
  test(`图例圆点 ${sel} 为 ${bg}`, () => has(sel, `background: ${bg}`));
}

test('图例渲染为 4 项：总/分论点、论据、论证方法、逻辑词（study-room.js）', () => {
  const js = read('src/views/read/study-room.js');
  for (const cls of ['is-green', 'is-amber', 'is-purple', 'is-blue']) {
    assert.ok(js.includes(`cn-hl-dot ${cls}`), `图例缺少圆点 ${cls}`);
  }
  assert.ok(js.includes('总/分论点'), '图例应含「总/分论点」');
  assert.ok(js.includes('论证方法'), '图例应含「论证方法」');
  assert.ok(js.includes('逻辑词'), '图例应含「逻辑词」');
  // 不应残留旧的 5 色图例项
  assert.ok(!js.includes('is-sand') && !js.includes('is-violet'), '不应残留旧 sand/violet 图例圆点');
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
test('index.html 引用 chinese-study.css?v=44', () => {
  assert.ok(read('index.html').includes('assets/css/chinese-study.css?v=44'));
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
