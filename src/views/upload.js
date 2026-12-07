/**
 * 「教我做题」上传工作台（APP_SPEC §4）
 * Tab 1 · 传图即学（API）：虚线 + 拖放区、全局 Ctrl+V、拍照 / 相册·文件、参考答案折叠槽、
 *        PDF.js 多页选页、框选裁剪、Canvas 自动压缩（最长边 1600px / JPEG 0.85）、Gemini 直传
 * Tab 2 · 免 API 粘贴：复制完整 System Prompt（自动附知识库命中片段）、safeParsePhysicsJSON 容错解析与渲染
 */
import { h, clear, copyText, uid } from '../core/dom.js';
import { settings } from '../core/settings.js';
import { safeParsePhysicsJSON } from '../core/safe-json.js';
import { buildSolvePrompt } from '../core/prompts.js';
import { compressImage, formatSize } from '../core/image-utils.js';
import { ingestProblem } from '../core/ingest.js';
import { detectQuestionsViaApi, generateProblemViaApi } from '../core/gemini.js';
import { retrieveSnippets, getKbIndex } from '../core/kb.js';
import { inferTagsFromText } from '../core/boards.js';
import { SUBJECTS, inferSubject } from '../core/schema.js';
import {
  getAllMdBooks,
  seedDemoClassicalBook,
  queryMdBookSlice,
  getQuestionNumbersInRange,
  saveQuestionSliceToBank,
  convertFileToMarkdownBook,
  saveMdBook,
  formatBytes,
} from '../core/md-books.js?v=5';
import { icon } from '../components/icons.js';
import { toast } from '../components/toast.js';
import { openSettingsDrawer } from '../components/settings-drawer.js';
import { openPdfPicker } from '../components/pdf-picker.js';
import { openCropper } from '../components/cropper.js';
import { openQueueModal } from '../components/queue-modal.js';

const MAX_FILES = 10;

