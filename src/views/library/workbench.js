/**
 * 极简「上传书 + 选择题直接录入错题库」工作台（帮我梳理 → 我的题库 → 电子书转 Markdown）
 * - 只做两件事，页面干干净净：
 *   1. 上传文档（.pdf / MinerU .zip / .md / .txt），自动压缩为保留页码和题号的 Markdown 书
 *   2. 选书 + 「从第 X 页到第 Y 页」+「选择第几题」下拉栏 → 一键直接录入到错题库
 * - 文言文核心考点提取与勾选统一放在「带我精读」栏目中。
 */
import { h, clear } from '../../core/dom.js';
import {
  convertFileToMarkdownBook,
  recalibrateMdBookPages,
  queryMdBookSlice,
  getQuestionNumbersInRange,
  saveQuestionSliceToBank,
  saveMdBook,
  getAllMdBooks,
  deleteMdBook,
  seedDemoClassicalBook,
  formatBytes,
} from '../../core/md-books.js';
import { toast } from '../../components/toast.js';
import { openModal } from '../../components/modal.js';

function downloadTextFile(filename, text) {
  const blob = new Blob([text], { type: 'text/markdown;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export async function renderWorkbench(rootEl, { onBankChanged } = {}) {
  const host = h('div', { className: 'wb-wrap', 'data-testid': 'wb-workbench' });
  rootEl.appendChild(host);

  await seedDemoClassicalBook();
  let books = await getAllMdBooks();

  const firstBook = books[0] || null;
  const firstPage = firstBook?.pages?.[0]?.printedPage ?? 1;

  const state = {
    converting: false,
    convertStatus: '',
    convertError: '',
    draftBook: null,
    selectedBookId: firstBook?.id || '',
    startPage: firstPage,
    endPage: firstPage,
    selectedQNum: '',
    savingQ: false,
  };

  function getSelectedBook() {
    return books.find((b) => b.id === state.selectedBookId) || books[0] || null;
  }

  function syncDefaultQNum() {
    const book = getSelectedBook();
    const qNums = getQuestionNumbersInRange(book, state.startPage, state.endPage);
    if (!qNums.includes(state.selectedQNum)) {
      state.selectedQNum = qNums[0] || '';
    }
    return qNums;
  }

  syncDefaultQNum();

  async function handleFileSelected(file) {
    if (!file || state.converting) return;
    state.converting = true;
    state.convertError = '';
    state.convertStatus = `正在处理「${file.name}」…`;
    state.draftBook = null;
    render();
    try {
      const book = await convertFileToMarkdownBook(file, {
        subject: 'chinese',
        onProgress: (msg) => {
          state.convertStatus = msg;
          const el = host.querySelector('[data-testid="wb-convert-status"]');
          if (el) el.textContent = msg;
        },
      });
      state.draftBook = book;
      state.convertStatus = `压缩完成：${formatBytes(book.originalSize)} → ${formatBytes(book.markdownSize)}（共 ${book.pageCount} 页，已保留页码与题号）`;
      toast(`已压缩成 Markdown（共 ${book.pageCount} 页），点「保存到书架」即可按页选题！`, 'ok', 3400);
    } catch (err) {
      console.error('[md-books convert]', err);
      state.convertError = String(err?.message || err);
      toast(`转换失败：${state.convertError}`, 'err', 5000);
    } finally {
      state.converting = false;
      render();
    }
  }

  async function handleAddSelectedQuestionToBank() {
    if (state.savingQ) return;
    const book = getSelectedBook();
    if (!book) {
      toast('请先选择一本书', 'info');
      return;
    }
    const pageExpr =
      Number(state.endPage) > Number(state.startPage)
        ? `${state.startPage}-${state.endPage}`
        : String(state.startPage);
    const slice = queryMdBookSlice(book, {
      pageExpr,
      questionNum: state.selectedQNum,
    });
    if (!slice.ok) {
      toast(slice.error, 'info', 3500);
      return;
    }

    state.savingQ = true;
    render();
    try {
      const rec = await saveQuestionSliceToBank(slice, { subject: book.subject || 'chinese' });
      await onBankChanged?.();
      toast(`已直接录入错题库：《${rec.title}》（已排入 4 轮复习）`, 'ok', 3800);
    } catch (err) {
      console.error('[saveQuestionSliceToBank]', err);
      toast(`录入失败：${err?.message || err}`, 'err', 4500);
    } finally {
      state.savingQ = false;
      render();
    }
  }

  function render() {
    clear(host);

    const fileInput = h('input', {
      type: 'file',
      accept: '.pdf,.zip,.md,.txt,application/pdf,application/zip,text/markdown,text/plain',
      style: { display: 'none' },
      'data-testid': 'wb-file-input',
    });
    fileInput.addEventListener('change', () => {
      const f = fileInput.files?.[0];
      fileInput.value = '';
      if (f) handleFileSelected(f);
    });

    /* ==================== 1. 上传书并压缩成 Markdown ==================== */
    const dropzone = h(
      'div',
      {
        className: 'cl-dropzone',
        role: 'button',
        tabIndex: 0,
        'data-testid': 'wb-dropzone',
        onClick: () => fileInput.click(),
      },
      h(
        'div',
        { style: { fontWeight: 800, fontSize: '15px', color: 'var(--pine)' } },
        state.converting ? '正在自动提取文字并压缩为 Markdown…' : '拖入或点击上传教辅（.pdf / MinerU .zip / .md / .txt）'
      ),
      h(
        'div',
        { className: 'muted', style: { fontSize: '12.5px', marginTop: '4px' } },
        '自动保留页码与题号、压缩为极小 Markdown；几百 MB 扫描版大 PDF 建议先用 MinerU 压成 .zip / .md 再上传'
      )
    );
    dropzone.addEventListener('dragover', (e) => { e.preventDefault(); dropzone.classList.add('is-drag'); });
    dropzone.addEventListener('dragleave', () => dropzone.classList.remove('is-drag'));
    dropzone.addEventListener('drop', (e) => {
      e.preventDefault();
      dropzone.classList.remove('is-drag');
      const f = e.dataTransfer?.files?.[0];
      if (f) handleFileSelected(f);
    });

    let draftEl = null;
    if (state.draftBook) {
      const dbk = state.draftBook;
      const nameInp = h('input', {
        type: 'text',
        className: 'input',
        value: dbk.bookName,
        'data-testid': 'wb-draft-name',
        onInput: (e) => { dbk.bookName = e.target.value; },
      });
      const basePrintInp = h('input', {
        type: 'number',
        className: 'input wb-num-inp',
        value: String(dbk.basePrintedPage),
        onChange: (e) => {
          state.draftBook = recalibrateMdBookPages(dbk, dbk.baseDocPage, Number(e.target.value) || 1);
          render();
        },
      });
      const baseDocInp = h('input', {
        type: 'number',
        className: 'input wb-num-inp',
        value: String(dbk.baseDocPage),
        onChange: (e) => {
          state.draftBook = recalibrateMdBookPages(dbk, Number(e.target.value) || 1, dbk.basePrintedPage);
          render();
        },
      });

      draftEl = h(
        'div',
        { className: 'wb-cal-bar', style: { flexDirection: 'column', alignItems: 'stretch' }, 'data-testid': 'wb-draft-result' },
        h('div', { className: 'wb-density-banner', 'data-testid': 'wb-convert-status' }, state.convertStatus),
        h(
          'div',
          { className: 'row', style: { gap: '8px', flexWrap: 'wrap' } },
          h('strong', { style: { fontSize: '13px' } }, '书名：'),
          h('div', { style: { flex: '1 1 200px' } }, nameInp),
          h('span', { className: 'muted', style: { fontSize: '12.5px' } }, '页码校准：书本第'),
          basePrintInp,
          h('span', { className: 'muted', style: { fontSize: '12.5px' } }, '页 = 文档第'),
          baseDocInp,
          h('span', { className: 'muted', style: { fontSize: '12.5px' } }, '页')
        ),
        h(
          'div',
          { className: 'row', style: { gap: '8px', flexWrap: 'wrap' } },
          h(
            'button',
            {
              type: 'button',
              className: 'btn btn-primary btn-sm',
              'data-testid': 'wb-save-book-btn',
              onClick: async () => {
                const saved = await saveMdBook(state.draftBook);
                books = await getAllMdBooks();
                state.selectedBookId = saved.id;
                const p0 = saved.pages?.[0]?.printedPage ?? 1;
                state.startPage = p0;
                state.endPage = p0;
                syncDefaultQNum();
                state.draftBook = null;
                state.convertStatus = '';
                toast(`已保存《${saved.bookName}》到电子书架！`, 'ok', 3200);
                render();
              },
            },
            '保存到书架'
          ),
          h(
            'button',
            {
              type: 'button',
              className: 'btn btn-outline btn-sm',
              'data-testid': 'wb-download-draft-md',
              onClick: () => {
                downloadTextFile(`${dbk.bookName}.md`, dbk.fullMarkdown);
                toast('已下载压缩后的 .md 文件，可上传至云盘备份', 'ok', 2800);
              },
            },
            '下载压缩后的 .md'
          ),
          h(
            'button',
            {
              type: 'button',
              className: 'btn btn-ghost btn-sm',
              onClick: () => { state.draftBook = null; state.convertStatus = ''; render(); },
            },
            '取消'
          )
        )
      );
    }

    host.appendChild(
      h(
        'section',
        { className: 'card wb-panel' },
        h(
          'div',
          null,
          h('h2', { className: 'wb-panel-title' }, '① 上传书，自动压缩成 Markdown'),
          h('p', { className: 'muted', style: { margin: '4px 0 0', fontSize: '13px' } }, '自动保留书本页码与题号，压缩后存本机书架（并可导出 .md 存云端）。')
        ),
        fileInput,
        dropzone,
        state.converting ? h('div', { className: 'wb-density-banner', 'data-testid': 'wb-convert-status' }, state.convertStatus) : null,
        state.convertError ? h('div', { className: 'pill wb-pill-err', style: { height: 'auto', padding: '8px 12px', whiteSpace: 'normal' } }, state.convertError) : null,
        draftEl
      )
    );

    /* ==================== 2. 选书 + 从第X页到第Y页 + 选择第几题 → 直接录入错题库 ==================== */
    const curBook = getSelectedBook();
    const availQNums = syncDefaultQNum();

    const bookSelect = h(
      'select',
      {
        className: 'input',
        'data-testid': 'wb-book-select',
        onChange: (e) => {
          state.selectedBookId = e.target.value;
          const b = getSelectedBook();
          const p0 = b?.pages?.[0]?.printedPage ?? 1;
          state.startPage = p0;
          state.endPage = p0;
          syncDefaultQNum();
          render();
        },
      },
      ...books.map((b) =>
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
      value: String(state.startPage),
      'data-testid': 'wb-range-start',
      onChange: (e) => {
        const v = Math.max(1, Number(e.target.value) || 1);
        state.startPage = v;
        if (state.endPage < v) state.endPage = v;
        syncDefaultQNum();
        render();
      },
    });

    const endInp = h('input', {
      type: 'number',
      className: 'input wb-num-inp',
      min: '1',
      value: String(state.endPage),
      'data-testid': 'wb-range-end',
      onChange: (e) => {
        const v = Math.max(state.startPage, Number(e.target.value) || state.startPage);
        state.endPage = v;
        syncDefaultQNum();
        render();
      },
    });

    const qSelect = h(
      'select',
      {
        className: 'input',
        'data-testid': 'wb-question-select',
        onChange: (e) => {
          state.selectedQNum = e.target.value;
          render();
        },
      },
      ...(availQNums.length
        ? availQNums.map((qn) => h('option', { value: qn, selected: state.selectedQNum === qn }, `第 ${qn} 题`))
        : [h('option', { value: '' }, '该页码范围内未识别到题号（可录整页）')])
    );

    const pageRangeHint = curBook?.pages?.length
      ? `本书已有页码：第 ${curBook.pages.map((p) => p.printedPage).join('、')} 页`
      : '';

    host.appendChild(
      h(
        'section',
        { className: 'card wb-panel', 'data-testid': 'wb-pick-question-panel' },
        h(
          'div',
          { className: 'row-between', style: { gap: '8px', flexWrap: 'wrap' } },
          h(
            'div',
            null,
            h('h2', { className: 'wb-panel-title' }, '② 选择书、页码和题号，直接录入错题库'),
            h('p', { className: 'muted', style: { margin: '4px 0 0', fontSize: '13px' } }, pageRangeHint || '选定书、起止页码和题号后直接录入错题库；提取文言文核心考点请前往「带我精读」。')
          ),
          curBook
            ? h(
                'div',
                { className: 'row', style: { gap: '6px' } },
                h(
                  'button',
                  {
                    type: 'button',
                    className: 'btn btn-outline btn-sm',
                    onClick: () => {
                      downloadTextFile(`${curBook.bookName}.md`, curBook.fullMarkdown || '');
                      toast('已下载压缩 Markdown 文件', 'ok', 2500);
                    },
                  },
                  '下载 .md'
                ),
                !curBook.isDemo
                  ? h(
                      'button',
                      {
                        type: 'button',
                        className: 'btn btn-ghost btn-sm',
                        style: { color: 'var(--ink-3)' },
                        onClick: () => {
                          openModal({
                            title: '删除这本电子书？',
                            body: h('p', { className: 'muted' }, `确定删除《${curBook.bookName}》？`),
                            actions: [
                              { label: '取消', variant: 'btn-outline' },
                              {
                                label: '确认删除',
                                variant: 'btn-primary',
                                onClick: async () => {
                                  // 【铁律】仅此二次确认后的显式删除才写墓碑
                                  await deleteMdBook(curBook.id);
                                  books = await getAllMdBooks();
                                  state.selectedBookId = books[0]?.id || '';
                                  const p0 = books[0]?.pages?.[0]?.printedPage ?? 1;
                                  state.startPage = p0;
                                  state.endPage = p0;
                                  syncDefaultQNum();
                                  toast('已删除该电子书', 'info');
                                  render();
                                },
                              },
                            ],
                          });
                        },
                      },
                      '删除'
                    )
                  : null
              )
            : null
        ),
        h(
          'div',
          { className: 'wb-meta-grid' },
          h('div', { className: 'wb-field' }, h('label', null, '选择电子书'), bookSelect),
          h(
            'div',
            { className: 'wb-field' },
            h('label', null, '页码范围'),
            h(
              'div',
              { className: 'row', style: { gap: '6px', flexWrap: 'wrap' } },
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
          { className: 'row-between', style: { gap: '10px', flexWrap: 'wrap', marginTop: '4px' } },
          h(
            'div',
            { className: 'row', style: { gap: '10px', flexWrap: 'wrap' } },
            h(
              'button',
              {
                type: 'button',
                className: 'btn btn-primary',
                disabled: state.savingQ || !curBook,
                'data-testid': 'wb-direct-add-bank-btn',
                onClick: handleAddSelectedQuestionToBank,
              },
              state.savingQ
                ? '正在录入错题库…'
                : state.selectedQNum
                  ? `直接录入第 ${state.selectedQNum} 题到错题库`
                  : '直接录入所选页到错题库'
            ),
            h('a', { href: '#/library/bank', className: 'btn btn-outline btn-sm' }, '查看错题库')
          ),
          h('a', { href: '#/read', className: 'muted', style: { fontSize: '13px', textDecoration: 'underline' } }, '去「带我精读」提取文言文核心考点 →')
        )
      )
    );
  }

  render();
  return () => {};
}
