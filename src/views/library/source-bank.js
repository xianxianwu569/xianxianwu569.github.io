/**
 * V1.7 「原题与答案库」独立视图（严格单科隔离：物理 | 数学，杜绝物数混排）
 *
 * - 无损整合 full_md_books.json 书本题库（614 张原图 + 原书解析）与个人自录题（含收藏留档题与错题）；
 * - 顶部简洁筛选栏：单科切换（物理 | 数学）+ 来源（全部来源 | 个人自录 | 书本题库）+ 模型/章节下拉 + 关键词搜索；
 * - 防剧透题卡：出处、模型、KaTeX 题干、高清原图灯箱（无图优雅隐藏不留破图）、默认折叠「展开原始答案与解析 ▾」；
 * - 3 项高频快捷动作：① 加入错题本（或在错题本直达四格卡） ② 勾选出 A4 纸 ③ 补图 / 改答案。
 */
import { h, clear, uid } from '../../core/dom.js';
import { db } from '../../core/db.js';
import { bus } from '../../core/bus.js';
import { getReservePool } from '../../core/reserve-bank.js';
import { reserveItemToPaperView, savePastPaperToWrongBank } from '../../core/past-papers.js';
import { promoteArchiveProblemToWrongBank } from '../../core/quick-capture.js';
import { applyMistakeCardPatch } from '../../core/mistake-card.js';
import { compressImage, blobToDataURL } from '../../core/image-utils.js';
import { triggerSystemPrint } from '../../core/print-engine.js';
import {
  buildSourceBankItems,
  filterSourceBankItems,
  loadSourceBankOverrides,
  saveSourceBankOverride,
  buildSourceBankA4PrintHtml,
} from '../../core/source-bank.js';
import { renderFormulaHtml } from '../../components/five-step-anatomy.js';
import { openModal } from '../../components/modal.js';
import { openLightbox } from '../../components/lightbox.js';
import { toast } from '../../components/toast.js';

const PAGE_SIZE = 24;

