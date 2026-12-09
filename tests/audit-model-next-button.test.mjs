/**
 * 「审题训练 → 分模型」末尾按钮死胡同修复测试
 * 运行：node tests/audit-model-next-button.test.mjs
 *
 * 覆盖：
 * 1. 非末尾子模型仍显示「下一个子模型 →」，点击切到下一个子模型；
 * 2. 最后一个子模型答完切入题后切换为「进入解题演推 →」，子模型与「分模型」页签打 ✓；
 * 3. 点击末尾按钮触发跳转回调；无回调时 DOM 兜底：展开折叠目标、收起审题面板、平滑滚动；
 * 4. 无「解题演推」标题时兜底跳到审题训练紧邻的下一个区块；
 * 5. 390px 窄屏按钮不换行。
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';

/* ---------- 极简 DOM 桩（仅覆盖 h/clear/audit/modeling 用到的能力） ---------- */
class FakeNode {
  constructor(nodeType) {
    this.nodeType = nodeType;
    this.childNodes = [];
    this.parentNode = null;
  }
  get firstChild() { return this.childNodes[0] || null; }
  appendChild(child) {
    if (child.parentNode) child.parentNode.removeChild(child);
    child.parentNode = this;
    this.childNodes.push(child);
    return child;
  }
  removeChild(child) {
    const i = this.childNodes.indexOf(child);
    if (i >= 0) this.childNodes.splice(i, 1);
    child.parentNode = null;
    return child;
  }
  get parentElement() {
    return this.parentNode && this.parentNode.nodeType === 1 ? this.parentNode : null;
  }
  get textContent() {
    return this.childNodes.map((n) => (n.nodeType === 3 ? n.data : n.textContent)).join('');
  }
  set textContent(v) {
    this.childNodes = [];
    if (v !== '' && v !== null && v !== undefined) this.appendChild(document.createTextNode(String(v)));
  }
}
class FakeText extends FakeNode {
  constructor(data) { super(3); this.data = String(data); }
}
function matchesSimple(el, token) {
  const m = token.match(/^([a-zA-Z][\w-]*)?(?:\.([\w-]+))?(?:\[([\w-]+)=["']?([^\]"']+)["']?\])?$/);
  if (!m) return false;
  const [, tag, cls, attr, val] = m;
  if (tag && el.tagName !== tag.toUpperCase()) return false;
  if (cls && !el.classList.contains(cls)) return false;
  if (attr && String(el.getAttribute(attr)) !== val) return false;
  return true;
}
function descendants(el) {
  const out = [];
  const walk = (node) => node.childNodes.forEach((c) => {
    if (c.nodeType === 1) { out.push(c); walk(c); }
  });
  walk(el);
  return out;
}
function queryAll(root, selector) {
  const parts = selector.trim().split(/\s+/);
  return descendants(root).filter((el) => {
    if (!matchesSimple(el, parts[parts.length - 1])) return false;
    let i = parts.length - 2;
    let p = el.parentElement;
    while (i >= 0 && p) {
      if (matchesSimple(p, parts[i])) i--;
      p = p.parentElement;
    }
    return i < 0;
  });
}
class FakeElement extends FakeNode {
  constructor(tag) {
    super(1);
    this.tagName = String(tag).toUpperCase();
    this.className = '';
    this.attributes = {};
    this.style = {};
    this.dataset = {};
    this.listeners = {};
    this._innerHTML = '';
    this.scrollCalls = [];
  }
  setAttribute(k, v) {
    this.attributes[k] = String(v);
    if (k === 'class') this.className = String(v);
  }
  getAttribute(k) { return k in this.attributes ? this.attributes[k] : null; }
  addEventListener(type, fn) { (this.listeners[type] ||= []).push(fn); }
  dispatch(type) { (this.listeners[type] || []).slice().forEach((fn) => fn({ type, target: this })); }
  click() { this.dispatch('click'); }
  set innerHTML(v) { this._innerHTML = String(v ?? ''); this.childNodes = []; }
  get innerHTML() { return this._innerHTML; }
  get classList() {
    const self = this;
    const names = () => self.className.split(/\s+/).filter(Boolean);
    return {
      add(...xs) { self.className = [...new Set([...names(), ...xs])].join(' '); },
      remove(...xs) { const set = new Set(names()); xs.forEach((x) => set.delete(x)); self.className = [...set].join(' '); },
      contains(x) { return names().includes(x); },
      toggle(x, force) {
        const on = force === undefined ? !this.contains(x) : Boolean(force);
        if (on) this.add(x); else this.remove(x);
        return on;
      },
    };
  }
  querySelectorAll(sel) { return queryAll(this, sel); }
  querySelector(sel) { return this.querySelectorAll(sel)[0] || null; }
  closest(sel) {
    let el = this;
    while (el) {
      if (matchesSimple(el, sel.trim())) return el;
      el = el.parentElement;
    }
    return null;
  }
  getBoundingClientRect() { return { width: 100, height: 20 }; }
  scrollIntoView(opts) { this.scrollCalls.push(opts); }
}
globalThis.Node = FakeNode;
globalThis.document = {
  createElement: (tag) => new FakeElement(tag),
  createTextNode: (text) => new FakeText(text),
  body: new FakeElement('body'),
};

