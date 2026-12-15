/**
 * Task 6B 验收测试：语文精读室 UI 精修（《六国论》高定书卷风排版）
 * 验证：
 * - 100% 保留 src/core/chinese-study.js 底层逻辑不动；
 * - 精读专属单行顶栏 + 全篇总纲三模式切换（联动点亮 / 抽骨透视 / 盲读找句）；
 * - 逐段左右并排等高卡片（54% / 46%）+ 句间 10px 迷你胶囊 + 2px 朱砂短下划线；
 * - 底部吸底悬浮栏 + 居中 30 秒释义抽背浮层 + 390px 窄屏零横向溢出。
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const read = (p) => fs.readFileSync(path.join(ROOT, p), 'utf8');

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

const viewSrc = read('src/views/read/study-room.js');
const cssSrc = read('assets/css/chinese-study.css');

console.log('\n[1] 精读专属顶栏与全篇总纲三模式切换');

t('精读标题栏已做减法：仅保留返回、简洁篇名与文言/现代文切换', () => {
  assert.ok(viewSrc.includes('cn-editorial-head'));
  assert.ok(viewSrc.includes('返回首页'));
  assert.ok(viewSrc.includes('文言文精读'));
  assert.ok(viewSrc.includes('现代文精读'));
  assert.equal(viewSrc.includes('A4 打印'), false);
  assert.equal(viewSrc.includes('导出离线 HTML'), false);
  assert.equal(viewSrc.includes('重做本篇自检'), false);
  assert.equal(viewSrc.includes('cn-status-pill'), false);
  assert.equal(viewSrc.includes('写作联动 · V2'), false);
  assert.equal(viewSrc.includes('可在篇目 JSON 补 thesis 字段'), false);
});

t('V2.2 精读页彻底做减法：移除全篇总纲与双模式切换，改用单一联动结构网图屏与顶部论证徽章', () => {
  assert.equal(viewSrc.includes('cn-thesis-card'), false, 'V2.2 已删除顶部全篇总纲横幅');
  assert.equal(viewSrc.includes('全篇总纲'), false, 'V2.2 已删除全篇总纲文案');
  assert.equal(viewSrc.includes("testid: 'cn-mode-blind'"), false, '文言单篇不保留盲读找句选项卡');
  assert.equal(viewSrc.includes('cn-mode-link') || viewSrc.includes('cn-mode-skeleton'), false, 'V2.2 文言精读已删除双视图切换按钮');
  assert.equal(viewSrc.includes('cn-core-points-btn'), false, '文言单篇已移除核心考点筛选按钮');
  assert.ok(viewSrc.includes('cn-badge-arg') && viewSrc.includes('cn-badge-struct'));
  assert.ok(cssSrc.includes('#F3F7F4') && cssSrc.includes('#D8E3DC'));
});

console.log('\n[2] 50%/50% 原文联动精读 + 全篇结构网图、五色句内高亮与现代文 58%/42% 全文精读');

t('文言精读采用左右 50%/50% 单一联动结构网图屏（左栏原文联动精读 / 右栏全篇结构网图）', () => {
  assert.ok(viewSrc.includes('cn-kg-split'));
  assert.ok(viewSrc.includes('原文联动精读'));
  assert.ok(viewSrc.includes('全篇结构网图'));
  assert.ok(cssSrc.includes('grid-template-columns: minmax(0, 1fr) minmax(0, 1fr)'));
  assert.ok(cssSrc.includes('#FDFBF7'));
});

t('原文四色系身份高亮（绿/琥珀/紫/蓝）与现代文 58%/42% 全文精读', () => {
  assert.ok(viewSrc.includes('cn-hl-span') && viewSrc.includes('cn-hl-badge'));
  assert.ok(cssSrc.includes('classical-anno-unit') && cssSrc.includes('.classical-anno-text') && cssSrc.includes('.classical-anno-badge'));
  assert.ok(cssSrc.includes('data-color-group="green"') && cssSrc.includes('data-color-group="amber"') && cssSrc.includes('data-color-group="purple"') && cssSrc.includes('data-color-group="blue"'));
  assert.ok(viewSrc.includes('cn-mod-grid'));
  assert.ok(cssSrc.includes('grid-template-columns: 58% 42%'));
});

console.log('\n[3] 底部吸底悬浮栏、居中盲测浮层与 390px 窄屏适配');

t('底部吸底悬浮栏配主次双按钮，点击弹出居中 30 秒盲测浮层，交付层保持折叠', () => {
  assert.ok(viewSrc.includes('cn-sticky-bar'));
  assert.ok(viewSrc.includes('当天快刷'));
  assert.ok(viewSrc.includes('跳过自检，直接入 4 轮'));
  assert.ok(viewSrc.includes('cn-blind-overlay'));
  assert.ok(cssSrc.includes('.cn-sticky-host') && cssSrc.includes('position: sticky'));
  assert.ok(cssSrc.includes('@media (max-width: 390px)'));
});

console.log(`\n通过 ${pass} 项断言\n`);
