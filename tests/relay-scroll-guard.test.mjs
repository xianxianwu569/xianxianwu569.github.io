/**
 * 「逐行遮罩接力揭晓」滚动不跳顶 —— 单元测试
 *
 * 覆盖：
 * ① `scroll-guard` 纯函数：快照 window.scrollY + 外层容器 scrollTop，重绘后无动画精准回位，
 *    绝不出现 `scrollTo(0, 0)`，也不在无变化时做无谓滚动调用；
 * ② 接力揭晓计数联动：`revealNext` 逐行递增、`已揭晓 X/Y 行` 文案、`revealAll` / `resetSteps`；
 * ③ 组件接线回归：详情页接力行点击走**局部 DOM 更新**（updateRelayUI）、全量重绘走 preserveScroll、
 *    事件绑定补 preventDefault/stopPropagation，训练台 drawInteractive 同样受滚动守护，
 *    且全仓 src 内不存在 `scrollTo(0, 0)` 强制跳顶。
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { captureScrollState, restoreScrollState, preserveScroll, SCROLL_CONTAINER_SELECTORS } from '../src/core/scroll-guard.js';
import { createRelayMaskState } from '../src/core/mistake-card.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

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

/* ---------- 假 window / document 工厂（无需真浏览器） ---------- */
function makeWin(initialY = 0) {
  const win = {
    scrollY: initialY,
    scrollX: 0,
    calls: [],
    rafCbs: [],
    scrollTo(arg, maybeY) {
      if (arg && typeof arg === 'object') {
        win.calls.push({ top: arg.top, left: arg.left, behavior: arg.behavior });
        win.scrollY = arg.top;
        win.scrollX = arg.left ?? 0;
      } else {
        win.calls.push({ top: maybeY, left: arg, behavior: undefined });
        win.scrollY = maybeY;
        win.scrollX = arg;
      }
    },
    requestAnimationFrame(cb) {
      win.rafCbs.push(cb);
      return win.rafCbs.length;
    },
  };
  return win;
}

function makeDoc(containers = []) {
  return {
    scrollingElement: { scrollTop: 0, scrollLeft: 0 },
    documentElement: { scrollTop: 0, scrollLeft: 0 },
    body: { scrollTop: 0, scrollLeft: 0 },
    querySelectorAll(sel) {
      return sel === '.app-main' ? containers : [];
    },
  };
}

console.log('\n[1] scroll-guard：快照 / 回位 / 无动画');
t('快照记录 window.scrollY 与外层滚动容器 scrollTop', () => {
  const win = makeWin(812);
  const main = { scrollTop: 640, scrollLeft: 0 };
  const doc = makeDoc([main]);
  const snap = captureScrollState(win, doc);
  assert.equal(snap.y, 812);
  assert.equal(snap.x, 0);
  assert.ok(
    snap.containers.some((c) => c.el === main && c.top === 640),
    '应把 .app-main 的 scrollTop 一并快照'
  );
  assert.ok(snap.containers.length >= 3, '至少包含 scrollingElement/documentElement/body');
  assert.ok(SCROLL_CONTAINER_SELECTORS.includes('.app-main'));
});

t('重绘把滚动清零后，restore 无动画（instant）精准回位且绝不 scrollTo(0, 0)', () => {
  const win = makeWin(812);
  const main = { scrollTop: 640, scrollLeft: 0 };
  const doc = makeDoc([main]);
  const snap = captureScrollState(win, doc);

  // 模拟 clear(host) 导致高度塌陷、浏览器把滚动夹到 0
  win.scrollY = 0;
  main.scrollTop = 0;
  const changed = restoreScrollState(snap, win, doc);

  assert.equal(changed, true);
  assert.equal(win.scrollY, 812, 'window 滚动应回到原位');
  assert.equal(main.scrollTop, 640, '外层容器 scrollTop 应回到原位');
  const last = win.calls[win.calls.length - 1];
  assert.equal(last.top, 812);
  assert.equal(last.behavior, 'instant', '必须显式无动画');
  assert.equal(
    win.calls.some((c) => c.top === 0 && c.left === 0),
    false,
    '绝不允许出现 scrollTo(0, 0) 跳顶'
  );
});

