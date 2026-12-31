/**
 * V1.6 全站唯一「智能录入台」居中悬浮弹窗
 *
 * 1. 顶部单行学科切换：物理 | 数学 | 文言文 | 现代文（英语灰标筹备中）
 * 2. 双来源切换（全学科统一支持）：
 *    - 拍照 / 传图 / 贴文字（理数支持原题 + 原始手写作答过程一并拍入）
 *    - 从已有文档选取（物理 / 数学 / 文言文 / 现代文统一走「选书 → 起止页码 → 选具体哪一题」三步）
 * 3. 三选一处理引擎：AI 自动诊断 | 免 API 助手（一键复制提示词 + 粘贴解析回填） | 跳过 AI，手动直录
 * 4. 物理 / 数学诊断区：
 *    - 并排三张等宽错因卡：A · 概念公式 / B · 模型思路 / C · 动作失误
 *    - 选 B 时明面展示 ★1~★5 紧凑胶囊 + 实时复习车道预览 + 识别薄弱点/单点动作 + 默认折叠详细归档项
 * 5. 语文录入：文言文（白区过滤核心考点 + 论证母模 + 结构层）/ 现代文（反常识与妙句 + 平话还原 + 精读注解）
 */
import { h, clear } from '../core/dom.js';
import { bus } from '../core/bus.js';
import { settings } from '../core/settings.js';
import { CALC_FAULT_TYPES } from '../core/schema.js';
import {
  PATHOLOGIES,
  MATH_CALC_FAULTS,
  getSubjectDictionary,
  getPathologiesForSubject,
} from '../core/taxonomy-dictionary.js';
import {
  saveQuickConceptCard,
  saveQuickActionMistake,
  saveQuickMistakeCard,
  buildAiPreDiagPrompt,
  parseScienceDiagnosisJson,
} from '../core/quick-capture.js';
import { STAR_REVIEW_LANES, getStarReviewLane } from '../core/dual-track-review.js';
import { collectReserveStemImages } from '../core/image-resolver.js';
import { loadUnifiedLedger } from '../core/weakness-stats.js';
import { compressImage } from '../core/image-utils.js';
import { callGemini, buildInlineImagePart } from '../core/gemini.js';
import { getAllMdBooks, queryMdBookSlice, seedDemoClassicalBook } from '../core/md-books.js';
import {
  getBooksForSubjectTab,
  resolvePageRangeFromExpr,
  resolveDefaultPageRange,
  listEntriesInRange,
  getBookPageBounds,
  extractChineseEntryPayload,
  extractChineseRangeCleanText,
  extractCleanChineseTitle,
  validateChineseBodyText,
} from '../core/doc-picker.js';
import { saveClassicalPassage, saveClassicalPointsOnly, saveClassicalMaterialsBatch } from '../core/classical.js';
import {
  CLASSICAL_STRUCTURE_MODELS,
  getClassicalStructureMeta,
  inferClassicalStructureModel,
  parseClassicalStudyDocument,
  buildLayeredClassicalBlocks,
  segmentClassicalPhysicalParagraphs,
  filterClassicalWhiteZoneCorePoints,
  buildClassicalStructurePrompt,
  parseClassicalStructureResponse,
  buildClassicalPointsPrompt,
  parseClassicalPointsResponse,
  renderClassicalKnowledgeGraphHtml,
  splitClassicalMaterials,
  deriveLayerStructureAnalysis,
  createModernEssay,
  upsertModernEssay,
  normalizeModernAnnotation,
  getModernAnomalyLabel,
  buildModernPreScreenPrompt,
  parseModernScreenJson,
} from '../core/chinese-study.js';
import {
  CLASSICAL_PARSE_SHORT,
  CLASSICAL_PARSE_NONE_HINT,
  CLASSICAL_PARSE_BOTH_LOADING,
  resolveClassicalParseMode,
  getClassicalParseButtonLabel,
  noApiModeToSelection,
  selectionToNoApiMode,
  runClassicalParseTasks,
  summarizeClassicalParseOutcome,
  buildMergedClassicalPrompt,
  detectClassicalPasteFormat,
} from '../core/classical-capture-modes.js';
import { GENRE_LABELS, formatClassicalDisplayTitle } from '../core/classical-structure-v3.js';
import { icon } from './icons.js';
import { toast } from './toast.js';

let activeClose = null;

export const CAPTURE_SUBJECT_TABS = Object.freeze([
  { key: 'physics', label: '物理' },
  { key: 'math', label: '数学' },
  { key: 'classical', label: '文言文' },
  { key: 'modern', label: '现代文' },
  { key: 'english', label: '英语', disabled: true, badge: '筹备中' },
]);

export const DIAGNOSIS_CARDS_META = Object.freeze([
  {
    key: 'A',
    title: 'A · 概念公式',
    routeDesc: '认知自测本 + 当天快刷 + 4 轮记忆复习',
  },
  {
    key: 'B',
    title: 'B · 模型思路',
    routeDesc: '模型错题库 + 裸题快辨 3 轮 + 动作特训',
  },
  {
    key: 'C',
    title: 'C · 动作失误',
    routeDesc: '复盘统计 → 失误统计（仅计次不占水位）',
  },
]);

export function resolveInitialCaptureConfig({ initialMode = '', initialTab = '', initialSubject = 'physics' } = {}) {
  let mode = ['science', 'classical', 'modern'].includes(initialMode) ? initialMode : '';
  let subject = initialSubject === 'math' ? 'math' : 'physics';
  if (!mode) {
    if (initialSubject === 'classical' || initialSubject === 'chinese') mode = 'classical';
    else if (initialSubject === 'modern') mode = 'modern';
    else mode = 'science';
  }
  const subTab = ['A', 'C', 'B'].includes(initialTab) ? initialTab : 'B';
  return { mode, subTab, subject };
}

export function buildNoApiPromptForTab(activeSubjectTab, rawText = '', options = {}) {
  if (activeSubjectTab === 'physics' || activeSubjectTab === 'math') {
    return buildAiPreDiagPrompt(activeSubjectTab, rawText);
  }
  if (activeSubjectTab === 'classical') {
    if (options?.mode === 'points') {
      return buildClassicalPointsPrompt(rawText, options);
    }
    return buildClassicalStructurePrompt(rawText, {
      structureType: options?.structureType || '',
      physicalParagraphs: options?.physicalParagraphs || null,
    });
  }
  return buildModernPreScreenPrompt(rawText);
}

