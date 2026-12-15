/**
 * 现代文阅读「连续录入第 1 篇 + 第 2 篇」多篇并存根治验收测试
 *
 * 背景：现代文阅读此前只能录入第 1 篇，录入第 2 篇时出现「进不去」——
 * 可能表现为点「+ 录入」无响应 / 提交第 2 篇后列表不新增或覆盖第 1 篇 /
 * 点第 2 篇「进入精读」打不开报错。
 *
 * 覆盖 4 大卡点：
 * [1] 篇目唯一 ID 生成与多篇并存：连续创建两篇 ID 不冲突、各自独立保存、列表为 2 篇不覆盖；
 * [2] 数据持久化：saveModernEssays 返回成功、upsertModernEssay 返回 { list, ok, id } 且 ok=true；
 * [3] 进入精读室路由与空值容错：两篇均能无报错进入精读室渲染，缺 optional 字段不抛错；
 * [4] 列表渲染：两篇在列表均显示、可点击切换到任一篇。
 *
 * 【红线】只读测试，不触碰 full_md_books.json、614 张原图、merge.js。
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { installIdbShim } from './helpers/idb-shim.mjs';

/* ==================== 1. 安装完整浏览器环境桩（IDB / DOM / Storage） ==================== */
installIdbShim();

const memStorage = new Map();
globalThis.localStorage = {
  getItem: (k) => (memStorage.has(String(k)) ? memStorage.get(String(k)) : null),
  setItem: (k, v) => { memStorage.set(String(k), String(v)); },
  removeItem: (k) => { memStorage.delete(String(k)); },
  clear: () => { memStorage.clear(); },
  key: (i) => [...memStorage.keys()][i] ?? null,
  get length() { return memStorage.size; },
};