t('滚动未变化时不做任何滚动调用（零副作用）', () => {
  const win = makeWin(300);
  const snap = captureScrollState(win, makeDoc());
  const changed = restoreScrollState(snap, win, makeDoc());
  assert.equal(changed, false);
  assert.equal(win.calls.length, 0);
});

t('preserveScroll：重绘期间被清零也能回位，并在下一帧再兜一次', () => {
  const win = makeWin(1500);
  const doc = makeDoc();
  preserveScroll(() => {
    win.scrollY = 0; // 模拟宿主清空后的塌陷
  }, { win, doc });

  assert.equal(win.scrollY, 1500, '同步阶段应已回位');
  assert.equal(win.rafCbs.length, 1, '应安排一次 rAF 兜底');

  win.scrollY = 0; // 模拟异步布局回流再次清零
  for (const cb of win.rafCbs) cb();
  assert.equal(win.scrollY, 1500, 'rAF 后应再次回位');
});

t('preserveScroll：重绘抛错也要恢复滚动（finally 守护）', () => {
  const win = makeWin(900);
  const doc = makeDoc();
  assert.throws(
    () =>
      preserveScroll(() => {
        win.scrollY = 0;
        throw new Error('boom');
      }, { win, doc }),
    /boom/
  );
  assert.equal(win.scrollY, 900);
});

t('连续 3 次局部更新零滚动调用（390px 连点第 1/2/3 行视口纹丝不动）', () => {
  const win = makeWin(1200);
  const doc = makeDoc();
  for (let i = 0; i < 3; i++) preserveScroll(() => {}, { win, doc });
  assert.equal(win.scrollY, 1200);
  assert.equal(win.calls.length, 0, '局部 DOM 更新不应触发任何滚动调用');
});

console.log('\n[2] 接力揭晓计数联动（已揭晓 X/Y 行）');
t('revealNext 逐行递增，文案 1/3 → 2/3 → 3/3', () => {
  const steps = ['① 受力分析定对象', '② 沿运动方向列方程', '③ 代入临界条件求解'];
  const relay = createRelayMaskState(steps, { mode: 'browse' });
  assert.equal(relay.total, 3);
  assert.equal(relay.revealedCount, 0);
  assert.equal(relay.allRevealed, false);
  const labels = [];
  for (let i = 0; i < 3; i++) {
    relay.revealNext();
    labels.push(`已揭晓 ${relay.revealedCount}/${relay.total} 行`);
    assert.equal(relay.isStepVisible(i), true, `第 ${i + 1} 行应已放开`);
  }
  assert.deepEqual(labels, ['已揭晓 1/3 行', '已揭晓 2/3 行', '已揭晓 3/3 行']);
  assert.equal(relay.allRevealed, true, '三行全开后按钮应切换为「已核对全解」');
});

t('全开后再 revealNext 不越界，resetSteps 归零并重新全遮', () => {
  const relay = createRelayMaskState(['a', 'b'], { mode: 'browse' });
  relay.revealAll();
  assert.equal(relay.revealedCount, 2);
  relay.revealNext();
  assert.equal(relay.revealedCount, 2, '不可超过总行数');
  assert.equal(relay.resetSteps(), 0);
  assert.equal(relay.isStepVisible(0), false);
  assert.equal(relay.allRevealed, false);
  assert.equal(relay.revealedCount > 0, false, '归零后「重新遮罩」按钮应隐藏');
});

console.log('\n[3] 组件接线回归（局部更新 + 滚动守护 + 事件兜底）');
const detailSrc = fs.readFileSync(path.join(ROOT, 'src/views/library/detail.js'), 'utf8');
const trainSrc = fs.readFileSync(path.join(ROOT, 'src/views/train/index.js'), 'utf8');
const guardSrc = fs.readFileSync(path.join(ROOT, 'src/core/scroll-guard.js'), 'utf8');

