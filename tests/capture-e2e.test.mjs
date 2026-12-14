/**
 * V2.0 智能录入台全链路 4 科 × 3 入口（12 条链路）端到端实测
 * 运行：node tests/capture-e2e.test.mjs
 *
 * 覆盖：
 *  1. 物理 × 3：文档选取 → 入库 → 物理四格详情页渲染 / 免 API JSON（含代码围栏+单反斜杠 LaTeX）→ 落库 → 详情页 / 拍照双图 + Mock API → 落库双图 → 详情页
 *  2. 数学 × 3：文档选取 → 入库 → 数学原生四格详情页渲染 / 免 API JSON（含中文引号+LaTeX）→ 落库 → 详情页 / 拍照双图 + Mock API → 落库 → 详情页
 *  3. 文言文 × 3：真实书库 P155 文档选取（验证不串入上篇第14题且无 Markdown 噪音）→ 状态 A 精读室渲染（零白屏！） / 免 API V2.0 JSON → 状态 B 语义有向图渲染 / 拍照 + Mock API → 渲染
 *  4. 现代文 × 3：真实书库 P76–78《左镰（节选）》文档选取（验证不混入上篇鲁迅/墨子 7/8/9 题且无 ###/6\~9）→ 精读室渲染 / 免 API V2.0 JSON（母题+R1~R9+三步+三判据）→ 渲染 / 拍照 + Mock API → 渲染
 *  5. 残缺/损坏 JSON 明确中文诊断提示 + 红线守卫（full_md_books.json SHA256 与 614 张原图未动）
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { installIdbShim } from './helpers/idb-shim.mjs';

/* ==================== 1. 安装完整浏览器环境桩（IDB / DOM / Storage / FileReader / URL / Fetch） ==================== */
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
  constructor(nodeType) {
    this.nodeType = nodeType;
    this.childNodes = [];
    this.parentNode = null;
  }
  get firstChild() { return this.childNodes[0] || null; }
  appendChild(child) {
    if (!child) return child;
    if (child.nodeType === 11) {
      for (const c of child.childNodes.slice()) this.appendChild(c);
      return child;
    }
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
  remove() {
    if (this.parentNode) this.parentNode.removeChild(this);
  }
  get parentElement() {
    return this.parentNode && this.parentNode.nodeType === 1 ? this.parentNode : null;
  }
  get textContent() {
    return this.childNodes.map((n) => (n.nodeType === 3 ? n.data : n.textContent)).join('');
  }
  set textContent(v) {
    this.childNodes = [];
    if (v !== '' && v !== null && v !== undefined) this.appendChild(new FakeText(String(v)));
  }
  toHtml() {
    return this.childNodes.map((n) => n.toHtml()).join('');
  }
}

class FakeText extends FakeNode {
  constructor(data) { super(3); this.data = String(data); }
  toHtml() { return this.data; }
}

