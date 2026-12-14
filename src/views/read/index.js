/**
 * 「带我精读 · 文言文红灯区排雷与速刷」主工作台（#/read/:tab）
 * 三大子标签：
 * 1. 红灯区速刷（drill）：跨篇混刷今日到期/当天待快刷考点，支持按三类红灯筛选
 * 2. 拍照排雷（capture）：支持多图拍照/上传或粘贴文本，Gemini API 直传 + 免 API 粘贴双模式
 * 3. 已精读篇目（archive）：按篇管理排雷总结、当天快刷状态与题目陷阱
 */
import { h, clear } from '../../core/dom.js';
import { db } from '../../core/db.js';
import { settings } from '../../core/settings.js';
import { analyzeClassicalViaApi } from '../../core/gemini.js';
import {
  RED_CATEGORIES,
  RED_CAT_MAP,
  buildClassicalPrompt,
  parseClassicalJSON,
  saveClassicalPassage,
  deleteClassicalPassage,
  isPointDue,
  isPointFinished,
  countClassicalDue,
} from '../../core/classical.js';
import { getAllMdBooks, seedDemoClassicalBook, queryMdBookSlice, convertFileToMarkdownBook, saveMdBook } from '../../core/md-books.js';
import { icon } from '../../components/icons.js';
import { toast } from '../../components/toast.js';
import { openModal } from '../../components/modal.js';
import { openSettingsDrawer } from '../../components/settings-drawer.js';
import { renderRedPointCard, createFlashcardStage, renderHighlightedSentence } from './shared.js';

const TABS = [
  { key: 'capture', label: '拍照排雷' },
  { key: 'today', label: '当天快刷' },
  { key: 'archive', label: '已精读篇目' },
];