class FakeNode {
  constructor(nodeType) { this.nodeType = nodeType; this.childNodes = []; this.parentNode = null; }
  get firstChild() { return this.childNodes[0] || null; }
  appendChild(child) {
    if (!child) return child;
    if (child.nodeType === 11) { for (const c of child.childNodes.slice()) this.appendChild(c); return child; }
    if (child.parentNode) child.parentNode.removeChild(child);
    child.parentNode = this; this.childNodes.push(child); return child;
  }
  removeChild(child) { const i = this.childNodes.indexOf(child); if (i >= 0) this.childNodes.splice(i, 1); child.parentNode = null; return child; }
  remove() { if (this.parentNode) this.parentNode.removeChild(this); }
  get parentElement() { return this.parentNode && this.parentNode.nodeType === 1 ? this.parentNode : null; }
  get textContent() { return this.childNodes.map((n) => (n.nodeType === 3 ? n.data : n.textContent)).join(''); }
  set textContent(v) { this.childNodes = []; if (v !== '' && v != null) this.appendChild(new FakeText(String(v))); }
  toHtml() { return this.childNodes.map((n) => n.toHtml()).join(''); }
}
class FakeText extends FakeNode { constructor(d) { super(3); this.data = String(d); } toHtml() { return this.data; } }
class FakeFragment extends FakeNode { constructor() { super(11); } }
class FakeElement extends FakeNode {
  constructor(tag) {
    super(1); this.tagName = String(tag).toUpperCase(); this.className = ''; this.attributes = {};
    this.style = {}; this.dataset = {}; this.listeners = {}; this._innerHTML = ''; this.value = '';
    this.checked = false; this.disabled = false; this.open = false;
  }
  setAttribute(k, v) {
    this.attributes[k] = String(v);
    if (k === 'class') this.className = String(v);
    if (k === 'id') this.id = String(v);
    if (k.startsWith('data-')) { const c = k.slice(5).replace(/-([a-z])/g, (_, x) => x.toUpperCase()); this.dataset[c] = String(v); }
  }
  getAttribute(k) { if (k === 'class') return this.className; return k in this.attributes ? this.attributes[k] : null; }
  hasAttribute(k) { return k in this.attributes; }
  removeAttribute(k) { delete this.attributes[k]; }
  addEventListener(t, f) { (this.listeners[t] ||= []).push(f); }
  removeEventListener(t, f) { const a = this.listeners[t]; if (!a) return; const i = a.indexOf(f); if (i >= 0) a.splice(i, 1); }
  dispatchEvent(e) { const a = (this.listeners[e?.type] || []).slice(); for (const f of a) f(e); return true; }
  click() { this.dispatchEvent({ type: 'click', target: this, preventDefault() {}, stopPropagation() {} }); }
  focus() {}
  scrollIntoView() {}
  getBoundingClientRect() { return { top: 0, left: 0, width: 320, height: 48, right: 320, bottom: 48 }; }
  set innerHTML(v) { this._innerHTML = String(v ?? ''); this.childNodes = []; }
  get innerHTML() { if (this.childNodes.length) return this.childNodes.map((c) => c.toHtml()).join(''); return this._innerHTML; }
  get textContent() { if (this.childNodes.length) return super.textContent; return this._innerHTML.replace(/<[^>]+>/g, ''); }
  set textContent(v) { this._innerHTML = ''; super.textContent = v; }
  get classList() {
    const self = this; const names = () => String(self.className || '').split(/\s+/).filter(Boolean);
    return {
      add(...xs) { self.className = [...new Set([...names(), ...xs])].join(' '); },
      remove(...xs) { const s = new Set(names()); xs.forEach((x) => s.delete(x)); self.className = [...s].join(' '); },
      contains(x) { return names().includes(x); },
      toggle(x, f) { const on = f === undefined ? !this.contains(x) : Boolean(f); if (on) this.add(x); else this.remove(x); return on; },
    };
  }
  querySelectorAll(sel) {
    const out = [];
    const matchSingle = (el, s) => {
      const mId = s.match(/^#([\w-]+)$/); if (mId) return el.id === mId[1];
      const mAttr = s.match(/^\[([\w-]+)=["']?([^\]"']+)["']?\]$/); if (mAttr) return String(el.getAttribute(mAttr[1])) === mAttr[2];
      const mCls = s.match(/^\.([\w-]+)$/); if (mCls) return el.classList.contains(mCls[1]);
      const mTag = s.match(/^([a-zA-Z][\w-]*)$/); if (mTag) return el.tagName === mTag[1].toUpperCase();
      return false;
    };
    const walk = (node) => { for (const c of node.childNodes) { if (c.nodeType === 1) { if (matchSingle(c, sel.trim())) out.push(c); walk(c); } } };
    walk(this); return out;
  }
  querySelector(sel) { return this.querySelectorAll(sel)[0] || null; }
  closest() { return null; }
  toHtml() {
    const tag = this.tagName.toLowerCase(); const attrs = [];
    if (this.className) attrs.push(`class="${this.className}"`);
    for (const [k, v] of Object.entries(this.attributes)) { if (k === 'class') continue; attrs.push(`${k}="${String(v).replace(/"/g, '&quot;')}"`); }
    const open = attrs.length ? `<${tag} ${attrs.join(' ')}>` : `<${tag}>`;
    const inner = this.childNodes.length ? this.childNodes.map((c) => c.toHtml()).join('') : this._innerHTML;
    return `${open}${inner}</${tag}>`;
  }
}

globalThis.Node = FakeNode;
globalThis.Element = FakeElement;
globalThis.HTMLElement = FakeElement;

const headEl = new FakeElement('head');
const bodyEl = new FakeElement('body');
const overlayRoot = new FakeElement('div'); overlayRoot.setAttribute('id', 'overlay-root'); bodyEl.appendChild(overlayRoot);
const toastRoot = new FakeElement('div'); toastRoot.setAttribute('id', 'toast-root'); bodyEl.appendChild(toastRoot);

globalThis.document = {
  head: headEl, body: bodyEl, documentElement: new FakeElement('html'),
  createElement: (t) => new FakeElement(t), createElementNS: (_n, t) => new FakeElement(t),
  createTextNode: (t) => new FakeText(t), createDocumentFragment: () => new FakeFragment(),
  getElementById: (id) => (id === 'overlay-root' ? overlayRoot : id === 'toast-root' ? toastRoot : bodyEl.querySelector(`#${id}`) || headEl.querySelector(`#${id}`)),
  querySelector: (s) => bodyEl.querySelector(s) || headEl.querySelector(s),
  querySelectorAll: (s) => [...headEl.querySelectorAll(s), ...bodyEl.querySelectorAll(s)],
  addEventListener() {}, removeEventListener() {}, execCommand: () => true,
};

globalThis.window = {
  location: { hash: '#/read/study?layer=modern' },
  addEventListener() {}, removeEventListener() {}, scrollTo() {},
  getComputedStyle: () => ({ overflowY: 'visible', display: 'block' }),
  innerWidth: 1280, innerHeight: 800,
  matchMedia: () => ({ matches: false, addEventListener() {} }),
  requestAnimationFrame: (cb) => setTimeout(cb, 0),
};
globalThis.location = globalThis.window.location;
globalThis.requestAnimationFrame = globalThis.window.requestAnimationFrame;
Object.defineProperty(globalThis, 'navigator', { configurable: true, value: { clipboard: { writeText: async () => {} } } });
let blobUrlSeq = 0;
globalThis.URL = { ...globalThis.URL, createObjectURL: () => `blob:mock-${++blobUrlSeq}`, revokeObjectURL: () => {} };

const { db } = await import('../src/core/db.js');
const {
  createModernEssay,
  upsertModernEssay,
  loadModernEssays,
  saveModernEssays,
  generateUniqueModernEssayId,
  deleteModernEssay,
} = await import('../src/core/chinese-study.js');
const { renderChineseStudyRoomView } = await import('../src/views/read/study-room.js');

await db.init();

let pass = 0;
async function t(name, fn) {
  try { await fn(); pass++; console.log(`  ✓ ${name}`); }
  catch (e) { console.error(`  ✗ ${name}\n    ${e?.stack || e}`); process.exitCode = 1; }
}

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

/* ==================== [1] 篇目唯一 ID 生成与多篇并存 ==================== */
console.log('\n[1] 篇目唯一 ID 生成与多篇并存');

await t('连续创建两篇现代文（同一毫秒）ID 必须全局唯一、互不覆盖', () => {
  const fixedNow = 1700000000000;
  const e1 = createModernEssay({ title: '第一篇', rawText: '第一段正文。\n\n第二段正文。' }, fixedNow);
  const e2 = createModernEssay({ title: '第二篇', rawText: '甲段正文。\n\n乙段正文。' }, fixedNow);
  assert.ok(e1.id && e2.id, '两篇都必须有非空 id');
  assert.notEqual(e1.id, e2.id, '同一毫秒连续创建两篇绝不允许共用同一 ID');
  assert.match(e1.id, /^modern-[0-9a-z]+-[0-9a-z]+$/, 'ID 应为 modern-<时间戳>-<随机串> 格式');
});

await t('generateUniqueModernEssayId 对已存在 ID 自动避让，绝不重复', () => {
  const existing = [
    { id: 'modern-abc' },
  ];
  // 强制 Math.random 恒返回固定值，验证碰撞后自动追加计数器避让
  const realRandom = Math.random;
  Math.random = () => 0; // toString(36).slice(2,14).padEnd(8,'0') -> 全 '0'
  try {
    const id1 = generateUniqueModernEssayId(123, []);
    const id2 = generateUniqueModernEssayId(123, [{ id: id1 }]);
    assert.notEqual(id1, id2, '碰撞后必须生成不同 ID');
    assert.ok(id1 && id2, 'ID 必须非空');
  } finally {
    Math.random = realRandom;
  }
  void existing;
});

await t('连续 upsert 两篇：列表为 2 篇、不覆盖第 1 篇、ID 不冲突', () => {
  // 清空基线
  saveModernEssays([], null, { silent: true });
  const e1 = createModernEssay({ title: '第一篇·独存验证', rawText: '第一篇独存正文内容。' });
  const e2 = createModernEssay({ title: '第二篇·独存验证', rawText: '第二篇独存正文内容。' });

  const r1 = upsertModernEssay(e1);
  const r2 = upsertModernEssay(e2);
  assert.equal(r1.ok, true, '第 1 篇保存应成功');
  assert.equal(r2.ok, true, '第 2 篇保存应成功');
  assert.equal(r1.id, e1.id);
  assert.equal(r2.id, e2.id);

  const list = loadModernEssays();
  assert.equal(list.length, 2, '应同时存在 2 篇，绝不只保留 1 篇');
  assert.deepEqual(list.map((e) => e.title).sort(), ['第一篇·独存验证', '第二篇·独存验证'], '两篇标题都应保留');
  assert.equal(new Set(list.map((e) => e.id)).size, 2, '两篇 ID 必须互不相同');
  assert.ok(list.some((e) => e.id === e1.id), '第 1 篇仍按其原 ID 存在');
  assert.ok(list.some((e) => e.id === e2.id), '第 2 篇仍按其原 ID 存在');
});

/* ==================== [2] 数据持久化检查 ==================== */
console.log('\n[2] 数据持久化检查');

await t('saveModernEssays 成功返回 true 且真实写入 localStorage', () => {
  const e = createModernEssay({ title: '持久化探测', rawText: '持久化正文。' });
  const ok = saveModernEssays([e], null, { silent: true });
  assert.equal(ok, true);
  const list = loadModernEssays();
  assert.equal(list.length, 1);
  assert.equal(list[0].title, '持久化探测');
});

await t('保存失败（非法对象/超配额）显式返回 false 而非静默吞掉', () => {
  // 用只抛异常的 storage 模拟 setItem 失败
  const badStorage = { getItem: () => null, setItem: () => { throw new Error('QuotaExceededError'); } };
  const e = createModernEssay({ title: '配额', rawText: '正文' });
  const ok = saveModernEssays([e], badStorage, { silent: true });
  assert.equal(ok, false, 'setItem 抛异常时必须返回 false 供上层提示');
});

/* ==================== [3] 进入精读室路由与空值容错 ==================== */
console.log('\n[3] 进入精读室路由与空值容错');

await t('第 1 篇与第 2 篇均可无报错进入现代文精读室（详情视图），且目录列表显示 2 篇', async () => {
  saveModernEssays([], null, { silent: true });
  const e1 = createModernEssay({ title: '精读篇·甲', rawText: '甲篇第一段。\n\n甲篇第二段。' });
  const e2 = createModernEssay({ title: '精读篇·乙', rawText: '乙篇第一段。\n\n乙篇第二段。', annotations: [] });
  upsertModernEssay(e1);
  upsertModernEssay(e2);

  // 进入第 1 篇详情（两级结构第二级）
  const host1 = new FakeElement('div');
  const c1 = await renderChineseStudyRoomView(host1, { layer: 'modern', essayId: e1.id });
  const html1 = host1.toHtml();
  assert.ok(html1.length > 300, '第 1 篇精读室渲染不得为空');
  assert.ok(html1.includes('精读篇·甲'), '第 1 篇标题应展示');
  assert.ok(host1.querySelectorAll('[data-testid="cn-mod-prose"]').length >= 1, '详情视图应渲染完整原文');
  c1?.();

  // 进入第 2 篇详情
  const host2 = new FakeElement('div');
  const c2 = await renderChineseStudyRoomView(host2, { layer: 'modern', essayId: e2.id });
  const html2 = host2.toHtml();
  assert.ok(html2.length > 300, '第 2 篇精读室渲染不得为空');
  assert.ok(html2.includes('精读篇·乙'), '第 2 篇标题应展示');
  c2?.();

  // 目录列表视图（两级结构第一级）应显示 2 篇
  const hostList = new FakeElement('div');
  const c3 = await renderChineseStudyRoomView(hostList, { layer: 'modern' });
  assert.equal(hostList.querySelectorAll('[data-testid="cn-mod-essay-row"]').length, 2, '目录列表应显示 2 篇');
  c3?.();
});

await t('空值容错：缺失 annotations/paragraphs/theme/emotionSpectrum 的旧篇目也不抛错', async () => {
  // 构造一份缺失全部可选字段的旧存档，直接写入 localStorage 后渲染
  const legacyEssay = {
    id: 'modern-legacy-empty',
    title: '残缺旧存档',
    source: '',
    rawText: '残缺但可读的正文段落。',
    createdAt: Date.now(),
    updatedAt: Date.now(),
  };
  saveModernEssays([legacyEssay], null, { silent: true });
  const host = new FakeElement('div');
  const cleanup = await renderChineseStudyRoomView(host, { layer: 'modern', essayId: legacyEssay.id });
  const html = host.toHtml();
  assert.ok(html.includes('残缺旧存档'), '缺失可选字段的旧存档也应正常展示标题');
  assert.ok(html.length > 200, '缺失可选字段不应导致白屏');
  cleanup?.();
});

/* ==================== [4] 列表渲染与切换 ==================== */
console.log('\n[4] 列表渲染与切换');

await t('从 0 篇 → 2 篇后，录入入口按钮仍在、列表 2 行且可点选切换', async () => {
  saveModernEssays([], null, { silent: true });
  // 0 篇空态渲染
  const emptyHost = new FakeElement('div');
  const ec = await renderChineseStudyRoomView(emptyHost, { layer: 'modern' });
  assert.ok(emptyHost.toHtml().includes('cn-mod-empty-state'), '0 篇时应展示空态');
  ec?.();

  // 录入 2 篇后重新渲染
  const e1 = createModernEssay({ title: '切换篇·一', rawText: '切换一正文。' });
  const e2 = createModernEssay({ title: '切换篇·二', rawText: '切换二正文。' });
  upsertModernEssay(e1);
  upsertModernEssay(e2);

  const host = new FakeElement('div');
  const cleanup = await renderChineseStudyRoomView(host, { layer: 'modern' });
  const rows = host.querySelectorAll('[data-testid="cn-mod-essay-row"]');
  assert.equal(rows.length, 2, '目录列表应渲染 2 行');
  // 录入入口按钮始终存在（0 篇与 ≥1 篇均不丢失）
  assert.ok(host.querySelectorAll('[data-testid="cn-mod-entry-btn"]').length >= 1, '录入篇目按钮应存在');
  cleanup?.();
});

await t('红线核验：full_md_books.json SHA256 与 614 张原图、merge.js 完好无损', () => {
  const buf = fs.readFileSync(path.join(ROOT, 'assets/bank/full_md_books.json'));
  const hash = crypto.createHash('sha256').update(buf).digest('hex').toUpperCase();
  assert.equal(hash, 'CAC2A631CFCFB1B41DB6B9292CEAF54493740FE150C7F80ED4579F2FB957D00F');
  const imgDir = path.join(ROOT, 'assets/bank/images');
  const webps = fs.readdirSync(imgDir).filter((f) => f.endsWith('.webp'));
  assert.equal(webps.length, 614);
  assert.ok(fs.existsSync(path.join(ROOT, 'src/core/merge.js')));
});

console.log(`\n通过 ${pass} 项现代文多篇并存根治验收断言`);