class FakeFragment extends FakeNode {
  constructor() { super(11); }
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
    this.value = '';
    this.checked = false;
    this.disabled = false;
    this.open = this.tagName === 'DETAILS' ? false : undefined;
  }
  setAttribute(k, v) {
    this.attributes[k] = String(v);
    if (k === 'class') this.className = String(v);
    if (k === 'id') this.id = String(v);
    if (k.startsWith('data-')) {
      const camel = k.slice(5).replace(/-([a-z])/g, (_, c) => c.toUpperCase());
      this.dataset[camel] = String(v);
    }
  }
  getAttribute(k) {
    if (k === 'class') return this.className;
    return k in this.attributes ? this.attributes[k] : null;
  }
  hasAttribute(k) { return k in this.attributes; }
  removeAttribute(k) { delete this.attributes[k]; }
  addEventListener(type, fn) { (this.listeners[type] ||= []).push(fn); }
  removeEventListener(type, fn) {
    const arr = this.listeners[type];
    if (!arr) return;
    const i = arr.indexOf(fn);
    if (i >= 0) arr.splice(i, 1);
  }
  dispatchEvent(evt) {
    const arr = (this.listeners[evt?.type] || []).slice();
    for (const fn of arr) fn(evt);
    return true;
  }
  click() { this.dispatchEvent({ type: 'click', target: this, preventDefault() {}, stopPropagation() {} }); }
  focus() {}
  scrollIntoView() {}
  getBoundingClientRect() { return { top: 0, left: 0, width: 320, height: 48, right: 320, bottom: 48 }; }
  set innerHTML(v) {
    this._innerHTML = String(v ?? '');
    this.childNodes = [];
  }
  get innerHTML() {
    if (this.childNodes.length) return this.childNodes.map((c) => c.toHtml()).join('');
    return this._innerHTML;
  }
  get textContent() {
    if (this.childNodes.length) return super.textContent;
    return this._innerHTML.replace(/<[^>]+>/g, '');
  }
  set textContent(v) {
    this._innerHTML = '';
    super.textContent = v;
  }
  get classList() {
    const self = this;
    const names = () => String(self.className || '').split(/\s+/).filter(Boolean);
    return {
      add(...xs) { self.className = [...new Set([...names(), ...xs])].join(' '); },
      remove(...xs) { const s = new Set(names()); xs.forEach((x) => s.delete(x)); self.className = [...s].join(' '); },
      contains(x) { return names().includes(x); },
      toggle(x, force) { const on = force === undefined ? !this.contains(x) : Boolean(force); if (on) this.add(x); else this.remove(x); return on; },
    };
  }
  querySelectorAll(sel) {
    const out = [];
    const matchSingle = (el, s) => {
      const mId = s.match(/^#([\w-]+)$/);
      if (mId) return el.id === mId[1];
      const mAttr = s.match(/^\[([\w-]+)=["']?([^\]"']+)["']?\]$/);
      if (mAttr) return String(el.getAttribute(mAttr[1])) === mAttr[2];
      const mCls = s.match(/^\.([\w-]+)$/);
      if (mCls) return el.classList.contains(mCls[1]);
      const mTag = s.match(/^([a-zA-Z][\w-]*)$/);
      if (mTag) return el.tagName === mTag[1].toUpperCase();
      return false;
    };
    const walk = (node) => {
      for (const c of node.childNodes) {
        if (c.nodeType === 1) {
          if (matchSingle(c, sel.trim())) out.push(c);
          walk(c);
        }
      }
    };
    walk(this);
    return out;
  }
  querySelector(sel) { return this.querySelectorAll(sel)[0] || null; }
  closest() { return null; }
  toHtml() {
    const tag = this.tagName.toLowerCase();
    const attrs = [];
    if (this.className) attrs.push(`class="${this.className}"`);
    for (const [k, v] of Object.entries(this.attributes)) {
      if (k === 'class') continue;
      attrs.push(`${k}="${String(v).replace(/"/g, '&quot;')}"`);
    }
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
const overlayRoot = new FakeElement('div');
overlayRoot.setAttribute('id', 'overlay-root');
bodyEl.appendChild(overlayRoot);
const toastRoot = new FakeElement('div');
toastRoot.setAttribute('id', 'toast-root');
bodyEl.appendChild(toastRoot);

globalThis.document = {
  head: headEl,
  body: bodyEl,
  documentElement: new FakeElement('html'),
  createElement: (tag) => new FakeElement(tag),
  createElementNS: (_ns, tag) => new FakeElement(tag),
  createTextNode: (t) => new FakeText(t),
  createDocumentFragment: () => new FakeFragment(),
  getElementById: (id) => {
    if (id === 'overlay-root') return overlayRoot;
    if (id === 'toast-root') return toastRoot;
    return bodyEl.querySelector(`#${id}`) || headEl.querySelector(`#${id}`);
  },
  querySelector: (sel) => bodyEl.querySelector(sel) || headEl.querySelector(sel),
  querySelectorAll: (sel) => [...headEl.querySelectorAll(sel), ...bodyEl.querySelectorAll(sel)],
  addEventListener() {},
  removeEventListener() {},
  execCommand: () => true,
};

globalThis.window = {
  location: { hash: '#/' },
  addEventListener() {},
  removeEventListener() {},
  scrollTo() {},
  getComputedStyle: () => ({ overflowY: 'visible', display: 'block' }),
  innerWidth: 1280,
  innerHeight: 800,
  matchMedia: () => ({ matches: false, addEventListener() {} }),
  requestAnimationFrame: (cb) => setTimeout(cb, 0),
};
globalThis.location = globalThis.window.location;
globalThis.requestAnimationFrame = globalThis.window.requestAnimationFrame;
Object.defineProperty(globalThis, 'navigator', {
  configurable: true,
  value: { clipboard: { writeText: async () => {} } },
});

let blobUrlSeq = 0;
globalThis.URL = {
  ...globalThis.URL,
  createObjectURL: () => `blob:mock-${++blobUrlSeq}`,
  revokeObjectURL: () => {},
};

// 极简 FileReader（把 FakeBlob 转成真实 data:image/...;base64,...）
class FakeBlob {
  constructor(bytes, type = 'image/jpeg', name = 'mock.jpg') {
    this._buf = Buffer.isBuffer(bytes) ? bytes : Buffer.from(String(bytes || 'mock-img-bytes'));
    this.type = type;
    this.name = name;
    this.size = this._buf.length;
  }
}
globalThis.FileReader = class MockFileReader {
  readAsDataURL(blob) {
    const mime = blob?.type || 'image/jpeg';
    const b64 = (blob?._buf || Buffer.from('mock')).toString('base64');
    this.result = `data:${mime};base64,${b64}`;
    setTimeout(() => this.onload?.(), 0);
  }
};

/* ==================== 2. 动态导入被测模块 ==================== */
const { db } = await import('../src/core/db.js');
const { settings } = await import('../src/core/settings.js');
const { parseTolerantJson } = await import('../src/core/safe-json.js');
const {
  listEntriesInRange,
  extractChineseEntryPayload,
  extractChineseRangeCleanText,
} = await import('../src/core/doc-picker.js');
const {
  buildAiPreDiagPrompt,
  parseScienceDiagnosisJson,
  saveQuickMistakeCard,
} = await import('../src/core/quick-capture.js');
const {
  buildClassicalCapturePrompt,
  parseClassicalDiagnosisJson,
  buildModernPreScreenPrompt,
  parseModernScreenJson,
  createModernEssay,
  upsertModernEssay,
} = await import('../src/core/chinese-study.js');
const { saveClassicalPassage } = await import('../src/core/classical.js');
const { callGemini, buildInlineImagePart } = await import('../src/core/gemini.js');
const { renderProblemDetailView } = await import('../src/views/library/detail.js');
const { renderChineseStudyRoomView } = await import('../src/views/read/study-room.js');

await db.init();
settings.update({ apiKey: 'test-mock-key-1234', baseUrl: 'https://mock.gemini.local', model: 'gemini-2.5-flash' });

// 载入真实 full_md_books.json（严格只读）
const fullBooksPath = path.resolve('assets/bank/full_md_books.json');
const fullBooksRaw = fs.readFileSync(fullBooksPath);
const fullBooks = JSON.parse(fullBooksRaw.toString('utf8'));
const cnBook = fullBooks.find((b) => b.id === 'mdbook-cn-135-full');
const phyBook = fullBooks.find((b) => b.id === 'mdbook-full-phy-jingdian');
const mathBook = fullBooks.find((b) => b.id === 'mdbook-full-math-daoshu');

// 通用 Mock Gemini fetch 构造器
function installMockGeminiFetch(responseText, captureList = []) {
  globalThis.fetch = async (url, init) => {
    const body = init?.body ? JSON.parse(init.body) : null;
    captureList.push({ url, body });
    return {
      ok: true,
      status: 200,
      text: async () => JSON.stringify({
        candidates: [{ content: { parts: [{ text: responseText }] } }],
      }),
    };
  };
}

let pass = 0;
async function t(name, fn) {
  try {
    await fn();
    pass++;
    console.log(`  ✓ ${name}`);
  } catch (err) {
    console.error(`  ✗ ${name}\n    ${err?.stack || err}`);
    process.exitCode = 1;
  }
}

/* ==================== 3. 物理 × 3 条全链路 ==================== */
console.log('\n[1/5] 物理 3 入口全链路（文档选取 / 免 API JSON / 拍照双图 + API）→ 详情页渲染');

await t('物理-1：文档选取 → 落库 → 渲染物理四格详情页 HTML 无异常', async () => {
  const entries = listEntriesInRange(phyBook, 136, 137);
  assert.ok(entries.length > 0, '物理书 P136-137 应列出可选题目');
  const q = entries[0];
  const rec = await saveQuickMistakeCard({
    subject: 'physics',
    title: q.title || `物理精选 P${q.page}`,
    stem: q.stemPreview || '质量为 m 的导体棒在倾斜导轨上释放，求最大速度与焦耳热。',
    leadModel: '导轨棒与线框',
    supportModels: ['斜面滑块'],
    pathology: 'P2_process',
    difficulty: 4,
    wrongChain: '直接对全过程列机械能守恒，忘记安培力做负功',
    rightChain: '先画导体棒垂直导轨方向受力平衡求法向力，再按 v=0 到匀速切段列动量定理求电荷量',
    triggerSignals: '光滑导轨，导体棒，最大速度',
    freeConditions: ['恒定磁感应强度 B 下稳态加速度 a=0', '单棒闭合回路焦耳热等于克服安培力做的功'],
    interfaceCoupling: '斜面下滑段末速度 v0 作为进入磁场段初速度',
    processSegments: [{ eventTrigger: '进入磁场边界', askedTarget: '求通过截面的电荷量 q', singleLaw: '动量定理 + q=ΔΦ/R' }],
    source: q.source,
  });
  const host = new FakeElement('div');
  const cleanup = await renderProblemDetailView(host, { id: rec.id });
  const html = host.toHtml();
  assert.ok(html.length > 400, '物理详情页 HTML 不应为空');
  assert.ok(html.includes('模型归类与白送条件'), '物理格01应渲染');
  assert.ok(html.includes('导轨棒与线框'), '主角模型应渲染');
  assert.ok(html.includes('fg-phy-free-conditions'), '白送条件清单应渲染');
  assert.ok(html.includes('fg-phy-process-segments'), '事件点切分应渲染');
  assert.ok(html.includes('fg-phy-coupling'), '主配角接口衔接应渲染');
  cleanup?.();
});

await t('物理-2：免 API JSON（含代码围栏+前后说明+单反斜杠 LaTeX \\frac/\\theta）→ 容错解析 → 落库 → 详情页渲染', async () => {
  const prompt = buildAiPreDiagPrompt('physics', '带电粒子垂直进入匀强磁场...');
  assert.ok(prompt.includes('freeConditions') && prompt.includes('processSegments'), '物理 Prompt 应含 V2.0 工程字段');
  const noisyNoApi = `好的，以下为该题的物理工程诊断 JSON（严格按格式输出）：
\`\`\`json
{
  "category": "B",
  "title": "磁场圆周偏转最小半径问题",
  "stem": "质量为 m、电荷量为 q 的粒子以速度 v_0 沿与边界成 \\theta 角射入磁场 B。",
  "leadModel": "带电粒子在磁场圆周",
  "supportModels": ["平抛类抛体"],
  "pathology": "P1_model",
  "difficulty": 4,
  "freeConditions": ["洛伦兹力不做功，速率 v 恒定", "弦切角等于圆心角的一半"],
  "interfaceCoupling": "平抛末速度大小与偏转角直接作为磁场入射速度矢量",
  "processSegments": [
    { "eventTrigger": "粒子跨越磁场边界", "askedTarget": "求轨迹半径 R=\\frac{mv_0}{qB}", "singleLaw": "洛伦兹力提供向心力 + 弦切角几何" }
  ],
  "wrongChain": "忘记按左手定则定圆心位置，误把边界长度当成直径",
  "rightChain": "先作入射点速度垂线并由左手定则定圆心侧，再用弦切角求圆心角 \\alpha=2\\theta",
  "triggerSignals": ["匀强磁场", "边界射出", "相切"],
  "relaySteps": ["画入射速度垂线定圆心", "求 R=\\frac{mv_0}{qB}", "由几何关系定最大半径"],
}
\`\`\`
以上诊断可直接回填。`;
  const parsed = parseScienceDiagnosisJson(noisyNoApi, 'physics');
  assert.equal(parsed.ok, true, `物理免 API JSON 解析应成功，实际错误: ${parsed.error}`);
  assert.equal(parsed.data.leadModel, '带电粒子在磁场圆周');
  assert.equal(parsed.data.freeConditions.length, 2);
  assert.equal(parsed.data.processSegments.length, 1);
  assert.ok(parsed.data.stem.includes('质量为 m'), '应提取 AI 识别的 stem');

  const rec = await saveQuickMistakeCard({ subject: 'physics', ...parsed.data });
  const host = new FakeElement('div');
  const cleanup = await renderProblemDetailView(host, { id: rec.id });
  const html = host.toHtml();
  assert.ok(html.includes('带电粒子在磁场圆周'));
  assert.ok(html.includes('弦切角等于圆心角的一半'));
  assert.ok(html.includes('fg-phy-process-segments'));
  cleanup?.();
});

await t('物理-3：拍照双图（原题图 + 手写作答图）+ Mock API 自动诊断 → 落库双图 → 详情页渲染', async () => {
  const captured = [];
  installMockGeminiFetch(JSON.stringify({
    category: 'B',
    title: '双杆切割磁感线动量守恒',
    stem: '光滑水平平行导轨上静止放置两根金属棒 a、b...',
    leadModel: '导轨棒与线框',
    supportModels: ['碰撞'],
    pathology: 'P3_tool',
    difficulty: 5,
    freeConditions: ['等距导轨双棒系统合外力为零，动量守恒'],
    interfaceCoupling: '两棒共速瞬间回路感应电流为零',
    processSegments: [{ eventTrigger: '获得初速度到两棒共速', askedTarget: '求系统总焦耳热', singleLaw: '系统动量守恒 + 能量守恒' }],
    wrongChain: '对单棒硬套匀变速运动公式',
    rightChain: '先验两棒间距相等确认合安培力为零，立即列系统动量守恒求共速 v_共',
    triggerSignals: ['双棒', '光滑水平导轨', '最终共速'],
  }), captured);

  const img1 = new FakeBlob('fake-stem-jpeg', 'image/jpeg', 'stem.jpg');
  const img2 = new FakeBlob('fake-handwriting-png', 'image/png', 'work.png');
  const parts = [
    { text: buildAiPreDiagPrompt('physics', '') },
    { text: '【附图 1：原题图】' },
    await buildInlineImagePart(img1),
    { text: '【附图 2：手写作答图】' },
    await buildInlineImagePart(img2),
  ];
  const res = await callGemini({ contents: [{ role: 'user', parts }], responseMimeType: 'application/json' });
  assert.equal(res.ok, true, `物理 API Mock 调用应成功: ${res.error}`);
  assert.equal(captured[0].body.contents[0].parts.filter((p) => p.inlineData).length, 2, '请求体必须携带两张多模态图片');
  assert.equal(captured[0].body.contents[0].parts[4].inlineData.mimeType, 'image/png', '应保留真实图片 MIME');

  const parsed = parseScienceDiagnosisJson(res.raw, 'physics');
  assert.equal(parsed.ok, true);
  const rec = await saveQuickMistakeCard({
    subject: 'physics',
    ...parsed.data,
    imageBlob: img1,
    imageName: img1.name,
    extraImages: [{ blob: img2, name: img2.name, role: '手写作答图' }],
  });
  assert.equal(rec.files.length, 2, '原题图与手写作答图均应持久化到 rec.files');
  const savedImg2 = await db.get('images', rec.files[1].id);
  assert.ok(savedImg2?.blob, '第 2 张手写作答图应存入 images 表');

  const host = new FakeElement('div');
  const cleanup = await renderProblemDetailView(host, { id: rec.id });
  const html = host.toHtml();
  assert.ok(html.includes('双杆切割磁感线动量守恒'));
  assert.ok(html.includes('detail-stem-gallery'), '详情页应渲染已上传的图片画廊');
  cleanup?.();
});

/* ==================== 4. 数学 × 3 条全链路 ==================== */
console.log('\n[2/5] 数学 3 入口全链路（文档选取 / 免 API JSON / 拍照双图 + API）→ 原生四格详情页渲染');

await t('数学-1：文档选取 → 落库 → 渲染数学原生四格详情页 HTML 无异常', async () => {
  const entries = listEntriesInRange(mathBook, 4, 5);
  assert.ok(entries.length > 0, '数学书 P4-5 应列出可选题目');
  const q = entries[0];
  const rec = await saveQuickMistakeCard({
    subject: 'math',
    title: q.title || `导数压轴 P${q.page}`,
    stem: q.stemPreview || '已知 f(x)=e^x - ax - 1，若对任意 x>0 恒有 f(x)>=0，求 a 的取值范围。',
    leadModel: '导数与函数性质',
    supportModels: ['同构变形'],
    pathology: 'B_retrieval',
    difficulty: 4,
    mathGrid: 'M_retrieval',
    mathFaultDetail: '走两步卡住未换刀',
    expensiveQualifiers: ['对任意 x>0'],
    conditionTrace: [
      { condition: 'x>0 恒有 f(x)≥0', translation: '端点 f(0)=0，优先端点效应探路', unused: false },
      { condition: 'a 为实数', translation: 'a≤1 时直接放缩无需参变分离', unused: true },
    ],
    triggerEntry: { see: 'e^x 与一次函数相减且 f(0)=0', firstMove: '直接算 f\'(0) 定必要条件 a≤1', cost: '短', failSignal: '参变分离出现 0/0 洛必达卡死超过 3 行立即换端点效应' },
    decisionGap: { myFirstBlade: '强行参变分离求 (e^x-1)/x 最小值', stuckAt: '分式求导后分子仍有 (x-1)e^x+1 二次求导绕弯', rightBlade: '先算 f(0)=0 写 f\'(0)≥0 得必要条件 a≤1，再用切线放缩证明充分性', gapAnchor: '未先查端点值 f(0)=0' },
    verifyAction: '代 a=1 验 f(x)=e^x-x-1≥0 且 x=0 取等成立',
    source: q.source,
  });
  const host = new FakeElement('div');
  const cleanup = await renderProblemDetailView(host, { id: rec.id });
  const html = host.toHtml();
  assert.ok(html.length > 400);
  assert.ok(html.includes('五格归因与条件溯源'), '数学格01应渲染原生五格归因');
  assert.ok(html.includes('fg-math-grid-badge'));
  assert.ok(html.includes('fg-math-condition-trace'));
  assert.ok(html.includes('⚠ 未用锚点'), '未用条件锚点徽标应渲染');
  assert.ok(html.includes('fg-math-trigger-entry'));
  assert.ok(html.includes('fg-math-verify-action'));
  cleanup?.();
});

await t('数学-2：免 API JSON（含中文引号+单反斜杠 \\Delta/\\ln+尾逗号）→ 容错解析 → 落库 → 渲染', async () => {
  const prompt = buildAiPreDiagPrompt('math', '已知椭圆与直线相交...');
  assert.ok(prompt.includes('conditionTrace') && prompt.includes('decisionGap') && prompt.includes('verifyAction'), '数学 Prompt 应含 V2.0 工程字段');
  const noisyMathNoApi = `【数学诊断结果】
\`\`\`json
{
  “category”: “B”,
  “title”: “圆锥曲线非对称韦达消元”,
  “stem”: “设直线 y=kx+m 与椭圆交于 A,B 两点，且 \\Delta > 0，求证 \\ln k 为定值。”,
  “leadModel”: “圆锥曲线与解析几何”,
  “supportModels”: [“韦达定理非对称处理”],
  “pathology”: “B_retrieval”,
  “difficulty”: 5,
  “mathGrid”: “M_retrieval”,
  “mathFaultDetail”: “走两步卡住未换刀”,
  “expensiveQualifiers”: [“相异两点”, “斜率存在”],
  “conditionTrace”: [
    { “condition”: “直线过定点 (1,0)”, “translation”: “反设 x=ty+1 避开斜率不存在讨论”, “unused”: false },
    { “condition”: “A,B 为相异两点”, “translation”: “必须回查 \\Delta > 0”, “unused”: true }
  ],
  “triggerEntry”: {
    “see”: “目标式含 y_1 与 y_2 系数不对称”,
    “firstMove”: “用 y_1 y_2 = c(y_1 + y_2) 做和积互换消元”,
    “cost”: “中”,
    “failSignal”: “硬展开三次多项式超 4 行立即停笔换和积互换”
  },
  “decisionGap”: {
    “myFirstBlade”: “直接设 y=kx+m 联立硬算求根公式”,
    “stuckAt”: “根号下出现高次项无法化简”,
    “rightBlade”: “反设 x=ty+1 联立，用常数倍关系消去 y_1 y_2”,
    “gapAnchor”: “看到直线过 x 轴定点未触发反设直觉”
  },
  “verifyAction”: “收尾 10 秒查 \\Delta > 0 及 t=0 垂直情况是否满足”,
}
\`\`\``;
  const parsed = parseScienceDiagnosisJson(noisyMathNoApi, 'math');
  assert.equal(parsed.ok, true, `数学免 API JSON 解析应成功，实际错误: ${parsed.error}`);
  assert.equal(parsed.data.mathGrid, 'retrieval');
  assert.equal(parsed.data.conditionTrace.length, 2);
  assert.equal(parsed.data.triggerEntry.cost, '中');

  const rec = await saveQuickMistakeCard({ subject: 'math', ...parsed.data });
  const host = new FakeElement('div');
  const cleanup = await renderProblemDetailView(host, { id: rec.id });
  const html = host.toHtml();
  assert.ok(html.includes('圆锥曲线非对称韦达消元'));
  assert.ok(html.includes('活工具箱与触发表条目'));
  assert.ok(html.includes('前向决策链对比'));
  assert.ok(html.includes('10 秒验算固定动作'));
  cleanup?.();
});

await t('数学-3：拍照双图 + Mock API 自动诊断 → 落库 → 数学原生四格详情页渲染', async () => {
  const captured = [];
  installMockGeminiFetch(JSON.stringify({
    category: 'B',
    title: '数列错位相减掉负号诊断',
    stem: '已知 a_n = (2n-1) \\cdot 2^n，求前 n 项和 S_n。',
    leadModel: '数列通项与求和',
    supportModels: ['错位相减'],
    pathology: 'C_execution',
    difficulty: 3,
    mathGrid: 'M_calc',
    mathFaultDetail: '掉负号',
    conditionTrace: [{ condition: '等差乘等比结构', translation: '乘公比 2 错一位相减', unused: false }],
    triggerEntry: { see: '一次式乘指数式求和', firstMove: '写 S_n 与 2S_n 对齐末项', cost: '短', failSignal: '两式相减末项忘变号' },
    decisionGap: { myFirstBlade: '直接错位相减', stuckAt: '末项 -(2n-1)2^{n+1} 漏负号', rightBlade: '列完立刻代 n=1,2 验算', gapAnchor: '缺固定代值验算习惯' },
    verifyAction: '代 n=1 验 S_1=a_1=2，代 n=2 验 S_2=2+12=14',
  }), captured);

  const img1 = new FakeBlob('math-stem', 'image/jpeg', 'math-q.jpg');
  const img2 = new FakeBlob('math-draft', 'image/jpeg', 'math-draft.jpg');
  const parts = [
    { text: buildAiPreDiagPrompt('math', '') },
    { text: '【附图 1：原题图】' },
    await buildInlineImagePart(img1),
    { text: '【附图 2：手写作答图】' },
    await buildInlineImagePart(img2),
  ];
  const res = await callGemini({ contents: [{ role: 'user', parts }], responseMimeType: 'application/json' });
  assert.equal(res.ok, true);
  assert.equal(captured[0].body.contents[0].parts.filter((p) => p.inlineData).length, 2);

  const parsed = parseScienceDiagnosisJson(res.raw, 'math');
  assert.equal(parsed.ok, true);
  const rec = await saveQuickMistakeCard({
    subject: 'math',
    ...parsed.data,
    imageBlob: img1,
    imageName: img1.name,
    extraImages: [{ blob: img2, name: img2.name, role: '手写作答图' }],
  });
  const host = new FakeElement('div');
  const cleanup = await renderProblemDetailView(host, { id: rec.id });
  const html = host.toHtml();
  assert.ok(html.includes('数列错位相减掉负号诊断'));
  assert.ok(html.includes('掉负号'));
  assert.ok(html.includes('fg-math-verify-action'));
  cleanup?.();
});

/* ==================== 5. 文言文 × 3 条全链路 ==================== */
console.log('\n[3/5] 文言文 3 入口全链路（真实 P155 选取 / 免 API V2.0 / 拍照 + API）→ 精读室渲染（零白屏）');

await t('文言文-1：真实书库 P155 文档选取（绝不串入上篇第 14 题、无 Markdown 噪音）→ 状态 A 精读室无白屏渲染', async () => {
  const entries = listEntriesInRange(cnBook, 155, 156);
  const p155 = entries.find((e) => e.kind === 'passage' && e.page === 155);
  assert.ok(p155, 'P155 应识别出文言文篇目选段');
  const pay = extractChineseEntryPayload(cnBook, p155);
  assert.equal(pay.ok, true);
  assert.ok(pay.text.includes('自古明王圣帝'), '应提取本篇纯净文言正文');
  assert.equal(/太宗|贞观|14\./.test(pay.text), false, '严禁串入上一篇《贞观政要》尾部第 14 题');
  assert.equal(/###|10\\~/.test(pay.text), false, '严禁裸露 ### 或转义 \\~ 等 Markdown 噪音');

  // 状态 A：纯原文直接入库（无 structureModel / 无 layers / 无 argumentGraph）
  const passage = await saveClassicalPassage(
    {
      title: '颜氏家训·勉学（节选）',
      source: pay.source,
      genre: '',
      structureModel: '',
      points: [],
    },
    { rawText: pay.text }
  );

  // 关键验证：打开状态 A 文言文精读详情绝不抛 TypeError（零白屏！）
  const host = new FakeElement('div');
  const cleanup = await renderChineseStudyRoomView(host, { id: passage.id });
  const html = host.toHtml();
  assert.ok(html.length > 500, '状态 A 文言文精读页绝不可空白');
  assert.ok(html.includes('颜氏家训·勉学'), '应展示篇目标题');
  assert.ok(html.includes('自古明王圣帝'), '应展示纯净文言正文');
  assert.ok(html.includes('cn-cl-unrefined-banner'), '状态 A 应展示 AI/免 API 精读引导条');
  cleanup?.();
});

await t('文言文-2：免 API V2.0 JSON（含代码围栏+说明废话+中文引号+三体裁+有向图+points）→ 落库 → 状态 B 双视图渲染', async () => {
  const prompt = buildClassicalCapturePrompt('六国破灭，非兵不利，战不善，弊在赂秦。');
  assert.ok(prompt.includes('structureType') && prompt.includes('diagram') && prompt.includes('套话黑名单'));
  const noisyClJson = `以下是《六国论（节选）》V2.0 结构精读 JSON：
\`\`\`json
{
  “title”: “六国论（节选）”,
  “source”: “苏洵《嘉祐集》”,
  “genre”: “argument”,
  “summary”: “以“弊在赂秦”直断六国覆灭之因，拆解赂者力亏与不赂者失援双支因果。”,
  “flowChain”: [“断因：弊在赂秦”, “分证：赂者力亏”, “补证：不赂者以赂者丧”, “归结：勿从六国破亡故事”],
  “layers”: [
    {
      “title”: “开篇直断赂秦致亡”,
      “core”: “排除兵不利与战不善，直指赂秦为亡国根因”,
      “sentenceLogic”: “以“非……非……弊在……”两否定一肯定锁死论题，再用“或曰”自设反驳把不赂者纳入赂秦因果链。”,
      “hooks”: “下启二三段分别拆解赂者与不赂者两条支线”,
      “pitfalls”: null,
      “sentences”: [
        { “quote”: “六国破灭，非兵不利，战不善，弊在赂秦。”, “role”: “thesis” },
        { “quote”: “然则诸侯之地有限，暴秦之欲无厌。”, “role”: “hinge” }
      ]
    },
    {
      “title”: “秦欲无厌与割地自削”,
      “core”: “以“有限”对“无厌”论证奉之弥繁侵之愈急”,
      “sentenceLogic”: ““然则”硬拐收束前文，借“抱薪救火”具象化割地自毁机制。”,
      “hooks”: null,
      “pitfalls”: ““厌”为满足而非讨厌”,
      “sentences”: [
        { “quote”: “以地事秦，犹抱薪救火，薪不尽，火不灭。”, “role”: “evidence” }
      ]
    }
  ],
  “argumentGraph”: {
    “nodes”: [
      { “id”: “n1”, “label”: “弊在赂秦”, “type”: “thesis”, “layerIndex”: 0 },
      { “id”: “n2”, “label”: “有限对无厌”, “type”: “evidence”, “layerIndex”: 1 },
      { “id”: “n3”, “label”: “抱薪救火”, “type”: “consequence”, “layerIndex”: 1 }
    ],
    “edges”: [
      { “from”: “n1”, “to”: “n2”, “relation”: “因果” },
      { “from”: “n2”, “to”: “n3”, “relation”: “递进” }
    ]
  },
  “points”: [
    { “term”: “厌”, “category”: “shici”, “sentence”: “暴秦之欲无厌”, “meaning”: “满足”, “misconception”: “易误作讨厌” },
    { “term”: “弊”, “category”: “shici”, “sentence”: “弊在赂秦”, “meaning”: “毛病、弊端”, “misconception”: “易误作疲惫” }
  ]
}
\`\`\`
可直接粘贴导入。`;

  const parsed = parseClassicalDiagnosisJson(noisyClJson);
  assert.equal(parsed.ok, true, `文言文免 API JSON 解析应成功，实际错误: ${parsed.error}`);
  assert.equal(parsed.data.genre, 'argument');
  assert.equal(parsed.data.layers.length, 2);
  assert.equal(parsed.data.argumentGraph.edges.length, 2);
  assert.equal(parsed.data.points.length, 2);

  const rawText = '六国破灭，非兵不利，战不善，弊在赂秦。\n\n然则诸侯之地有限，暴秦之欲无厌。以地事秦，犹抱薪救火，薪不尽，火不灭。';
  const passage = await saveClassicalPassage(parsed.data, { rawText });

  // 渲染默认对照视图（link）+ 骨架视图（skeleton，含动态 SVG 语义有向图）
  const hostLink = new FakeElement('div');
  const cleanup1 = await renderChineseStudyRoomView(hostLink, { id: passage.id, mode: 'link' });
  const htmlLink = hostLink.toHtml();
  assert.ok(htmlLink.includes('六国论（节选）'));
  assert.ok(htmlLink.includes('开篇直断赂秦致亡'));
  assert.equal(htmlLink.includes('cn-cl-unrefined-banner'), false, '状态 B 不应再显示未精读引导条');
  cleanup1?.();

  const hostSkel = new FakeElement('div');
  const cleanup2 = await renderChineseStudyRoomView(hostSkel, { id: passage.id, mode: 'skeleton' });
  const htmlSkel = hostSkel.toHtml();
  assert.ok(htmlSkel.includes('cn-argument-graph-svg'), '状态 B 骨架模式应渲染真实 SVG 语义有向图');
  assert.ok(htmlSkel.includes('因果') && htmlSkel.includes('递进'), 'SVG 应标注真实语义关系标签');
  cleanup2?.();
});

await t('文言文-3：拍照传图 + Mock API 自动诊断 → 落库 → 精读室渲染', async () => {
  const captured = [];
  installMockGeminiFetch(JSON.stringify({
    title: '曹玮守秦州（节选）',
    source: '沈括《梦溪笔谈》',
    genre: 'narrative',
    summary: '曹玮以“静坐饮酒不发兵”示敌以安，瓦解吐蕃借道之谋。',
    flowChain: ['设关筑防', '敌众逼境', '稳坐饮宴示安', '敌疑自退'],
    layers: [
      { title: '曹玮立关设险', core: '交代秦州西立文盈关的地理要冲', sentenceLogic: '首句“曹玮之守秦州也”总起，交代立关背景。', hooks: '为敌军兵临关下埋设空间支点', pitfalls: null, sentences: [{ quote: '曹玮之守秦州也，州之西，立文盈关。', role: 'setup' }] },
    ],
    argumentGraph: {
      nodes: [{ id: 'n1', label: '立关设险', type: 'setup', layerIndex: 0 }, { id: 'n2', label: '敌疑自退', type: 'outcome', layerIndex: 0 }],
      edges: [{ from: 'n1', to: 'n2', relation: '因果' }],
    },
    points: [{ term: '守', category: 'shici', sentence: '曹玮之守秦州也', meaning: '镇守、担任知州', misconception: '非单纯防守' }],
  }), captured);

  const img = new FakeBlob('classical-photo', 'image/jpeg', 'caowei.jpg');
  const parts = [
    { text: buildClassicalCapturePrompt('') },
    { text: '【附图 1：原篇图】' },
    await buildInlineImagePart(img),
  ];
  const res = await callGemini({ contents: [{ role: 'user', parts }], responseMimeType: 'application/json' });
  assert.equal(res.ok, true);
  assert.equal(captured[0].body.contents[0].parts.filter((p) => p.inlineData).length, 1);

  const parsed = parseClassicalDiagnosisJson(res.raw);
  assert.equal(parsed.ok, true);
  const passage = await saveClassicalPassage(parsed.data, { rawText: '曹玮之守秦州也，州之西，立文盈关。', imageBlobs: [img] });
  const host = new FakeElement('div');
  const cleanup = await renderChineseStudyRoomView(host, { id: passage.id });
  const html = host.toHtml();
  assert.ok(html.includes('曹玮守秦州（节选）'));
  assert.ok(html.includes('曹玮立关设险'));
  cleanup?.();
});

/* ==================== 6. 现代文 × 3 条全链路 ==================== */
console.log('\n[4/5] 现代文 3 入口全链路（真实 P76–78《左镰》选取 / 免 API V2.0 / 拍照 + API）→ 现代文精读室渲染');

await t('现代文-1：真实书库 P76–78《左镰（节选）》文档选取（严禁串入鲁迅/墨子 7/8/9 题及 ###/6\\~9）→ 精读室渲染', async () => {
  const entries = listEntriesInRange(cnBook, 76, 78);
  const zuolian = entries.find((e) => e.kind === 'passage' && /左镰/.test(e.title));
  assert.ok(zuolian, 'P76–78 必须列出真实篇目《左镰（节选）》');
  assert.equal(zuolian.page, 76);
  assert.equal(zuolian.pageEnd, 78);

  const pay = extractChineseEntryPayload(cnBook, zuolian);
  assert.equal(pay.ok, true);
  assert.ok(pay.text.includes('左镰') || pay.text.includes('田二'), '应完整载入《左镰（节选）》正文');
  assert.equal(/鲁迅|墨子|非攻/.test(pay.text), false, '严禁把 P76 上半截鲁迅/墨子第 7/8/9 题串入《左镰》');
  assert.equal(/###\s*题组|###\s*第|6\\~9/.test(pay.text), false, '严禁正文中裸露 ### 或 6\\~9 原始 Markdown 标记');

  // 同时验证「提取该页码范围全文并载入」(76-78) 也不串入鲁迅/墨子 7/8/9 题
  const rangePay = extractChineseRangeCleanText(cnBook, 76, 78);
  assert.equal(rangePay.ok, true);
  assert.equal(/鲁迅|墨子|非攻/.test(rangePay.text), false, '提取 76-78 页范围全文也绝不可混入上篇鲁迅习题');

  // 选 P76 上半截的第 7 题时，必须绑定到上一篇《非攻》而不是《左镰》
  const q7OnP76 = entries.find((e) => e.kind === 'question' && e.page === 76 && e.qNum === '7');
  if (q7OnP76) {
    assert.equal(/左镰/.test(q7OnP76.passageTitle || ''), false, 'P76 第 7 题归属上一篇，绝不可误标为《左镰》');
  }

  const essay = createModernEssay({
    title: pay.title,
    source: pay.source,
    rawText: pay.text,
  });
  upsertModernEssay(essay);

  const host = new FakeElement('div');
  const cleanup = await renderChineseStudyRoomView(host, { layer: 'modern', essayId: essay.id });
  const html = host.toHtml();
  assert.ok(html.length > 500, '现代文精读室渲染结果不应为空');
  assert.ok(html.includes('左镰（节选）'));
  assert.equal(/鲁迅|非攻/.test(html), false, '渲染到精读室的正文也绝不可含上一篇习题内容');
  cleanup?.();
});

await t('现代文-2：免 API V2.0 JSON（母题+情感色谱+R1~R9+孙绍振三步+好反常三判据）→ 落库 → 精读室渲染', async () => {
  const prompt = buildModernPreScreenPrompt('田二左手使镰，铁刃在麦浪里划出一道冷亮。');
  assert.ok(prompt.includes('plainRewrite') && prompt.includes('threeCriteriaCheck'));
  const noisyModJson = `以下是现代文细读分析 JSON：
\`\`\`json
{
  "theme": { "id": "T2", "name": "乡土变迁与手艺坚守", "reason": "通过左镰铁器书写乡村劳作技艺的韧性" },
  "emotionSpectrum": { "axis": "敬畏与苍凉并置", "shade": "克制的尊严感", "taboo": "严禁泛答热爱劳动" },
  "annotations": [
    {
      "quote": "铁刃在麦浪里划出一道冷亮",
      "anomalyCode": "R1",
      "anomalyName": "搭配反常",
      "plainRewrite": "铁镰在麦地里反光",
      "lossContrast": "换成“反光”丢失了“冷”的触觉温度与“划”的锋利速度感，把劳动动作写平了。",
      "naming": "通感化动静反差",
      "threeCriteriaCheck": {
        "nearMetaphor": "镰刀铁质本就冰凉反光，就近取譬",
        "lossIfRemoved": "拿掉“冷亮”则人物隐忍克制的硬气消失",
        "threeLayers": "字面写刃光，中层写手艺精准，深层写左撇子铁匠的倔强骨气"
      },
      "isHighValue": true
    }
  ]
}
\`\`\``;

  const parsed = parseModernScreenJson(noisyModJson);
  assert.equal(parsed.ok, true, `现代文免 API JSON 解析应成功: ${parsed.error}`);
  assert.equal(parsed.data.annotations.length, 1);
  assert.equal(parsed.data.annotations[0].anomalyCode, 'R1');
  assert.equal(parsed.data.annotations[0].isHighValue, true);

  const essay = createModernEssay({
    title: '左镰·细读版',
    source: '测试',
    rawText: '田二左手使镰，铁刃在麦浪里划出一道冷亮。麦茬齐整地倒下去。',
    annotations: parsed.data.annotations,
    theme: parsed.data.theme,
    emotionSpectrum: parsed.data.emotionSpectrum,
  });
  upsertModernEssay(essay);

  const host = new FakeElement('div');
  const cleanup = await renderChineseStudyRoomView(host, { layer: 'modern', essayId: essay.id });
  const html = host.toHtml();
  assert.ok(html.includes('cn-mod-theme-banner'), '应渲染母题与情感色谱预警条');
  assert.ok(html.includes('严禁泛答热爱劳动'), '应渲染禁忌提示');
  assert.ok(html.includes('cn-mod-3step'), '应渲染孙绍振三步还原法');
  assert.ok(html.includes('cn-mod-criteria'), '应渲染好反常三判据');
  // 细读卡顶栏只保留纯中文反常标签 + AI/自划 来源小标，「★ 高价值妙句 / 命题偏好」徽章已按要求彻底移除
  assert.equal(html.includes('cn-mod-high-value'), false, '细读卡顶栏不得再渲染 ★ 高价值妙句 徽章');
  assert.ok(html.includes('cn-mod-src-tag'), '细读卡应保留 AI / 自划 来源小标');
  cleanup?.();
});

await t('现代文-3：拍照传图 + Mock API 自动诊断 → 落库 → 现代文精读室渲染', async () => {
  const captured = [];
  installMockGeminiFetch(JSON.stringify({
    theme: { id: 'T1', name: '人与自然（敬畏/共生）', reason: '荒野草木映照人的渺小' },
    emotionSpectrum: { axis: '敬畏疏离', shade: '清醒的谦卑', taboo: '严禁答热爱自然' },
    annotations: [
      {
        quote: '北风把沙棘枝拧成铁丝，却逼出一串橘红浆果',
        anomalyCode: "R7",
        anomalyName: "逻辑反常",
        plainRewrite: "风很大，沙棘长出了果子",
        lossContrast: "换成平话后，“拧成铁丝”的暴力压迫与“逼出浆果”的生命反击张力完全消失。",
        naming: "逆向因果张力",
        threeCriteriaCheck: { nearMetaphor: "沙棘本就枝硬果红", lossIfRemoved: "失去荒野苦寒中的生命倔强", threeLayers: "物象-动作-精神三层递进" },
        isHighValue: true,
      },
    ],
  }), captured);

  const img = new FakeBlob('modern-essay-photo', 'image/png', 'essay.png');
  const parts = [
    { text: buildModernPreScreenPrompt('') },
    { text: '【附图 1：原篇图】' },
    await buildInlineImagePart(img),
  ];
  const res = await callGemini({ contents: [{ role: 'user', parts }], responseMimeType: 'application/json' });
  assert.equal(res.ok, true);
  assert.equal(captured[0].body.contents[0].parts.filter((p) => p.inlineData).length, 1);

  const parsed = parseModernScreenJson(res.raw);
  assert.equal(parsed.ok, true);
  const essay = createModernEssay({
    title: '沙棘与北风',
    source: '拍照录题',
    rawText: parsed.data.annotations.map((a) => a.quote).join('\n\n'),
    annotations: parsed.data.annotations,
    theme: parsed.data.theme,
    emotionSpectrum: parsed.data.emotionSpectrum,
  });
  upsertModernEssay(essay);

  const host = new FakeElement('div');
  const cleanup = await renderChineseStudyRoomView(host, { layer: 'modern', essayId: essay.id });
  const html = host.toHtml();
  assert.ok(html.includes('沙棘与北风'));
  assert.ok(html.includes('严禁答热爱自然'));
  assert.ok(html.includes('逆向因果张力'));
  cleanup?.();
});

/* ==================== 7. 残缺 JSON 中文诊断提示 + 红线守卫 ==================== */
console.log('\n[5/5] 残缺 JSON 明确中文报错与红线守卫');

await t('残缺/截断 JSON 返回清晰具体中文诊断（绝不模糊报“加载失败”）', async () => {
  const truncated = '{"category":"B","title":"未复制完的题","leadModel":"碰撞"';
  const pRes = parseScienceDiagnosisJson(truncated, 'physics');
  assert.equal(pRes.ok, false);
  assert.ok(/截断|缺少.*闭合/.test(pRes.error), `物理截断错误应明确指出缺闭合符号，实际: ${pRes.error}`);

  const mRes = parseScienceDiagnosisJson('这里根本没有 JSON 只有一段纯文字', 'math');
  assert.equal(mRes.ok, false);
  assert.ok(/未检测到合法的.*JSON/.test(mRes.error), `纯文本错误应清晰提示，实际: ${mRes.error}`);

  const clRes = parseClassicalDiagnosisJson('{ "title": "残缺"');
  assert.equal(clRes.ok, false);
  assert.ok(/截断|闭合/.test(clRes.error));

  const modRes = parseModernScreenJson('{"annotations": [{"quote": "半截');
  assert.equal(modRes.ok, false);
  assert.ok(/截断|闭合|解析失败/.test(modRes.error));

  // 同时校验 parseTolerantJson 不会破坏字符串内的合法中文引号
  const okWithInnerCnQuotes = parseTolerantJson('{"summary": "以“弊在赂秦”立论", "points": []}');
  assert.equal(okWithInnerCnQuotes.ok, true);
  assert.equal(okWithInnerCnQuotes.data.summary, '以“弊在赂秦”立论');
});

await t('红线核验：full_md_books.json SHA256 与 614 张原图、merge.js 完好无损', async () => {
  const sha = crypto.createHash('sha256').update(fullBooksRaw).digest('hex').toUpperCase();
  assert.equal(sha, 'CAC2A631CFCFB1B41DB6B9292CEAF54493740FE150C7F80ED4579F2FB957D00F', '严禁修改 full_md_books.json');
  const imgFiles = fs.readdirSync(path.resolve('assets/bank/images')).filter((f) => f.endsWith('.webp'));
  assert.equal(imgFiles.length, 614, '严禁增删 614 张书本原图');
  assert.ok(fs.existsSync(path.resolve('src/core/merge.js')), 'merge.js 必须完整保留');
});

console.log(`\n通过 ${pass} 项 4 科 × 3 入口端到端全链路验收断言`);