export async function renderUploadView(rootEl) {
  let activeTab = location.hash.includes('tab=ebook') ? 'ebook' : 'api';
  const items = []; // { id, name, blob, url, size, origSize }
  let refImage = null; // { blob, url, size }
  let pasteImage = null; // { blob, url, size, name }
  let submitting = false;
  let abortCtrl = null;
  let promptSubject = 'auto'; // 'auto' | 'physics' | 'math' | 'english' | 'chinese'
  let disposed = false;
  let textFoldOpen = false;

  await seedDemoClassicalBook();
  let mdBooks = await getAllMdBooks();
  const initBook = mdBooks[0] || null;
  const initPage = initBook?.pages?.[0]?.printedPage ?? 1;
  const bookState = {
    selectedBookId: initBook?.id || '',
    startPage: initPage,
    endPage: initPage,
    selectedQNum: '',
    savingQ: false,
    importing: false,
  };

  function getSelectedBook() {
    return mdBooks.find((b) => b.id === bookState.selectedBookId) || mdBooks[0] || null;
  }

  function syncDefaultQNum() {
    const book = getSelectedBook();
    const qNums = getQuestionNumbersInRange(book, bookState.startPage, bookState.endPage);
    if (!qNums.includes(bookState.selectedQNum)) {
      bookState.selectedQNum = qNums[0] || '';
    }
    return qNums;
  }
  syncDefaultQNum();

  const tabApiBtn = h('button', { type: 'button', role: 'tab', 'data-testid': 'tab-photo', onClick: () => switchTab('api') }, h('span', { html: icon('camera'), style: { display: 'inline-flex' } }), '拍照 / 传图');
  const tabBookBtn = h('button', { type: 'button', role: 'tab', 'data-testid': 'tab-ebook', onClick: () => switchTab('ebook') }, h('span', { html: icon('book'), style: { display: 'inline-flex' } }), '电子书选题');
  const tabPasteBtn = h('button', { type: 'button', role: 'tab', 'data-testid': 'tab-paste', onClick: () => switchTab('paste') }, h('span', { html: icon('paste'), style: { display: 'inline-flex' } }), '免 API 粘贴');
  const panelHost = h('div');

  const bookImportInput = h('input', {
    type: 'file',
    accept: '.md,.zip,.txt,text/markdown,application/zip,text/plain',
    className: 'sr-only',
    'data-testid': 'up-book-import-input',
  });
  bookImportInput.addEventListener('change', async () => {
    const f = bookImportInput.files?.[0];
    bookImportInput.value = '';
    if (!f || bookState.importing) return;
    bookState.importing = true;
    renderCurrentTab();
    try {
      const converted = await convertFileToMarkdownBook(f, { subject: 'chinese' });
      const saved = await saveMdBook(converted);
      mdBooks = await getAllMdBooks();
      bookState.selectedBookId = saved.id;
      const p0 = saved.pages?.[0]?.printedPage ?? 1;
      bookState.startPage = p0;
      bookState.endPage = p0;
      syncDefaultQNum();
      toast(`已导入电子书《${saved.bookName}》（共 ${saved.pageCount} 页）`, 'ok', 3200);
    } catch (err) {
      console.error('[import mineru book]', err);
      toast(`导入失败：${err?.message || err}`, 'err', 4500);
    } finally {
      bookState.importing = false;
      renderCurrentTab();
    }
  });

  const cameraInput = h('input', { type: 'file', accept: 'image/*', capture: 'environment', className: 'sr-only', 'data-testid': 'camera-input' });
  const albumInput = h('input', { type: 'file', accept: 'image/*,.pdf,application/pdf', multiple: true, className: 'sr-only', 'data-testid': 'album-input' });
  const refInput = h('input', { type: 'file', accept: 'image/*', className: 'sr-only', 'data-testid': 'ref-input' });
  const pasteImgInput = h('input', { type: 'file', accept: 'image/*', className: 'sr-only', 'data-testid': 'paste-img-input' });

  const textProblemArea = h('textarea', {
    className: 'textarea',
    rows: 3,
    placeholder: '可选：不方便传图时，直接在这里输入或粘贴题干文字…',
    'aria-label': '纯文字输题',
  });
  const jsonInputArea = h('textarea', {
    className: 'textarea',
    rows: 7,
    style: { fontFamily: 'var(--mono)', fontSize: '12.5px' },
    placeholder: '把 Gemini 网页版生成的 JSON（可直接含 ```json 围栏）粘贴到这里…',
    'aria-label': 'Gemini 返回的 JSON',
    'data-testid': 'json-input',
  });
  const jsonErrorSlot = h('div');
  const kbTextInput = h('input', {
    type: 'text',
    className: 'input',
    placeholder: '可选：输入题目关键词/题干片段，自动匹配你的知识库笔记',
    'aria-label': '知识库匹配关键词',
    'data-testid': 'kb-text-input',
  });
  const matchSlot = h('div', { className: 'kb-match', 'data-testid': 'kb-match' });

  // ---------- 文件处理 ----------
  function revoke(it) {
    if (it?.url) URL.revokeObjectURL(it.url);
  }

  async function addImageBlob(file, name) {
    if (items.length >= MAX_FILES) {
      toast(`单次最多添加 ${MAX_FILES} 张图片`, 'err');
      return false;
    }
    try {
      const c = await compressImage(file);
      items.push({
        id: uid('f'),
        name: name || file.name || '粘贴截图.jpg',
        blob: c.blob,
        url: URL.createObjectURL(c.blob),
        size: c.size,
        origSize: file.size,
      });
      return true;
    } catch (err) {
      toast(`${name || file.name || '图片'}：${err.message}`, 'err');
      return false;
    }
  }

  async function addFiles(fileList) {
    const files = Array.from(fileList || []);
    let added = 0;
    let saved = 0;
    for (const f of files) {
      const isPdf = f.type === 'application/pdf' || /\.pdf$/i.test(f.name);
      if (isPdf) {
        const pages = await openPdfPicker(f);
        if (!pages) continue;
        for (const p of pages) {
          if (items.length >= MAX_FILES) {
            toast(`已达 ${MAX_FILES} 张上限，剩余页面未导入`, 'err');
            break;
          }
          items.push({ id: uid('f'), name: p.name, blob: p.blob, url: URL.createObjectURL(p.blob), size: p.size, origSize: 0 });
          added++;
        }
      } else if (f.type.startsWith('image/')) {
        const before = items.length;
        if (await addImageBlob(f)) {
          added++;
          saved += Math.max(0, f.size - items[before].size);
        }
      }
    }
    if (disposed) return;
    if (added > 0) {
      renderCurrentTab();
      toast(saved > 1024 ? `已加入 ${added} 张，自动压缩节省 ${formatSize(saved)}` : `已加入 ${added} 张题目图片`, 'ok');
    }
  }

  cameraInput.addEventListener('change', () => { addFiles(cameraInput.files); cameraInput.value = ''; });
  albumInput.addEventListener('change', () => { addFiles(albumInput.files); albumInput.value = ''; });

  refInput.addEventListener('change', async () => {
    const f = refInput.files?.[0];
    refInput.value = '';
    if (!f || !f.type.startsWith('image/')) return;
    try {
      const c = await compressImage(f);
      revoke(refImage);
      refImage = { blob: c.blob, url: URL.createObjectURL(c.blob), size: c.size };
      renderCurrentTab();
      toast('已附带参考答案校验图（仅后台核对，绝不剧透）', 'ok');
    } catch (err) {
      toast(err.message, 'err');
    }
  });

  async function setPasteImage(f) {
    try {
      const c = await compressImage(f);
      revoke(pasteImage);
      pasteImage = { blob: c.blob, url: URL.createObjectURL(c.blob), size: c.size, name: f.name || '粘贴原题图.jpg' };
      renderCurrentTab();
    } catch (err) {
      toast(err.message, 'err');
    }
  }
  pasteImgInput.addEventListener('change', () => {
    const f = pasteImgInput.files?.[0];
    pasteImgInput.value = '';
    if (f && f.type.startsWith('image/')) setPasteImage(f);
  });

  // 全局 Ctrl+V 粘贴截图
  const onGlobalPaste = (e) => {
    const active = document.activeElement;
    const inTextField = active && (active.tagName === 'TEXTAREA' || active.tagName === 'INPUT') && active.dataset.pasteTarget !== 'image';
    const imgItem = Array.from(e.clipboardData?.items || []).find((it) => it.type.startsWith('image/'));
    if (!imgItem) return;
    if (inTextField) return;
    const f = imgItem.getAsFile();
    if (!f) return;
    e.preventDefault();
    if (activeTab === 'api') {
      addFiles([f]);
    } else {
      setPasteImage(f);
      toast('已粘贴原题展示图', 'ok');
    }
  };
  document.addEventListener('paste', onGlobalPaste);

  async function cropItem(item) {
    const res = await openCropper(item.blob, { title: `框选裁剪：${item.name}` });
    if (!res || disposed) return;
    const base = item.name.replace(/\.[a-z0-9]+$/i, '');
    if (res.mode === 'replace') {
      revoke(item);
      item.blob = res.blob;
      item.url = URL.createObjectURL(res.blob);
      item.size = res.size;
      toast('已替换为裁剪后的单题图', 'ok');
    } else {
      if (items.length >= MAX_FILES) {
        toast(`已达 ${MAX_FILES} 张上限`, 'err');
        return;
      }
      const idx = items.indexOf(item);
      const n = items.filter((x) => x.name.startsWith(`${base} · 裁剪`)).length + 1;
      items.splice(idx + 1, 0, {
        id: uid('f'),
        name: `${base} · 裁剪${n}.jpg`,
        blob: res.blob,
        url: URL.createObjectURL(res.blob),
        size: res.size,
        origSize: 0,
      });
      toast('已保存为新图，原图保留，可继续框选下一题', 'ok');
    }
    renderCurrentTab();
  }

  // ---------- Tab 1 ----------
  async function submitApi() {
    if (items.length === 0 && !textProblemArea.value.trim()) {
      toast('请先选择、拖拽或 Ctrl+V 粘贴至少一张题目图片（或输入题干文字）', 'err');
      return;
    }
    if (!settings.hasApiKey()) {
      toast('尚未配置 Gemini API Key：可在「设置」填写，或切换到「免 API 粘贴」零配置体验', 'info', 4200);
      openSettingsDrawer();
      return;
    }
    submitting = true;
    abortCtrl = new AbortController();
    renderCurrentTab();
    try {
      const text = textProblemArea.value;
      // Step 1: 轻量 OCR 识图并判定单题/多题及题型（大题/小题）
      const det = await detectQuestionsViaApi({
        images: items.map((i) => i.blob),
        text,
        signal: abortCtrl.signal,
      });

      if (det.ok && Array.isArray(det.questions) && det.questions.length > 1) {
        submitting = false;
        abortCtrl = null;
        if (!disposed) renderCurrentTab();
        await openQueueModal({ questions: det.questions, items, refImage });
        return;
      }

      // 单题（或识别失败直接回退单题拆解）：按自动识别学科隔离召回本地知识库片段
      const hint = det.ok && det.questions?.[0] ? det.questions[0] : null;
      const detectedSubj = hint ? inferSubject(hint) : 'auto';
      const queryText = [text, hint?.title || '', hint?.ocrText || ''].join(' ').trim();
      const hintTags = Array.from(new Set([...(hint?.modules || []), ...inferTagsFromText(queryText, detectedSubj)]));
      const [snips, idx] = await Promise.all([
        retrieveSnippets({ subject: detectedSubj, tags: hintTags, text: queryText }),
        getKbIndex(12, detectedSubj),
      ]);

      const res = await generateProblemViaApi({
        images: items.map((i) => i.blob),
        refImage: refImage?.blob || null,
        text,
        subject: detectedSubj,
        questionHint: hint,
        kbSnippets: snips,
        kbIndex: idx,
        signal: abortCtrl.signal,
      });
      if (!res.ok) {
        toast(res.error, 'err', 6000);
        if (res.raw) console.warn('[gemini raw]', res.raw.slice(0, 500));
        return;
      }
      const id = await ingestProblem(res.data, items, { source: 'API 直传' });
      toast(snips.length ? `拆解完成（已引用 ${snips.length} 条个人笔记），正在打开精析页…` : '识别与拆解完成，正在打开互动精析页…', 'ok');
      location.hash = `#/learn/${encodeURIComponent(id)}`;
    } catch (err) {
      console.error('[submitApi]', err);
      toast(`提交失败：${err?.message || err}`, 'err', 5000);
    } finally {
      submitting = false;
      abortCtrl = null;
      if (!disposed) renderCurrentTab();
    }
  }

  function renderApiTab() {
    const dz = h('div', {
      className: `dropzone${items.length ? ' has-files' : ''}`,
      tabindex: '0',
      'data-testid': 'dropzone',
      onDragover: (e) => { e.preventDefault(); dz.classList.add('is-drag'); },
      onDragleave: () => dz.classList.remove('is-drag'),
      onDrop: (e) => {
        e.preventDefault();
        dz.classList.remove('is-drag');
        addFiles(e.dataTransfer?.files);
      },
      onClick: (e) => {
        if (!items.length && e.target.closest('button') === null) albumInput.click();
      },
      onKeydown: (e) => {
        if (!items.length && (e.key === 'Enter' || e.key === ' ')) { e.preventDefault(); albumInput.click(); }
      },
    });

    if (items.length === 0) {
      dz.appendChild(h('div', { className: 'dz-plus', html: icon('plus') }));
      dz.appendChild(h('div', { className: 'dz-main' }, '把题目图片拖到这里，或直接 Ctrl+V 粘贴截图'));
      dz.appendChild(h('div', { className: 'dz-sub' }, '也可以点击下方按钮拍照或从相册选择（支持多图与多页 PDF，自动压缩）'));
    } else {
      dz.appendChild(
        h(
          'div',
          { className: 'thumbs' },
          ...items.map((item) =>
            h(
              'div',
              { className: 'thumb', dataset: { name: item.name } },
              h('img', { src: item.url, alt: item.name }),
              h('span', { className: 'thumb-size' }, formatSize(item.size)),
              h('button', {
                type: 'button',
                className: 'thumb-x',
                'aria-label': `删除 ${item.name}`,
                title: '移除',
                html: icon('close'),
                onClick: (e) => {
                  e.stopPropagation();
                  revoke(item);
                  items.splice(items.indexOf(item), 1);
                  renderCurrentTab();
                },
              }),
              h('button', {
                type: 'button',
                className: 'thumb-crop',
                'aria-label': `框选裁剪 ${item.name}`,
                title: '框选裁剪单题',
                html: icon('crop'),
                onClick: (e) => { e.stopPropagation(); cropItem(item); },
              })
            )
          ),
          items.length < MAX_FILES
            ? h('button', { type: 'button', className: 'thumb-add', onClick: () => albumInput.click() }, h('div', null, h('span', { html: icon('plus') }), '继续添加'))
            : null
        )
      );
    }

    const submitBtn = h(
      'button',
      {
        type: 'button',
        className: `btn btn-primary${submitting ? ' is-busy' : ''}`,
        disabled: submitting,
        'data-testid': 'submit-btn',
        onClick: submitApi,
      },
      submitting ? '识别与判定中...' : '提交题目'
    );

    const refSlot = h(
      'div',
      { className: 'ref-slot' },
      ...(refImage
        ? [
            h('img', { src: refImage.url, alt: '参考答案校验图' }),
            h('span', { className: 'grow' }, `已附带参考答案图（${formatSize(refImage.size)}，仅后台核对公式与临界结论，绝不剧透）`),
            h('button', { type: 'button', className: 'btn btn-ghost btn-sm', onClick: () => { revoke(refImage); refImage = null; renderCurrentTab(); } }, '移除'),
          ]
        : [
            h('span', { className: 'grow' }, '上传标准答案或解析截图，AI 仅在后台验算核对，前台绝不剧透（也支持聚焦此处后 Ctrl+V 粘贴）'),
            h('button', { type: 'button', className: 'btn btn-outline btn-sm', onClick: () => refInput.click() }, '选择答案图'),
          ])
    );
    refSlot.tabIndex = 0;
    refSlot.addEventListener('paste', async (e) => {
      const it = Array.from(e.clipboardData?.items || []).find((x) => x.type.startsWith('image/'));
      if (!it) return;
      e.preventDefault();
      e.stopPropagation();
      const f = it.getAsFile();
      if (!f) return;
      const c = await compressImage(f);
      revoke(refImage);
      refImage = { blob: c.blob, url: URL.createObjectURL(c.blob), size: c.size };
      renderCurrentTab();
      toast('已粘贴参考答案图', 'ok');
    });

    return h(
      'section',
      { className: 'card card-pad upload-card' },
      h(
        'div',
        { className: 'card-head' },
        h('h2', { className: 'card-title' }, '上传题目（全学科自动分科）'),
        h('span', { className: 'card-sub' }, `支持物理/数学/英语/语文多图与 PDF · 已添加 ${items.length}/${MAX_FILES}`)
      ),
      h('p', { className: 'upload-desc' }, '传图后 AI 自动识别学科（物理/数学/英语/语文）与大题/小题并切换专属拆题与画图引擎；支持 Ctrl+V 粘贴截图、多页 PDF 选页与框选裁图。'),
      dz,
      h(
        'div',
        { className: 'upload-folds' },
        h('details', { className: 'fold', 'data-testid': 'ref-fold' }, h('summary', null, '+ 附带参考答案/解析图（可选，仅后台核对公式与临界结论，绝不剧透）'), refSlot),
        h('details', { className: 'fold', open: textFoldOpen || Boolean(textProblemArea.value.trim()) }, h('summary', null, '+ 纯文字输题（无图或从电子书带入）'), h('div', { style: { padding: '6px 0 10px' } }, textProblemArea))
      ),
      h(
        'div',
        { className: 'upload-actions' },
        h(
          'div',
          { className: 'left' },
          h('button', { type: 'button', className: 'btn btn-outline', 'data-testid': 'camera-btn', onClick: () => cameraInput.click() }, h('span', { html: icon('camera'), style: { display: 'inline-flex' } }), '拍照'),
          h('button', { type: 'button', className: 'btn btn-outline', 'data-testid': 'album-btn', onClick: () => albumInput.click() }, h('span', { html: icon('image'), style: { display: 'inline-flex' } }), '相册 / 文件')
        ),
        submitBtn
      ),
      !settings.hasApiKey()
        ? h(
            'p',
            { className: 'upload-hint' },
            '当前未配置 API Key。你可以先整理好题图，',
            h('button', { type: 'button', className: 'link-btn', onClick: () => openSettingsDrawer() }, '去设置填写 Key'),
            '，或切换到「免 API 粘贴」继续。'
          )
        : null
    );
  }

  // ---------- Tab 2: 方式二 · 从电子书直接选题 ----------
  function renderBookTab() {
    const curBook = getSelectedBook();
    const availQNums = syncDefaultQNum();

    const bookSelect = h(
      'select',
      {
        className: 'input',
        'data-testid': 'up-book-select',
        onChange: (e) => {
          bookState.selectedBookId = e.target.value;
          const b = getSelectedBook();
          const p0 = b?.pages?.[0]?.printedPage ?? 1;
          bookState.startPage = p0;
          bookState.endPage = p0;
          syncDefaultQNum();
          renderCurrentTab();
        },
      },
      ...mdBooks.map((b) =>
        h(
          'option',
          { value: b.id, selected: b.id === (curBook?.id || '') },
          `${b.bookName}（${b.pageCount || b.pages?.length || 0} 页 · ${formatBytes(b.markdownSize || 0)}）`
        )
      )
    );

    const startInp = h('input', {
      type: 'number',
      className: 'input wb-num-inp',
      min: '1',
      value: String(bookState.startPage),
      'data-testid': 'up-range-start',
      onChange: (e) => {
        const v = Math.max(1, Number(e.target.value) || 1);
        bookState.startPage = v;
        if (bookState.endPage < v) bookState.endPage = v;
        syncDefaultQNum();
        renderCurrentTab();
      },
    });

    const endInp = h('input', {
      type: 'number',
      className: 'input wb-num-inp',
      min: '1',
      value: String(bookState.endPage),
      'data-testid': 'up-range-end',
      onChange: (e) => {
        const v = Math.max(bookState.startPage, Number(e.target.value) || bookState.startPage);
        bookState.endPage = v;
        syncDefaultQNum();
        renderCurrentTab();
      },
    });

    const qSelect = h(
      'select',
      {
        className: 'input',
        'data-testid': 'up-question-select',
        onChange: (e) => {
          bookState.selectedQNum = e.target.value;
          renderCurrentTab();
        },
      },
      ...(availQNums.length
        ? availQNums.map((qn) => h('option', { value: qn, selected: bookState.selectedQNum === qn }, `第 ${qn} 题`))
        : [h('option', { value: '' }, '该页码范围内未识别到题号（可录整页）')])
    );

    const getSlice = () => {
      if (!curBook) {
        toast('请先选择一本书', 'info');
        return null;
      }
      const pageExpr =
        Number(bookState.endPage) > Number(bookState.startPage)
          ? `${bookState.startPage}-${bookState.endPage}`
          : String(bookState.startPage);
      const slice = queryMdBookSlice(curBook, { pageExpr, questionNum: bookState.selectedQNum });
      if (!slice.ok) {
        toast(slice.error, 'info', 3500);
        return null;
      }
      return slice;
    };

    const pageRangeHint = curBook?.pages?.length
      ? `本书已有页码：第 ${curBook.pages.map((p) => p.printedPage).join('、')} 页`
      : '请先导入 MinerU 压缩后的电子书（.md / .zip）';

    return h(
      'section',
      { className: 'card card-pad upload-card', 'data-testid': 'up-book-panel' },
      h(
        'div',
        { className: 'row-between', style: { gap: '8px', flexWrap: 'wrap', marginBottom: '12px' } },
        h(
          'div',
          null,
          h('h2', { className: 'card-title' }, '从电子书直接选题（数学 / 物理 / 英语 / 语文通用）'),
          h('p', { className: 'muted', style: { margin: '4px 0 0', fontSize: '13px' } }, pageRangeHint)
        ),
        h(
          'button',
          {
            type: 'button',
            className: 'btn btn-outline btn-sm',
            disabled: bookState.importing,
            'data-testid': 'up-import-book-btn',
            onClick: () => bookImportInput.click(),
          },
          bookState.importing ? '正在导入…' : '+ 导入 MinerU 书 (.md / .zip)'
        )
      ),
      h(
        'div',
        { className: 'up-book-grid' },
        h('div', { className: 'wb-field up-book-full' }, h('label', null, '选择电子书'), bookSelect),
        h(
          'div',
          { className: 'wb-field' },
          h('label', null, '页码范围'),
          h(
            'div',
            { className: 'up-page-range', 'data-testid': 'up-page-range' },
            h('span', { className: 'muted', style: { fontSize: '13px' } }, '从第'),
            startInp,
            h('span', { className: 'muted', style: { fontSize: '13px' } }, '页到第'),
            endInp,
            h('span', { className: 'muted', style: { fontSize: '13px' } }, '页')
          )
        ),
        h('div', { className: 'wb-field' }, h('label', null, '选择第几题'), qSelect)
      ),
      h(
        'div',
        { className: 'row-between', style: { gap: '10px', flexWrap: 'wrap', marginTop: '14px' } },
        h(
          'div',
          { className: 'row', style: { gap: '10px', flexWrap: 'wrap' } },
          h(
            'button',
            {
              type: 'button',
              className: 'btn btn-primary',
              disabled: bookState.savingQ || !curBook,
              'data-testid': 'up-book-to-bank-btn',
              onClick: async () => {
                if (bookState.savingQ) return;
                const slice = getSlice();
                if (!slice) return;
                bookState.savingQ = true;
                renderCurrentTab();
                try {
                  const cfg = settings.get();
                  const subj = curBook.subject || 'auto';
                  if (cfg.apiKey) {
                    toast('正在调用 AI 深度分析并生成解析，请稍候…', 'info', 4000);
                    const tags = inferTagsFromText(slice.text);
                    const [snips, idx] = await Promise.all([
                      retrieveSnippets({ text: slice.text, tags, subject: subj, limit: 3 }).catch(() => []),
                      getKbIndex(10, subj).catch(() => []),
                    ]);
                    const res = await generateProblemViaApi({
                      images: [],
                      text: slice.text,
                      subject: subj,
                      kbSnippets: snips,
                      kbIndex: idx,
                    });
                    if (res.ok && res.data) {
                      const qMeta = slice.questionMeta;
                      if (qMeta?.fingerprint) res.data.fingerprint = qMeta.fingerprint;
                      if (qMeta?.vectorSvg && res.data.problem && !res.data.problem.visual) {
                        res.data.problem.visual = { type: 'svg', svg: qMeta.vectorSvg };
                      }
                      const srcLabel = `${slice.bookName} 第${slice.printedPages.join('–')}页${slice.questionNum ? ` 第${slice.questionNum}题` : ''}`;
                      const id = await ingestProblem(res.data, [], { source: srcLabel });
                      toast('AI 解析完成并已加入题库，正在打开精析页…', 'ok', 3200);
                      location.hash = `#/learn/${encodeURIComponent(id)}`;
                      return;
                    }
                    toast(`AI 解析未成功（${res.error || '未知错误'}），已先保存原书内容`, 'info', 4500);
                  }
                  const rec = await saveQuestionSliceToBank(slice, { subject: curBook.subject || 'chinese' });
                  toast(
                    cfg.apiKey
                      ? `已录入：《${rec.title}》`
                      : `已录入《${rec.title}》（未填 API Key，已提取原书内容；填写 Key 后可自动 AI 解析）`,
                    'ok',
                    3800
                  );
                  location.hash = `#/learn/${encodeURIComponent(rec.id)}`;
                } catch (err) {
                  console.error('[analyzeAndSaveSlice]', err);
                  toast(`分析录入失败：${err?.message || err}`, 'err', 4500);
                } finally {
                  bookState.savingQ = false;
                  if (!disposed) renderCurrentTab();
                }
              },
            },
            bookState.savingQ
              ? '正在分析并加入题库…'
              : bookState.selectedQNum
                ? `分析并加入第 ${bookState.selectedQNum} 题`
                : '分析并加入所选页'
          ),
          h(
            'button',
            {
              type: 'button',
              className: 'btn btn-outline',
              disabled: !curBook,
              'data-testid': 'up-book-to-solve-btn',
              onClick: () => {
                const slice = getSlice();
                if (!slice) return;
                textProblemArea.value = slice.text;
                textFoldOpen = true;
                activeTab = 'api';
                renderCurrentTab();
                toast(`已将《${slice.bookName}》第 ${slice.printedPages.join('–')} 页${slice.questionNum ? ` 第 ${slice.questionNum} 题` : ''}带入下方，点「提交题目」即可讲解！`, 'ok', 3600);
              },
            },
            '带入 AI 讲解'
          )
        ),
        h('a', { href: '#/read', className: 'muted', style: { fontSize: '13px', textDecoration: 'underline' } }, '文言文核心考点提取请去「带我精读」→')
      )
    );
  }

  // ---------- Tab 3: 免 API 粘贴 ----------
  async function buildPrompt() {
    return buildSolvePrompt({ subject: promptSubject });
  }

  function renderPasteTab() {
    const subjOpts = [{ key: 'auto', label: '自动识别学科' }, ...SUBJECTS];
    const subjBar = h(
      'div',
      { className: 'chip-bar chip-bar-sm', style: { marginBottom: '10px' }, 'data-testid': 'prompt-subject-bar' },
      h('span', { className: 'chip-label' }, '目标学科'),
      ...subjOpts.map((s) =>
        h(
          'button',
          {
            type: 'button',
            className: `fchip${promptSubject === s.key ? ' is-on' : ''}`,
            'aria-pressed': String(promptSubject === s.key),
            onClick: () => {
              promptSubject = s.key;
              renderCurrentTab();
            },
          },
          s.label
        )
      )
    );

    const kbArea = null;

    const promptPre = h('pre', { className: 'prompt-pre', 'data-testid': 'prompt-pre' }, '展开后生成…');
    const previewDetails = h('details', { className: 'fold', style: { marginTop: '8px' } }, h('summary', null, '查看提示词全文'), promptPre);
    previewDetails.addEventListener('toggle', async () => {
      if (previewDetails.open) promptPre.textContent = await buildPrompt();
    });

    const copyBtn = h(
      'button',
      {
        type: 'button',
        className: 'btn btn-soft btn-sm',
        'data-testid': 'copy-prompt-btn',
        onClick: async () => {
          const prompt = await buildPrompt();
          const ok = await copyText(prompt);
          toast(ok ? `已复制完整拆题提示词（${prompt.length} 字，含严格 JSON Schema 与验算要求）` : '复制失败，请展开「查看提示词全文」手动复制', ok ? 'ok' : 'err', 3600);
        },
      },
      h('span', { html: icon('copy'), style: { display: 'inline-flex' } }),
      '一键复制完整拆题提示词'
    );

    const fillDemoBtn = h(
      'button',
      {
        type: 'button',
        className: 'btn btn-ghost btn-sm',
        onClick: async () => {
          const res = await fetch('src/data/demos/demo-choice-magnetic-circle.json');
          jsonInputArea.value = await res.text();
          clear(jsonErrorSlot);
          toast('已填入测试 JSON，点击「立即渲染互动页」验证免 API 流程', 'ok');
        },
      },
      '填入测试 JSON 示例'
    );

    const pasteImgSlot = h(
      'div',
      { className: 'paste-img', tabindex: '0', dataset: { pasteTarget: 'image' }, 'data-testid': 'paste-img-slot', onClick: () => pasteImgInput.click() },
      ...(pasteImage
        ? [
            h('img', { src: pasteImage.url, alt: '原题图预览' }),
            h('span', { className: 'grow muted' }, `已附带原题展示图（${formatSize(pasteImage.size)}，已压缩），将在原题卡展示并存档`),
            h('button', { type: 'button', className: 'btn btn-ghost btn-sm', onClick: (e) => { e.stopPropagation(); revoke(pasteImage); pasteImage = null; renderCurrentTab(); } }, '移除'),
          ]
        : [
            h('span', { html: icon('image'), style: { width: '18px', height: '18px', display: 'inline-flex' } }),
            h('span', null, '可选：点击选择或 Ctrl+V 粘贴原题图，渲染后在原题卡展示'),
          ])
    );

    const renderBtn = h(
      'button',
      {
        type: 'button',
        className: 'btn btn-primary',
        'data-testid': 'render-btn',
        onClick: async () => {
          clear(jsonErrorSlot);
          const parsed = safeParsePhysicsJSON(jsonInputArea.value);
          if (!parsed.ok) {
            jsonErrorSlot.appendChild(
              h(
                'div',
                { className: 'json-error', 'data-testid': 'json-error' },
                h('div', { style: { fontWeight: 700, marginBottom: '6px' } }, parsed.error),
                h(
                  'div',
                  { className: 'row' },
                  h('button', { type: 'button', className: 'btn btn-outline btn-sm', onClick: () => jsonInputArea.focus() }, '一键重试：回到输入框修改'),
                  h('details', { className: 'fold', style: { width: '100%' } }, h('summary', null, '查看原始输出'), h('pre', null, parsed.raw))
                )
              )
            );
            return;
          }
          const imgs = pasteImage ? [{ name: pasteImage.name, blob: pasteImage.blob }] : [];
          const id = await ingestProblem(parsed.data, imgs, { source: '免 API 粘贴导入' });
          toast('解析与校验通过！正在打开剥茧互动学习页…', 'ok');
          location.hash = `#/learn/${encodeURIComponent(id)}`;
        },
      },
      h('span', { html: icon('spark'), style: { display: 'inline-flex' } }),
      '立即渲染互动页'
    );

    return h(
      'section',
      { className: 'card card-pad' },
      h('div', { className: 'card-head' }, h('h2', { className: 'card-title' }, '免 API 粘贴 · 零配置配合 Gemini 网页版'), h('span', { className: 'card-sub' }, '内置 LaTeX 防错解析器')),
      h(
        'div',
        { className: 'steps' },
        h('div', { className: 'step' }, h('div', { className: 'step-title' }, '复制完整拆题提示词（支持全学科与数学动态画图）'), h('div', { className: 'step-desc' }, '选择学科（或保持自动识别），打开 Gemini 网页版粘贴提示词并附上你的题目。'), subjBar, kbArea, h('div', { className: 'row', style: { marginTop: '10px' } }, copyBtn, fillDemoBtn), previewDetails),
        h('div', { className: 'step' }, h('div', { className: 'step-title' }, '粘贴返回的 JSON（可选附原题图）'), h('div', { className: 'step-desc' }, '自动剥离 markdown 围栏，并容错修复单反斜杠 LaTeX 转义冲突。'), jsonInputArea, pasteImgSlot, jsonErrorSlot),
        h('div', { className: 'step' }, h('div', { className: 'step-title' }, '一键渲染并存入本地题库'), h('div', { className: 'step-desc' }, '计算大题与选择/填空小题自动分流，所有数据仅留在本机。'), renderBtn)
      )
    );
  }

  function switchTab(tab) {
    activeTab = tab;
    renderCurrentTab();
  }

  function renderCurrentTab() {
    if (disposed) return;
    tabApiBtn.setAttribute('aria-selected', String(activeTab === 'api'));
    tabBookBtn.setAttribute('aria-selected', String(activeTab === 'ebook'));
    tabPasteBtn.setAttribute('aria-selected', String(activeTab === 'paste'));
    clear(panelHost);
    if (activeTab === 'api') panelHost.appendChild(renderApiTab());
    else if (activeTab === 'ebook') panelHost.appendChild(renderBookTab());
    else panelHost.appendChild(renderPasteTab());
  }

  const page = h(
    'div',
    { className: 'container upload-page' },
    h('div', { className: 'page-head' }, h('a', { href: '#/', className: 'back-link' }, h('span', { html: icon('arrowLeft'), style: { display: 'inline-flex' } }), '返回首页')),
    h('div', { className: 'upload-intro', style: { marginBottom: '18px' } }, h('h1', null, '录入新题 · 教我做题'), h('p', null, '物理 / 数学 / 英语 / 语文全科统一入口：方式一拍照或传图录题，方式二直接从电子书按页码与题号选题。')),
    h('div', { className: 'tabs', role: 'tablist' }, tabApiBtn, tabBookBtn, tabPasteBtn),
    cameraInput, albumInput, refInput, pasteImgInput, bookImportInput,
    panelHost,
    h('div', { className: 'upload-note' }, h('strong', null, '隐私与本地存储说明：'), '所有题目、截图与 API Key 均保存在本机浏览器（IndexedDB / localStorage），无账号、无积分充值、不经第三方中转服务器。')
  );

  rootEl.appendChild(page);
  renderCurrentTab();

  return () => {
    disposed = true;
    abortCtrl?.abort();
    document.removeEventListener('paste', onGlobalPaste);
    items.forEach(revoke);
    revoke(refImage);
    revoke(pasteImage);
  };
}
