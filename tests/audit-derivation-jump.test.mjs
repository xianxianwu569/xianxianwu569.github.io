/**
 * 「进入解题演推 →」真实跳转链路测试
 * 运行：node tests/audit-derivation-jump.test.mjs
 *
 * 覆盖精析页真实布局：解题推演与审题训练同在 .learn-right 上下排列、
 * 桌面左栏才是独立 overflow 滚动容器；本测试验证：
 * 1. 生产接线把真实解题推演区块注入回调，按容器相对偏移 smooth 滚动；
 * 2. 无回调时 DOM 兜底命中「解题推演」标题，先展开折叠 / hidden / details 再滚动；
 * 3. 无内部滚动容器时走文档滚动并预留 sticky 顶栏高度；
 * 4. 落点高亮闪烁类、模块版本与生产接线均存在。
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';

/* ---------------- 极简 DOM 桩（含 scrollTo / getComputedStyle / window） ---------------- */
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
    this.scrollTop = 0;
    this.scrollHeight = 0;
    this.clientHeight = 0;
    this._rect = { top: 0, left: 0, width: 100, height: 20 };
    this._overflowY = 'visible';
    this._display = 'block';
    this.open = this.tagName === 'DETAILS' ? false : undefined;
  }
  setAttribute(k, v) { this.attributes[k] = String(v); if (k === 'class') this.className = String(v); }
  getAttribute(k) { return k in this.attributes ? this.attributes[k] : null; }
  hasAttribute(k) { return k in this.attributes; }
  removeAttribute(k) { delete this.attributes[k]; }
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
  setRect(top, height = 20) { this._rect = { top, left: 0, width: 100, height }; }
  getBoundingClientRect() { return { ...this._rect }; }
  scrollTo(opts) {
    this.scrollCalls.push(opts);
    if (typeof opts?.top === 'number') this.scrollTop = opts.top;
  }
  scrollIntoView(opts) { this.scrollCalls.push(opts); }
}
globalThis.Node = FakeNode;
globalThis.document = {
  createElement: (tag) => new FakeElement(tag),
  createTextNode: (text) => new FakeText(text),
  body: new FakeElement('body'),
  documentElement: new FakeElement('html'),
  scrollingElement: new FakeElement('html'),
};
globalThis.getComputedStyle = (el) => ({
  overflowY: el?._overflowY || 'visible',
  display: el?._display || 'block',
  getPropertyValue: (k) => (k === '--topbar-h' ? '56px' : ''),
});
globalThis.window = { scrollCalls: [], pageYOffset: 0, scrollTo(opts) { this.scrollCalls.push(opts); } };

const { createAuditSection } = await import('../src/engines/calc/audit.js');
const { jumpToBlock } = await import('../src/engines/shared/scroll-to-block.js');

let pass = 0;
function t(name, fn) {
  try { fn(); pass++; console.log(`  ✓ ${name}`); }
  catch (e) { console.error(`  ✗ ${name}\n    ${e.message}`); process.exitCode = 1; }
}

function makeProblem() {
  const q = (id) => ({ id, stem: `题干 ${id}`, kind: 'choice', options: [{ key: 'A', text: '正确', correct: true }] });
  const mod = (id, title) => ({
    id, title, excerptSentenceIds: [],
    entryQuestion: { stem: `${title} 建模切入`, options: [{ key: 'A', text: '正确', correct: true }] },
    conclusion: `${title} 的二级结论`,
  });
  return {
    meta: { id: 'deriv-jump-test', title: '圆弧综合', domain: 'mechanics', subject: 'physics', type: 'calculation' },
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
    onSolved: () => {}, onMistake: () => {}, onModuleSolved: () => {}, onResetAll: () => {}, onPersist: () => {},
    ...options,
  });
  return { section, nextBtn: () => section.querySelector('[data-testid="audit-next"]') };
}

function finishAllSubModels(a) {
  a.section.querySelector('[data-audit-tab="model"]').click();
  a.section.querySelectorAll('.q-opt')[0].click();
  a.nextBtn().click();
  a.section.querySelectorAll('.q-opt')[0].click();
  assert.equal(a.nextBtn().textContent, '进入解题演推 →');
}

function makeDerivation(title) {
  const deriv = document.createElement('section');
  deriv.className = 'card block-card';
  const head = document.createElement('div');
  head.className = 'block-head';
  const h2 = document.createElement('h2');
  h2.className = 'block-title';
  h2.appendChild(document.createElement('span'));
  h2.appendChild(document.createTextNode(title));
  head.appendChild(h2);
  deriv.appendChild(head);
  const body = document.createElement('div');
  body.className = 'block-body';
  const details = document.createElement('details');
  body.appendChild(details);
  deriv.appendChild(body);
  return deriv;
}