export async function renderReadView(rootEl, { tab } = {}) {
  const mappedTab = tab === 'drill' ? 'today' : tab;
  const active = TABS.some((t) => t.key === mappedTab) ? mappedTab : 'capture';
  let disposed = false;
  let pasteListener = null;
  let previewUrls = [];

  const counts = await countClassicalDue();
  const passagesCount = await db.count('passages').catch(() => 0);

  const tabBar = h('nav', { className: 'lib-tabs', role: 'tablist', 'aria-label': '带我精读' });
  const content = h('div', { 'data-testid': 'read-content' });

  function renderTabs(c = counts, pCount = passagesCount) {
    clear(tabBar);
    for (const t of TABS) {
      const n = t.key === 'today' ? c.day0Due : t.key === 'archive' ? pCount : 0;
      tabBar.appendChild(
        h(
          'a',
          {
            href: `#/read/${t.key}`,
            role: 'tab',
            className: 'lib-tab',
            'aria-selected': String(t.key === active),
            'data-tab': t.key,
          },
          t.label,
          n > 0 ? h('span', { className: `badge${t.key === 'today' ? ' badge-warm' : ''}` }, String(n)) : null
        )
      );
    }
  }

  /* ==================== Tab 1: 红灯区速刷（跨篇混刷） ==================== */
  async function renderDrillTab() {
    let activeCat = 'all';
    let drilling = false;
    let practiceOnly = false;

    const wrap = h('div');
    content.appendChild(wrap);

    async function draw() {
      if (disposed) return;
      clear(wrap);
      const allPoints = (await db.getAll('classicalPoints').catch(() => [])).sort(
        (a, b) => (a.day0Done === b.day0Done ? (a.nextDue ?? Infinity) - (b.nextDue ?? Infinity) : a.day0Done ? 1 : -1)
      );
      const stats = await countClassicalDue();
      const pCount = await db.count('passages').catch(() => 0);
      renderTabs(stats, pCount);

      // 顶部指标条
      wrap.appendChild(
        h(
          'div',
          { className: 'cl-stats', 'data-testid': 'cl-stats' },
          h('div', { className: `cl-stat${stats.day0Due > 0 ? ' is-warm' : ''}` }, h('span', { className: 'cl-stat-num' }, String(stats.day0Due)), h('span', { className: 'cl-stat-label' }, '当天待快刷')),
          h('div', { className: `cl-stat${stats.spacedDue > 0 ? ' is-warm' : ''}` }, h('span', { className: 'cl-stat-num' }, String(stats.spacedDue)), h('span', { className: 'cl-stat-label' }, '今日到期复刷')),
          h('div', { className: 'cl-stat' }, h('span', { className: 'cl-stat-num' }, String(stats.mastered)), h('span', { className: 'cl-stat-label' }, `已掌握 / 共 ${stats.total}`))
        )
      );

      // 当天快刷列表不显示「核心实词 / 语法反转 / 词类活用」剧透标签，统一盲考
      const filtered = allPoints;
      const dueList = filtered.filter((x) => !x.day0Done);

      if (drilling) {
        const target = practiceOnly ? filtered : dueList;
        wrap.appendChild(
          createFlashcardStage({
            items: target,
            modeLabel: practiceOnly ? '自由抽背' : '当天快刷',
            practiceOnly,
            onClose: () => {
              drilling = false;
              draw();
            },
            // 舞台内撤销打卡后只刷新顶部统计，不重绘舞台（否则会打断当前快刷队列）
            onUpdated: async () => {
              renderTabs(await countClassicalDue(), passagesCount);
            },
          })
        );
      } else {
        wrap.appendChild(
          h(
            'section',
            { className: 'cl-drill-hero', 'data-testid': 'cl-drill-hero' },
            h(
              'div',
              null,
              h(
                'h2',
                null,
                dueList.length
                  ? `当天待快刷：${dueList.length} 条新录入红灯考点`
                  : filtered.length
                    ? '当天快刷已全部清零！'
                    : '还没有文言文红灯考点'
              ),
              h(
                'p',
                null,
                '当天快刷过关后自动排入「4 轮过关复习 → 语文」（第 1 天 · 第 3 天对直跳第 15 天 / 错走 7、15 天）。'
              )
            ),
            h(
              'div',
              { className: 'row', style: { flexWrap: 'wrap', gap: '8px' } },
              dueList.length
                ? h(
                    'button',
                    {
                      type: 'button',
                      className: 'btn btn-primary',
                      'data-testid': 'cl-start-drill',
                      onClick: () => {
                        practiceOnly = false;
                        drilling = true;
                        draw();
                      },
                    },
                    `开始当天快刷（${dueList.length} 条）`
                  )
                : h('a', { href: '#/library/review?subject=chinese', className: 'btn btn-primary', 'data-testid': 'cl-goto-chinese-review' }, '去 4 轮复习（语文）'),
              filtered.length
                ? h(
                    'button',
                    {
                      type: 'button',
                      className: 'btn btn-outline',
                      'data-testid': 'cl-practice-all',
                      onClick: () => {
                        practiceOnly = true;
                        drilling = true;
                        draw();
                      },
                    },
                    `自由抽背全部（${filtered.length} 条）`
                  )
                : h('a', { href: '#/read/capture', className: 'btn btn-primary' }, '+ 拍照录入第一篇')
            )
          )
        );
      }

      // 下方展示当天待快刷清单（不显示分类剧透标签）
      if (dueList.length) {
        wrap.appendChild(
          h(
            'section',
            { className: 'cl-group' },
            h('div', { className: 'cl-group-head' }, h('h3', null, `当天待快刷清单（${dueList.length}）`)),
            h('div', { className: 'cl-point-list' }, ...dueList.map((pt) => renderRedPointCard(pt, { showPassageLink: true, hideCategory: true })))
          )
        );
      } else if (filtered.length) {
        const spacedCount = filtered.filter((x) => x.day0Done && isPointDue(x)).length;
        wrap.appendChild(
          h(
            'div',
            { className: 'cl-rule-strip', style: { display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '10px' } },
            h('span', null, spacedCount > 0 ? `有 ${spacedCount} 条文言文考点今日在「4 轮过关复习 · 语文」到期待复刷。` : '所有已刷考点均已进入「4 轮过关复习 · 语文」排期。'),
            h('a', { href: '#/library/review?subject=chinese', className: 'btn btn-outline btn-sm' }, '打开 4 轮复习（语文）')
          )
        );
      }
    }

    await draw();
  }

  /* ==================== Tab 2: 拍照排雷（录入页） ==================== */
  async function renderCaptureTab() {
    const selectedBlobs = [];
    let busy = false;
    await seedDemoClassicalBook();
    let mdBooks = await getAllMdBooks();
    let curBookId = mdBooks[0]?.id || '';
    const initPg = mdBooks[0]?.pages?.[0]?.printedPage ?? 1;
    let startPage = initPg;
    let endPage = initPg;
    let bookExtracting = false;
    let bookImporting = false;

    const bookImportInput = h('input', {
      type: 'file',
      accept: '.md,.zip,.txt,text/markdown,application/zip,text/plain',
      className: 'sr-only',
      'data-testid': 'cl-book-import-input',
    });
    bookImportInput.addEventListener('change', async () => {
      const f = bookImportInput.files?.[0];
      bookImportInput.value = '';
      if (!f || bookImporting) return;
      bookImporting = true;
      renderBookPicker();
      try {
        const converted = await convertFileToMarkdownBook(f, { subject: 'chinese' });
        const saved = await saveMdBook(converted);
        mdBooks = await getAllMdBooks();
        curBookId = saved.id;
        const p0 = saved.pages?.[0]?.printedPage ?? 1;
        startPage = p0;
        endPage = p0;
        toast(`已导入电子书《${saved.bookName}》（共 ${saved.pageCount} 页）`, 'ok', 3200);
      } catch (err) {
        console.error('[read import book]', err);
        toast(`导入失败：${err?.message || err}`, 'err', 4500);
      } finally {
        bookImporting = false;
        renderBookPicker();
      }
    });

    const bookPickerBar = h('div', { className: 'wb-cal-bar', style: { flexDirection: 'column', alignItems: 'stretch', gap: '10px' }, 'data-testid': 'cl-book-picker' });
    const renderBookPicker = () => {
      clear(bookPickerBar);
      const book = mdBooks.find((b) => b.id === curBookId) || mdBooks[0];
      if (!book) return;
      const pages = book.pages || [];

      const bookSel = h(
        'select',
        {
          className: 'input',
          style: { flex: '1 1 200px' },
          'data-testid': 'cl-book-select',
          onChange: (e) => {
            curBookId = e.target.value;
            const nb = mdBooks.find((b) => b.id === curBookId) || mdBooks[0];
            const p0 = nb?.pages?.[0]?.printedPage ?? 1;
            startPage = p0;
            endPage = p0;
            renderBookPicker();
          },
        },
        ...mdBooks.map((b) =>
          h('option', { value: b.id, selected: b.id === book.id }, `${b.bookName}（${b.pageCount || b.pages?.length || 0} 页）`)
        )
      );

      const startInp = h('input', {
        type: 'number',
        className: 'input wb-num-inp',
        min: '1',
        value: String(startPage),
        'data-testid': 'cl-range-start',
        onChange: (e) => {
          const v = Math.max(1, Number(e.target.value) || 1);
          startPage = v;
          if (endPage < v) endPage = v;
          renderBookPicker();
        },
      });

      const endInp = h('input', {
        type: 'number',
        className: 'input wb-num-inp',
        min: '1',
        value: String(endPage),
        'data-testid': 'cl-range-end',
        onChange: (e) => {
          const v = Math.max(startPage, Number(e.target.value) || startPage);
          endPage = v;
          renderBookPicker();
        },
      });

      const matchedInRange = pages.filter((pg) => pg.printedPage >= startPage && pg.printedPage <= endPage);
      const rangeHint = matchedInRange.length
        ? `当前页码包含：${matchedInRange.map((pg) => `第${pg.printedPage}页 ${pg.title || ''}`).join('、')}`
        : `本书已有页码：第 ${pages.map((pg) => pg.printedPage).join('、')} 页`;

      const extractBtn = h(
        'button',
        {
          type: 'button',
          className: 'btn btn-primary btn-sm',
          disabled: bookExtracting,
          'data-testid': 'cl-book-extract-btn',
          onClick: async () => {
            if (bookExtracting) return;
            const pageExpr = Number(endPage) > Number(startPage) ? `${startPage}-${endPage}` : String(startPage);
            const res = queryMdBookSlice(book, { pageExpr });
            if (!res.ok) {
              toast(res.error, 'info', 3400);
              return;
            }
            rawTextarea.value = res.text;

            if (res.presetExtraction) {
              const preset = structuredClone(res.presetExtraction);
              toast(`已提取《${preset.title}》的 ${preset.points.length} 条核心考点，请勾选后进入当天刷题！`, 'ok', 3400);
              openStaging(preset);
              return;
            }

            if (settings.hasApiKey()) {
              bookExtracting = true;
              renderBookPicker();
              try {
                const apiRes = await analyzeClassicalViaApi({ imageBlobs: [], rawText: res.text });
                if (!apiRes.ok) {
                  toast(`提取失败：${apiRes.error}`, 'err', 4500);
                  return;
                }
                toast(`已提取 ${apiRes.data.points.length} 条文言文核心考点，请勾选后进入当天刷题！`, 'ok', 3400);
                openStaging(apiRes.data);
              } catch (err) {
                toast(`提取异常：${err?.message || err}`, 'err', 4500);
              } finally {
                bookExtracting = false;
                renderBookPicker();
              }
              return;
            }

            toast('已载入所选页码的文言文原文：请配置 Gemini API Key 或使用下方免 API 粘贴模式提取考点', 'info', 4200);
          },
        },
        bookExtracting ? '正在提取核心考点…' : '提取文言文核心考点'
      );

      bookPickerBar.appendChild(bookImportInput);
      bookPickerBar.appendChild(
        h(
          'div',
          { className: 'row-between', style: { gap: '8px', flexWrap: 'wrap' } },
          h('strong', { style: { fontSize: '14px', color: 'var(--ink)' } }, '从电子书选页码范围，提取文言文核心考点'),
          h(
            'button',
            {
              type: 'button',
              className: 'btn btn-outline btn-sm',
              disabled: bookImporting,
              'data-testid': 'cl-import-book-btn',
              onClick: () => bookImportInput.click(),
            },
            bookImporting ? '正在导入…' : '+ 导入 MinerU 书 (.md / .zip)'
          )
        )
      );
      bookPickerBar.appendChild(
        h(
          'div',
          { className: 'row', style: { gap: '10px', flexWrap: 'wrap', alignItems: 'center' } },
          bookSel,
          h(
            'div',
            { className: 'up-page-range', 'data-testid': 'cl-page-range' },
            h('span', { className: 'muted', style: { fontSize: '13px' } }, '从第'),
            startInp,
            h('span', { className: 'muted', style: { fontSize: '13px' } }, '页到第'),
            endInp,
            h('span', { className: 'muted', style: { fontSize: '13px' } }, '页')
          ),
          extractBtn
        )
      );
      bookPickerBar.appendChild(
        h('div', { className: 'muted', style: { fontSize: '12.5px' }, 'data-testid': 'cl-range-hint' }, rangeHint)
      );
    };
    renderBookPicker();

    const fileInput = h('input', {
      type: 'file',
      accept: 'image/*',
      multiple: true,
      style: { display: 'none' },
      'data-testid': 'cl-file-input',
    });

    const thumbsHost = h('div', { className: 'cl-thumbs' });
    const rawTextarea = h('textarea', {
      className: 'cl-textarea',
      placeholder: '（可选）也可以直接粘贴文言文原文和题目文本；拍照与文字可以一起提交。',
      'data-testid': 'cl-raw-text',
    });
    const pasteJsonArea = h('textarea', {
      className: 'cl-textarea',
      style: { minHeight: '96px', fontFamily: 'var(--mono)', fontSize: '12.5px' },
      placeholder: '免 API 模式：将外部 AI 返回的 JSON 排雷结果粘贴到这里，点击下方「导入并开始当天快刷」。',
      'data-testid': 'cl-paste-json',
    });
    const statusHint = h('div', { className: 'muted', style: { fontSize: '13px' } });

    function refreshThumbs() {
      clear(thumbsHost);
      previewUrls.forEach((u) => URL.revokeObjectURL(u));
      previewUrls = [];
      selectedBlobs.forEach((item, idx) => {
        const u = URL.createObjectURL(item.blob);
        previewUrls.push(u);
        thumbsHost.appendChild(
          h(
            'div',
            { className: 'cl-thumb' },
            h('img', { src: u, alt: item.name || `文言文图 ${idx + 1}` }),
            h(
              'button',
              {
                type: 'button',
                className: 'cl-thumb-del',
                title: '移除图片',
                onClick: () => {
                  selectedBlobs.splice(idx, 1);
                  refreshThumbs();
                },
              },
              '×'
            )
          )
        );
      });
    }

    function addFiles(files) {
      for (const f of Array.from(files || [])) {
        if (!f.type?.startsWith('image/')) continue;
        if (selectedBlobs.length >= 4) {
          toast('单篇最多上传 4 张图片（原文 + 题目足够覆盖）', 'info');
          break;
        }
        selectedBlobs.push({ blob: f, name: f.name || 'clipboard.png' });
      }
      refreshThumbs();
    }

    fileInput.addEventListener('change', () => {
      addFiles(fileInput.files);
      fileInput.value = '';
    });

    const dropzone = h(
      'div',
      {
        className: 'cl-dropzone',
        tabIndex: 0,
        role: 'button',
        'data-testid': 'cl-dropzone',
        onClick: () => fileInput.click(),
      },
      h('div', { style: { fontWeight: 800, fontSize: '15.5px', color: 'var(--pine)', marginBottom: '4px' } }, '拍照 / 上传文言文原文与题目（支持多选，最多 4 张）'),
      h('div', { className: 'muted', style: { fontSize: '13px' } }, '点击调用手机相机或相册 · 桌面端也可拖拽图片或直接 Ctrl+V 粘贴截图')
    );

    dropzone.addEventListener('dragover', (e) => {
      e.preventDefault();
      dropzone.classList.add('is-drag');
    });
    dropzone.addEventListener('dragleave', () => dropzone.classList.remove('is-drag'));
    dropzone.addEventListener('drop', (e) => {
      e.preventDefault();
      dropzone.classList.remove('is-drag');
      addFiles(e.dataTransfer?.files);
    });

    pasteListener = (e) => {
      const items = e.clipboardData?.items;
      if (!items) return;
      const imgs = [];
      for (const it of items) {
        if (it.type?.startsWith('image/')) {
          const f = it.getAsFile();
          if (f) imgs.push(f);
        }
      }
      if (imgs.length) addFiles(imgs);
    };
    window.addEventListener('paste', pasteListener);

    const stagingHost = h('div');

    function openStaging(parsedData) {
      clear(stagingHost);
      const candidates = (parsedData.points || []).map((p) => ({ ...p, selected: true }));

      const renderStaging = () => {
        clear(stagingHost);
        const selectedCount = candidates.filter((c) => c.selected).length;

        const titleInput = h('input', {
          type: 'text',
          className: 'input',
          value: parsedData.title || '',
          placeholder: '篇目标题（如：《烛之武退秦师》节选）',
          style: { fontWeight: 700, fontSize: '15px', width: '100%' },
          onInput: (e) => { parsedData.title = e.target.value; },
        });

        const candList = h(
          'div',
          { className: 'cl-point-list' },
          ...candidates.map((c, idx) => {
            const cat = RED_CAT_MAP[c.category] || RED_CAT_MAP.shici;
            return h(
              'label',
              {
                className: `cl-point-card is-${cat.tone}`,
                style: { cursor: 'pointer', opacity: c.selected ? '1' : '0.52', transition: 'opacity .15s' },
              },
              h(
                'div',
                { className: 'row-between', style: { gap: '8px', flexWrap: 'wrap' } },
                h(
                  'div',
                  { className: 'row', style: { gap: '8px', flexWrap: 'wrap' } },
                  h('input', {
                    type: 'checkbox',
                    checked: c.selected,
                    'data-testid': 'cl-candidate-check',
                    style: { width: '18px', height: '18px', accentColor: 'var(--pine)' },
                    onChange: (e) => {
                      c.selected = e.target.checked;
                      renderStaging();
                    },
                  }),
                  h('span', { className: `cl-pill is-${cat.tone}` }, `${cat.label} · ${c.term}`),
                  c.isManual ? h('span', { className: 'pill pill-pine' }, '手动补录') : null
                ),
                h(
                  'button',
                  {
                    type: 'button',
                    className: 'btn btn-ghost btn-sm',
                    style: { color: 'var(--ink-3)', minHeight: '28px', padding: '0 6px' },
                    onClick: (e) => {
                      e.preventDefault();
                      candidates.splice(idx, 1);
                      renderStaging();
                    },
                  },
                  '移除'
                )
              ),
              h('div', { className: 'cl-point-quote' }, renderHighlightedSentence(c.sentence, c.term, cat.tone)),
              h(
                'div',
                { className: 'cl-point-grid' },
                h('div', { className: 'cl-point-cell' }, h('strong', null, '正确'), c.meaning),
                c.misconception ? h('div', { className: 'cl-point-cell' }, h('strong', null, '易错'), c.misconception) : null
              )
            );
          })
        );

        // 手动补录遗漏考点表单
        const mCat = h(
          'select',
          { className: 'input', 'data-testid': 'cl-manual-cat', style: { width: 'auto', minWidth: '150px' } },
          ...RED_CATEGORIES.map((rc) => h('option', { value: rc.key }, rc.label))
        );
        const mTerm = h('input', { type: 'text', className: 'input', placeholder: '红灯字词/句段（如：鄙）', 'data-testid': 'cl-manual-term' });
        const mSentence = h('input', { type: 'text', className: 'input', placeholder: '所在文言原句（如：越国以鄙远，君知其难也。）', 'data-testid': 'cl-manual-sentence' });
        const mMeaning = h('input', { type: 'text', className: 'input', placeholder: '正确意思 / 译法（必填，如：名词意动，把……当作边邑）', 'data-testid': 'cl-manual-meaning' });
        const mMisconception = h('input', { type: 'text', className: 'input', placeholder: '（可选）易错点（如：易误解为鄙视）', 'data-testid': 'cl-manual-misconception' });

        const addManualBtn = h(
          'button',
          {
            type: 'button',
            className: 'btn btn-outline btn-sm',
            'data-testid': 'cl-manual-add-btn',
            onClick: () => {
              const term = mTerm.value.trim();
              const meaning = mMeaning.value.trim();
              if (!term || !meaning) {
                toast('请填写「红灯字词/句段」和「正确意思 / 译法」', 'info');
                return;
              }
              candidates.push({
                category: mCat.value,
                term,
                sentence: mSentence.value.trim() || term,
                misconception: mMisconception.value.trim(),
                meaning,
                hook: '',
                selected: true,
                isManual: true,
              });
              toast(`已补录「${term}」并勾选收集`, 'ok', 2200);
              renderStaging();
            },
          },
          '+ 添加到待收集清单'
        );

        const confirmBtn = h(
          'button',
          {
            type: 'button',
            className: 'btn btn-primary',
            disabled: selectedCount === 0,
            'data-testid': 'cl-confirm-collect-btn',
            onClick: async () => {
              const picked = candidates.filter((c) => c.selected);
              if (!picked.length) {
                toast('请至少勾选 1 条要收集的考点', 'info');
                return;
              }
              const finalData = {
                ...parsedData,
                title: (parsedData.title || '').trim() || '未命名文言文精读',
                points: picked,
              };
              const passage = await saveClassicalPassage(finalData, {
                imageBlobs: selectedBlobs.map((x) => x.blob),
                rawText: rawTextarea.value.trim(),
              });
              toast(`已收集 ${picked.length} 条核心考点（《${passage.title}》），进入当天刷题！`, 'ok', 3600);
              location.hash = '#/read/today';
            },
          },
          `确认勾选（${selectedCount} 条）· 进入当天刷题`
        );

        stagingHost.appendChild(
          h(
            'section',
            { className: 'cl-capture-card', style: { marginTop: '16px', borderColor: 'var(--pine)' }, 'data-testid': 'cl-staging-panel' },
            h(
              'div',
              { className: 'row-between', style: { gap: '10px', flexWrap: 'wrap' } },
              h('h3', { style: { fontFamily: 'var(--serif)', margin: 0, fontSize: '18px' } }, '提取文言文核心考点 · 待你勾选'),
              h(
                'div',
                { className: 'row', style: { gap: '8px' } },
                h('button', { type: 'button', className: 'btn btn-ghost btn-sm', onClick: () => { candidates.forEach((c) => { c.selected = true; }); renderStaging(); } }, '全选'),
                h('button', { type: 'button', className: 'btn btn-ghost btn-sm', onClick: () => { candidates.forEach((c) => { c.selected = false; }); renderStaging(); } }, '全不选'),
                h('button', { type: 'button', className: 'btn btn-ghost btn-sm', onClick: () => clear(stagingHost) }, '收起')
              )
            ),
            titleInput,
            parsedData.whiteZoneNote ? h('div', { className: 'cl-rule-strip' }, `已过滤：${parsedData.whiteZoneNote}`) : null,
            candList,
            h(
              'div',
              { className: 'cl-rule-strip', style: { display: 'grid', gap: '10px' } },
              h('strong', { style: { color: 'var(--ink)' } }, '有遗漏的难点？手动补录一条'),
              h('div', { style: { display: 'grid', gap: '8px', gridTemplateColumns: 'repeat(auto-fit, minmax(180px, 1fr))' } }, mCat, mTerm),
              mSentence,
              mMeaning,
              mMisconception,
              h('div', null, addManualBtn)
            ),
            h('div', { className: 'row-between', style: { gap: '10px', flexWrap: 'wrap' } },
              h('span', { className: 'muted', style: { fontSize: '13px' } }, `已选 ${selectedCount} / ${candidates.length} 条 · 确认后直接进入当天刷题，过关自动排入 4 轮复习`),
              confirmBtn
            )
          )
        );
      };

      renderStaging();
      stagingHost.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }

    const apiBtn = h(
      'button',
      {
        type: 'button',
        className: 'btn btn-primary',
        'data-testid': 'cl-analyze-api-btn',
        onClick: async () => {
          if (busy) return;
          const rawText = rawTextarea.value.trim();
          if (!selectedBlobs.length && !rawText) {
            toast('请先拍照/上传文言文图片，或粘贴文言文原文', 'info');
            return;
          }
          if (!settings.hasApiKey()) {
            toast('尚未配置 Gemini API Key，请先配置或使用下方「免 API 粘贴模式」', 'info', 4000);
            openSettingsDrawer();
            return;
          }
          busy = true;
          apiBtn.disabled = true;
          apiBtn.textContent = 'AI 正在排查有难度的红灯考点…';
          statusHint.textContent = '正在过滤白区与普通常见词，只挑有难度的候选考点…';
          try {
            const res = await analyzeClassicalViaApi({
              imageBlobs: selectedBlobs.map((x) => x.blob),
              rawText,
            });
            if (!res.ok) {
              toast(`排雷分析失败：${res.error}`, 'err', 5000);
              statusHint.textContent = `分析失败：${res.error}`;
              return;
            }
            toast(`已排查出 ${res.data.points.length} 条难点候选，请勾选你要收集的条目（也可手动补录）`, 'ok', 3600);
            statusHint.textContent = `已排查出 ${res.data.points.length} 条难点候选，请在下方勾选并确认入库。`;
            openStaging(res.data);
          } catch (err) {
            toast(`分析异常：${err?.message || err}`, 'err', 5000);
            statusHint.textContent = String(err?.message || err);
          } finally {
            busy = false;
            apiBtn.disabled = false;
            apiBtn.textContent = 'AI排查 待你挑选';
          }
        },
      },
      'AI排查 待你挑选'
    );

    const manualOnlyBtn = h(
      'button',
      {
        type: 'button',
        className: 'btn btn-outline',
        'data-testid': 'cl-manual-start-btn',
        onClick: () => {
          openStaging({
            title: '手动录入文言文精读',
            source: '手动录入',
            summary: '',
            whiteZoneNote: '手动筛选录入',
            points: [],
            questionTraps: [],
          });
        },
      },
      '跳过AI 手动录入'
    );

    const copyPromptBtn = h(
      'button',
      {
        type: 'button',
        className: 'btn btn-outline btn-sm',
        'data-testid': 'cl-copy-prompt-btn',
        onClick: async () => {
          const promptText = buildClassicalPrompt(rawTextarea.value.trim());
          try {
            await navigator.clipboard.writeText(promptText);
            toast('已复制文言文难点排查提示词！发送给任意 AI 并附上图后，把 JSON 贴回下方即可', 'ok', 3800);
          } catch {
            toast('复制失败，请手动检查剪贴板权限', 'err');
          }
        },
      },
      '一键复制排查提示词'
    );

    const importJsonBtn = h(
      'button',
      {
        type: 'button',
        className: 'btn btn-soft btn-sm',
        'data-testid': 'cl-import-json-btn',
        onClick: async () => {
          const raw = pasteJsonArea.value.trim();
          if (!raw) {
            toast('请先粘贴 AI 返回的 JSON 排查结果', 'info');
            return;
          }
          const parsed = parseClassicalJSON(raw);
          if (!parsed.ok) {
            toast(parsed.error, 'err', 4500);
            return;
          }
          toast(`已解析 ${parsed.data.points.length} 条难点候选，请在下方挑选勾选或补录遗漏`, 'ok', 3400);
          openStaging(parsed.data);
        },
      },
      '解析候选清单（待我挑选 / 补录）'
    );

    content.appendChild(
      h(
        'div',
        null,
        h(
          'div',
          { className: 'cl-capture-card' },
          h(
            'div',
            { className: 'cl-rule-strip' },
            h('strong', { style: { color: 'var(--ink)' } }, '排查与收集规则（不使用表格）：'),
            '只挑有难度的红灯考点，普通/常见词自动跳过；AI 排查后由你勾选要收集的条目，遗漏的可手动补录；入库后闪卡正面只考意思/翻译（不剧透活用与句式），答错自动加入当天二刷。'
          ),
          fileInput,
          mdBooks.length ? bookPickerBar : null,
          dropzone,
          thumbsHost,
          rawTextarea,
          h('div', { className: 'row', style: { flexWrap: 'wrap', gap: '10px' } }, apiBtn, manualOnlyBtn, statusHint),
          h(
            'details',
            { className: 'cl-traps-fold', style: { marginTop: '4px' }, 'data-testid': 'cl-noapi-fold' },
            h('summary', null, '免 API 粘贴模式（外部 AI 排查后一键解析挑选）'),
            h(
              'div',
              { style: { display: 'grid', gap: '10px', marginTop: '12px' } },
              h('div', { className: 'row', style: { gap: '8px', flexWrap: 'wrap' } }, copyPromptBtn, h('span', { className: 'muted', style: { fontSize: '12.5px' } }, '把提示词连同文言文照片发给任意大模型，再把返回的 JSON 粘到下面：')),
              pasteJsonArea,
              h('div', null, importJsonBtn)
            )
          )
        ),
        stagingHost
      )
    );
  }

  /* ==================== Tab 3: 已精读篇目（档案库） ==================== */
  async function renderArchiveTab() {
    const wrap = h('div');
    content.appendChild(wrap);

    async function draw() {
      if (disposed) return;
      clear(wrap);
      const [passages, allPts] = await Promise.all([
        db.getAll('passages').catch(() => []),
        db.getAll('classicalPoints').catch(() => []),
      ]);
      passages.sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0));
      const stats = await countClassicalDue();
      renderTabs(stats, passages.length);

      if (!passages.length) {
        wrap.appendChild(
          h(
            'div',
            { className: 'card empty-card' },
            h('h3', null, '还没有录入文言文篇目'),
            h('p', { className: 'muted' }, '拍一张文言文原文与题目，系统会自动过滤白区、提炼三类红灯考点。'),
            h('a', { href: '#/read/capture', className: 'btn btn-primary' }, '+ 拍照录入第一篇')
          )
        );
        return;
      }

      const listEl = h('div', { className: 'cl-archive-list', 'data-testid': 'cl-archive-list' });
      for (const p of passages) {
        const pts = allPts.filter((x) => x.passageId === p.id);
        const day0Pending = pts.filter((x) => !x.day0Done).length;
        const dueNow = pts.filter((x) => isPointDue(x)).length;
        const mastered = pts.filter((x) => isPointFinished(x)).length;

        listEl.appendChild(
          h(
            'article',
            { className: `cl-archive-card${day0Pending > 0 ? ' is-pending' : ''}`, 'data-testid': 'cl-archive-card', dataset: { id: p.id } },
            h(
              'div',
              { className: 'row-between', style: { gap: '10px', flexWrap: 'wrap' } },
              h(
                'div',
                { className: 'case-tags' },
                day0Pending > 0
                  ? h('span', { className: 'pill pill-apricot' }, `当天待快刷 ${day0Pending} 条`)
                  : h('span', { className: 'pill pill-pine' }, '✓ 当天已快刷'),
                dueNow > 0 && day0Pending === 0 ? h('span', { className: 'pill pill-amber' }, `今日到期 ${dueNow} 条`) : null,
                p.source ? h('span', { className: 'pill' }, p.source) : null,
                p.isDemo ? h('span', { className: 'pill pill-line' }, '公开示范篇') : null
              ),
              h('span', { className: 'muted', style: { fontSize: '12.5px' } }, `已掌握 ${mastered} / ${pts.length}`)
            ),
            h('h3', { className: 'cl-archive-title' }, p.title),
            p.summary ? h('p', { className: 'muted', style: { margin: 0, fontSize: '13.5px', lineHeight: 1.65 } }, p.summary) : null,
            h(
              'div',
              { className: 'case-tags' },
              ...RED_CATEGORIES.map((c) => {
                const n = pts.filter((x) => x.category === c.key).length;
                return n > 0 ? h('span', { className: `cl-pill is-${c.tone}` }, `${c.label} ${n}`) : null;
              })
            ),
            h(
              'div',
              { className: 'row-between', style: { gap: '8px', flexWrap: 'wrap', marginTop: '4px' } },
              h(
                'div',
                { className: 'row', style: { gap: '8px', flexWrap: 'wrap' } },
                h('a', { href: `#/read/study?id=${encodeURIComponent(p.id)}`, className: 'btn btn-primary btn-sm', 'data-testid': 'cl-open-passage' }, day0Pending > 0 ? '进入精读室并当天快刷' : '打开语文精读室')
              ),
              h(
                'button',
                {
                  type: 'button',
                  className: 'btn btn-ghost btn-sm',
                  style: { color: 'var(--ink-3)' },
                  onClick: () => {
                    openModal({
                      title: '删除这篇文言文记录？',
                      body: h('p', { className: 'muted', style: { fontSize: '14px' } }, `将同时删除《${p.title}》下的 ${pts.length} 条红灯考点与原图，并写入删除墓碑（另一台设备同步后也会移除）。`),
                      actions: [
                        { label: '取消', variant: 'btn-outline' },
                        {
                          label: '确认删除',
                          variant: 'btn-primary',
                          onClick: async () => {
                            // 【铁律】仅此二次确认后的显式删除才写墓碑
                            await deleteClassicalPassage(p.id, { confirmed: true });
                            toast('已删除该篇记录', 'info');
                            draw();
                          },
                        },
                      ],
                    });
                  },
                },
                '删除'
              )
            )
          )
        );
      }
      wrap.appendChild(listEl);
    }

    await draw();
  }

  renderTabs();

  const page = h(
    'div',
    { className: 'container read-page' },
    h(
      'div',
      { className: 'page-head' },
      h('a', { href: '#/', className: 'back-link' }, h('span', { html: icon('arrowLeft'), style: { display: 'inline-flex' } }), '返回首页'),
      h('a', { href: '#/read/study', className: 'btn btn-outline btn-sm', 'data-testid': 'cl-goto-study-room' }, '语文精读室'),
      h('a', { href: '#/library/review?subject=chinese', className: 'btn btn-outline btn-sm', 'data-testid': 'cl-goto-chinese-top' }, '4 轮复习 · 语文')
    ),
    h(
      'div',
      { className: 'lib-title' },
      h('h1', null, '文言文精读库'),
      h('p', null, '拍照排查、挑选难点与当天快刷；刷完后第 1 / 3 / 7 / 15 天自动归入「4 轮过关复习 → 语文」。')
    ),
    tabBar,
    content
  );

  rootEl.appendChild(page);

  if (active === 'today') {
    await renderDrillTab();
  } else if (active === 'archive') {
    await renderArchiveTab();
  } else {
    await renderCaptureTab();
  }

  return () => {
    disposed = true;
    if (pasteListener) window.removeEventListener('paste', pasteListener);
    previewUrls.forEach((u) => URL.revokeObjectURL(u));
  };
}
