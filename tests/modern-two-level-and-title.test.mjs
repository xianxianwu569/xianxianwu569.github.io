/**
 * 现代文精读两级结构 + 标题统一书名号格式化 + 删除整篇同步清空 验收测试
 *
 * 背景：现代文精读改为「目录列表 → 点击进入完整精读室」两级结构（与文言文对齐）；
 * 文言文 & 现代文标题彻底清除底色/边框并统一加书名号《》；
 * 「删除整篇」按钮在现代文/文言文的列表卡片与精读室顶栏统一支持，删除后存储同步清空。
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
  deleteModernEssay,
  formatDisplayTitle,
  cleanClassicalDisplayTitle,
} = await import('../src/core/chinese-study.js');
const { renderChineseStudyRoomView } = await import('../src/views/read/study-room.js');

await db.init();

let pass = 0;
async function t(name, fn) {
  try { await fn(); pass++; console.log(`  ✓ ${name}`); }
  catch (e) { console.error(`  ✗ ${name}\n    ${e?.stack || e}`); process.exitCode = 1; }
}

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

/* ==================== [1] 标题统一格式化：书名号 + 去材料后缀 + 不套双层 ==================== */
console.log('\n[1] 标题统一格式化（书名号 / 材料后缀 / 节选只包篇名）');

await t('formatDisplayTitle 统一加书名号，已有《》不套双层', () => {
  assert.equal(formatDisplayTitle('送杨寘序'), '《送杨寘序》');
  assert.equal(formatDisplayTitle('《送杨寘序》'), '《送杨寘序》');
  assert.equal(formatDisplayTitle('  阿房宫赋  '), '《阿房宫赋》');
});

await t('带（节选）时书名号只包篇名，后缀放书名号外', () => {
  assert.equal(formatDisplayTitle('送杨寘序（节选）'), '《送杨寘序》（节选）');
  assert.equal(formatDisplayTitle('《送杨寘序》（节选）'), '《送杨寘序》（节选）');
});

await t('自动清除标题末尾「·材料一 / （材料一）/ 材料二」等冗余后缀', () => {
  assert.equal(formatDisplayTitle('送杨寘序·材料一'), '《送杨寘序》');
  assert.equal(formatDisplayTitle('送杨寘序（材料一）'), '《送杨寘序》');
  assert.equal(formatDisplayTitle('送杨寘序 材料二'), '《送杨寘序》');
  assert.equal(formatDisplayTitle('六国论·材料一'), '《六国论》');
});

await t('空标题与缺省回退为兜底名', () => {
  assert.equal(formatDisplayTitle(''), '未命名篇目');
  assert.equal(formatDisplayTitle(null, { fallback: '现代文篇目' }), '现代文篇目');
});

await t('cleanClassicalDisplayTitle 仍保留旧清洗能力（去题组/页码），再经 formatDisplayTitle 正确加书名号', () => {
  const cleaned = cleanClassicalDisplayTitle('高考文言文模考题组4 · 六国论');
  assert.ok(cleaned.includes('六国论'), '清洗后应保留篇名主体');
  assert.equal(formatDisplayTitle(cleaned), `《${cleaned}》`);
});

/* ==================== [2] 现代文两级结构：列表 → 详情 → 返回 ==================== */
console.log('\n[2] 现代文两级结构切换');

await t('无 essayId 时默认进入目录列表视图（第一级），每篇展示标题/进入精读/删除', async () => {
  saveModernEssays([], null, { silent: true });
  const e1 = createModernEssay({ title: '两级篇·甲', rawText: '甲篇正文内容。' });
  const e2 = createModernEssay({ title: '两级篇·乙', rawText: '乙篇正文内容。' });
  upsertModernEssay(e1);
  upsertModernEssay(e2);

  const host = new FakeElement('div');
  const cleanup = await renderChineseStudyRoomView(host, { layer: 'modern' });
  const html = host.toHtml();
  assert.equal(host.querySelectorAll('[data-testid="cn-mod-essay-row"]').length, 2, '列表应显示 2 篇');
  assert.equal(host.querySelectorAll('[data-testid="cn-mod-open-detail"]').length, 2, '每篇应有「进入精读 →」');
  assert.equal(host.querySelectorAll('[data-testid="cn-mod-row-delete-btn"]').length, 2, '每篇应有「删除」');
  assert.ok(html.includes('两级篇·甲') && html.includes('两级篇·乙'), '两篇标题都应展示');
  // 列表视图不应渲染完整精读室正文
  assert.equal(host.querySelectorAll('[data-testid="cn-mod-prose"]').length, 0, '列表视图不应渲染完整原文');
  cleanup?.();
});

await t('传入 essayId 时进入详情视图（第二级），顶部提供「← 返回列表」与「删除整篇」', async () => {
  saveModernEssays([], null, { silent: true });
  const e1 = createModernEssay({ title: '详情篇·甲', rawText: '详情甲正文。' });
  upsertModernEssay(e1);

  const host = new FakeElement('div');
  const cleanup = await renderChineseStudyRoomView(host, { layer: 'modern', essayId: e1.id });
  const html = host.toHtml();
  assert.ok(host.querySelectorAll('[data-testid="cn-mod-prose"]').length >= 1, '详情视图应渲染完整原文');
  assert.ok(host.querySelectorAll('[data-testid="cn-mod-back-to-list"]').length >= 1, '应有「← 返回列表」按钮');
  assert.ok(host.querySelectorAll('[data-testid="cn-mod-detail-delete-btn"]').length >= 1, '应有「删除整篇」按钮');
  // 详情顶栏标题应带书名号
  assert.ok(html.includes('《详情篇·甲》'), '详情顶栏标题应加书名号');
  cleanup?.();
});