function makeRight(overflowY = 'auto') {
  const right = document.createElement('div');
  right.className = 'learn-right';
  right._overflowY = overflowY;
  right.scrollHeight = 3000;
  right.clientHeight = 600;
  right.scrollTop = 40;
  right.setRect(100);
  return right;
}

console.log('\n[1] 生产接线：注入真实解题推演区块，按容器相对偏移平滑滚动');

t('注入回调时命中目标区块，scrollTo 相对偏移正确并高亮落点', () => {
  const deriv = makeDerivation('二解题推演');
  deriv.setRect(820);
  const a = buildAudit({ onJumpToDerivation: () => jumpToBlock(deriv) });
  const right = makeRight();
  right.appendChild(a.section);
  right.appendChild(deriv);
  finishAllSubModels(a);
  a.nextBtn().click();
  assert.equal(right.scrollCalls.length, 1, '必须滚动真实滚动容器而不是只调 window');
  assert.deepEqual(right.scrollCalls[0], { top: 40 + 820 - 100 - 8, behavior: 'smooth' });
  assert.ok(deriv.classList.contains('jump-flash'), '落点须高亮闪烁');
  assert.ok(a.section.classList.contains('is-collapsed'), '审题面板顺手收起');
});

console.log('\n[2] DOM 兜底：按真实标题命中并先展开折叠态');

t('无回调时命中「解题推演」标题，展开 is-collapsed / hidden / details 后再滚动', () => {
  const a = buildAudit();
  const deriv = makeDerivation('二解题推演');
  deriv.setRect(760);
  deriv.classList.add('is-collapsed');
  deriv.setAttribute('hidden', '');
  deriv.querySelector('details').open = false;
  deriv.querySelector('.block-body')._display = 'none';
  const right = makeRight();
  right.appendChild(a.section);
  right.appendChild(deriv);
  finishAllSubModels(a);
  a.nextBtn().click();
  assert.equal(deriv.classList.contains('is-collapsed'), false, '折叠须展开');
  assert.equal(deriv.hasAttribute('hidden'), false, 'hidden 须移除');
  assert.equal(deriv.querySelector('details').open, true, 'details 须展开');
  assert.equal(deriv.querySelector('.block-body').style.display, '', 'display:none 须恢复');
  assert.equal(right.scrollCalls.length, 1);
  assert.equal(right.scrollCalls[0].behavior, 'smooth');
});

console.log('\n[3] 无内部滚动容器：走文档滚动并预留 sticky 顶栏');

t('右栏不滚动时 window.scrollTo 带顶栏偏移，目标仍高亮', () => {
  const deriv = makeDerivation('解题推演');
  deriv.setRect(900);
  const a = buildAudit();
  const right = makeRight('visible');
  right.appendChild(a.section);
  right.appendChild(deriv);
  document.scrollingElement.scrollTop = 200;
  window.pageYOffset = 200;
  window.scrollCalls.length = 0;
  finishAllSubModels(a);
  a.nextBtn().click();
  assert.equal(window.scrollCalls.length, 1, '应滚动文档');
  assert.deepEqual(window.scrollCalls[0], { top: 200 + 900 - (56 + 10), behavior: 'smooth' });
  assert.ok(deriv.classList.contains('jump-flash'));
  document.scrollingElement.scrollTop = 0;
  window.pageYOffset = 0;
});

console.log('\n[4] 生产接线与样式静态核对');

t('calc/index.js 注入真实目标，learn.js 刷新模块版本以避开旧脚本缓存', () => {
  const calc = fs.readFileSync('./src/engines/calc/index.js', 'utf8');
  const learn = fs.readFileSync('./src/views/learn.js', 'utf8');
  assert.ok(/import\s*\{\s*jumpToBlock\s*\}/.test(calc), 'calc 引擎须引入跳转助手');
  assert.ok(/onJumpToDerivation:\s*\(\)\s*=>\s*jumpToBlock\(derivationSection\)/.test(calc), '须注入真实解题推演区块');
  assert.ok(/derivationSection\s*=\s*createDerivationSection\(/.test(calc), '目标变量须绑定到真实区块');
  assert.ok(/calc\/index\.js\?v=8/.test(learn), '精析页须提升模块版本');
});

t('高亮闪烁动画已注入样式，按钮文案与既有断言保持一致', () => {
  const css = fs.readFileSync('./assets/css/engine-calc.css', 'utf8');
  assert.ok(/\.jump-flash\s*\{[^}]*animation:\s*jump-flash/.test(css));
  assert.ok(/@keyframes\s+jump-flash/.test(css));
  const audit = fs.readFileSync('./src/engines/calc/audit.js', 'utf8');
  assert.ok(/'进入解题演推 →'/.test(audit), '既有按钮文案不得削弱');
  assert.ok(/jumpToBlock\(target\)/.test(audit), 'DOM 兜底须复用同一滚动助手');
});

console.log(`\n通过 ${pass} 项断言\n`);