export async function renderSourceBankView(
  rootEl,
  {
    subject = 'physics',
    onSubjectChange = null,
    onMutated = null,
  } = {}
) {
  const urls = [];
  const blobUrlByImgId = new Map();
  let disposed = false;

  const state = {
    subject: subject === 'math' ? 'math' : 'physics',
    sourceFilter: 'personal', // 'personal' | 'book'（默认只显示个人自录，书本题按需检索）
    modelFilter: 'all',
    query: '',
    limit: PAGE_SIZE,
    includeAnswersInA4: true,
  };
  const selectedIds = new Set();

  let allProblems = [];
  let reservePool = [];
  let uploadedImgMap = new Map();
  let items = [];

  async function resolveImgIdUrl(imgId) {
    if (!imgId) return '';
    if (blobUrlByImgId.has(imgId)) return blobUrlByImgId.get(imgId);
    const im = await db.get('images', imgId).catch(() => null);
    if (im?.blob) {
      const u = URL.createObjectURL(im.blob);
      urls.push(u);
      blobUrlByImgId.set(imgId, u);
      return u;
    }
    return '';
  }

  async function hydrateItemImages(list) {
    for (const it of list) {
      for (const im of [...(it.stemImages || []), ...(it.analysisImages || [])]) {
        if (!im.src && im.imgId) {
          im.resolvedSrc = await resolveImgIdUrl(im.imgId);
        } else {
          im.resolvedSrc = im.src || '';
        }
      }
    }
  }

  async function reload() {
    const [probs, imgs, pool] = await Promise.all([
      db.getAll('problems').catch(() => []),
      db.getAll('images').catch(() => []),
      getReservePool().catch(() => []),
    ]);
    if (disposed) return;

    allProblems = probs;
    reservePool = pool;
    uploadedImgMap = new Map();
    for (const im of imgs) {
      if (!im?.blob || !im.problemId) continue;
      if (!blobUrlByImgId.has(im.id)) {
        const u = URL.createObjectURL(im.blob);
        urls.push(u);
        blobUrlByImgId.set(im.id, u);
      }
      const url = blobUrlByImgId.get(im.id);
      if (!uploadedImgMap.has(im.problemId)) uploadedImgMap.set(im.problemId, []);
      uploadedImgMap.get(im.problemId).push({
        imgId: im.id,
        src: url,
        role: im.role || 'stem',
        name: im.name || '原题图',
      });
    }

    rebuildItems();
  }

  function rebuildItems() {
    items = buildSourceBankItems({
      subject: state.subject,
      problems: allProblems,
      reservePool,
      overrides: loadSourceBankOverrides(),
      uploadedImgMap,
    });
  }

  const wrap = h('div', { className: 'sb-wrap stack', 'data-testid': 'source-bank-view' });
  const filterHost = h('div', { className: 'sb-filter-bar card', 'data-testid': 'sb-filter-bar' });
  const metaHost = h('div', { className: 'sb-meta-strip' });
  const listHost = h('div', { className: 'sb-list stack', 'data-testid': 'sb-list' });
  const a4BarHost = h('div', { className: 'sb-a4-bar-host' });

  wrap.appendChild(filterHost);
  wrap.appendChild(metaHost);
  wrap.appendChild(listHost);
  wrap.appendChild(a4BarHost);
  rootEl.appendChild(wrap);

  function openEditMediaModal(item) {
    let pendingStemBlob = null;
    let pendingStemName = '';
    let pendingAnsBlob = null;
    let pendingAnsName = '';

    const ansTa = h(
      'textarea',
      {
        className: 'textarea',
        rows: 6,
        'data-testid': 'sb-edit-answer-text',
        placeholder: '输入或修改原始答案与完整解析（支持 $...$ 与 $$...$$ 公式）…',
      },
      item.originalAnalysis || ''
    );
    const stemHint = h('span', { className: 'muted', style: { fontSize: '12px' } }, '选填：补传高清题干原图');
    const ansHint = h('span', { className: 'muted', style: { fontSize: '12px' } }, '选填：补传原始答案/解析图');

    const stemFile = h('input', {
      type: 'file',
      accept: 'image/*',
      className: 'hidden',
      onChange: async () => {
        const f = stemFile.files?.[0];
        if (!f) return;
        try {
          const c = await compressImage(f);
          pendingStemBlob = c.blob || f;
        } catch {
          pendingStemBlob = f;
        }
        pendingStemName = f.name || `stem-${Date.now()}.jpg`;
        stemHint.textContent = `已选题干图：${pendingStemName}`;
      },
    });

    const ansFile = h('input', {
      type: 'file',
      accept: 'image/*',
      className: 'hidden',
      onChange: async () => {
        const f = ansFile.files?.[0];
        if (!f) return;
        try {
          const c = await compressImage(f);
          pendingAnsBlob = c.blob || f;
        } catch {
          pendingAnsBlob = f;
        }
        pendingAnsName = f.name || `answer-${Date.now()}.jpg`;
        ansHint.textContent = `已选答案图：${pendingAnsName}`;
      },
    });

    const { close } = openModal({
      title: `补图 / 改答案 · ${item.sourceLabel || item.title}`,
      body: h(
        'div',
        { className: 'stack', style: { gap: '12px' } },
        h(
          'div',
          { className: 'row', style: { gap: '8px', flexWrap: 'wrap' } },
          stemFile,
          h('button', { type: 'button', className: 'btn btn-outline btn-sm', onClick: () => stemFile.click() }, '+ 补传题干原图'),
          stemHint
        ),
        h(
          'label',
          { className: 'field' },
          h('span', { className: 'field-label' }, '原始答案与完整解析（支持 KaTeX 公式）'),
          ansTa
        ),
        h(
          'div',
          { className: 'row', style: { gap: '8px', flexWrap: 'wrap' } },
          ansFile,
          h('button', { type: 'button', className: 'btn btn-outline btn-sm', onClick: () => ansFile.click() }, '+ 补传答案图片'),
          ansHint
        )
      ),
      actions: [
        { label: '取消', variant: 'btn-ghost' },
        {
          label: '保存补图与答案',
          variant: 'btn-primary',
          onClick: async () => {
            const now = Date.now();
            if (item.sourceKind === 'personal' && item.rec) {
              const curRec = item.rec;
              const nextAnsImgs = [...(curRec.mistakeCardExt?.originalAnalysisImages || [])];
              const nextFiles = [...(curRec.files || [])];

              if (pendingStemBlob) {
                const imgId = uid('img');
                await db.put('images', {
                  id: imgId,
                  problemId: curRec.id,
                  role: 'stem',
                  name: pendingStemName || `stem-${now}.jpg`,
                  size: pendingStemBlob.size || 0,
                  blob: pendingStemBlob,
                  createdAt: now,
                  updatedAt: now,
                });
                nextFiles.push({ id: imgId, name: pendingStemName || '题干原图', size: pendingStemBlob.size || 0 });
              }
              if (pendingAnsBlob) {
                const imgId = uid('img');
                await db.put('images', {
                  id: imgId,
                  problemId: curRec.id,
                  role: 'answer',
                  name: pendingAnsName || `answer-${now}.jpg`,
                  size: pendingAnsBlob.size || 0,
                  blob: pendingAnsBlob,
                  createdAt: now,
                  updatedAt: now,
                });
                nextAnsImgs.push({ imgId, name: pendingAnsName || '原始答案图' });
              }
              const updated = applyMistakeCardPatch(
                { ...curRec, files: nextFiles },
                {
                  originalAnalysis: ansTa.value.trim(),
                  originalAnalysisImages: nextAnsImgs,
                }
              );
              await db.put('problems', updated);
            } else {
              // 书本题库：写入本地无损覆盖层（绝不修改 full_md_books.json 原文件！）
              const allOv = loadSourceBankOverrides();
              const prev = allOv[item.rawId] || {};
              const extraStemImages = [...(prev.extraStemImages || [])];
              const extraAnalysisImages = [...(prev.extraAnalysisImages || [])];
              if (pendingStemBlob) {
                const imgId = uid('img');
                await db.put('images', {
                  id: imgId,
                  problemId: `sb:${item.rawId}`,
                  role: 'stem',
                  name: pendingStemName || `stem-${now}.jpg`,
                  size: pendingStemBlob.size || 0,
                  blob: pendingStemBlob,
                  createdAt: now,
                  updatedAt: now,
                });
                extraStemImages.push({ imgId, name: pendingStemName || '补充题干图' });
              }
              if (pendingAnsBlob) {
                const imgId = uid('img');
                await db.put('images', {
                  id: imgId,
                  problemId: `sb:${item.rawId}`,
                  role: 'answer',
                  name: pendingAnsName || `answer-${now}.jpg`,
                  size: pendingAnsBlob.size || 0,
                  blob: pendingAnsBlob,
                  createdAt: now,
                  updatedAt: now,
                });
                extraAnalysisImages.push({ imgId, name: pendingAnsName || '补充答案图' });
              }
              saveSourceBankOverride(item.rawId, {
                originalAnalysis: ansTa.value.trim(),
                extraStemImages,
                extraAnalysisImages,
              });
            }
            bus.emit('db:problems-changed');
            toast('已保存补图与答案，立即生效', 'ok');
            close();
            await reload();
            await render();
            return true;
          },
        },
      ],
    });
  }

  async function handlePrintSelected(selectedItems) {
    if (!selectedItems.length) return;
    // 确保打印前将所有 blob: 图片转为 dataURL，保证 A4 打印预览 100% 有图不空白
    const prepared = [];
    for (const it of selectedItems) {
      const copy = {
        ...it,
        stemImages: [],
        analysisImages: [],
      };
      for (const im of it.stemImages || []) {
        let finalSrc = im.resolvedSrc || im.src || '';
        if (im.imgId && (!finalSrc || finalSrc.startsWith('blob:'))) {
          const recImg = await db.get('images', im.imgId).catch(() => null);
          if (recImg?.blob) finalSrc = await blobToDataURL(recImg.blob);
        }
        if (finalSrc) copy.stemImages.push({ ...im, resolvedSrc: finalSrc });
      }
      for (const im of it.analysisImages || []) {
        let finalSrc = im.resolvedSrc || im.src || '';
        if (im.imgId && (!finalSrc || finalSrc.startsWith('blob:'))) {
          const recImg = await db.get('images', im.imgId).catch(() => null);
          if (recImg?.blob) finalSrc = await blobToDataURL(recImg.blob);
        }
        if (finalSrc) copy.analysisImages.push({ ...im, resolvedSrc: finalSrc });
      }
      prepared.push(copy);
    }

    const html = buildSourceBankA4PrintHtml(prepared, {
      subject: state.subject,
      includeAnswers: state.includeAnswersInA4,
    });
    triggerSystemPrint(html);
    toast(`已排版 ${prepared.length} 题 A4 练习纸`, 'ok');
  }

  function renderFilterBar() {
    clear(filterHost);
    const models = [...new Set(items.map((it) => it.leadModel).filter(Boolean))].sort((a, b) => a.localeCompare(b, 'zh-CN'));
    const modelSel = h(
      'select',
      {
        className: 'select sb-model-select',
        'data-testid': 'sb-model-filter',
        onChange: () => {
          state.modelFilter = modelSel.value;
          state.limit = PAGE_SIZE;
          renderListAndBar();
        },
      },
      h('option', { value: 'all', selected: state.modelFilter === 'all' }, '全部模型 / 章节'),
      ...models.map((m) => h('option', { value: m, selected: state.modelFilter === m }, m))
    );

    const searchInput = h('input', {
      type: 'search',
      className: 'input sb-search-input',
      'data-testid': 'sb-search-input',
      value: state.query,
      placeholder: `原书题号/页码直达（如 144 / 传送带 / P192 / 数学书）`,
      onInput: () => {
        state.query = searchInput.value;
        state.limit = PAGE_SIZE;
        renderListAndBar();
      },
    });

    filterHost.appendChild(
      h(
        'div',
        { className: 'sb-filter-row' },
        // 严格单科切换（无「全部」混排）
        h(
          'div',
          { className: 'qc-pill-group', role: 'tablist', 'aria-label': '单科切换', 'data-testid': 'sb-subj-switch' },
          ...[['physics', '物理'], ['math', '数学']].map(([sk, lbl]) =>
            h(
              'button',
              {
                type: 'button',
                role: 'tab',
                className: `qc-pill${state.subject === sk ? ' is-on' : ''}`,
                'aria-selected': String(state.subject === sk),
                'data-testid': `sb-subj-${sk}`,
                onClick: async () => {
                  if (state.subject === sk) return;
                  state.subject = sk;
                  state.modelFilter = 'all';
                  state.limit = PAGE_SIZE;
                  selectedIds.clear();
                  onSubjectChange?.(sk);
                  rebuildItems();
                  await render();
                },
              },
              lbl
            )
          )
        ),
        // 来源筛选（默认「个人自录」，书本题库按需检索直达）
        h(
          'div',
          { className: 'qc-pill-group', role: 'tablist', 'aria-label': '来源筛选', 'data-testid': 'sb-source-filter' },
          ...[
            ['personal', '个人自录'],
            ['book', '书本题库'],
          ].map(([k, lbl]) =>
            h(
              'button',
              {
                type: 'button',
                role: 'tab',
                className: `qc-pill${state.sourceFilter === k ? ' is-on' : ''}`,
                'aria-selected': String(state.sourceFilter === k),
                'data-testid': `sb-src-${k}`,
                onClick: () => {
                  state.sourceFilter = k;
                  state.limit = PAGE_SIZE;
                  if (k === 'book') state.query = '';
                  renderFilterBar();
                  renderListAndBar();
                },
              },
              lbl
            )
          )
        ),
        modelSel,
        searchInput
      )
    );
  }

  async function renderListAndBar() {
    // 书本题库默认不整本平铺：仅当输入页码/题号/书名检索时才按需展示命中卡片
    const bookNeedsQuery = state.sourceFilter === 'book' && !String(state.query || '').trim();
    const filtered = bookNeedsQuery
      ? []
      : filterSourceBankItems(items, {
          sourceFilter: state.sourceFilter,
          modelFilter: state.modelFilter,
          query: state.query,
        });
    const visible = filtered.slice(0, state.limit);
    await hydrateItemImages(visible);
    if (disposed) return;

    const personalCount = items.filter((i) => i.sourceKind === 'personal').length;
    const bookCount = items.filter((i) => i.sourceKind === 'book').length;
    const subjName = state.subject === 'math' ? '数学' : '物理';

    clear(metaHost);
    metaHost.appendChild(
      h(
        'div',
        { className: 'sb-meta-inner' },
        h('strong', null, `${subjName} · 原题与答案库`),
        h('span', null, `个人自录 ${personalCount} 题（默认仅显示个人自录）· 书本题库 ${bookCount} 题为后台弹药库，按题号/页码直达检索`)
      )
    );

    clear(listHost);
    if (!visible.length) {
      listHost.appendChild(
        bookNeedsQuery
          ? h(
              'div',
              { className: 'card empty-card', 'data-testid': 'sb-book-search-hint' },
              h('h3', null, '按原书题号 / 页码直达'),
              h('p', null, '书本题库（几百道原书题）作为后台弹药库，不整本平铺。请在上方检索框输入书名、印刷页码或题号（如「传送带」「P192」「144」），即可按需查出对应原书题。')
            )
          : h(
              'div',
              { className: 'card empty-card' },
              h('h3', null, '当前筛选下暂无原题'),
              h('p', null, '可清空搜索关键词、切换来源，或点击右上角「+ 录入」存入新的原题与答案。')
            )
      );
    } else {
      for (const it of visible) {
        const isChecked = selectedIds.has(it.id);
        const stemImgs = (it.stemImages || []).filter((im) => im.resolvedSrc || im.src);
        const ansImgs = (it.analysisImages || []).filter((im) => im.resolvedSrc || im.src);

        const wrongBtn = it.inWrongBank && it.wrongProblemId
          ? h(
              'a',
              {
                href: `#/library/problem/${encodeURIComponent(it.wrongProblemId)}`,
                className: 'btn btn-soft btn-sm',
                'data-testid': 'sb-in-wrong-link',
              },
              '已在错题本 · 查看四格卡 →'
            )
          : h(
              'button',
              {
                type: 'button',
                className: 'btn btn-primary btn-sm',
                'data-testid': 'sb-add-wrong-btn',
                onClick: async () => {
                  try {
                    if (it.sourceKind === 'personal' && it.rec) {
                      await promoteArchiveProblemToWrongBank(it.rec);
                      toast('已转入模型错题库并进入 1/7/30 复习轨', 'ok');
                    } else if (it.reserveItem) {
                      const paper = reserveItemToPaperView(it.reserveItem);
                      if (it.originalAnalysis) paper.analysis = it.originalAnalysis;
                      await savePastPaperToWrongBank(paper);
                      toast(`已将「${it.sourceLabel}」加入${subjName}错题本并进入 1/7/30 复习轨`, 'ok');
                    }
                    bus.emit('db:problems-changed');
                    bus.emit('ledger:changed');
                    onMutated?.();
                    await reload();
                    await render();
                  } catch (err) {
                    toast(err?.message || '加入错题本失败', 'err');
                  }
                },
              },
              '+ 加入错题本'
            );

        listHost.appendChild(
          h(
            'article',
            { className: `card card-pad sb-card${isChecked ? ' is-sel' : ''}`, 'data-testid': 'sb-card' },
            h(
              'div',
              { className: 'sb-card-head row-between' },
              h(
                'div',
                { className: 'sb-card-tags' },
                h('span', { className: `sb-src-badge is-${it.sourceKind}` }, it.sourceBadge),
                h('span', { className: 'mb-lead-pill' }, it.leadModel),
                h('span', { className: 'mb-star-badge' }, `★${it.difficulty}`),
                h('span', { className: 'sb-source-label' }, it.sourceLabel)
              ),
              h(
                'button',
                {
                  type: 'button',
                  className: `btn btn-sm ${isChecked ? 'btn-primary' : 'btn-outline'}`,
                  'data-testid': 'sb-select-a4-btn',
                  onClick: () => {
                    if (selectedIds.has(it.id)) selectedIds.delete(it.id);
                    else selectedIds.add(it.id);
                    renderListAndBar();
                  },
                },
                isChecked ? '✓ 已勾 A4 纸' : '勾选出 A4 纸'
              )
            ),
            h('div', { className: 'sb-stem reflow-text', html: renderFormulaHtml(it.stem || it.title) }),
            stemImgs.length
              ? h(
                  'div',
                  { className: 'fg-orig-gallery sb-gallery', 'data-testid': 'sb-stem-gallery' },
                  ...stemImgs.map((im) => {
                    const src = im.resolvedSrc || im.src;
                    return h(
                      'button',
                      {
                        type: 'button',
                        className: 'fg-orig-img-btn sb-img-btn',
                        title: '点击放大查看高清原图',
                        onClick: () => openLightbox({ title: `${it.sourceLabel} · 原题图`, imgSrc: src }),
                      },
                      h('img', {
                        src,
                        alt: im.name || '原题图',
                        onError: (e) => {
                          const btn = e.target?.closest?.('.sb-img-btn');
                          if (btn) btn.remove();
                        },
                      })
                    );
                  })
                )
              : null,
            it.subQuestions.length
              ? h(
                  'div',
                  { className: 'pc-subq' },
                  ...it.subQuestions.map((q, k) => h('div', null, h('b', null, `(${k + 1}) `), h('span', { html: renderFormulaHtml(q) })))
                )
              : null,
            it.options.length
              ? h(
                  'div',
                  { className: 'pc-opts' },
                  ...it.options.map((o) => h('div', null, h('b', null, `${o.key}. `), h('span', { html: renderFormulaHtml(o.text) })))
                )
              : null,
            // 默认折叠防剧透「展开原始答案与解析 ▾」
            h(
              'details',
              { className: 'fold orig-answer-fold sb-answer-fold', 'data-testid': 'sb-answer-fold' },
              h(
                'summary',
                { className: 'orig-answer-summary' },
                h('span', null, '展开原始答案与解析 ▾'),
                h(
                  'span',
                  { className: `orig-answer-badge${it.originalAnalysis || ansImgs.length ? ' is-ready' : ''}` },
                  it.originalAnalysis || ansImgs.length
                    ? `原书/原始解析${ansImgs.length ? ` · 含 ${ansImgs.length} 图` : ''}`
                    : '暂缺答案（可点击下方补录）'
                )
              ),
              h(
                'div',
                { className: 'fold-body stack', style: { gap: '8px' } },
                it.originalAnalysis
                  ? h('div', { className: 'orig-answer-text reflow-text', html: renderFormulaHtml(it.originalAnalysis) })
                  : h('p', { className: 'muted', style: { margin: 0, fontSize: '13px' } }, '暂未录入文字解析，点击下方「补图 / 改答案」可随时补录。'),
                ansImgs.length
                  ? h(
                      'div',
                      { className: 'fg-orig-gallery' },
                      ...ansImgs.map((im) => {
                        const src = im.resolvedSrc || im.src;
                        return h(
                          'button',
                          {
                            type: 'button',
                            className: 'fg-orig-img-btn sb-img-btn',
                            onClick: () => openLightbox({ title: `${it.sourceLabel} · 答案解析图`, imgSrc: src }),
                          },
                          h('img', {
                            src,
                            alt: im.name || '答案解析图',
                            onError: (e) => {
                              const btn = e.target?.closest?.('.sb-img-btn');
                              if (btn) btn.remove();
                            },
                          })
                        );
                      })
                    )
                  : null
              )
            ),
            // 底部 3 项高频快捷动作
            h(
              'div',
              { className: 'sb-card-actions' },
              wrongBtn,
              h(
                'button',
                {
                  type: 'button',
                  className: 'btn btn-outline btn-sm',
                  'data-testid': 'sb-edit-media-btn',
                  onClick: () => openEditMediaModal(it),
                },
                '补图 / 改答案'
              )
            )
          )
        );
      }

      if (filtered.length > visible.length) {
        listHost.appendChild(
          h(
            'div',
            { className: 'row', style: { justifyContent: 'center', padding: '8px 0 16px' } },
            h(
              'button',
              {
                type: 'button',
                className: 'btn btn-outline',
                onClick: () => {
                  state.limit += PAGE_SIZE;
                  renderListAndBar();
                },
              },
              `加载更多（剩余 ${filtered.length - visible.length} 题）`
            )
          )
        );
      }
    }

    // 底部悬浮 A4 练习纸栏
    clear(a4BarHost);
    const chosen = items.filter((i) => selectedIds.has(i.id));
    if (chosen.length > 0) {
      const ansCb = h('input', {
        type: 'checkbox',
        checked: state.includeAnswersInA4,
        onChange: () => { state.includeAnswersInA4 = ansCb.checked; },
      });
      a4BarHost.appendChild(
        h(
          'div',
          { className: 'sim-builder-bar sb-a4-bar', 'data-testid': 'sb-a4-bar' },
          h(
            'div',
            { className: 'sim-builder-left' },
            h('strong', { className: 'sim-sel-count' }, `已选 ${chosen.length} 题`),
            h('button', { type: 'button', className: 'btn btn-ghost btn-sm', onClick: () => { selectedIds.clear(); renderListAndBar(); } }, '清空'),
            h('label', { className: 'sim-chk' }, ansCb, h('span', null, '卷尾另起一页附答案与解析'))
          ),
          h(
            'button',
            {
              type: 'button',
              className: 'btn btn-primary btn-sm',
              'data-testid': 'sb-print-a4-btn',
              onClick: () => handlePrintSelected(chosen),
            },
            `生成 A4 练习纸 (${chosen.length})`
          )
        )
      );
    }
  }

  async function render() {
    renderFilterBar();
    await renderListAndBar();
  }

  await reload();
  await render();

  return () => {
    disposed = true;
    urls.forEach((u) => URL.revokeObjectURL(u));
  };
}