await t('列表点击「进入精读 →」后切换详情，再「返回列表」回到目录（模拟点击）', async () => {
  saveModernEssays([], null, { silent: true });
  const e1 = createModernEssay({ title: '切换验证篇', rawText: '切换验证正文内容。' });
  upsertModernEssay(e1);

  const host = new FakeElement('div');
  const cleanup = await renderChineseStudyRoomView(host, { layer: 'modern' });
  // 初始为列表
  assert.equal(host.querySelectorAll('[data-testid="cn-mod-open-detail"]').length, 1, '列表应显示「进入精读 →」');
  // 点击进入详情
  const openBtn = host.querySelector('[data-testid="cn-mod-open-detail"]');
  openBtn.click();
  assert.ok(host.querySelectorAll('[data-testid="cn-mod-prose"]').length >= 1, '点击后应进入详情视图');
  // 点击返回列表
  const backBtn = host.querySelector('[data-testid="cn-mod-back-to-list"]');
  assert.ok(backBtn, '详情视图应有返回列表按钮');
  backBtn.click();
  assert.equal(host.querySelectorAll('[data-testid="cn-mod-open-detail"]').length, 1, '返回后应回到列表视图');
  assert.equal(host.querySelectorAll('[data-testid="cn-mod-prose"]').length, 0, '返回列表后不应渲染完整原文');
  cleanup?.();
});

/* ==================== [3] 删除整篇：状态与存储同步清空 ==================== */
console.log('\n[3] 删除整篇：状态与存储同步清空');

await t('deleteModernEssay 删除后 loadModernEssays 立即不再包含该篇（无持久化残留）', async () => {
  saveModernEssays([], null, { silent: true });
  const e1 = createModernEssay({ title: '删除验证篇', rawText: '删除验证正文。' });
  upsertModernEssay(e1);
  assert.equal(loadModernEssays().length, 1, '删除前应有 1 篇');

  const res = await deleteModernEssay(e1.id, { confirmed: true });
  assert.equal(res.ok, true, '删除应成功');
  assert.equal(res.deletedId, e1.id);
  const list = loadModernEssays();
  assert.equal(list.length, 0, '删除后 localStorage 应立即清空该篇');
  assert.ok(!list.some((e) => e.id === e1.id), '该篇 id 不应再存在（杜绝刷新复活）');
});

await t('列表视图删除某篇后，该篇即时从列表消失且存储同步清空', async () => {
  saveModernEssays([], null, { silent: true });
  const e1 = createModernEssay({ title: '列表删除甲', rawText: '列表删除甲正文。' });
  const e2 = createModernEssay({ title: '列表删除乙', rawText: '列表删除乙正文。' });
  upsertModernEssay(e1);
  upsertModernEssay(e2);

  const host = new FakeElement('div');
  const cleanup = await renderChineseStudyRoomView(host, { layer: 'modern' });
  assert.equal(host.querySelectorAll('[data-testid="cn-mod-essay-row"]').length, 2, '删除前列表 2 篇');

  // 直接调用数据层删除第 1 篇（模拟用户确认后）
  await deleteModernEssay(e1.id, { confirmed: true });
  assert.equal(loadModernEssays().length, 1, '删除后存储应剩 1 篇');
  cleanup?.();

  // 重新渲染列表，验证只剩 1 篇
  const host2 = new FakeElement('div');
  const cleanup2 = await renderChineseStudyRoomView(host2, { layer: 'modern' });
  assert.equal(host2.querySelectorAll('[data-testid="cn-mod-essay-row"]').length, 1, '刷新后列表应只剩 1 篇，无复活');
  assert.ok(!host2.toHtml().includes('列表删除甲'), '已删篇目标题不应再出现');
  cleanup2?.();
});

/* ==================== [4] 红线核验 ==================== */
console.log('\n[4] 红线核验');

await t('红线核验：full_md_books.json SHA256 与 614 张原图、merge.js 完好无损', () => {
  const buf = fs.readFileSync(path.join(ROOT, 'assets/bank/full_md_books.json'));
  const hash = crypto.createHash('sha256').update(buf).digest('hex').toUpperCase();
  assert.equal(hash, 'CAC2A631CFCFB1B41DB6B9292CEAF54493740FE150C7F80ED4579F2FB957D00F');
  const imgDir = path.join(ROOT, 'assets/bank/images');
  const webps = fs.readdirSync(imgDir).filter((f) => f.endsWith('.webp'));
  assert.equal(webps.length, 614);
  assert.ok(fs.existsSync(path.join(ROOT, 'src/core/merge.js')));
});

console.log(`\n通过 ${pass} 项现代文两级结构与标题/删除验收断言`);