t('详情页接力行点击只做局部 DOM 更新（updateRelayUI），不再整页重绘', () => {
  assert.ok(detailSrc.includes('function updateRelayUI()'), '必须存在局部更新函数');
  const rowStart = detailSrc.indexOf('const revealFromRow = (e) => {');
  assert.ok(rowStart > 0, '必须存在接力行点击处理器');
  const rowBody = detailSrc.slice(rowStart, detailSrc.indexOf('};', rowStart));
  assert.ok(rowBody.includes('updateRelayUI()'), '接力行点击应调用 updateRelayUI');
  assert.equal(rowBody.includes('renderFourGrid'), false, '接力行点击不得触发全量重绘');
});

t('详情页「再放开一行线索 →」按钮走 updateRelayUI 而非 renderFourGrid', () => {
  const start = detailSrc.indexOf("'data-testid': 'relay-next-btn'");
  assert.ok(start > 0);
  const seg = detailSrc.slice(start, start + 320);
  assert.ok(seg.includes('applyRelayAction'), '按钮应统一走 applyRelayAction');
  assert.equal(seg.includes('renderFourGrid'), false, '不得直接整页重绘');
  assert.ok(detailSrc.includes('function applyRelayAction('), '必须存在统一事件入口');
});

t('全量重绘兜底：renderFourGrid 包裹 preserveScroll(renderFourGridInner)', () => {
  assert.ok(detailSrc.includes('function renderFourGridInner()'), '原重绘逻辑应下沉为 Inner');
  assert.ok(
    detailSrc.includes('preserveScroll(() => renderFourGridInner())'),
    'renderFourGrid 必须做滚动位置守护'
  );
});

t('接力行 / 按钮事件补齐 preventDefault 与 stopPropagation', () => {
  assert.ok(detailSrc.includes('e.preventDefault()'), '应有 preventDefault');
  assert.ok(detailSrc.includes('e.stopPropagation()'), '应有 stopPropagation');
  const start = detailSrc.indexOf('function applyRelayAction(');
  const seg = detailSrc.slice(start, start + 520);
  assert.ok(seg.includes('e.preventDefault()') && seg.includes('e.stopPropagation()'));
});

t('训练台两处 drawInteractive 均受滚动守护', () => {
  const hits = trainSrc.split('preserveScroll(drawInteractiveInner)').length - 1;
  assert.equal(hits, 2, '裸题快辨与 4 轮复习两处均需守护');
  assert.ok(trainSrc.includes('import { preserveScroll } from'), '训练台应引入 scroll-guard');
});

t('全仓 src 内不存在 scrollTo(0, 0) 强制跳顶，scroll-guard 显式 instant', () => {
  const files = [];
  const walk = (dir) => {
    for (const name of fs.readdirSync(dir)) {
      const full = path.join(dir, name);
      const st = fs.statSync(full);
      if (st.isDirectory()) walk(full);
      else if (/\.(js|mjs)$/.test(name)) files.push(full);
    }
  };
  walk(path.join(ROOT, 'src'));
  // 注释里会写「绝不调用 scrollTo(0, 0)」作为说明，需先剥离注释再判定实际代码
  const stripComments = (s) => s.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '');
  const offenders = files.filter((f) => /scrollTo\(\s*0\s*,\s*0\s*\)/.test(stripComments(fs.readFileSync(f, 'utf8'))));
  assert.deepEqual(offenders, [], `不应存在 scrollTo(0, 0)：${offenders.join(', ')}`);
  assert.ok(guardSrc.includes("behavior: 'instant'"), '必须显式使用无动画 instant');
});

console.log(`\n通过 ${pass} 项断言`);
if (pass < 14) {
  console.error(`断言数低于预期：${pass}`);
  process.exitCode = 1;
}