export function openQuickCaptureModal({
  initialMode = '',
  initialTab = 'B',
  initialSubject = 'physics',
  initialSourceMode = 'upload',
  initialEngineMode = 'none',
  lockSubject = false,
  prefill = null,
} = {}) {
  if (activeClose) {
    activeClose();
    activeClose = null;
  }

  const root = document.getElementById('overlay-root') || document.body;
  const init = resolveInitialCaptureConfig({ initialMode, initialTab, initialSubject });

  let activeSubjectTab = init.mode === 'classical' ? 'classical' : init.mode === 'modern' ? 'modern' : init.subject;
  let sourceMode = initialSourceMode === 'bank' ? 'bank' : 'upload'; // 'upload' | 'bank'
  let engineMode = ['noapi', 'manual'].includes(initialEngineMode) ? initialEngineMode : 'none'; // 'none' | 'noapi' | 'manual'
  let diagCategory = init.subTab; // 'A' | 'B' | 'C'

  // 共享上传图片（最多 2 张：原题 + 原始手写作答过程）
  let uploadedImages = []; // Array<{ blob, name, url, role }>
  let selectedBankThumb = '';
  let selectedBankSource = '';
  let activeDropBox = null;

  const scrim = h('div', { className: 'scrim' });
  const wrap = h('div', { className: 'modal-wrap qc-modal-wrap' });
  const subjectBar = h('div', { className: 'qc-subject-strip', role: 'tablist', 'aria-label': '录入学科切换', 'data-testid': 'qc-subject-strip' });
  const bodyHost = h('div', { className: 'qc-body', 'data-testid': 'qc-body' });

  function revokeAllImages() {
    for (const im of uploadedImages) {
      if (im.url) URL.revokeObjectURL(im.url);
    }
    uploadedImages = [];
  }

  function isImageFileCandidate(f) {
    if (!f) return false;
    const mime = String(f.type || '').toLowerCase();
    if (mime.startsWith('image/')) return true;
    // 部分手机相机/相册回传的 File.type 为空字符串，按常见图片后缀放行
    if (!mime && /\.(?:jpe?g|png|webp|gif|bmp|heic|heif)$/i.test(String(f.name || ''))) return true;
    return false;
  }

  async function addUploadedFiles(files) {
    for (const f of Array.from(files || [])) {
      if (!isImageFileCandidate(f)) continue;
      if (uploadedImages.length >= 2) {
        toast('最多可拍入 2 张图片（原题 + 原始手写作答过程）', 'info');
        break;
      }
      let blob = f;
      try {
        const comp = await compressImage(f);
        blob = comp.blob;
      } catch { /* fallback raw */ }
      const url = URL.createObjectURL(blob);
      const role = uploadedImages.length === 0 ? '原题图' : '手写作答图';
      uploadedImages.push({ blob, name: f.name || `${role}.jpg`, url, role });
    }
  }

  function renderSubjectBar() {
    clear(subjectBar);
    // 从精读页「录入篇目」进入时锁定当前语文学科，避免出现第二个录入学科入口
    const visibleTabs = lockSubject
      ? CAPTURE_SUBJECT_TABS.filter((t) => t.key === activeSubjectTab)
      : CAPTURE_SUBJECT_TABS;
    for (const tab of visibleTabs) {
      const on = activeSubjectTab === tab.key;
      if (tab.disabled) {
        subjectBar.appendChild(
          h(
            'span',
            { className: 'qc-subj-tab is-disabled', 'aria-disabled': 'true' },
            tab.label,
            h('span', { className: 'qc-subj-plan' }, tab.badge || '筹备中')
          )
        );
        continue;
      }
      subjectBar.appendChild(
        h(
          'button',
          {
            type: 'button',
            role: 'tab',
            className: `qc-subj-tab${on ? ' is-on' : ''}`,
            'aria-selected': String(on),
            'data-testid': `qc-subj-tab-${tab.key}`,
            onClick: () => {
              if (activeSubjectTab === tab.key) return;
              activeSubjectTab = tab.key;
              sourceMode = 'upload';
              engineMode = 'none';
              selectedBankThumb = '';
              selectedBankSource = '';
              renderSubjectBar();
              renderBody();
            },
          },
          tab.label
        )
      );
    }
    if (lockSubject) {
      subjectBar.appendChild(h('span', { className: 'qc-lock-note', 'data-testid': 'qc-subject-lock' }, '学科已锁定'));
    }
  }

  /* ==================== 共用组件：双来源切换栏 ==================== */
  function createSourceTabs(onSwitch) {
    return h(
      'div',
      { className: 'qc-source-tabs', role: 'tablist', 'data-testid': 'qc-source-tabs' },
      h(
        'button',
        {
          type: 'button',
          role: 'tab',
          className: `qc-source-tab${sourceMode === 'upload' ? ' is-on' : ''}`,
          'aria-selected': String(sourceMode === 'upload'),
          'data-testid': 'qc-src-upload',
          onClick: () => {
            sourceMode = 'upload';
            onSwitch();
          },
        },
        h('span', { html: icon('image'), style: { display: 'inline-flex', width: '15px', height: '15px' } }),
        '拍照 / 传图 / 贴文字'
      ),
      h(
        'button',
        {
          type: 'button',
          role: 'tab',
          className: `qc-source-tab${sourceMode === 'bank' ? ' is-on' : ''}`,
          'aria-selected': String(sourceMode === 'bank'),
          'data-testid': 'qc-src-bank',
          onClick: () => {
            sourceMode = 'bank';
            onSwitch();
          },
        },
        h('span', { html: icon('book'), style: { display: 'inline-flex', width: '15px', height: '15px' } }),
        '从已有文档选取'
      )
    );
  }

  /* ==================== 共用组件：统一大上传区（拍照/传图/粘贴） ==================== */
  function createUploadDropBox({ placeholder, onImagesChanged, textareaEl }) {
    const fileInput = h('input', {
      type: 'file',
      accept: 'image/*',
      multiple: true,
      style: { display: 'none' },
      'data-testid': 'qc-file-input',
      onChange: async () => {
        await addUploadedFiles(fileInput.files);
        fileInput.value = '';
        renderThumbs();
        onImagesChanged?.();
      },
    });

    // 手机端直调后置摄像头拍照控件（兼容 iOS Safari / Android Chrome）
    const cameraInput = h('input', {
      type: 'file',
      accept: 'image/*',
      capture: 'environment',
      style: { display: 'none' },
      'data-testid': 'qc-camera-input',
      onChange: async () => {
        await addUploadedFiles(cameraInput.files);
        cameraInput.value = '';
        renderThumbs();
        onImagesChanged?.();
      },
    });

    const thumbsHost = h('div', { className: 'qc-thumbs-row' });

    function renderThumbs() {
      clear(thumbsHost);
      if (!uploadedImages.length && !selectedBankThumb) return;
      for (let i = 0; i < uploadedImages.length; i++) {
        const im = uploadedImages[i];
        thumbsHost.appendChild(
          h(
            'div',
            { className: 'qc-img-ready' },
            h('img', { src: im.url, alt: im.name }),
            h(
              'div',
              { className: 'qc-img-meta' },
              h('div', { className: 'qc-img-name' }, h('strong', null, im.role), h('span', null, im.name)),
              h(
                'button',
                {
                  type: 'button',
                  className: 'btn btn-ghost btn-sm',
                  onClick: () => {
                    URL.revokeObjectURL(im.url);
                    uploadedImages.splice(i, 1);
                    renderThumbs();
                    onImagesChanged?.();
                  },
                },
                '移除'
              )
            )
          )
        );
      }
      if (selectedBankThumb) {
        thumbsHost.appendChild(
          h(
            'div',
            { className: 'qc-img-ready' },
            h('img', { src: selectedBankThumb, alt: '题库原题图' }),
            h(
              'div',
              { className: 'qc-img-meta' },
              h('div', { className: 'qc-img-name' }, h('strong', null, '题库原图'), h('span', null, selectedBankSource || '已关联')),
              h(
                'button',
                {
                  type: 'button',
                  className: 'btn btn-ghost btn-sm',
                  onClick: () => {
                    selectedBankThumb = '';
                    renderThumbs();
                  },
                },
                '清除'
              )
            )
          )
        );
      }
    }
    renderThumbs();

    const cameraBtn = h(
      'button',
      {
        type: 'button',
        className: 'qc-camera-btn',
        'data-testid': 'qc-camera-btn',
        onClick: () => cameraInput.click(),
      },
      h('span', { html: icon('camera'), style: { display: 'inline-flex', width: '17px', height: '17px' } }),
      h('span', null, '拍照直传')
    );

    const dropBtn = h(
      'button',
      {
        type: 'button',
        className: 'qc-drop-btn',
        'data-testid': 'qc-upload-drop',
        onClick: () => fileInput.click(),
      },
      h('span', { html: icon('image'), style: { display: 'inline-flex', width: '18px', height: '18px' } }),
      h(
        'span',
        { className: 'qc-drop-text' },
        activeSubjectTab === 'physics' || activeSubjectTab === 'math'
          ? '相册传图 / Ctrl+V 粘贴（支持原题 + 手写作答一并上传）'
          : '相册传图 / Ctrl+V 粘贴（支持原篇照片或截图）'
      )
    );

    const uploadRow = h('div', { className: 'qc-upload-actions' }, cameraBtn, dropBtn);
    const box = h('div', { className: 'qc-upload-zone stack' }, cameraInput, fileInput, uploadRow, thumbsHost, textareaEl);
    box._refreshThumbs = renderThumbs;
    activeDropBox = box;
    return box;
  }

  /* ==================== 四科统一「选书 → 起止页码 → 选具体哪一题」文档选取器 ==================== */
  function createDocPicker({ subjectTab, onPickQuestion, onPickDoc, onPickFullText }) {
    const picker = h('div', { className: 'qc-doc-picker stack', 'data-testid': 'qc-doc-picker' });
    const isChinese = subjectTab === 'classical' || subjectTab === 'modern';
    const isScience = subjectTab === 'physics' || subjectTab === 'math';

    const bookSel = h('select', { className: 'select', 'data-testid': 'qc-doc-book-select' });
    // 单框页码：`12` 或 `3-5`（兼容 `-` / `—` / `~` / `～` / `至`），与题号下拉并排同行
    const pageInput = h('input', {
      type: 'text',
      inputmode: 'numeric',
      className: 'input qc-page-input',
      'data-testid': 'qc-doc-page-input',
      placeholder: '如 12 或 3-5',
      'aria-label': '页码',
    });
    const rangeHint = h('div', { className: 'qc-doc-range-hint', 'data-testid': 'qc-doc-range-hint' }, '正在载入…');
    const fullTextBtn = isChinese
      ? h(
        'button',
        { type: 'button', className: 'btn btn-outline btn-sm qc-doc-fulltext-btn', 'data-testid': 'qc-doc-fulltext-btn', onClick: () => loadFullRange() },
        '提取该页码范围全文并载入'
      )
      : null;
    const listHost = h('div', { className: 'qc-doc-qno-host', 'data-testid': 'qc-doc-list' });

    let books = [];
    let currentEntries = [];
    let qSelect = null;

    function currentBook() {
      return books.find((b) => b.id === bookSel.value) || books[0] || null;
    }

    /**
     * 选中书目且页码框为空时，自动填入「首段有效页码范围」。
     * 这样四科（物理 / 数学 / 文言文 / 现代文）只要选定书目就能立刻看到具体题目 / 选段，无需先手填页码。
     * @returns {{start:number,end:number,count:number}|null} 实际采用的默认区间（未启用默认时为 null）
     */
    function applyDefaultRange({ force = false } = {}) {
      const book = currentBook();
      if (!book) return null;
      const hasInput = String(pageInput.value).trim() !== '';
      if (!force && hasInput) return null;
      const def = resolveDefaultPageRange(book);
      pageInput.value = def.start === def.end ? String(def.start) : `${def.start}-${def.end}`;
      return def;
    }

    function refreshRangeHint() {
      const book = currentBook();
      const { min, max } = getBookPageBounds(book);
      rangeHint.textContent = book ? `全书第 ${min}–${max} 页 · 可填单页（如 12）或区间（如 3-5）` : '暂无文档';
    }

    function renderBookSel() {
      clear(bookSel);
      for (const b of books) {
        const { min, max } = getBookPageBounds(b);
        bookSel.appendChild(h('option', { value: b.id }, `${b.bookName}（第 ${min}–${max} 页）`));
      }
      refreshRangeHint();
    }

    /** 正文校验：所选页码只有习题 / 答案时阻止载入 */
    function guardChineseBody(res) {
      if (!isChinese || !res) return true;
      const check = res.bodyCheck || validateChineseBodyText(res.text || '');
      if (res.bodyValid === false || !check.ok) {
        toast('所选页码未检测到正文，请调整页码（疑似习题或答案页）', 'err');
        return false;
      }
      return true;
    }

    function renderList() {
      clear(listHost);
      qSelect = null;
      const book = currentBook();
      if (!book) {
        listHost.appendChild(h('div', { className: 'qc-hint' }, '暂无可用文档'));
        return;
      }
      // 页码框为空 → 自动套用首段有效区间，保证选书后立刻有题可点
      const def = applyDefaultRange();
      const range = resolvePageRangeFromExpr(book, pageInput.value);
      if (!range.ok) {
        listHost.appendChild(h('div', { className: 'qc-hint' }, '请输入页码（如 12 或 3-5）'));
        return;
      }
      if (def) {
        rangeHint.textContent = `全书第 ${range.min}–${range.max} 页 · 默认第 ${def.start}–${def.end} 页（修改页码自动刷新）`;
      } else {
        rangeHint.textContent = `全书第 ${range.min}–${range.max} 页 · 当前第 ${range.start}${range.start === range.end ? '' : `–${range.end}`} 页`;
      }
      if (range.clamped) {
        toast(`页码已收拢到有效范围：第 ${range.start}–${range.end} 页`, 'info');
      }
      currentEntries = listEntriesInRange(book, range.start, range.end);
      if (!currentEntries.length) {
        listHost.appendChild(
          h(
            'select',
            { className: 'select qc-doc-qno-select', 'data-testid': 'qc-doc-qno-select', disabled: true },
            h('option', { value: '' }, `第 ${range.start}–${range.end} 页无匹配项`)
          )
        );
        return;
      }

      qSelect = h('select', { className: 'select qc-doc-qno-select', 'data-testid': 'qc-doc-qno-select' });
      qSelect.appendChild(h('option', { value: '' }, `请选择（共 ${currentEntries.length} 条）`));
      currentEntries.forEach((entry, idx) => {
        qSelect.appendChild(h('option', { value: String(idx) }, describeEntry(entry)));
      });
      qSelect.addEventListener('change', () => {
        const idx = Number(qSelect.value);
        if (!Number.isFinite(idx) || !currentEntries[idx]) return;
        const entry = currentEntries[idx];
        qSelect.value = '';
        if (entry.kind === 'passage') pickPassage(entry);
        else pickQuestion(entry);
      });

      listHost.appendChild(qSelect);
    }

    /** 下拉项文案：`P90 · 第144题 · 题干预览` / `选段 · P76–78 · 左镰（节选）` */
    function describeEntry(entry) {
      if (entry.kind === 'passage') {
        const span = entry.pageEnd && entry.pageEnd > entry.page ? `P${entry.page}–${entry.pageEnd}` : `P${entry.page}`;
        return `选段 · ${span} · ${entry.title}`;
      }
      const preview = String(entry.stemPreview || '').slice(0, 14);
      return `P${entry.page} · 第${entry.qNum}题${preview ? ` · ${preview}` : ''}`;
    }

    function pickQuestion(entry) {
      if (isScience) {
        onPickQuestion?.(entry);
        return;
      }
      const book = currentBook();
      const res = extractChineseEntryPayload(book, entry);
      if (!res.ok) {
        toast(res.error || '未能提取该题', 'err');
        return;
      }
      if (!guardChineseBody(res)) return;
      onPickDoc?.({
        title: res.title || `第 ${entry.qNum} 题`,
        source: res.source || entry.source,
        rawText: res.text || '',
        presetExtraction: res.presetExtraction || null,
      });
      toast(`已载入《${res.bookName}》${res.title}（已剥离邻篇习题与 Markdown 噪音）`, 'ok');
    }

    function pickPassage(entry) {
      const book = currentBook();
      const res = extractChineseEntryPayload(book, entry);
      if (!res.ok) {
        toast(res.error || '未能提取该篇正文', 'err');
        return;
      }
      if (!guardChineseBody(res)) return;
      onPickDoc?.({
        title: res.title || entry.title,
        source: res.source || entry.source,
        rawText: res.text || '',
        presetExtraction: res.presetExtraction || null,
      });
      const span = entry.pageEnd && entry.pageEnd > entry.page ? `第 ${entry.page}–${entry.pageEnd} 页` : `第 ${entry.page} 页`;
      toast(`已载入《${res.title || entry.title}》纯净正文（${span}）`, 'ok');
    }

    function loadFullRange() {
      const book = currentBook();
      if (!book) return;
      applyDefaultRange();
      const range = resolvePageRangeFromExpr(book, pageInput.value);
      if (!range.ok) {
        toast('请输入页码，如 12 或 3-5', 'err');
        return;
      }
      const res = isChinese
        ? extractChineseRangeCleanText(book, range.start, range.end)
        : queryMdBookSlice(book, { pageExpr: `${range.start}-${range.end}` });
      if (!res.ok) {
        toast(res.error || '未能提取该范围全文', 'err');
        return;
      }
      if (!guardChineseBody(res)) return;
      onPickFullText?.({
        title: res.title || `${res.bookName} 第${range.start}–${range.end}页`,
        source: res.source || `${res.bookName} 第${(res.printedPages || []).join('-')}页`,
        rawText: res.text || '',
        presetExtraction: res.presetExtraction || null,
      });
      toast(`已提取《${res.bookName}》第 ${range.start}–${range.end} 页纯净正文并载入`, 'ok');
    }

    // 输入 250ms 防抖 + 回车/失焦立即自动刷新题号下拉（已移除冗余「查找」按钮）
    let debounceTimer = null;
    const scheduleRefresh = () => {
      clearTimeout(debounceTimer);
      debounceTimer = setTimeout(renderList, 250);
    };
    const refreshImmediately = () => {
      clearTimeout(debounceTimer);
      renderList();
    };
    pageInput.addEventListener('input', scheduleRefresh);
    pageInput.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') {
        e.preventDefault();
        refreshImmediately();
      }
    });
    pageInput.addEventListener('blur', refreshImmediately);
    bookSel.addEventListener('change', () => {
      // 换书后清空上一本的页码残留，再按新书重新套用首段有效区间
      pageInput.value = '';
      refreshRangeHint();
      renderList();
    });

    picker.appendChild(
      h('label', { className: 'field qc-doc-book-field' }, h('span', { className: 'field-label' }, isScience ? '选择书籍' : '选择已有文档'), bookSel)
    );
    picker.appendChild(
      h(
        'div',
        { className: 'qc-doc-inline-row qc-doc-range-row', 'data-testid': 'qc-doc-inline-row' },
        h('label', { className: 'field qc-doc-page-field' }, h('span', { className: 'field-label' }, '页码'), pageInput),
        h('label', { className: 'field qc-doc-qno-field' }, h('span', { className: 'field-label' }, '题号'), listHost)
      )
    );
    picker.appendChild(rangeHint);
    if (fullTextBtn) {
      picker.appendChild(h('div', { className: 'qc-doc-actions' }, fullTextBtn));
    }

    // 异步载入书目（严格按当前学科过滤，缺省自动选中第一本）
    (async () => {
      let all = await getAllMdBooks();
      if (!all.length) {
        await seedDemoClassicalBook();
        all = await getAllMdBooks();
      }
      books = getBooksForSubjectTab(all, subjectTab);
      clear(listHost);
      if (!books.length) {
        rangeHint.textContent = '暂无文档';
        listHost.appendChild(
          h('div', { className: 'qc-hint' }, '当前学科暂无可用文档，请直接切换「拍照 / 传图 / 贴文字」粘贴原文。')
        );
        return;
      }
      renderBookSel();
      renderList();
    })();

    return picker;
  }

  /* ==================== 共用组件：三选一处理引擎（AI 自动诊断 | 免 API 助手 | 跳过 AI 手动直录） ==================== */
  function createEngineBar({ onRunAi, getRawText, getPromptOptions, onApplyNoApiJson, onManualFocus }) {
    const engineWrap = h('div', { className: 'qc-engine-wrap stack', 'data-testid': 'qc-engine-bar' });
    const noApiPanel = h('div', { className: `qc-noapi-panel stack${engineMode === 'noapi' ? '' : ' hidden'}`, 'data-testid': 'qc-noapi-panel' });
    const pasteBox = h('textarea', {
      className: 'textarea qc-textarea qc-noapi-paste',
      rows: 3,
      'data-testid': 'qc-noapi-input',
      placeholder: '把外部 AI（如网页版 Gemini / DeepSeek / ChatGPT）返回的 JSON 粘贴到这里，点下方「解析并自动回填」…',
    });

    const copyBtn = h(
      'button',
      {
        type: 'button',
        className: 'btn btn-outline btn-sm',
        'data-testid': 'qc-noapi-copy',
        onClick: async () => {
          const promptText = buildNoApiPromptForTab(activeSubjectTab, getRawText(), getPromptOptions?.() || {});
          try {
            await navigator.clipboard.writeText(promptText);
            toast('已复制当前学科专属诊断提示词！发给任意外部 AI 后把 JSON 贴回下方即可', 'ok', 3600);
          } catch {
            toast('复制失败，请检查浏览器剪贴板权限', 'err');
          }
        },
      },
      '① 一键复制本学科诊断提示词'
    );

    const applyBtn = h(
      'button',
      {
        type: 'button',
        className: 'btn btn-primary btn-sm',
        'data-testid': 'qc-noapi-apply',
        onClick: () => {
          const raw = pasteBox.value.trim();
          if (!raw) {
            toast('请先粘贴外部 AI 返回的 JSON 结果', 'err');
            return;
          }
          onApplyNoApiJson(raw);
        },
      },
      '② 解析并自动回填'
    );

    noApiPanel.appendChild(
      h(
        'div',
        { className: 'qc-noapi-head' },
        h('span', { className: 'qc-hint' }, '免 API 助手闭环：复制专属提示词 + 附图发给外部 AI → 粘贴返回的 JSON 自动回填表单'),
        copyBtn
      )
    );
    noApiPanel.appendChild(pasteBox);
    noApiPanel.appendChild(h('div', { className: 'qc-foot-actions' }, applyBtn));

    const aiBtn = h(
      'button',
      {
        type: 'button',
        className: 'btn btn-primary btn-sm',
        'data-testid': 'qc-engine-ai',
        onClick: async () => {
          if (!settings.hasApiKey()) {
            engineMode = 'noapi';
            noApiPanel.classList.remove('hidden');
            toast('尚未配置 API Key，已为你展开「免 API 助手」，也可在右上角设置中填入 Key', 'info', 3400);
            return;
          }
          aiBtn.disabled = true;
          const prevLabel = aiBtn.textContent;
          aiBtn.textContent = 'AI 自动诊断中…';
          try {
            await onRunAi();
          } finally {
            aiBtn.disabled = false;
            aiBtn.textContent = prevLabel;
          }
        },
      },
      'AI 自动诊断'
    );

    const noApiToggleBtn = h(
      'button',
      {
        type: 'button',
        className: `btn btn-outline btn-sm${engineMode === 'noapi' ? ' is-on' : ''}`,
        'data-testid': 'qc-engine-noapi',
        onClick: () => {
          engineMode = engineMode === 'noapi' ? 'none' : 'noapi';
          noApiPanel.classList.toggle('hidden', engineMode !== 'noapi');
          noApiToggleBtn.classList.toggle('is-on', engineMode === 'noapi');
        },
      },
      '免 API 助手'
    );

    const manualLink = h(
      'button',
      {
        type: 'button',
        className: 'link-btn qc-manual-link',
        'data-testid': 'qc-engine-manual',
        onClick: () => {
          engineMode = 'manual';
          noApiPanel.classList.add('hidden');
          noApiToggleBtn.classList.remove('is-on');
          onManualFocus?.();
        },
      },
      '跳过 AI，手动直录'
    );

    engineWrap.appendChild(
      h('div', { className: 'qc-engine-row' }, aiBtn, noApiToggleBtn, manualLink)
    );
    engineWrap.appendChild(noApiPanel);
    engineWrap.openNoApi = () => {
      engineMode = 'noapi';
      noApiPanel.classList.remove('hidden');
      noApiToggleBtn.classList.add('is-on');
    };
    return engineWrap;
  }

  /* ==================== 物理 / 数学 智能录入工作台 ==================== */
  function renderScienceWorkbench() {
    const subj = activeSubjectTab === 'math' ? 'math' : 'physics';
    const dict = getSubjectDictionary(subj);
    const leads = dict?.leadModels || [];
    const supports = dict?.supportModels || [];

    let selectedDiff = Number(prefill?.difficulty || 3);
    let selectedActionC = '';
    let selectedPathologyC = 'C_execution';
    const chosenSupports = new Set(Array.isArray(prefill?.supportModels) ? prefill.supportModels : []);

    // 共享输入控件（切换诊断卡 A/B/C 或来源时保持已填内容不丢失）
    const stemInput = h(
      'textarea',
      {
        className: 'textarea qc-textarea',
        rows: 3,
        'data-testid': 'qc-b-stem',
        placeholder: `粘贴${subj === 'math' ? '数学' : '物理'}题干或你的手写作答卡点（支持拍照/传图与文字混合输入）`,
      },
      prefill?.stem || ''
    );

    const titleInput = h('input', {
      type: 'text',
      className: 'input',
      'data-testid': 'qc-b-title',
      placeholder: '一句话题名（如：匀速传送带上的子弹打木块）',
      value: prefill?.title || '',
    });

    const leadSel = h(
      'select',
      { className: 'select', 'data-testid': 'qc-b-lead' },
      h('option', { value: '' }, '选择主角模型 / 识别薄弱点'),
      ...leads.map((m) => h('option', { value: m, selected: prefill?.leadModel === m }, m))
    );

    const weakActionSel = h(
      'select',
      { className: 'select', 'data-testid': 'qc-b-weak-action' },
      h('option', { value: '' }, '选择对应单点动作（选填）'),
      ...supports.map((s) => h('option', { value: s, selected: prefill?.supportModels?.[0] === s }, s))
    );

    const pathologyOptions = getPathologiesForSubject(subj);
    const pathologySel = h(
      'select',
      { className: 'select', 'data-testid': 'qc-b-pathology' },
      ...pathologyOptions.map((p) =>
        h('option', { value: p.code, selected: (prefill?.pathology || 'B_retrieval') === p.code }, p.label)
      )
    );

    const masterCheck = h('input', {
      type: 'checkbox',
      checked: Boolean(prefill?.isClassicMaster),
      'data-testid': 'qc-b-master',
    });

    const archiveOnlyCheck = h('input', {
      type: 'checkbox',
      checked: Boolean(prefill?.archiveOnly),
      'data-testid': 'qc-archive-only-cb',
      onChange: () => renderDiagDetail(),
    });

    const wrongInput = h('input', {
      type: 'text',
      className: 'input',
      'data-testid': 'qc-b-wrong',
      placeholder: '我当时想错了（惯性错路）：为什么卡壳或踩坑？',
      value: prefill?.wrongChain || '',
    });
    const rightInput = h('input', {
      type: 'text',
      className: 'input',
      'data-testid': 'qc-b-right',
      placeholder: '正确触发路径（破题第一刀）：看到触发词后的通用念头',
      value: prefill?.rightChain || '',
    });
    const sigInput = h('input', {
      type: 'text',
      className: 'input',
      'data-testid': 'qc-b-signals',
      placeholder: '题干触发词（逗号分隔）：如「匀速传送带, 恰好不滑出」',
      value: Array.isArray(prefill?.triggerSignals) ? prefill.triggerSignals.join('，') : '',
    });
    const stepsInput = h(
      'textarea',
      {
        className: 'textarea qc-textarea',
        rows: 2,
        'data-testid': 'qc-b-steps',
        placeholder: '逐行遮罩接力线索（每行 1 步，选填）',
      },
      Array.isArray(prefill?.relaySteps) ? prefill.relaySteps.join('\n') : ''
    );
    const origAnswerInput = h(
      'textarea',
      {
        className: 'textarea qc-textarea',
        rows: 3,
        'data-testid': 'qc-original-answer',
        placeholder: '原书完整解析 / 原始参考答案（支持 $...$ 公式，从题库直选时自动带入，默认折叠防剧透）',
      },
      prefill?.originalAnalysis || ''
    );
    let selectedBankId = prefill?.sourceBankId || '';
    let selectedBankAnalysisImages = Array.isArray(prefill?.originalAnalysisImages) ? [...prefill.originalAnalysisImages] : [];
    let selectedBankStemImages = Array.isArray(prefill?.stemImages) ? [...prefill.stemImages] : [];
    let uploadedAnswerImage = null; // { blob, name }
    const answerImgStatus = h('span', { className: 'muted', style: { fontSize: '12px' } }, '选填：可附原始答案拍照 / 截图');
    const answerImgInput = h('input', {
      type: 'file',
      accept: 'image/*',
      className: 'hidden',
      'data-testid': 'qc-answer-img-input',
      onChange: async () => {
        const f = answerImgInput.files?.[0];
        if (!f) return;
        try {
          const c = await compressImage(f);
          uploadedAnswerImage = { blob: c.blob || f, name: f.name || `answer-${Date.now()}.jpg` };
        } catch {
          uploadedAnswerImage = { blob: f, name: f.name || `answer-${Date.now()}.jpg` };
        }
        answerImgStatus.textContent = `已附答案图：${uploadedAnswerImage.name}`;
      },
    });

    // A 类概念公式专属输入
    const uniqueModels = [...new Set([...leads, ...supports])];
    const modelSelA = h(
      'select',
      { className: 'select', 'data-testid': 'qc-a-model' },
      h('option', { value: '' }, '关联模型 / 知识点标签'),
      ...uniqueModels.map((m) => h('option', { value: m }, m))
    );
    const qInputA = h('input', {
      type: 'text',
      className: 'input',
      'data-testid': 'qc-a-question',
      placeholder: '1 句问：例如「理想变压器原副线圈电压比与匝数比的关系？」',
    });
    const aInputA = h('input', {
      type: 'text',
      className: 'input',
      'data-testid': 'qc-a-answer',
      placeholder: '1 句答：例如「U1/U2 = n1/n2，由法拉第电磁感应定律决定」',
    });

    // C 类动作失误专属输入
    const noteInputC = h('input', {
      type: 'text',
      className: 'input',
      'data-testid': 'qc-c-note',
      placeholder: '选填：一句话写清具体动作失误（禁用“粗心 / 马虎”）',
    });

    const sourceAreaHost = h('div', { className: 'qc-source-area' });
    const diagCardsHost = h('div', { className: 'qc-diag-cards', role: 'radiogroup', 'aria-label': '错因归口', 'data-testid': 'qc-diag-cards' });
    const diagDetailHost = h('div', { className: 'qc-diag-detail stack' });
    let parsedScienceExtra = {};

    function applyParsedScience(parsed) {
      parsedScienceExtra = {
        freeConditions: parsed.freeConditions || [],
        interfaceCoupling: parsed.interfaceCoupling || '',
        processSegments: parsed.processSegments || [],
        noModelSubfamily: parsed.noModelSubfamily || '',
        mathGrid: parsed.mathGrid || '',
        mathFaultDetail: parsed.mathFaultDetail || '',
        expensiveQualifiers: parsed.expensiveQualifiers || [],
        conditionTrace: parsed.conditionTrace || [],
        triggerEntry: parsed.triggerEntry || null,
        decisionGap: parsed.decisionGap || null,
        verifyAction: parsed.verifyAction || '',
      };
      if (parsed.category) diagCategory = parsed.category;
      if (parsed.title) titleInput.value = parsed.title;
      if (parsed.stem && !stemInput.value.trim()) {
        stemInput.value = parsed.stem;
      }
      if (parsed.leadModel) {
        if (!leads.includes(parsed.leadModel)) {
          leads.push(parsed.leadModel);
          leadSel.appendChild(h('option', { value: parsed.leadModel }, parsed.leadModel));
          modelSelA.appendChild(h('option', { value: parsed.leadModel }, parsed.leadModel));
        }
        leadSel.value = parsed.leadModel;
        modelSelA.value = parsed.leadModel;
      }
      if (parsed.weakAction) {
        if (!supports.includes(parsed.weakAction)) {
          supports.push(parsed.weakAction);
          weakActionSel.appendChild(h('option', { value: parsed.weakAction }, parsed.weakAction));
        }
        weakActionSel.value = parsed.weakAction;
        chosenSupports.add(parsed.weakAction);
        selectedActionC = parsed.weakAction;
      }
      if (Array.isArray(parsed.supportModels)) {
        chosenSupports.clear();
        for (const sm of parsed.supportModels) {
          if (supports.includes(sm)) chosenSupports.add(sm);
        }
        if (!weakActionSel.value && chosenSupports.size) {
          weakActionSel.value = [...chosenSupports][0];
        }
      }
      if (parsed.pathology) pathologySel.value = parsed.pathology;
      if (parsed.difficulty) selectedDiff = parsed.difficulty;
      if (parsed.wrongChain) wrongInput.value = parsed.wrongChain;
      if (parsed.rightChain) rightInput.value = parsed.rightChain;
      if (Array.isArray(parsed.triggerSignals) && parsed.triggerSignals.length) {
        sigInput.value = parsed.triggerSignals.join('，');
      }
      if (Array.isArray(parsed.relaySteps) && parsed.relaySteps.length) {
        stepsInput.value = parsed.relaySteps.join('\n');
      }
      if (parsed.question) qInputA.value = parsed.question;
      if (parsed.answer) aInputA.value = parsed.answer;
      if (parsed.vagueFirstBladeWarning) toast(parsed.vagueFirstBladeWarning, 'info', 4000);
      if (parsed.hindsightWarning) toast(parsed.hindsightWarning, 'info', 4000);
      renderDiagCards();
      renderDiagDetail();
    }

    function renderSourceArea() {
      clear(sourceAreaHost);
      if (sourceMode === 'bank') {
        sourceAreaHost.appendChild(
          createDocPicker({
            subjectTab: activeSubjectTab,
            onPickQuestion: (entry) => {
              const item = entry.item;
              const fp = item?.fingerprint || {};
              titleInput.value = entry.title || item?.title || '';
              stemInput.value = item?.stem || '';
              selectedBankSource = entry.source || '';
              selectedBankThumb = (item?.stemImages?.[0] || item?.orphanImages?.[0] || item?.images?.[0])?.src || '';
              selectedBankId = item?.id || '';
              if (item?.analysis) origAnswerInput.value = item.analysis;
              selectedBankAnalysisImages = Array.isArray(item?.analysisImages) ? [...item.analysisImages] : [];
              selectedBankStemImages = collectReserveStemImages(item);
              if (selectedBankAnalysisImages.length) {
                answerImgStatus.textContent = `已自动带入 ${selectedBankAnalysisImages.length} 张原书解析图`;
              }
              if (fp.leadModel && leads.includes(fp.leadModel)) {
                leadSel.value = fp.leadModel;
                modelSelA.value = fp.leadModel;
              }
              if (fp.difficulty) selectedDiff = fp.difficulty;
              if (fp.skeleton) rightInput.value = fp.skeleton;
              if (fp.triggerSignals?.length) sigInput.value = fp.triggerSignals.join('，');
              chosenSupports.clear();
              for (const sm of fp.supportModels || []) {
                if (supports.includes(sm)) chosenSupports.add(sm);
              }
              if (chosenSupports.size) weakActionSel.value = [...chosenSupports][0];
              sourceMode = 'upload';
              renderSourceArea();
              renderDiagDetail();
              toast(`已载入题库原题与原书解析：${entry.source || '储备题'}`, 'ok');
            },
          })
        );
      } else {
        sourceAreaHost.appendChild(
          createUploadDropBox({
            textareaEl: stemInput,
          })
        );
      }
    }

    function renderDiagCards() {
      clear(diagCardsHost);
      for (const item of DIAGNOSIS_CARDS_META) {
        const on = diagCategory === item.key;
        diagCardsHost.appendChild(
          h(
            'button',
            {
              type: 'button',
              role: 'radio',
              'aria-checked': String(on),
              className: `qc-diag-card${on ? ' is-on' : ''}`,
              'data-testid': `qc-tab-${item.key}`,
              onClick: () => {
                diagCategory = item.key;
                renderDiagCards();
                renderDiagDetail();
              },
            },
            h('span', { className: 'qc-diag-title' }, item.title),
            h('span', { className: 'qc-diag-route' }, item.routeDesc)
          )
        );
      }
    }

    function renderDiagDetail() {
      clear(diagDetailHost);

      if (diagCategory === 'A') {
        const submitA = async () => {
          try {
            const card = await saveQuickConceptCard({
              subject: subj,
              model: modelSelA.value || leadSel.value,
              question: qInputA.value || stemInput.value.trim().slice(0, 80),
              answer: aInputA.value,
            });
            toast(`已存入认知自测本（${card.topic}），同步进入当天快刷与 4 轮记忆复习`, 'ok');
            bus.emit('db:cards-changed');
            bus.emit('ledger:changed');
            qInputA.value = '';
            aInputA.value = '';
            close();
          } catch (err) {
            toast(err?.message || '录入失败', 'err');
          }
        };

        diagDetailHost.appendChild(
          h(
            'div',
            { className: 'qc-subpanel stack' },
            h('label', { className: 'field' }, h('span', { className: 'field-label' }, '识别薄弱点 / 关联模型'), modelSelA),
            h('label', { className: 'field' }, h('span', { className: 'field-label' }, '1 句问（概念或公式卡点）'), qInputA),
            h('label', { className: 'field' }, h('span', { className: 'field-label' }, '1 句答（准确公式与边界条件）'), aInputA),
            h(
              'div',
              { className: 'qc-foot-actions' },
              h('button', { type: 'button', className: 'btn btn-primary', 'data-testid': 'qc-a-submit', onClick: submitA }, '存入认知自测本 + 4 轮记忆')
            )
          )
        );
        return;
      }

      if (diagCategory === 'C') {
        const feedbackBox = h('div', { className: 'qc-c-feedback' });
        const actionChipsHost = h('div', { className: 'qc-chip-grid' });
        const calcChipsHost = h('div', { className: 'qc-chip-grid' });

        function refreshCChips() {
          clear(actionChipsHost);
          for (const act of supports) {
            const on = selectedActionC === act && selectedPathologyC === 'C_execution';
            actionChipsHost.appendChild(
              h(
                'button',
                {
                  type: 'button',
                  className: `qc-chip${on ? ' is-on' : ''}`,
                  onClick: () => {
                    selectedActionC = act;
                    selectedPathologyC = 'C_execution';
                    refreshCChips();
                  },
                },
                act
              )
            );
          }
          clear(calcChipsHost);
          const calcList = subj === 'math' ? MATH_CALC_FAULTS : CALC_FAULT_TYPES;
          const calcPathCode = subj === 'math' ? 'C_execution' : 'P4_calc';
          for (const cf of calcList) {
            const on = selectedActionC === cf && selectedPathologyC === calcPathCode;
            calcChipsHost.appendChild(
              h(
                'button',
                {
                  type: 'button',
                  className: `qc-chip is-calc${on ? ' is-on' : ''}`,
                  onClick: () => {
                    selectedActionC = cf;
                    selectedPathologyC = calcPathCode;
                    refreshCChips();
                  },
                },
                cf
              )
            );
          }
        }
        refreshCChips();

        const submitC = async () => {
          if (!selectedActionC) {
            toast('请先点选一个具体动作或计算失误胶囊', 'err');
            return;
          }
          try {
            saveQuickActionMistake({
              subject: subj,
              model: selectedActionC,
              action: selectedActionC,
              pathology: selectedPathologyC,
              note: noteInputC.value,
            });
            const ledger = await loadUnifiedLedger();
            const hit = ledger.byTag.get(selectedActionC);
            const total = hit?.totalCount || 1;
            noteInputC.value = '';
            bus.emit('ledger:changed');
            clear(feedbackBox);
            if (hit?.triggered) {
              feedbackBox.appendChild(
                h(
                  'div',
                  { className: 'qc-warn-box' },
                  h('strong', null, `【${selectedActionC}】已累计失误 ${total} 次，触发二次暴露预警`),
                  h(
                    'button',
                    {
                      type: 'button',
                      className: 'btn btn-primary btn-sm',
                      onClick: () => {
                        close();
                        location.hash = `#/train?mode=action&action=${encodeURIComponent(selectedActionC)}&subject=${subj}`;
                      },
                    },
                    '去动作特训 →'
                  )
                )
              );
            } else {
              toast(`已计入失误统计：【${selectedActionC}】+1（当前累计 ${total} 次，不占错题水位）`, 'ok');
              close();
            }
          } catch (err) {
            toast(err?.message || '计次失败', 'err');
          }
        };

        diagDetailHost.appendChild(
          h(
            'div',
            { className: 'qc-subpanel stack' },
            h('div', { className: 'qc-section-cap' }, '关键步骤 / 漏画受力动作'),
            actionChipsHost,
            h('div', { className: 'qc-section-cap' }, '计算与符号失误（严禁归因“粗心”）'),
            calcChipsHost,
            h('label', { className: 'field' }, h('span', { className: 'field-label' }, '具体失误备注（选填）'), noteInputC),
            feedbackBox,
            h(
              'div',
              { className: 'qc-foot-actions' },
              h('button', { type: 'button', className: 'btn btn-primary', 'data-testid': 'qc-c-submit', onClick: submitC }, '+1 计入失误统计')
            )
          )
        );
        return;
      }

      // B · 模型思路：明面展示 ★1~★5 紧凑星级胶囊 + 实时复习车道预览 + 识别薄弱点/对应单点动作 + 折叠详细归档项
      const laneInfo = getStarReviewLane(selectedDiff);
      const starRow = h(
        'div',
        { className: 'qc-star-pills', role: 'radiogroup', 'aria-label': '结构拼装星级（定复习车道）', 'data-testid': 'qc-star-pills' },
        ...[1, 2, 3, 4, 5].map((lvl) => {
          const info = STAR_REVIEW_LANES[lvl];
          const on = selectedDiff === lvl;
          const isBoss = lvl >= 4;
          return h(
            'button',
            {
              type: 'button',
              role: 'radio',
              'aria-checked': String(on),
              className: `qc-star-pill${on ? ' is-on' : ''}${isBoss ? ' is-boss' : ''}`,
              'data-testid': `qc-star-${lvl}`,
              onClick: () => {
                selectedDiff = lvl;
                renderDiagDetail();
              },
            },
            `${info.star} ${info.shortName}`
          );
        })
      );

      const lanePreview = h(
        'div',
        { className: `qc-lane-preview${selectedDiff >= 4 ? ' is-amber' : ''}`, 'data-testid': 'qc-lane-preview' },
        h('strong', null, `${laneInfo.star} ${laneInfo.laneLabel}：`),
        h('span', null, laneInfo.preview)
      );

      const supHost = h('div', { className: 'qc-chip-grid qc-chip-compact' });
      function renderSupChips() {
        clear(supHost);
        for (const s of supports) {
          const on = chosenSupports.has(s);
          supHost.appendChild(
            h(
              'button',
              {
                type: 'button',
                className: `qc-chip${on ? ' is-on' : ''}`,
                onClick: () => {
                  if (chosenSupports.has(s)) chosenSupports.delete(s);
                  else chosenSupports.add(s);
                  renderSupChips();
                },
              },
              s
            )
          );
        }
      }
      renderSupChips();

      const submitB = async (statusOverride = null) => {
        try {
          const isArchiveOnly = Boolean(archiveOnlyCheck.checked);
          const finalSupports = [...new Set([weakActionSel.value, ...chosenSupports].filter(Boolean))];
          const rec = await saveQuickMistakeCard({
            subject: subj,
            title: titleInput.value,
            stem: stemInput.value,
            leadModel: leadSel.value,
            supportModels: finalSupports,
            pathology: pathologySel.value,
            difficulty: selectedDiff,
            wrongChain: wrongInput.value,
            rightChain: rightInput.value,
            triggerSignals: sigInput.value,
            relaySteps: stepsInput.value,
            ...parsedScienceExtra,
            isClassicMaster: isArchiveOnly ? false : masterCheck.checked,
            archiveOnly: isArchiveOnly,
            source: selectedBankSource || '智能录入台',
            sourceBankId: selectedBankId,
            originalAnalysis: origAnswerInput.value,
            originalAnalysisImages: selectedBankAnalysisImages,
            stemImages: selectedBankStemImages,
            cardStatus: isArchiveOnly ? 'archive' : (statusOverride || (wrongInput.value.trim() && rightInput.value.trim() ? 'active' : 'inbox')),
            imageBlob: uploadedImages[0]?.blob || null,
            imageName: uploadedImages[0]?.name || '',
            extraImages: uploadedImages.slice(1).map((im) => ({ blob: im.blob, name: im.name, role: im.role })),
            answerImageBlob: uploadedAnswerImage?.blob || null,
            answerImageName: uploadedAnswerImage?.name || '',
          });
          toast(
            isArchiveOnly
              ? `已仅存入${subj === 'math' ? '数学' : '物理'}原题与答案库（不占错题攻克水位）`
              : masterCheck.checked
                ? `已入模型错题库并置顶为「${rec.mistakeCardExt.leadModel || '当前模型'}」经典母题（${laneInfo.star} ${laneInfo.laneLabel}）`
                : `已存入模型错题库（${laneInfo.star} ${laneInfo.laneLabel} · ${rec.mistakeCardExt.cardStatus === 'active' ? '攻克中' : '待整理'}）`,
            'ok'
          );
          bus.emit('ledger:changed');
          bus.emit('db:problems-changed');
          close();
        } catch (err) {
          toast(err?.message || '建档失败', 'err');
        }
      };

      const advancedFold = h(
        'details',
        { className: 'fold qc-advanced-fold', 'data-testid': 'qc-advanced-fold' },
        h('summary', null, '展开详细归档项 ▾（配角接口 · 双链对照 · 触发词 · 经典母题）'),
        h(
          'div',
          { className: 'fold-body stack', style: { gap: '10px', paddingLeft: '0' } },
          h(
            'div',
            { className: 'qc-row-2' },
            h('label', { className: 'field' }, h('span', { className: 'field-label' }, '题名'), titleInput),
            h('label', { className: 'field' }, h('span', { className: 'field-label' }, '精准病灶枚举'), pathologySel)
          ),
          h(
            'label',
            { className: 'qc-master-toggle' },
            masterCheck,
            h('span', { className: 'qc-master-star' }, '★'),
            h('span', null, h('strong', null, '设为本模型经典母题'), h('span', { className: 'qc-master-sub' }, '（置顶开启标准五步拆解法深度剖析）'))
          ),
          h('div', { className: 'field' }, h('span', { className: 'field-label' }, '配角关联接口（自动建轻量索引，不重复占水位）'), supHost),
          h('label', { className: 'field' }, h('span', { className: 'field-label qc-err-label' }, '我当时想错了（惯性错路）'), wrongInput),
          h('label', { className: 'field' }, h('span', { className: 'field-label qc-ok-label' }, '正确触发路径（破题第一刀）'), rightInput),
          h('label', { className: 'field' }, h('span', { className: 'field-label' }, '题干硬触发词（自动汇入触发词总表）'), sigInput),
          h('label', { className: 'field' }, h('span', { className: 'field-label' }, '逐行遮罩步骤（每行 1 步）'), stepsInput)
        )
      );

      const v2SummaryPills = [];
      if (subj === 'physics') {
        if (parsedScienceExtra.freeConditions?.length) v2SummaryPills.push(`白送条件 ${parsedScienceExtra.freeConditions.length} 条`);
        if (parsedScienceExtra.interfaceCoupling) v2SummaryPills.push('主配角接口衔接');
        if (parsedScienceExtra.processSegments?.length) v2SummaryPills.push(`过程切分 ${parsedScienceExtra.processSegments.length} 段`);
        if (parsedScienceExtra.noModelSubfamily) v2SummaryPills.push(`无模型子家族：${parsedScienceExtra.noModelSubfamily}`);
      } else {
        if (parsedScienceExtra.mathGrid) v2SummaryPills.push(`五格归因：${parsedScienceExtra.mathGrid}`);
        if (parsedScienceExtra.mathFaultDetail) v2SummaryPills.push(`故障：${parsedScienceExtra.mathFaultDetail}`);
        if (parsedScienceExtra.conditionTrace?.length) v2SummaryPills.push(`条件溯源 ${parsedScienceExtra.conditionTrace.length} 条`);
        if (parsedScienceExtra.triggerEntry?.see) v2SummaryPills.push('活工具箱');
        if (parsedScienceExtra.decisionGap?.rightBlade) v2SummaryPills.push('前向换刀链');
        if (parsedScienceExtra.verifyAction) v2SummaryPills.push('10秒验算');
      }
      const v2SummaryRow = v2SummaryPills.length
        ? h(
            'div',
            { className: 'qc-preview-meta', 'data-testid': 'qc-v2-science-summary' },
            ...v2SummaryPills.map((txt) => h('span', { className: 'qc-meta-pill is-green' }, `✓ ${txt}`))
          )
        : null;

      diagDetailHost.appendChild(
        h(
          'div',
          { className: 'qc-subpanel stack' },
          v2SummaryRow,
          h('div', { className: 'field' }, h('span', { className: 'field-label' }, '结构拼装星级（定复习车道）'), starRow, lanePreview),
          h(
            'div',
            { className: 'qc-row-2' },
            h('label', { className: 'field' }, h('span', { className: 'field-label' }, subj === 'math' ? '核心数学工具' : '识别薄弱点（主角模型）'), leadSel),
            h('label', { className: 'field' }, h('span', { className: 'field-label' }, subj === 'math' ? '支撑技巧 / 故障点' : '对应单点动作'), weakActionSel)
          ),
          h(
            'div',
            { className: 'field' },
            h('span', { className: 'field-label' }, '原书完整解析 / 原始答案（选填 · 题库选题自动带入）'),
            origAnswerInput,
            h(
              'div',
              { className: 'row', style: { gap: '8px', marginTop: '6px', flexWrap: 'wrap' } },
              answerImgInput,
              h('button', { type: 'button', className: 'btn btn-outline btn-sm', onClick: () => answerImgInput.click() }, '+ 附原始答案图片'),
              answerImgStatus
            )
          ),
          h(
            'label',
            { className: 'qc-archive-only-toggle', 'data-testid': 'qc-archive-only-row' },
            archiveOnlyCheck,
            h('span', null, h('strong', null, '仅存入原题与答案库（暂不记错题）'), h('span', { className: 'qc-master-sub' }, ' · 收藏好题留档，不占错题攻克水位'))
          ),
          advancedFold,
          h(
            'div',
            { className: 'qc-foot-actions' },
            h('button', { type: 'button', className: 'btn btn-outline btn-sm', onClick: () => submitB('inbox') }, '暂存待整理'),
            h('button', { type: 'button', className: 'btn btn-primary', 'data-testid': 'qc-b-submit', onClick: () => submitB() }, archiveOnlyCheck.checked ? '仅存入原题与答案库' : '存入模型错题库')
          )
        )
      );
    }

    const engineBar = createEngineBar({
      getRawText: () => stemInput.value.trim(),
      onRunAi: async () => {
        if (!stemInput.value.trim() && !uploadedImages.length) {
          toast('请先拍照/传图或粘贴题干，再启动 AI 自动诊断', 'err');
          return;
        }
        try {
          const parts = [{ text: buildAiPreDiagPrompt(subj, stemInput.value.trim()) }];
          for (let idx = 0; idx < uploadedImages.length; idx++) {
            const im = uploadedImages[idx];
            parts.push({ text: `【附图 ${idx + 1}：${im.role || (idx === 0 ? '原题图' : '手写作答图')}】` });
            parts.push(await buildInlineImagePart(im.blob));
          }
          const res = await callGemini({
            contents: [{ role: 'user', parts }],
            responseMimeType: 'application/json',
            temperature: 0.2,
          });
          if (!res.ok) throw new Error(res.error || 'AI 请求失败');
          const parsed = parseScienceDiagnosisJson(res.raw, subj);
          if (!parsed.ok) throw new Error(parsed.error);
          applyParsedScience(parsed.data);
          toast(`AI 已预判归口「${parsed.data.category}」与 ★${parsed.data.difficulty} 车道，确认后即可入库`, 'ok');
        } catch (err) {
          toast(`AI 诊断失败（${err?.message || err}），已为你展开「免 API 助手」`, 'err', 4200);
          engineBar.openNoApi?.();
        }
      },
      onApplyNoApiJson: (raw) => {
        const parsed = parseScienceDiagnosisJson(raw, subj);
        if (!parsed.ok) {
          toast(parsed.error, 'err');
          return;
        }
        applyParsedScience(parsed.data);
        toast(`已自动回填诊断结果（归口 ${parsed.data.category} · ★${parsed.data.difficulty}）`, 'ok');
      },
      onManualFocus: () => {
        if (diagCategory === 'A') qInputA.focus();
        else if (diagCategory === 'B') leadSel.focus();
        else noteInputC.focus();
      },
    });

    const sourceTabs = createSourceTabs(() => {
      renderSourceArea();
    });

    renderSourceArea();
    renderDiagCards();
    renderDiagDetail();

    bodyHost.appendChild(
      h(
        'div',
        { className: 'qc-pane stack' },
        sourceTabs,
        sourceAreaHost,
        engineBar,
        h('div', { className: 'qc-section-cap' }, '精准诊断归口（AI 自动预判，随时可手动点改）'),
        diagCardsHost,
        diagDetailHost
      )
    );
  }

  /* ==================== 文言文智能录入工作台（结构网图与核心实词双独立通道） ==================== */
  function renderClassicalWorkbench() {
    let analyzedDoc = null;
    let candidatePoints = [];
    let selectedStructureKey = ''; // 未诊断前默认空值，显示「待 AI 自动判定（亦可手动选择）」
    let parsedBoneProfile = null;
    let parsedSkeleton = null;
    let parsedSummary = '';
    let parsedThesisObj = null;
    let parsedFlowSummary = '';
    let parsedFlowChain = [];
    let parsedLayers = [];
    let parsedLayerTitles = [];
    let parsedPhysicalParagraphs = [];
    let parsedParagraphs = [];
    let parsedGraph = null;
    let parsedDiagram = null;
    let parsedArgumentGraph = null;
    let parsedAnalysisV3 = null;
    let hasStructureResult = false;
    let materialPlans = []; // Array<{ label, title, source, text, physicalParagraphs, structureType, genre, genreLabel, isArgumentative, includeInLibrary, structure, points, checkedIdx }>
    let pointsMaterials = []; // 独立实词通道按材料存放的词句卡（不覆盖结构网图）
    const checkedIdx = new Set();

    // 免 API 助手双模式独立切换与草稿隔离：'structure'（结构网图 Prompt） vs 'points'（核心实词 Prompt）
    let clNoApiMode = 'structure';
    let noApiStructureDraft = '';
    let noApiPointsDraft = '';

    /** 统一物理分段前置：多材料按材料一/材料二拆开，每份从第 1 段起算并锁定 physicalParagraphs */
    function preparePhysicalMaterials(raw) {
      const splitMats = splitClassicalMaterials(raw);
      return splitMats.map((m, idx) => {
        const phys = segmentClassicalPhysicalParagraphs(m.text || raw);
        const cleanTitle = m.title || extractCleanChineseTitle(m.text || raw);
        return {
          label: m.label || (splitMats.length > 1 ? `材料${idx + 1}` : '全文'),
          title: cleanTitle || (splitMats.length === 1 ? titleInput.value.trim() : m.label),
          text: phys.length ? phys.join('\n\n') : (m.text || raw),
          physicalParagraphs: phys,
        };
      });
    }

    function buildMaterialPlansFromRaw(raw, presetPoints = [], overrideModelKey = '') {
      const physMats = preparePhysicalMaterials(raw);
      const structKey = overrideModelKey || selectedStructureKey || '';
      const structMeta = getClassicalStructureMeta(structKey);
      const defaultIsArg = Boolean(structMeta);
      return physMats.map((m, idx) => {
        const pts = idx === 0
          ? filterClassicalWhiteZoneCorePoints(m.text || raw, presetPoints, { maxCount: 8 })
          : [];
        const cSet = new Set();
        pts.forEach((_, i) => cSet.add(i));
        return {
          label: m.label,
          title: m.title || (physMats.length === 1 ? titleInput.value.trim() : m.label),
          source: sourceInput.value.trim(),
          text: m.text || raw,
          physicalParagraphs: m.physicalParagraphs,
          structureType: structMeta?.key || '',
          genre: defaultIsArg ? 'argument' : '',
          genreLabel: structMeta?.name || (physMats.length === 1 ? '待判定论证结构' : '待判定'),
          isArgumentative: defaultIsArg,
          includeInLibrary: structKey ? defaultIsArg : (physMats.length === 1),
          structure: null,
          points: pts,
          checkedIdx: cSet,
        };
      });
    }

    const titleInput = h('input', {
      type: 'text',
      className: 'input',
      'data-testid': 'qc-cl-title',
      placeholder: '篇目标题（AI 自动判定，亦可手动修改）',
    });
    const sourceInput = h('input', {
      type: 'text',
      className: 'input',
      'data-testid': 'qc-cl-source',
      placeholder: '出处 / 试卷来源（选填）',
    });
    const rawTextarea = h('textarea', {
      className: 'textarea qc-textarea',
      rows: 4,
      'data-testid': 'qc-cl-raw',
      placeholder: '粘贴文言文原文（支持含页码注释、材料一二或随篇选择题，运行时自动清洗并锁定物理段号）',
    });
    const thesisInput = h('input', {
      type: 'text',
      className: 'input',
      'data-testid': 'qc-cl-thesis',
      placeholder: '全篇总论点（AI 自动提炼，可微调）',
    });
    const threadInput = h('input', {
      type: 'text',
      className: 'input',
      'data-testid': 'qc-cl-thread',
      placeholder: '全篇行文脉络（起笔 → 中段 → 结尾，可微调）',
    });

    const structureSel = h(
      'select',
      {
        className: 'select',
        'data-testid': 'qc-cl-structure-model',
        onChange: () => {
          selectedStructureKey = structureSel.value;
          if (analyzedDoc) renderPreview();
        },
      },
      h('option', { value: '', selected: true }, '待 AI 自动判定（亦可手动选择）'),
      ...CLASSICAL_STRUCTURE_MODELS.map((m) => h('option', { value: m.key }, m.label))
    );

    const sourceAreaHost = h('div', { className: 'qc-source-area' });
    const previewHost = h('div', { className: 'qc-cl-preview', 'data-testid': 'qc-cl-preview' });

    function runCleanAndFilter(presetPoints = [], overrideModelKey = '', { preserveExistingPoints = false } = {}) {
      const raw = rawTextarea.value.trim();
      if (!raw) {
        toast('请先粘贴文言原文或从文档库选取一篇', 'err');
        return;
      }
      analyzedDoc = parseClassicalStudyDocument(raw, presetPoints);
      if (!titleInput.value.trim()) {
        titleInput.value = extractCleanChineseTitle(raw) || analyzedDoc.paragraphs[0]?.slice(0, 14) || '文言文精读篇目';
      }
      if (!sourceInput.value.trim() && analyzedDoc.sourceLine) {
        sourceInput.value = analyzedDoc.sourceLine;
      }
      const explicitKey = overrideModelKey || selectedStructureKey;
      if (explicitKey) {
        const matched = inferClassicalStructureModel({ structureModel: explicitKey });
        if (matched) {
          selectedStructureKey = matched.key;
          structureSel.value = selectedStructureKey;
        }
      }

      if (!preserveExistingPoints) {
        candidatePoints = filterClassicalWhiteZoneCorePoints(raw, presetPoints, { maxCount: 8 });
        checkedIdx.clear();
        candidatePoints.forEach((_, idx) => checkedIdx.add(idx));
      }
      if (!materialPlans.length) {
        materialPlans = buildMaterialPlansFromRaw(raw, preserveExistingPoints ? candidatePoints : presetPoints, explicitKey);
      }
      if (!parsedPhysicalParagraphs.length && materialPlans[0]?.physicalParagraphs?.length) {
        parsedPhysicalParagraphs = [...materialPlans[0].physicalParagraphs];
      }
      renderPreview();
    }

    /** 通道 ①：解析并回填「结构网图分析」JSON（走 parseClassicalStructureResponse 双重段号校准，绝不覆盖已有词句卡） */
    function applyClassicalStructureJson(rawJson) {
      const rawProse = rawTextarea.value.trim();
      const physMats = rawProse ? preparePhysicalMaterials(rawProse) : [];
      const refPhysicalInput = physMats.length > 1
        ? physMats.map((m) => m.physicalParagraphs)
        : (physMats[0]?.physicalParagraphs?.length ? physMats[0].physicalParagraphs : rawProse);

      const res = parseClassicalStructureResponse(rawJson, refPhysicalInput, {
        defaultTitle: titleInput.value.trim(),
      });
      if (!res.ok) {
        toast(res.error, 'err', 4200);
        return false;
      }
      const d = res.data;
      const resolvedTitle = d.analysisV3
        ? formatClassicalDisplayTitle(d.analysisV3, d.title || titleInput.value.trim())
        : d.title;
      if (resolvedTitle) titleInput.value = resolvedTitle;
      if (d.source) sourceInput.value = d.source;
      if (d.thesis) thesisInput.value = d.thesisQuote || d.thesis;
      if (d.flowSummary || d.thread) threadInput.value = d.flowSummary || d.thread;
      if (d.boneProfile) parsedBoneProfile = d.boneProfile;
      if (d.skeleton) parsedSkeleton = d.skeleton;
      parsedSummary = d.summary || d.thesisSummary || '';
      parsedThesisObj = d.thesisObj || (d.thesisQuote ? { quote: d.thesisQuote, summary: d.thesisSummary || d.summary || '' } : null);
      parsedFlowSummary = d.flowSummary || d.thread || '';
      parsedFlowChain = Array.isArray(d.flowChain) ? d.flowChain : [];
      parsedLayers = Array.isArray(d.layers) ? d.layers : [];
      parsedLayerTitles = Array.isArray(d.layerTitles) ? d.layerTitles : [];
      parsedPhysicalParagraphs = Array.isArray(d.physicalParagraphs) ? d.physicalParagraphs : [];
      parsedParagraphs = Array.isArray(d.paragraphs) ? d.paragraphs : [];
      parsedGraph = d.graph || null;
      parsedDiagram = d.diagram || null;
      parsedArgumentGraph = d.argumentGraph || null;
      parsedAnalysisV3 = d.analysisV3 || null;
      hasStructureResult = true;

      if (!rawTextarea.value.trim()) {
        const fromPhys = parsedPhysicalParagraphs.filter(Boolean);
        const fromParas = (d.paragraphs || []).map((p) => p.text).filter(Boolean);
        rawTextarea.value = fromPhys.join('\n\n')
          || fromParas.join('\n\n')
          || d.summary
          || d.thesis
          || d.title
          || '';
      }

      const prevPlans = materialPlans;
      const aiMats = Array.isArray(d.materials) && d.materials.length ? d.materials : [d];
      materialPlans = aiMats.map((m, idx) => {
        const refM = physMats[idx] || null;
        const prevM = prevPlans[idx] || null;
        const matPhys = Array.isArray(m.physicalParagraphs) && m.physicalParagraphs.length
          ? m.physicalParagraphs
          : (refM?.physicalParagraphs || segmentClassicalPhysicalParagraphs(m.text || rawTextarea.value.trim()));
        const matText = matPhys.length ? matPhys.join('\n\n') : String(m.text || refM?.text || rawTextarea.value.trim()).trim();
        const stMeta = getClassicalStructureMeta(m.structureType || m.graph?.layout || m.diagram?.layout || m.structureModel || selectedStructureKey);
        const isArg = Boolean(m.isArgumentative);
        // 保留此前通过实词通道已抽取的词句卡，绝不互相覆盖
        const keptPts = pointsMaterials[idx]?.points || prevM?.points || [];
        const keptChecked = prevM?.checkedIdx || new Set(keptPts.map((_, i) => i));
        return {
          label: m.label || refM?.label || (aiMats.length > 1 ? `材料${idx + 1}` : '全文'),
          title: m.title || refM?.title || titleInput.value.trim() || `材料${idx + 1}`,
          source: m.source || sourceInput.value.trim(),
          text: matText,
          physicalParagraphs: matPhys,
          structureType: stMeta?.key || '',
          genre: isArg ? 'argument' : (m.genre || ''),
          genreLabel: stMeta?.name || (isArg ? '议论文' : '非议论文'),
          isArgumentative: isArg,
          includeInLibrary: isArg,
          structure: isArg ? (m.structure || {
            structureType: stMeta?.key || '',
            summary: m.summary || '',
            thesis: m.thesis || '',
            thesisQuote: m.thesisQuote || '',
            thesisSummary: m.thesisSummary || '',
            thesisObj: m.thesisObj || null,
            flowSummary: m.flowSummary || m.thread || '',
            thread: m.flowSummary || m.thread || '',
            flowChain: m.flowChain || [],
            boneProfile: m.boneProfile || null,
            physicalParagraphs: matPhys,
            paragraphs: m.paragraphs || [],
            graph: m.graph || null,
            layers: m.layers || [],
            layerTitles: m.layerTitles || [],
            diagram: m.diagram || null,
            argumentGraph: m.argumentGraph || null,
            analysisV3: m.analysisV3 || null,
          }) : null,
          analysisV3: m.analysisV3 || null,
          points: keptPts,
          checkedIdx: keptChecked,
        };
      });

      runCleanAndFilter(candidatePoints, d.structureType || d.structureModel, { preserveExistingPoints: true });

      const argCount = materialPlans.filter((m) => m.includeInLibrary).length;
      const nonArgCount = materialPlans.length - argCount;
      const multiHint = materialPlans.length > 1
        ? `共 ${materialPlans.length} 份材料（${argCount} 份议论入精读库 / ${nonArgCount} 份非议论不入精读库）`
        : (argCount ? '议论文入精读库' : '非议论文（不入精读库）');
      const hlTotal = (parsedParagraphs || []).reduce((acc, p) => acc + (p.highlights?.length || 0), 0);
      if (parsedAnalysisV3) {
        const v3GenreLbl = GENRE_LABELS[parsedAnalysisV3.genre] || '文言精读';
        const v3Blocks = parsedAnalysisV3.genre === 'multi'
          ? (parsedAnalysisV3.materials || []).reduce((a, m) => a + (m.blocks?.length || 0), 0)
          : (parsedAnalysisV3.blocks?.length || 0);
        const v3Markers = parsedAnalysisV3.genre === 'multi'
          ? (parsedAnalysisV3.materials || []).reduce((a, m) => a + (m.blocks || []).reduce((b, x) => b + (x.markers?.length || 0), 0), 0)
          : (parsedAnalysisV3.blocks || []).reduce((a, x) => a + (x.markers?.length || 0), 0);
        const layoutLabel = parsedAnalysisV3.genre === 'multi'
          ? `${parsedAnalysisV3.materials?.length || 0} 则多材料`
          : (parsedAnalysisV3.layout === 'graph' ? '结构网图' : '简洁链路');
        toast(`V3 结构已就绪：${v3GenreLbl}（${layoutLabel}）· ${v3Blocks} 个切片 / ${v3Markers} 处标志词与 △ 断点`, 'ok', 4800);
        return true;
      }
      const graphHint = parsedGraph
        ? ` · 知识网图(${parsedGraph.nodes.length}节点/${parsedGraph.edges.length}边)`
        : '';
      const clicheHint = d.clicheWarnings?.length ? ` · 检测到空套话「${d.clicheWarnings.slice(0, 2).join('、')}」，建议微调` : '';
      toast(`结构网图已就绪：${multiHint} · 全文 ${parsedPhysicalParagraphs.length || parsedParagraphs.length} 段 / ${hlTotal} 处精准高亮${graphHint}${clicheHint}`, 'ok', 4800);
      return true;
    }

    /** 通道 ②：解析并回填「核心实词抽取」JSON（仅收词句卡，绝不触碰或覆盖结构网图） */
    function applyClassicalPointsJson(rawJson) {
      const rawProse = rawTextarea.value.trim();
      const res = parseClassicalPointsResponse(rawJson, rawProse);
      if (!res.ok) {
        toast(res.error, 'err', 4200);
        return false;
      }
      const d = res.data;
      if (!titleInput.value.trim() && d.title) titleInput.value = d.title;
      if (!sourceInput.value.trim() && d.source) sourceInput.value = d.source;
      if (!rawTextarea.value.trim() && d.points.length) {
        rawTextarea.value = d.points.map((p) => p.sentence).filter(Boolean).join('\n');
      }

      pointsMaterials = d.materials || [];
      candidatePoints = [...d.points];
      checkedIdx.clear();
      candidatePoints.forEach((_, idx) => checkedIdx.add(idx));

      // 若此前已有结构网图计划，仅向对应材料挂载词句卡，绝不改写其结构/网图字段
      if (materialPlans.length) {
        materialPlans.forEach((mat, idx) => {
          const matchedPts = pointsMaterials[idx]?.points || (materialPlans.length === 1 ? candidatePoints : []);
          if (matchedPts.length) {
            mat.points = [...matchedPts];
            mat.checkedIdx = new Set(matchedPts.map((_, i) => i));
          }
        });
      }

      if (!analyzedDoc && rawTextarea.value.trim()) {
        analyzedDoc = parseClassicalStudyDocument(rawTextarea.value.trim(), candidatePoints);
      }
      renderPreview();
      toast(`已筛出 ${candidatePoints.length} 张核心词句卡（已过滤专名白区，可点击「仅收词句卡」直接入复习队列）`, 'ok', 4200);
      return true;
    }

    const CAT_LABELS = { shici: '实词', huoyong: '活用', syntax: '句式', xuci: '虚词' };

    function renderPreview() {
      clear(previewHost);
      if (!analyzedDoc && !hasStructureResult && !candidatePoints.length) return;
      const curModel = CLASSICAL_STRUCTURE_MODELS.find((m) => m.key === selectedStructureKey) || null;
      const physParas = parsedPhysicalParagraphs.length
        ? parsedPhysicalParagraphs
        : (materialPlans[0]?.physicalParagraphs?.length
          ? materialPlans[0].physicalParagraphs
          : (analyzedDoc ? buildLayeredClassicalBlocks(analyzedDoc).filter((b) => b.kind === 'layer').map((b) => b.text) : []));

      // 补录一个核心考点的轻量化行内表单
      const addTermIn = h('input', { type: 'text', className: 'input', placeholder: '新增考点字词（如：率）', 'data-testid': 'qc-cl-add-term' });
      const addMeanIn = h('input', { type: 'text', className: 'input', placeholder: '释义（如：全都）', 'data-testid': 'qc-cl-add-mean' });
      const addPointRow = h(
        'div',
        { className: 'qc-cl-add-point-row' },
        addTermIn,
        addMeanIn,
        h(
          'button',
          {
            type: 'button',
            className: 'btn btn-soft btn-sm',
            'data-testid': 'qc-cl-add-point-btn',
            onClick: () => {
              const t = addTermIn.value.trim();
              const m = addMeanIn.value.trim();
              if (!t || !m) {
                toast('请填写字词与释义后再添加', 'info');
                return;
              }
              const nextIdx = candidatePoints.length;
              candidatePoints.push({
                term: t,
                category: 'shici',
                sentence: physParas[0] || analyzedDoc?.paragraphs?.[0] || '',
                meaning: m,
                misconception: '',
              });
              checkedIdx.add(nextIdx);
              renderPreview();
            },
          },
          '+ 增补'
        )
      );

      // 预览块 ①：结构网图诊断预览（独立通道，可直接预览满血分叉网图与各段高亮分布）
      const liveGraphHtml = parsedGraph
        ? renderClassicalKnowledgeGraphHtml(parsedGraph, selectedStructureKey || parsedGraph.layout)
        : '';
      const paraHlSummary = parsedParagraphs.length
        ? parsedParagraphs.map((p) => `第${p.paraIndex}段(${p.highlights?.length || 0}处)`).join(' · ')
        : '';

      const v3PreviewPills = parsedAnalysisV3
        ? (() => {
            const isMultiV3 = parsedAnalysisV3.genre === 'multi';
            const gLabel = GENRE_LABELS[parsedAnalysisV3.genre] || '文言精读';
            const blkCount = isMultiV3
              ? (parsedAnalysisV3.materials || []).reduce((a, m) => a + (m.blocks?.length || 0), 0)
              : (parsedAnalysisV3.blocks?.length || 0);
            const mkCount = isMultiV3
              ? (parsedAnalysisV3.materials || []).reduce((a, m) => a + (m.blocks || []).reduce((b, x) => b + (x.markers?.length || 0), 0), 0)
              : (parsedAnalysisV3.blocks || []).reduce((a, x) => a + (x.markers?.length || 0), 0);
            const multiCombo = isMultiV3 && parsedAnalysisV3.multiOverview?.comboType && parsedAnalysisV3.multiOverview.comboType !== '其他多材'
              ? parsedAnalysisV3.multiOverview.comboType
              : '';
            const multiRel = isMultiV3 ? (parsedAnalysisV3.multiOverview?.relevance || '') : '';
            const layoutPill = isMultiV3
              ? [multiCombo, multiRel].filter(Boolean).join(' · ')
              : (parsedAnalysisV3.layout === 'graph' ? '呈现：结构网图 (graph)' : '呈现：简洁链路 (chain)');
            return [
              !isMultiV3 ? h('span', { className: 'qc-meta-pill is-green' }, `V3 体裁：${gLabel}`) : null,
              layoutPill ? h('span', { className: 'qc-meta-pill is-green' }, layoutPill) : null,
              h('span', { className: 'qc-meta-pill' }, `${blkCount} 切片 / ${mkCount} 标志词与△断点`),
            ].filter(Boolean);
          })()
        : [];

      const structPreviewBlock = h(
        'div',
        { className: 'qc-cl-preview-block is-structure stack', 'data-testid': 'qc-cl-structure-preview' },
        h(
          'div',
          { className: 'row-between', style: { flexWrap: 'wrap', gap: '6px' } },
          h('strong', { style: { color: 'var(--pine)' } }, '① 结构精读分析预览（独立通道 · 入精读室即呈现链路/网图与句内标志词）'),
          h(
            'span',
            { className: 'qc-meta-pill is-green', 'data-testid': 'qc-cl-model-badge' },
            parsedAnalysisV3
              ? (parsedAnalysisV3.genre === 'multi'
                  ? (parsedAnalysisV3.multiOverview?.comboType && parsedAnalysisV3.multiOverview.comboType !== '其他多材'
                      ? parsedAnalysisV3.multiOverview.comboType
                      : (parsedAnalysisV3.multiOverview?.relevance || 'V3 结构'))
                  : (GENRE_LABELS[parsedAnalysisV3.genre] || 'V3 结构'))
              : (curModel ? curModel.label : '待判定论证结构')
          )
        ),
        h(
          'div',
          { className: 'qc-preview-meta' },
          h('span', { className: 'qc-meta-pill' }, `篇名：${titleInput.value.trim() || '待填写'}`),
          ...v3PreviewPills,
          h('span', { className: 'qc-meta-pill is-green' }, `物理分段锁定 ${physParas.length} 段`),
          parsedGraph
            ? h('span', { className: 'qc-meta-pill is-green' }, `结构网图：${parsedGraph.nodes.length} 节点 / ${parsedGraph.edges.length} 边`)
            : null,
          paraHlSummary
            ? h('span', { className: 'qc-meta-pill is-green' }, `全段高亮：${paraHlSummary}`)
            : null,
          analyzedDoc?.exercises?.length
            ? h('span', { className: 'qc-meta-pill' }, `已剥离 ${analyzedDoc.exercises.length} 道随篇习题`)
            : null
        ),
        liveGraphHtml
          ? h('div', { className: 'qc-cl-graph-preview', 'data-testid': 'qc-cl-graph-preview', html: liveGraphHtml })
          : null,
        h('label', { className: 'field' }, h('span', { className: 'field-label' }, '全篇总论点（可微调）'), thesisInput),
        h('label', { className: 'field' }, h('span', { className: 'field-label' }, '全篇行文脉络（可微调）'), threadInput),
        h(
          'div',
          { className: 'qc-cl-layer-list', 'data-testid': 'qc-cl-layers-preview' },
          ...physParas.slice(0, 6).map((txt, i) => {
            const aiLy = parsedLayers[i];
            const an = deriveLayerStructureAnalysis(txt, i, physParas.length, aiLy);
            const hlCnt = parsedParagraphs.find((p) => Number(p.paraIndex) === i + 1)?.highlights?.length || 0;
            const lbl = `[第${i + 1}段]${hlCnt ? ` · ${hlCnt}处高亮` : ''}`;
            return h(
              'div',
              { className: 'qc-cl-layer-row' },
              h('span', { className: 'qc-cl-layer-no' }, lbl),
              h('span', { className: 'qc-cl-layer-core' }, an.core || txt.slice(0, 46))
            );
          })
        )
      );

      // 预览块 ②：核心实词勾选清单（独立通道 · 仅收词句卡入当天快刷 & 次日 4 轮 / 认知自测本）
      const pointsPreviewBlock = h(
        'div',
        { className: 'qc-cl-preview-block is-points stack', 'data-testid': 'qc-cl-points-preview' },
        h(
          'div',
          { className: 'row-between', style: { flexWrap: 'wrap', gap: '6px' } },
          h('strong', { style: { color: 'var(--amber-ink-deep, #9A5B13)' } }, `② 核心实词词句卡（已选 ${checkedIdx.size} / ${candidatePoints.length} · Day 0 当天快刷 / Day 1 进 4 轮）`),
          h('span', { className: 'qc-meta-pill is-amber' }, '白区过滤已剔除人名/地名/年号/官职')
        ),
        candidatePoints.length
          ? h(
              'div',
              { className: 'qc-point-checklist' },
              ...candidatePoints.map((pt, idx) => {
                const cb = h('input', {
                  type: 'checkbox',
                  checked: checkedIdx.has(idx),
                  'data-testid': 'qc-cl-point-cb',
                  onChange: () => {
                    if (cb.checked) checkedIdx.add(idx);
                    else checkedIdx.delete(idx);
                    renderPreview();
                  },
                });
                return h(
                  'div',
                  { className: 'qc-point-row' },
                  h(
                    'label',
                    { className: 'qc-point-row-main' },
                    cb,
                    h('strong', { className: 'qc-point-term' }, pt.term),
                    h('span', { className: 'qc-point-cat' }, CAT_LABELS[pt.category] || '实词'),
                    h('span', { className: 'qc-point-mean' }, pt.meaning)
                  ),
                  h(
                    'button',
                    {
                      type: 'button',
                      className: 'btn btn-ghost btn-sm qc-point-del',
                      'aria-label': `移除考点 ${pt.term}`,
                      onClick: () => {
                        candidatePoints.splice(idx, 1);
                        const nextChecked = new Set();
                        for (const c of checkedIdx) {
                          if (c < idx) nextChecked.add(c);
                          else if (c > idx) nextChecked.add(c - 1);
                        }
                        checkedIdx.clear();
                        nextChecked.forEach((c) => checkedIdx.add(c));
                        renderPreview();
                      },
                    },
                    '移除'
                  )
                );
              })
            )
          : h('div', { className: 'qc-hint' }, '尚未抽取核心实词。点击上方「AI 抽核心实词（仅收词句卡）」或在免 API 助手切换至「核心实词 Prompt」按需抽取，亦可下方手动增补。'),
        addPointRow,
        checkedIdx.size > 0
          ? h(
              'div',
              { className: 'row', style: { justifyContent: 'flex-end', marginTop: '4px' } },
              h(
                'button',
                {
                  type: 'button',
                  className: 'btn btn-outline btn-sm',
                  'data-testid': 'qc-cl-save-points-only',
                  onClick: () => savePointsOnly(),
                },
                `仅收这 ${checkedIdx.size} 张词句卡入复习队列（不入精读库）`
              )
            )
          : null
      );

      // 多材料与入库分流预览卡片（清晰标明每份材料去向，保留手动「收入精读库」覆盖开关）
      const materialsPreviewBlock = materialPlans.length
        ? h(
            'div',
            { className: 'qc-cl-preview-block is-materials stack', 'data-testid': 'qc-cl-materials-preview' },
            h(
              'div',
              { className: 'row-between', style: { flexWrap: 'wrap', gap: '6px' } },
              h('strong', { style: { color: 'var(--pine)' } }, materialPlans.length > 1 ? `材料切分与入库分流（共 ${materialPlans.length} 份独立材料，每份从第 1 段起算）` : '入库分流判定（仅议论文入精读库，非议论文仅收词句卡）'),
              h('span', { className: 'qc-meta-pill' }, '可手动勾选覆盖')
            ),
            ...materialPlans.map((mat, mIdx) => {
              const matPtsCount = materialPlans.length === 1 ? checkedIdx.size : (mat.checkedIdx ? mat.checkedIdx.size : (mat.points || []).length);
              const segCount = mat.physicalParagraphs?.length || 0;
              const routeText = mat.includeInLibrary
                ? `${mat.label} · ${mat.genreLabel}（${segCount || 1}段）→ 入精读库${matPtsCount ? ` + 收 ${matPtsCount} 张词句卡` : ''}`
                : `${mat.label} · ${mat.genreLabel} → 仅收 ${matPtsCount} 张核心词句卡，不入精读库`;
              const libToggle = h('input', {
                type: 'checkbox',
                checked: Boolean(mat.includeInLibrary),
                'data-testid': 'qc-cl-mat-lib-toggle',
                'data-mat-idx': String(mIdx),
                onChange: () => {
                  mat.includeInLibrary = libToggle.checked;
                  renderPreview();
                },
              });
              return h(
                'div',
                { className: `qc-cl-mat-card${mat.includeInLibrary ? ' is-arg' : ' is-points-only'}`, 'data-testid': 'qc-cl-mat-card' },
                h(
                  'div',
                  { className: 'row-between', style: { gap: '8px', flexWrap: 'wrap', alignItems: 'center' } },
                  h(
                    'div',
                    { className: 'row', style: { gap: '6px', flexWrap: 'wrap', alignItems: 'center' } },
                    h('span', { className: `qc-meta-pill${mat.includeInLibrary ? ' is-green' : ' is-amber'}`, 'data-testid': 'qc-cl-mat-route' }, routeText),
                    mat.title && mat.title !== mat.label ? h('span', { className: 'muted', style: { fontSize: '12px' } }, mat.title) : null
                  ),
                  h(
                    'label',
                    { className: 'row', style: { gap: '5px', fontSize: '12.5px', cursor: 'pointer' } },
                    libToggle,
                    h('span', null, '收入精读库')
                  )
                ),
                mat.includeInLibrary && mat.structure?.summary
                  ? h('div', { className: 'qc-hint', style: { margin: '4px 0 0' } }, `论证核心：${mat.structure.summary}`)
                  : null
              );
            })
          )
        : null;

      previewHost.appendChild(h('div', { className: 'qc-cl-dual-preview stack' }, materialsPreviewBlock, structPreviewBlock, pointsPreviewBlock));
    }

    function renderSourceArea() {
      clear(sourceAreaHost);
      if (sourceMode === 'bank') {
        sourceAreaHost.appendChild(
          createDocPicker({
            subjectTab: 'classical',
            onPickDoc: ({ title, source, rawText, presetExtraction }) => {
              materialPlans = [];
              pointsMaterials = [];
              parsedGraph = null;
              parsedParagraphs = [];
              parsedPhysicalParagraphs = [];
              parsedAnalysisV3 = null;
              hasStructureResult = false;
              titleInput.value = title;
              sourceInput.value = source;
              rawTextarea.value = rawText;
              sourceMode = 'upload';
              renderSourceArea();
              runCleanAndFilter(presetExtraction?.points || []);
            },
            onPickFullText: ({ title, source, rawText, presetExtraction }) => {
              materialPlans = [];
              pointsMaterials = [];
              parsedGraph = null;
              parsedParagraphs = [];
              parsedPhysicalParagraphs = [];
              parsedAnalysisV3 = null;
              hasStructureResult = false;
              titleInput.value = title;
              sourceInput.value = source;
              rawTextarea.value = rawText;
              sourceMode = 'upload';
              renderSourceArea();
              runCleanAndFilter(presetExtraction?.points || []);
            },
          })
        );
      } else {
        sourceAreaHost.appendChild(createUploadDropBox({ textareaEl: rawTextarea }));
      }
    }

    /* ---------- 文言文「双勾选卡片 + 统一执行按钮 + 免 API 助手联动」引擎栏 ---------- */
    const clEngineWrap = h('div', { className: 'qc-engine-wrap stack', 'data-testid': 'qc-engine-bar' });
    const clNoApiPanel = h('div', {
      className: `qc-noapi-panel stack${engineMode === 'noapi' ? '' : ' hidden'}`,
      'data-testid': 'qc-noapi-panel',
    });

    // 当前解析勾选状态（默认两项同时选中）
    const clParseSel = { structure: true, vocab: true };
    let noApiBothDraft = '';
    let clParseBusy = false;

    const clParseHintEl = h('div', { className: 'qc-cl-parse-hint hidden', 'data-testid': 'qc-cl-parse-hint', role: 'status' }, CLASSICAL_PARSE_NONE_HINT);
    const clParseStatusEl = h('div', { className: 'qc-cl-parse-status hidden', 'data-testid': 'qc-cl-parse-status', role: 'status' });

    function makeParseCard(key, title, sub, testid) {
      const cb = h('input', {
        type: 'checkbox',
        checked: Boolean(clParseSel[key]),
        'data-testid': testid,
        onChange: () => {
          clParseSel[key] = cb.checked;
          syncParseUi();
        },
      });
      const card = h(
        'label',
        { className: `qc-cl-parse-card${clParseSel[key] ? ' is-on' : ''}`, 'data-testid': `${testid}-card` },
        cb,
        h('span', { className: 'qc-cl-parse-card-text' }, h('strong', null, title), h('span', null, sub))
      );
      return { card, cb };
    }

    const structCardObj = makeParseCard('structure', '文章结构分析', '生成网图并入精读库', 'qc-cl-parse-structure');
    const vocabCardObj = makeParseCard('vocab', '抽核心实词', '沉淀高频实词词句卡', 'qc-cl-parse-vocab');
    const clParseCards = h('div', { className: 'qc-cl-parse-cards', 'data-testid': 'qc-cl-parse-cards' }, structCardObj.card, vocabCardObj.card);

    const clNoApiPasteBox = h('textarea', {
      className: 'textarea qc-textarea qc-noapi-paste',
      rows: 3,
      'data-testid': 'qc-noapi-input',
      placeholder: '粘贴外部 AI 返回的 JSON（支持合并结构 / 单结构 / 单实词，自动识别），点下方「解析并回填」…',
      onInput: () => {
        const m = selectionToNoApiMode(clParseSel);
        if (m === 'points') noApiPointsDraft = clNoApiPasteBox.value;
        else if (m === 'both') noApiBothDraft = clNoApiPasteBox.value;
        else noApiStructureDraft = clNoApiPasteBox.value;
      },
    });

    const noApiHintEl = h('span', { className: 'qc-hint', 'data-testid': 'qc-cl-noapi-hint' });
    const noApiModeBadge = h('span', { className: 'qc-meta-pill is-green', 'data-testid': 'qc-cl-noapi-mode-badge' });
    const noApiTabStructBtn = h('button', {
      type: 'button',
      role: 'tab',
      className: 'qc-chip is-on',
      'data-testid': 'qc-cl-noapi-tab-structure',
      onClick: () => switchClNoApiMode('structure'),
    }, '结构网图 Prompt');
    const noApiTabPointsBtn = h('button', {
      type: 'button',
      role: 'tab',
      className: 'qc-chip',
      'data-testid': 'qc-cl-noapi-tab-points',
      onClick: () => switchClNoApiMode('points'),
    }, '核心实词 Prompt');
    const noApiTabBothBtn = h('button', {
      type: 'button',
      role: 'tab',
      className: 'qc-chip',
      'data-testid': 'qc-cl-noapi-tab-both',
      onClick: () => switchClNoApiMode('both'),
    }, '合并 Prompt（结构＋实词）');

    function buildCurrentNoApiPrompt() {
      const raw = rawTextarea.value.trim();
      const mode = selectionToNoApiMode(clParseSel);
      if (mode === 'points') return buildClassicalPointsPrompt(raw);
      const physMats = raw ? preparePhysicalMaterials(raw) : [];
      if (physMats.length === 1 && physMats[0].physicalParagraphs.length) {
        parsedPhysicalParagraphs = [...physMats[0].physicalParagraphs];
      }
      const opts = {
        structureType: selectedStructureKey || '',
        physicalParagraphs: physMats.length === 1 ? physMats[0].physicalParagraphs : null,
      };
      return mode === 'both' ? buildMergedClassicalPrompt(raw, opts) : buildClassicalStructurePrompt(raw, opts);
    }

    const noApiCopyBtn = h('button', {
      type: 'button',
      className: 'btn btn-outline btn-sm',
      'data-testid': 'qc-noapi-copy',
      onClick: async () => {
        const mode = selectionToNoApiMode(clParseSel);
        const promptText = buildCurrentNoApiPrompt();
        try {
          await navigator.clipboard.writeText(promptText);
          toast(
            mode === 'points'
              ? '已复制「核心实词 Prompt」（极简省 Token）！发给外部 AI 后将 JSON 贴回即可收词句卡'
              : mode === 'both'
                ? '已复制「合并 Prompt」！外部 AI 将输出 {"structure": …, "vocab": …} 一份 JSON，贴回即可同时回填网图与词句卡'
                : '已复制「结构网图 Prompt」（已显式锁死 [第1段]..[第N段]）！发给外部 AI 后将 JSON 贴回即可生成网图',
            'ok',
            3800
          );
        } catch {
          toast('复制失败，请检查浏览器剪贴板权限', 'err');
        }
      },
    }, '① 一键复制结构网图 Prompt');

    /** 按 JSON 实际内容自动分发回填（不依赖当前勾选状态；向下兼容旧版单结构 / 单实词 JSON） */
    function applyPastedClassicalJson(rawJson) {
      const det = detectClassicalPasteFormat(rawJson);
      if (det.kind === 'invalid') {
        toast(det.error || '无法解析粘贴内容，请确认是合法 JSON', 'err', 4200);
        return false;
      }
      if (det.kind === 'merged') {
        if (!det.structure && !det.vocab) {
          toast(det.warnings[0] || '合并 JSON 中没有可回填的内容', 'err', 4200);
          return false;
        }
        const done = [];
        const failed = [];
        if (det.structure) {
          if (applyClassicalStructureJson(JSON.stringify(det.structure))) done.push('文章结构');
          else failed.push('文章结构');
        }
        if (det.vocab) {
          if (applyClassicalPointsJson(JSON.stringify(det.vocab))) done.push('核心实词');
          else failed.push('核心实词');
        }
        const parts = [];
        if (done.length) parts.push(`已回填：${done.join('＋')}`);
        if (failed.length) parts.push(`回填失败：${failed.join('、')}`);
        if (det.warnings.length) parts.push(det.warnings.join('；'));
        toast(parts.join(' · '), failed.length || det.warnings.length ? 'info' : 'ok', 5200);
        return done.length > 0;
      }
      if (det.kind === 'structure') return applyClassicalStructureJson(rawJson);
      if (det.kind === 'vocab') return applyClassicalPointsJson(rawJson);
      // 无法识别：回退到当前勾选模式对应的单任务解析器（沿用原有报错）
      const mode = selectionToNoApiMode(clParseSel);
      return mode === 'points' ? applyClassicalPointsJson(rawJson) : applyClassicalStructureJson(rawJson);
    }

    const noApiApplyBtn = h('button', {
      type: 'button',
      className: 'btn btn-primary btn-sm',
      'data-testid': 'qc-noapi-apply',
      onClick: () => {
        const raw = clNoApiPasteBox.value.trim();
        if (!raw) {
          toast('请先粘贴外部 AI 返回的 JSON 结果', 'err');
          return;
        }
        applyPastedClassicalJson(raw);
      },
    }, '② 解析并回填（自动识别格式）');

    function syncClNoApiModeUi() {
      const mode = selectionToNoApiMode(clParseSel);
      const sel = resolveClassicalParseMode(clParseSel);
      clNoApiMode = mode;
      for (const [btn, key] of [[noApiTabStructBtn, 'structure'], [noApiTabPointsBtn, 'points'], [noApiTabBothBtn, 'both']]) {
        btn.classList.toggle('is-on', mode === key);
        btn.setAttribute('aria-selected', String(mode === key));
      }
      noApiModeBadge.textContent = `当前模式：${CLASSICAL_PARSE_SHORT[sel === 'none' ? 'structure' : sel]}`;
      noApiHintEl.textContent = mode === 'points'
        ? '核心实词通道（极简省 Token）：只筛 4~8 个实词/虚词/活用/句式，绝不覆盖结构网图'
        : mode === 'both'
          ? '全解析：复制一份合并 Prompt，外部 AI 返回 {"structure": …, "vocab": …}，一次粘贴同时回填网图与词句卡'
          : '结构网图通道（已锁死 [第1段]..[第N段]）：专注 5 大论证结构、全段高亮与分叉网图，不含实词';
      noApiCopyBtn.textContent = mode === 'points'
        ? '① 复制核心实词 Prompt'
        : mode === 'both' ? '① 复制合并 Prompt' : '① 复制结构网图 Prompt';
      clNoApiPasteBox.value = mode === 'points' ? noApiPointsDraft : mode === 'both' ? noApiBothDraft : noApiStructureDraft;
    }

    function switchClNoApiMode(nextMode) {
      const next = noApiModeToSelection(nextMode);
      clParseSel.structure = next.structure;
      clParseSel.vocab = next.vocab;
      syncParseUi();
    }

    let clAiRunBtn;
    let clNoApiToggleBtn;

    function syncParseUi() {
      const mode = resolveClassicalParseMode(clParseSel);
      structCardObj.card.classList.toggle('is-on', clParseSel.structure);
      structCardObj.cb.checked = clParseSel.structure;
      vocabCardObj.card.classList.toggle('is-on', clParseSel.vocab);
      vocabCardObj.cb.checked = clParseSel.vocab;
      const none = mode === 'none';
      clParseHintEl.classList.toggle('hidden', !none);
      if (clAiRunBtn) {
        clAiRunBtn.textContent = getClassicalParseButtonLabel(clParseSel);
        clAiRunBtn.disabled = none || clParseBusy;
        clAiRunBtn.dataset.mode = mode;
      }
      if (clNoApiToggleBtn) clNoApiToggleBtn.disabled = none;
      if (none) {
        clNoApiPanel.classList.add('hidden');
        if (clNoApiToggleBtn) clNoApiToggleBtn.classList.remove('is-on');
        if (engineMode === 'noapi') engineMode = 'none';
      } else {
        syncClNoApiModeUi();
      }
    }

    function openClNoApi(targetMode) {
      if (targetMode) {
        const next = noApiModeToSelection(targetMode);
        clParseSel.structure = next.structure;
        clParseSel.vocab = next.vocab;
      }
      if (resolveClassicalParseMode(clParseSel) === 'none') return;
      engineMode = 'noapi';
      clNoApiPanel.classList.remove('hidden');
      clNoApiToggleBtn.classList.add('is-on');
      syncParseUi();
    }

    clNoApiPanel.appendChild(
      h(
        'div',
        { className: 'qc-cl-noapi-tabs', role: 'tablist', 'data-testid': 'qc-cl-noapi-mode-switch' },
        noApiTabStructBtn,
        noApiTabPointsBtn,
        noApiTabBothBtn,
        noApiModeBadge
      )
    );
    clNoApiPanel.appendChild(h('div', { className: 'qc-noapi-head' }, noApiHintEl, noApiCopyBtn));
    clNoApiPanel.appendChild(clNoApiPasteBox);
    clNoApiPanel.appendChild(h('div', { className: 'qc-foot-actions' }, noApiApplyBtn));

    /** 原结构分析 AI 调用链路（仅取回 JSON 文本，回填由 apply 阶段统一完成） */
    async function fetchClassicalStructureRaw() {
      const raw = rawTextarea.value.trim();
      const physMats = raw ? preparePhysicalMaterials(raw) : [];
      if (physMats.length === 1 && physMats[0].physicalParagraphs.length) {
        parsedPhysicalParagraphs = [...physMats[0].physicalParagraphs];
      }
      const parts = [{
        text: buildClassicalStructurePrompt(raw, {
          structureType: selectedStructureKey || '',
          physicalParagraphs: physMats.length === 1 ? physMats[0].physicalParagraphs : null,
        }),
      }];
      for (let idx = 0; idx < uploadedImages.length; idx++) {
        const im = uploadedImages[idx];
        parts.push({ text: `【附图 ${idx + 1}：${im.role || '原篇图'}】` });
        parts.push(await buildInlineImagePart(im.blob));
      }
      const res = await callGemini({
        contents: [{ role: 'user', parts }],
        responseMimeType: 'application/json',
        temperature: 0.2,
      });
      if (!res.ok) throw new Error(res.error || 'AI 结构分析失败');
      return res.raw;
    }

    /** 原核心实词抽取 AI 调用链路 */
    async function fetchClassicalPointsRaw() {
      const parts = [{ text: buildClassicalPointsPrompt(rawTextarea.value.trim()) }];
      for (let idx = 0; idx < uploadedImages.length; idx++) {
        const im = uploadedImages[idx];
        parts.push({ text: `【附图 ${idx + 1}：${im.role || '原篇图'}】` });
        parts.push(await buildInlineImagePart(im.blob));
      }
      const res = await callGemini({
        contents: [{ role: 'user', parts }],
        responseMimeType: 'application/json',
        temperature: 0.2,
      });
      if (!res.ok) throw new Error(res.error || 'AI 抽核心实词失败');
      return res.raw;
    }

    async function runSelectedClassicalParse() {
      const mode = resolveClassicalParseMode(clParseSel);
      if (mode === 'none' || clParseBusy) return;
      if (!rawTextarea.value.trim() && !uploadedImages.length) {
        toast('请先拍照/传图或粘贴文言原文', 'err');
        return;
      }
      if (!settings.hasApiKey()) {
        openClNoApi();
        toast(`尚未配置 API Key，已为你展开免 API 助手（当前模式：${CLASSICAL_PARSE_SHORT[mode]}）`, 'info', 3600);
        return;
      }

      clParseBusy = true;
      clParseStatusEl.classList.add('hidden');
      clAiRunBtn.disabled = true;
      clAiRunBtn.textContent = mode === 'both'
        ? CLASSICAL_PARSE_BOTH_LOADING
        : mode === 'structure' ? 'AI 结构分析中…' : 'AI 抽实词中…';

      let result = null;
      try {
        result = await runClassicalParseTasks({
          selection: { ...clParseSel },
          structure: { fetch: fetchClassicalStructureRaw, apply: (raw) => applyClassicalStructureJson(raw) },
          vocab: { fetch: fetchClassicalPointsRaw, apply: (raw) => applyClassicalPointsJson(raw) },
        });
      } finally {
        clParseBusy = false;
        syncParseUi();
      }

      const summary = summarizeClassicalParseOutcome(result);
      if (result.allOk) {
        toast(summary.message, 'ok', 3800);
        return;
      }
      // 有失败项：保留成功项并明确提示，展开免 API 助手（对应失败项模式）作为兜底，状态条常驻说明如何仅重试失败项
      clParseStatusEl.textContent = summary.message;
      clParseStatusEl.classList.remove('hidden');
      toast(summary.message, 'err', 6000);
      if (result.allFailed) {
        const failedKey = result.failedKeys.length > 1 ? 'both' : (result.failedKeys[0] === 'vocab' ? 'points' : 'structure');
        openClNoApi(failedKey);
      }
    }

    clAiRunBtn = h('button', {
      type: 'button',
      className: 'btn btn-primary btn-sm qc-cl-run-btn',
      'data-testid': 'qc-cl-ai-run',
      onClick: runSelectedClassicalParse,
    }, getClassicalParseButtonLabel(clParseSel));

    clNoApiToggleBtn = h('button', {
      type: 'button',
      className: `btn btn-outline btn-sm${engineMode === 'noapi' ? ' is-on' : ''}`,
      'data-testid': 'qc-engine-noapi',
      onClick: () => {
        engineMode = engineMode === 'noapi' ? 'none' : 'noapi';
        clNoApiPanel.classList.toggle('hidden', engineMode !== 'noapi');
        clNoApiToggleBtn.classList.toggle('is-on', engineMode === 'noapi');
        syncParseUi();
      },
    }, '免 API 助手');

    const clManualLink = h('button', {
      type: 'button',
      className: 'link-btn qc-manual-link',
      'data-testid': 'qc-engine-manual',
      onClick: () => {
        engineMode = 'manual';
        clNoApiPanel.classList.add('hidden');
        clNoApiToggleBtn.classList.remove('is-on');
        if (rawTextarea.value.trim()) runCleanAndFilter(candidatePoints, '', { preserveExistingPoints: candidatePoints.length > 0 });
        else titleInput.focus();
      },
    }, '跳过 AI，手动直录');

    clEngineWrap.appendChild(clParseCards);
    clEngineWrap.appendChild(clParseHintEl);
    clEngineWrap.appendChild(
      h(
        'div',
        { className: 'qc-cl-action-row', 'data-testid': 'qc-cl-action-row' },
        h('div', { className: 'qc-cl-action-left' }, clAiRunBtn, clNoApiToggleBtn),
        clManualLink
      )
    );
    clEngineWrap.appendChild(clParseStatusEl);
    clEngineWrap.appendChild(clNoApiPanel);
    syncParseUi();

    /** 仅收核心词句卡入当天快刷 & 次日 4 轮 / 认知自测本（绝不写入精读库 passages） */
    const savePointsOnly = async () => {
      const selectedPts = candidatePoints
        .filter((_, idx) => checkedIdx.has(idx))
        .map((pt) => ({
          category: pt.category || 'shici',
          term: pt.term,
          sentence: pt.sentence || analyzedDoc?.paragraphs?.[0] || '',
          meaning: pt.meaning,
          misconception: pt.misconception || '',
        }));
      if (!selectedPts.length) {
        toast('暂无已勾选的核心词句卡，请先点击「AI 抽核心实词」或手动增补', 'info');
        return;
      }
      try {
        const saved = await saveClassicalPointsOnly(selectedPts, {
          sourceTitle: titleInput.value.trim() || extractCleanChineseTitle(rawTextarea.value.trim()) || '文言文核心考点',
          source: sourceInput.value.trim() || titleInput.value.trim(),
        });
        bus.emit('db:classical-changed');
        bus.emit('ledger:changed');
        toast(`已收录 ${saved.length} 张核心词句卡至当天快刷与次日 4 轮复习（未写入精读库）`, 'ok', 4200);
        close();
      } catch (err) {
        toast(`收录词句卡失败：${err?.message || err}`, 'err');
      }
    };

    /** 存入精读库并跳入精读室（严格保存锁定后的 physicalParagraphs + 校准后的 paragraphs + graph） */
    const saveClassical = async () => {
      const raw = rawTextarea.value.trim();
      if (!raw) {
        toast('请先粘贴或从文档库选取文言文正文', 'err');
        return;
      }
      if (!analyzedDoc) runCleanAndFilter(candidatePoints, '', { preserveExistingPoints: candidatePoints.length > 0 });
      const selectedPts = candidatePoints
        .filter((_, idx) => checkedIdx.has(idx))
        .map((pt) => ({
          category: pt.category || 'shici',
          term: pt.term,
          sentence: pt.sentence || analyzedDoc.paragraphs[0] || '',
          prompt: `请说出「${pt.term}」在此句中的意思（或翻译）`,
          meaning: pt.meaning,
          misconception: pt.misconception || '',
        }));

      try {
        const finalModel = selectedStructureKey || '';
        const plansToSave = materialPlans.length
          ? materialPlans.map((mat) => {
              const isSingle = materialPlans.length === 1;
              const matPhys = Array.isArray(mat.physicalParagraphs) && mat.physicalParagraphs.length
                ? mat.physicalParagraphs
                : (isSingle && parsedPhysicalParagraphs.length ? parsedPhysicalParagraphs : segmentClassicalPhysicalParagraphs(mat.text || raw));
              const matPts = isSingle
                ? selectedPts
                : (mat.points || [])
                    .filter((_, pIdx) => !mat.checkedIdx || mat.checkedIdx.has(pIdx))
                    .map((pt) => ({
                      category: pt.category || 'shici',
                      term: pt.term,
                      sentence: pt.sentence || mat.text.slice(0, 48),
                      prompt: `请说出「${pt.term}」在此句中的意思（或翻译）`,
                      meaning: pt.meaning,
                      misconception: pt.misconception || '',
                    }));
              return {
                ...mat,
                title: isSingle ? (titleInput.value.trim() || mat.title || '文言文精读篇目') : (mat.title || `${titleInput.value.trim() || '文言文'}·${mat.label}`),
                source: mat.source || sourceInput.value.trim(),
                structureType: mat.structureType || finalModel,
                genre: mat.isArgumentative ? 'argument' : (mat.genre || ''),
                structureModel: mat.structureType || finalModel || mat.genre || '',
                thesis: isSingle ? (parsedThesisObj || thesisInput.value.trim()) : (mat.structure?.thesisObj || mat.structure?.thesis || ''),
                thesisQuote: isSingle ? (thesisInput.value.trim() || parsedThesisObj?.quote || '') : (mat.structure?.thesisQuote || ''),
                thesisSummary: isSingle ? (parsedThesisObj?.summary || parsedSummary || '') : (mat.structure?.thesisSummary || ''),
                flowSummary: isSingle ? (threadInput.value.trim() || parsedFlowSummary) : (mat.structure?.flowSummary || mat.structure?.thread || ''),
                thread: isSingle ? (threadInput.value.trim() || parsedFlowSummary) : (mat.structure?.flowSummary || mat.structure?.thread || ''),
                summary: isSingle ? (parsedSummary || thesisInput.value.trim()) : (mat.structure?.summary || ''),
                flowChain: isSingle ? (parsedFlowChain.length ? parsedFlowChain : undefined) : mat.structure?.flowChain,
                physicalParagraphs: matPhys,
                paragraphs: isSingle ? (parsedParagraphs.length ? parsedParagraphs : undefined) : mat.structure?.paragraphs,
                graph: isSingle ? (parsedGraph || null) : (mat.structure?.graph || null),
                layers: isSingle ? (parsedLayers.length ? parsedLayers : undefined) : mat.structure?.layers,
                layerTitles: isSingle ? (parsedLayerTitles.length ? parsedLayerTitles : undefined) : mat.structure?.layerTitles,
                diagram: isSingle ? (parsedDiagram || null) : (mat.structure?.diagram || null),
                argumentGraph: isSingle ? (parsedArgumentGraph || null) : (mat.structure?.argumentGraph || null),
                boneProfile: isSingle ? (parsedBoneProfile || undefined) : (mat.structure?.boneProfile || undefined),
                skeleton: isSingle ? (parsedSkeleton || undefined) : (mat.structure?.skeleton || undefined),
                analysisV3: isSingle ? (parsedAnalysisV3 || mat.analysisV3 || undefined) : (mat.analysisV3 || mat.structure?.analysisV3 || undefined),
                points: matPts,
                text: matPhys.length ? matPhys.join('\n\n') : (mat.text || raw),
              };
            })
          : [
              {
                label: '全文',
                title: titleInput.value.trim() || extractCleanChineseTitle(raw) || '文言文精读篇目',
                source: sourceInput.value.trim(),
                structureType: finalModel,
                genre: 'argument',
                structureModel: finalModel,
                isArgumentative: true,
                includeInLibrary: true,
                thesis: parsedThesisObj || thesisInput.value.trim(),
                thesisQuote: thesisInput.value.trim() || parsedThesisObj?.quote || '',
                thesisSummary: parsedThesisObj?.summary || parsedSummary || '',
                flowSummary: threadInput.value.trim() || parsedFlowSummary,
                thread: threadInput.value.trim() || parsedFlowSummary,
                boneProfile: parsedBoneProfile || undefined,
                skeleton: parsedSkeleton || undefined,
                analysisV3: parsedAnalysisV3 || undefined,
                summary: parsedSummary || thesisInput.value.trim() || '',
                flowChain: parsedFlowChain.length ? parsedFlowChain : undefined,
                physicalParagraphs: parsedPhysicalParagraphs.length ? parsedPhysicalParagraphs : segmentClassicalPhysicalParagraphs(raw),
                paragraphs: parsedParagraphs.length ? parsedParagraphs : undefined,
                graph: parsedGraph || null,
                layers: parsedLayers.length ? parsedLayers : undefined,
                layerTitles: parsedLayerTitles.length ? parsedLayerTitles : undefined,
                diagram: parsedDiagram || null,
                argumentGraph: parsedArgumentGraph || null,
                points: selectedPts,
                text: (parsedPhysicalParagraphs.length ? parsedPhysicalParagraphs : segmentClassicalPhysicalParagraphs(raw)).join('\n\n') || raw,
              },
            ];

        const batchRes = await saveClassicalMaterialsBatch(plansToSave, {
          imageBlobs: uploadedImages.map((im) => im.blob).filter(Boolean),
          defaultTitle: titleInput.value.trim() || '文言文精读篇目',
          defaultSource: sourceInput.value.trim(),
        });

        bus.emit('db:classical-changed', batchRes.primaryPassage ? { passageId: batchRes.primaryPassage.id } : undefined);
        bus.emit('ledger:changed');

        if (batchRes.savedPassages.length > 0) {
          const libNames = batchRes.savedPassages.map((p) => `《${p.title}》`).join('、');
          const ptOnlyHint = batchRes.savedPointsOnly.length
            ? `；另 ${batchRes.savedPointsOnly.length} 张非议论词句卡仅入快刷与自测本`
            : '';
          const ptsHint = batchRes.totalPointsCount ? ` · 收录 ${batchRes.totalPointsCount} 个核心考点` : '';
          toast(`已存入精读库 ${libNames}${ptsHint}${ptOnlyHint}`, 'ok', 4200);
          close();
          location.hash = `#/read/study?id=${encodeURIComponent(batchRes.primaryPassage.id)}`;
        } else {
          toast(`已仅收录 ${batchRes.totalPointsCount} 张核心词句卡至当天快刷与认知自测本（非议论文未入精读库）`, 'ok', 4200);
          close();
        }
      } catch (err) {
        toast(`保存失败：${err?.message || err}`, 'err');
      }
    };

    const sourceTabs = createSourceTabs(() => renderSourceArea());
    renderSourceArea();

    bodyHost.appendChild(
      h(
        'div',
        { className: 'qc-pane stack' },
        sourceTabs,
        sourceAreaHost,
        clEngineWrap,
        h(
          'div',
          { className: 'qc-row-2' },
          h('label', { className: 'field' }, h('span', { className: 'field-label' }, '篇目标题'), titleInput),
          h('label', { className: 'field' }, h('span', { className: 'field-label' }, '论证结构判定'), structureSel)
        ),
        h('label', { className: 'field' }, h('span', { className: 'field-label' }, '出处（选填）'), sourceInput),
        h(
          'div',
          { className: 'row', style: { gap: '8px', flexWrap: 'wrap' } },
          h(
            'button',
            {
              type: 'button',
              className: 'btn btn-soft btn-sm',
              'data-testid': 'qc-cl-analyze',
              onClick: () => runCleanAndFilter(candidatePoints, '', { preserveExistingPoints: candidatePoints.length > 0 }),
            },
            '预切纯净正文与物理段号'
          )
        ),
        previewHost,
        h(
          'div',
          { className: 'qc-foot-actions' },
          h(
            'button',
            {
              type: 'button',
              className: 'btn btn-outline',
              'data-testid': 'qc-cl-save-points-only-foot',
              onClick: savePointsOnly,
            },
            '仅收词句卡（不入精读库）'
          ),
          h('button', { type: 'button', className: 'btn btn-primary', 'data-testid': 'qc-cl-submit', onClick: saveClassical }, '存入精读库并打开 →')
        )
      )
    );
  }

  /* ==================== 现代文智能录入工作台 ==================== */
  function renderModernWorkbench() {
    let annotations = [];
    let parsedTheme = null;
    let parsedEmotionSpectrum = null;
    let isSubmitting = false; // 防双击/重复提交锁：保存完成前拦截二次点击

    const titleInput = h('input', {
      type: 'text',
      className: 'input',
      'data-testid': 'qc-mod-title',
      placeholder: '文章标题（如：《故都的秋》或模考散文）',
    });
    const sourceInput = h('input', {
      type: 'text',
      className: 'input',
      'data-testid': 'qc-mod-source',
      placeholder: '作者 / 出处（选填）',
    });
    const rawTextarea = h('textarea', {
      className: 'textarea qc-textarea',
      rows: 4,
      'data-testid': 'qc-mod-raw',
      placeholder: '粘贴整篇现代文（完整保留自然段，可结合 AI/免 API 提取母题、情感色谱与语言反常细读卡）',
    });

    const sourceAreaHost = h('div', { className: 'qc-source-area' });
    const annListHost = h('div', { className: 'qc-mod-anns stack' });

    function addQuote(quote, meta = {}) {
      const clean = String(quote || '').trim();
      if (clean.length < 4) return;
      if (annotations.some((a) => a.quote === clean)) return;
      annotations.push(
        normalizeModernAnnotation(
          { ...meta, id: `qma-${Date.now().toString(36)}-${annotations.length + 1}`, quote: clean },
          Date.now(),
          annotations.length
        )
      );
      renderAnnList();
    }

    function applyModernJson(raw) {
      const parsed = parseModernScreenJson(raw);
      if (!parsed.ok) {
        toast(parsed.error || '现代文 JSON 解析失败，请检查粘贴内容', 'err');
        return;
      }
      const { theme, emotionSpectrum, annotations: aiAnns, clicheWarnings } = parsed.data;
      if (theme) parsedTheme = theme;
      if (emotionSpectrum) parsedEmotionSpectrum = emotionSpectrum;
      if (parsed.data.title && !titleInput.value.trim()) {
        titleInput.value = parsed.data.title;
      }
      let added = 0;
      for (const it of aiAnns) {
        if (it?.quote && !annotations.some((a) => a.quote === it.quote)) {
          addQuote(it.quote, { ...it, source: 'ai' });
          added += 1;
        }
      }
      if (!rawTextarea.value.trim() && aiAnns.length) {
        rawTextarea.value = aiAnns.map((it) => it.quote).filter(Boolean).join('\n\n');
      }
      renderAnnList();
      const clicheHint = clicheWarnings?.length ? ` · 提示：检测到空壳套话「${clicheWarnings.slice(0, 2).join('、')}」，建议手动精修` : '';
      toast(`已自动回填 ${added} 条结构化细读卡${parsedTheme ? ` + 母题「${parsedTheme.name}」` : ''}${clicheHint}`, 'ok', 4200);
    }

    function renderAnnList() {
      clear(annListHost);
      if (parsedTheme || parsedEmotionSpectrum) {
        annListHost.appendChild(
          h(
            'div',
            { className: 'qc-preview-meta' },
            parsedTheme ? h('span', { className: 'qc-meta-pill is-green' }, `母题：${parsedTheme.name}`) : null,
            parsedEmotionSpectrum?.axis
              ? h('span', { className: 'qc-meta-pill is-amber' }, `情感色谱：${parsedEmotionSpectrum.axis}${parsedEmotionSpectrum.shade ? ` · ${parsedEmotionSpectrum.shade}` : ''}`)
              : null
          )
        );
      }
      if (!annotations.length) {
        annListHost.appendChild(h('div', { className: 'qc-hint' }, '可直接存入后进现代文精读室先「盲读划句」，或点击上方「AI 自动诊断」「免 API 助手」一键生成九类语言反常细读卡。'));
        return;
      }
      annotations.forEach((ann, i) => {
        annListHost.appendChild(
          h(
            'div',
            { className: 'qc-mod-ann-item' },
            h(
              'div',
              { className: 'row-between', style: { gap: '8px', flexWrap: 'wrap' } },
              h(
                'div',
                { className: 'row', style: { gap: '6px', flexWrap: 'wrap' } },
                h('span', { className: `qc-meta-pill${ann.kind === 'anomaly' ? ' is-amber' : ' is-green'}` }, ann.anomalyCode || ann.anomalyName ? (getModernAnomalyLabel(ann.anomalyCode || ann.anomalyName) || '语言反常') : (ann.kind === 'anomaly' ? '语言反常' : '妙句'))
              ),
              h(
                'div',
                { className: 'row', style: { gap: '8px' } },
                h('button', { type: 'button', className: 'btn btn-ghost btn-sm', onClick: () => { annotations.splice(i, 1); renderAnnList(); } }, '移除')
              )
            ),
            h('div', { className: 'qc-mod-quote' }, `「${ann.quote}」`),
            ann.plainRewrite ? h('div', { className: 'qc-hint', style: { margin: 0 } }, `① 替换平话：${ann.plainRewrite}`) : null,
            ann.lossContrast || ann.comment ? h('div', { className: 'qc-hint', style: { margin: 0 } }, `② 对比损失：${ann.lossContrast || ann.comment}`) : null,
            ann.naming ? h('div', { className: 'qc-hint', style: { margin: 0 } }, `③ 命名：${ann.naming}`) : null
          )
        );
      });
    }

    function renderSourceArea() {
      clear(sourceAreaHost);
      if (sourceMode === 'bank') {
        sourceAreaHost.appendChild(
          createDocPicker({
            subjectTab: 'modern',
            onPickDoc: ({ title, source, rawText }) => {
              titleInput.value = title;
              sourceInput.value = source;
              rawTextarea.value = rawText;
              sourceMode = 'upload';
              renderSourceArea();
            },
            onPickFullText: ({ title, source, rawText }) => {
              titleInput.value = title;
              sourceInput.value = source;
              rawTextarea.value = rawText;
              sourceMode = 'upload';
              renderSourceArea();
            },
          })
        );
      } else {
        sourceAreaHost.appendChild(createUploadDropBox({ textareaEl: rawTextarea }));
      }
    }

    const engineBar = createEngineBar({
      getRawText: () => rawTextarea.value.trim(),
      onRunAi: async () => {
        const text = rawTextarea.value.trim();
        if (!text && !uploadedImages.length) {
          toast('请先拍照/传图或粘贴现代文正文', 'err');
          return;
        }
        try {
          const parts = [{ text: buildModernPreScreenPrompt(text) }];
          for (let idx = 0; idx < uploadedImages.length; idx++) {
            const im = uploadedImages[idx];
            parts.push({ text: `【附图 ${idx + 1}：${im.role || '原篇图'}】` });
            parts.push(await buildInlineImagePart(im.blob));
          }
          const res = await callGemini({
            contents: [{ role: 'user', parts }],
            responseMimeType: 'application/json',
            temperature: 0.3,
          });
          if (!res.ok) throw new Error(res.error || 'AI 诊断失败');
          applyModernJson(res.raw);
        } catch (err) {
          toast(`AI 筛选失败（${err?.message || err}），已为你展开「免 API 助手」（不再本地正则假初筛）`, 'err', 3800);
          engineBar.openNoApi?.();
        }
      },
      onApplyNoApiJson: applyModernJson,
      onManualFocus: () => titleInput.focus(),
    });

    const saveModern = () => {
      if (isSubmitting) return; // 防重复提交
      const text = rawTextarea.value.trim();
      if (!text) {
        toast('请先粘贴或选取现代文正文', 'err');
        return;
      }
      isSubmitting = true;
      try {
        const essay = createModernEssay({
          title: titleInput.value.trim(),
          source: sourceInput.value.trim(),
          rawText: text,
          annotations,
          theme: parsedTheme,
          emotionSpectrum: parsedEmotionSpectrum,
        });
        const res = upsertModernEssay(essay);
        if (!res.ok) {
          throw new Error('本地存储写入失败（可能超出浏览器配额），请清理后重试');
        }
        bus.emit('ledger:changed');
        toast(`已存入现代文《${essay.title}》（保留 ${essay.paragraphs.length} 段）`, 'ok');
        close();
        location.hash = `#/read/study?layer=modern&essayId=${encodeURIComponent(essay.id)}`;
      } catch (err) {
        toast(`保存失败：${err?.message || err}`, 'err', 4200);
        isSubmitting = false; // 保存失败放开锁，允许用户修正后重试
      }
    };

    const sourceTabs = createSourceTabs(() => renderSourceArea());
    renderSourceArea();
    renderAnnList();

    bodyHost.appendChild(
      h(
        'div',
        { className: 'qc-pane stack' },
        sourceTabs,
        sourceAreaHost,
        engineBar,
        h(
          'div',
          { className: 'qc-row-2' },
          h('label', { className: 'field' }, h('span', { className: 'field-label' }, '文章标题'), titleInput),
          h('label', { className: 'field' }, h('span', { className: 'field-label' }, '作者 / 出处'), sourceInput)
        ),
        annListHost,
        h(
          'div',
          { className: 'qc-foot-actions' },
          h('button', { type: 'button', className: 'btn btn-primary', 'data-testid': 'qc-mod-submit', onClick: saveModern }, '存入并打开现代文精读室 →')
        )
      )
    );
  }

  function renderBody() {
    clear(bodyHost);
    if (activeSubjectTab === 'classical') {
      renderClassicalWorkbench();
      return;
    }
    if (activeSubjectTab === 'modern') {
      renderModernWorkbench();
      return;
    }
    renderScienceWorkbench();
  }

  const onPaste = async (e) => {
    const items = e.clipboardData?.items || [];
    const imgs = [];
    for (const it of items) {
      if (it.type && it.type.startsWith('image/')) {
        const f = it.getAsFile();
        if (f) imgs.push(f);
      }
    }
    if (!imgs.length) return;
    e.preventDefault();
    await addUploadedFiles(imgs);
    if (activeDropBox?._refreshThumbs) {
      activeDropBox._refreshThumbs();
    }
    toast(`已粘贴图片（当前 ${uploadedImages.length}/2 张）`, 'ok');
  };

  const onKey = (e) => {
    if (e.key === 'Escape') close();
  };

  const modal = h(
    'div',
    {
      className: 'modal qc-modal qc-workbench-modal',
      role: 'dialog',
      'aria-modal': 'true',
      'aria-label': '智能录入台',
      'data-testid': 'quick-capture-modal',
    },
    h(
      'div',
      { className: 'modal-head qc-head' },
      h(
        'div',
        null,
        h('h3', { className: 'modal-title' }, '智能录入台'),
        h('div', { className: 'qc-subtitle' }, '拍照传图或直选题库 · AI / 免 API 双引擎 · A / B / C 精准定轨')
      ),
      h('button', {
        type: 'button',
        className: 'btn btn-ghost btn-icon',
        'aria-label': '关闭智能录入台',
        html: icon('close'),
        onClick: close,
      })
    ),
    subjectBar,
    h('div', { className: 'modal-body qc-modal-body' }, bodyHost)
  );

  function close() {
    document.removeEventListener('keydown', onKey);
    document.removeEventListener('paste', onPaste);
    revokeAllImages();
    scrim.classList.remove('is-open');
    modal.classList.remove('is-open');
    activeClose = null;
    setTimeout(() => {
      scrim.remove();
      wrap.remove();
    }, 220);
  }

  activeClose = close;
  scrim.addEventListener('click', close);
  document.addEventListener('keydown', onKey);
  document.addEventListener('paste', onPaste);

  renderSubjectBar();
  renderBody();

  wrap.appendChild(modal);
  root.appendChild(scrim);
  root.appendChild(wrap);
  requestAnimationFrame(() => {
    scrim.classList.add('is-open');
    modal.classList.add('is-open');
  });

  return { close };
}