const { createAuditSection } = await import('../src/engines/calc/audit.js');

let pass = 0;
function t(name, fn) {
  try { fn(); pass++; console.log(`  ✓ ${name}`); }
  catch (e) { console.error(`  ✗ ${name}\n    ${e.message}`); process.exitCode = 1; }
}

function makeProblem() {
  const q = (id) => ({ id, stem: `题干 ${id}`, kind: 'choice', options: [{ key: 'A', text: '正确', correct: true, errorType: '审题失误' }] });
  const mod = (id, title) => ({
    id, title,
    excerptSentenceIds: [],
    entryQuestion: { stem: `${title} 建模切入`, options: [{ key: 'A', text: '正确', correct: true }] },
    conclusion: `${title} 的二级结论`,
  });
  return {
    meta: { id: 'audit-next-test', title: '圆弧综合', domain: 'mechanics', subject: 'physics', type: 'calculation' },
    problem: { sentences: [] },
    calculation: {
      audit: [
        { step: 'sketch', questions: [q('q1')] },
        { step: 'object', questions: [q('q2')] },
        { step: 'geometry', questions: [q('q3')] },
        { step: 'contact', questions: [q('q4')] },
      ],
      pitfallSummary: [],
      modules: [mod('m1', '子模型一'), mod('m2', '子模型二')],
    },
  };
}

function buildAudit(options = {}) {
  const progress = { solvedAudit: [], solvedModules: [], mistakes: [] };
  const section = createAuditSection(makeProblem(), {
    progress,
    onSolved: () => {},
    onMistake: () => {},
    onModuleSolved: () => {},
    onResetAll: () => {},
    onPersist: () => {},
    ...options,
  });
  const nextBtn = () => section.querySelector('[data-testid="audit-next"]');
  const modelTab = () => section.querySelector('[data-audit-tab="model"]');
  const subTabs = () => section.querySelectorAll('.mod-tab');
  return { section, progress, nextBtn, modelTab, subTabs };
}

console.log('\n[1] 非末尾子模型：保持「下一个子模型 →」并可继续切换');

t('进入分模型页后首个非末尾子模型显示「下一个子模型 →」', () => {
  const a = buildAudit();
  a.modelTab().click();
  assert.equal(a.nextBtn().textContent, '下一个子模型 →');
  assert.equal(a.nextBtn().getAttribute('data-next-action'), 'next-sub');
});

t('答完非末尾子模型后仍显示「下一个子模型 →」，点击切到第 2 个子模型', () => {
  const a = buildAudit();
  a.modelTab().click();
  const opts = a.section.querySelectorAll('.q-opt');
  opts[0].click();
  assert.equal(a.nextBtn().textContent, '下一个子模型 →', '非末尾不提前切换文案');
  a.nextBtn().click();
  assert.equal(a.subTabs()[1].getAttribute('aria-selected'), 'true', '应切到第 2 个子模型');
  assert.equal(a.nextBtn().textContent, '下一个子模型 →', '末个子模型未完成时仍不切换');
});

console.log('\n[2] 末尾子模型：文案切换、完成标记与点击跳转');

t('末个子模型答完后切换「进入解题演推 →」，子模型与「分模型」页签打 ✓', () => {
  const a = buildAudit();
  a.modelTab().click();
  a.section.querySelectorAll('.q-opt')[0].click(); // m1 正确
  a.nextBtn().click();                              // 进入 m2
  a.section.querySelectorAll('.q-opt')[0].click(); // m2 正确
  assert.equal(a.nextBtn().textContent, '进入解题演推 →');
  assert.equal(a.nextBtn().getAttribute('data-next-action'), 'jump-derivation');
  assert.ok(a.subTabs()[1].classList.contains('is-done'), '末个子模型标签须打 ✓');
  assert.ok(a.modelTab().classList.contains('is-done'), '「分模型」页签须打 ✓');
  assert.ok(a.modelTab().querySelector('.audit-5dot'), '「分模型」页签须有 ✓ 圆点');
});

t('直接展开末个子模型结论后同样切换按钮并打 ✓', () => {
  const a = buildAudit();
  a.modelTab().click();
  a.section.querySelectorAll('.q-opt')[0].click();
  a.nextBtn().click();
  const concl = a.section.querySelector('.mod-conclusion');
  assert.ok(concl.classList.contains('is-locked'));
  concl.click();
  assert.equal(a.nextBtn().textContent, '进入解题演推 →', '展示完结论后即视为完成');
  assert.ok(a.subTabs()[1].classList.contains('is-done'));
  assert.ok(a.modelTab().classList.contains('is-done'));
});

t('点击末尾按钮触发跳转回调，不再原地死胡同', () => {
  let called = 0;
  const a = buildAudit({ onJumpToDerivation: () => { called++; } });
  a.modelTab().click();
  a.section.querySelectorAll('.q-opt')[0].click();
  a.nextBtn().click();
  a.section.querySelectorAll('.q-opt')[0].click();
  assert.equal(a.nextBtn().textContent, '进入解题演推 →');
  a.nextBtn().click();
  assert.equal(called, 1, '跳转回调须被触发一次');
});

console.log('\n[3] DOM 兜底：折叠展开、收起审题面板、平滑滚动');

function mountWithBlocks(section, titles, collapsedFirst = false) {
  const right = document.createElement('div');
  right.className = 'learn-right';
  right.appendChild(section);
  const targets = titles.map((title, i) => {
    const el = document.createElement('section');
    el.className = `card block-card${collapsedFirst && i === 0 ? ' is-collapsed' : ''}`;
    const head = document.createElement('div');
    head.className = 'block-head';
    const h2 = document.createElement('h2');
    h2.className = 'block-title';
    h2.appendChild(document.createTextNode(title));
    head.appendChild(h2);
    if (collapsedFirst && i === 0) {
      const btn = document.createElement('button');
      btn.className = 'collapse-btn';
      btn.appendChild(document.createElement('span'));
      btn.querySelector('span').textContent = '展开区块';
      head.appendChild(btn);
    }
    el.appendChild(head);
    right.appendChild(el);
    return el;
  });
  return { right, targets };
}

t('无回调时定位「解题推演」标题、展开折叠、收起审题并平滑滚动', () => {
  const a = buildAudit();
  const { targets } = mountWithBlocks(a.section, ['解题推演', '错因归类'], true);
  a.modelTab().click();
  a.section.querySelectorAll('.q-opt')[0].click();
  a.nextBtn().click();
  a.section.querySelectorAll('.q-opt')[0].click();
  a.nextBtn().click();
  const target = targets[0];
  assert.equal(target.classList.contains('is-collapsed'), false, '折叠的目标须自动展开');
  assert.equal(target.querySelector('.collapse-btn span').textContent, '收起区块', '折叠按钮文案同步');
  assert.ok(a.section.classList.contains('is-collapsed'), '审题训练面板顺手收起');
  assert.deepEqual(target.scrollCalls[0], { behavior: 'smooth', block: 'start' });
});

t('题目无解题标题时兜底跳到审题训练紧邻的下一个区块', () => {
  const a = buildAudit();
  const { targets } = mountWithBlocks(a.section, ['错因归类']);
  a.modelTab().click();
  a.section.querySelectorAll('.q-opt')[0].click();
  a.nextBtn().click();
  a.section.querySelectorAll('.q-opt')[0].click();
  a.nextBtn().click();
  assert.equal(targets[0].scrollCalls.length, 1, '紧邻区块须被滚动定位');
});

console.log('\n[4] 窄屏样式');

t('390px 下「进入解题演推 →」不换行', () => {
  const css = fs.readFileSync('./assets/css/engine-calc.css', 'utf8');
  assert.ok(/\.audit-next-btn\s*\{[^}]*white-space:\s*nowrap/.test(css));
  const m = css.match(/@media\s*\(max-width:\s*390px\)\s*\{([\s\S]*?)\n\}/);
  assert.ok(m && /\.audit-next-btn/.test(m[1]), '390px 媒体查询内应有 audit-next-btn 适配');
});

console.log(`\n通过 ${pass} 项断言\n`);
