/**
 * 错题详情页 · 原题手稿 + 四格决策对照卡（2×2）+ 逐行遮罩接力 + 深度审题交互入口（Task 2）
 *
 * 严格保留既有功能与 testid：
 * - 「进入深度审题交互」（直达 engines/calc & engines/choice，零功能倒退）
 * - 「重置作答与错因」（reset-answer-mistakes）
 * - 「撤销上次打卡」（undo-last-checkin）
 * - 「删除该题」（delete-problem，二次确认写墓碑）
 * - 原始文件留档 / OCR 折叠 / A4 打印 / 导出离线 HTML
 */
import { h, clear, uid, stripLeadingQuestionIndex } from '../../core/dom.js';
import { splitStemSourceQuote, filterRealSubQuestions } from '../../core/text-clean.js';
import { getReservePool } from '../../core/reserve-bank.js';
import { resolveProblemStemImages } from '../../core/image-resolver.js';
import { db } from '../../core/db.js';
import { bus } from '../../core/bus.js';
import { getDomainConfig, getTypeLabel } from '../../core/schema.js';
import { renderRichText } from '../../core/tex.js';
import { formatSize, compressImage } from '../../core/image-utils.js';
import { isDue, fmtDate, scheduleOf } from '../../core/review.js';
import { icon } from '../../components/icons.js';
import { toast } from '../../components/toast.js';
import { openModal } from '../../components/modal.js';
import { openLightbox } from '../../components/lightbox.js';
import { openProblemsPrintModal, triggerSystemPrint } from '../../core/print-engine.js';
import { exportOfflineHtml } from '../../core/offline-export.js';
import { loadWeaknessStats, getWarningsForProblem, getBoostSets } from '../../core/weakness-stats.js';
import { buildQueryFromProblem, findSimilarPastPapers, savePastPaperToWrongBank } from '../../core/past-papers.js';
import { readBankUsagePool, markBankFullDone } from '../../core/bank-usage.js';
import {
  SIMILAR_MODE_SAME,
  SIMILAR_MODE_VARIANT,
  routeSimilarCandidates,
  attachPitfallExampleToProblem,
  buildSpecialSheetPrintHtml,
  commitPrintedSpecialSheet,
} from '../../core/similar-builder.js';
import { resetAnswerAndMistakes, hasResettableContent } from '../../core/answer-reset.js';
import { undoLastCheckin } from '../../core/review-undo.js';
import { hasSnapshot } from '../../core/review-snapshot.js';
import { syncReviewWithManualCardStatus } from '../../core/dual-track-review.js';
import { refreshCurrentView } from '../../core/view-refresh.js';
import {
  PATHOLOGIES,
  DIFFICULTY_SCALE,
  getSubjectDictionary,
} from '../../core/taxonomy-dictionary.js';
import {
  normalizeMistakeCard,
  applyMistakeCardPatch,
  createRelayMaskState,
  MISTAKE_STATUS_META,
} from '../../core/mistake-card.js';
import {
  loadBankReturnContext,
  buildBankReturnHref,
  normalizeMasterRichText,
} from '../../core/master-anatomy.js';
import {
  createOriginalAnswerFold,
  createFiveStepAnatomyPanel,
  renderFormulaHtml,
} from '../../components/five-step-anatomy.js';

export async function renderProblemDetailView(rootEl, { id }) {
  let rec = await db.get('problems', id);
  const urls = [];

  if (!rec) {
    rootEl.appendChild(
      h(
        'div',
        { className: 'container', style: { paddingTop: '48px' } },
        h(
          'div',
          { className: 'card empty-card' },
          h('h2', null, '未找到这道题'),
          h('p', null, '它可能已被删除。'),
          h('a', { href: '#/library/bank', className: 'btn btn-primary' }, '返回模型错题库')
        )
      )
    );
    return () => {};
  }

  const data = rec.data || {};
  const rev = await db.get('reviews', id);
  const progress = await db.get('progress', id);
  const fileRecs = [];
  const seenImg = new Set();
  for (const f of rec.files || []) {
    const im = await db.get('images', f.id);
    if (im?.blob && im.role !== 'answer') {
      seenImg.add(f.id);
      fileRecs.push({ meta: f, blob: im.blob, url: URL.createObjectURL(im.blob) });
    }
  }
  if (fileRecs.length === 0) {
    const allImgs = await db.getAll('images').catch(() => []);
    for (const im of allImgs) {
      if ((im.problemId === id || im.id === data?.problem?.originalImage) && im.blob && im.role !== 'answer' && !seenImg.has(im.id)) {
        seenImg.add(im.id);
        fileRecs.push({ meta: { id: im.id, name: im.name || 'original.jpg', size: im.size || im.blob.size }, blob: im.blob, url: URL.createObjectURL(im.blob) });
      }
    }
  }
  fileRecs.forEach((f) => urls.push(f.url));

  let card = normalizeMistakeCard(rec);
  let editMode = false;
  let relay = createRelayMaskState(card.relaySteps, { mode: 'browse' });
  let activeDetailTab = 'card'; // 'card' (Tab 1) | 'similar' (Tab 2)

  // 屡错雷达预警横幅（点击直达平铺 Tab 2，不再弹出旧窗口）
  const weaknessStats = await loadWeaknessStats();
  const myWarnings = getWarningsForProblem(rec, weaknessStats);
  let switchDetailTab = () => {};
  const weaknessBanner = myWarnings.length
    ? h(
        'div',
        { className: 'weakness-banner', 'data-testid': 'detail-weakness-banner', role: 'status' },
        h(
          'div',
          { className: 'weakness-banner-text' },
          h('span', { className: 'weakness-banner-icon' }, '提示'),
          h(
            'span',
            null,
            myWarnings
              .slice(0, 2)
              .map((w) => `【${w.name}】已累计出错 ${w.count} 次`)
              .join('；')
          )
        ),
        h(
          'button',
          {
            type: 'button',
            className: 'btn btn-primary btn-sm',
            'data-testid': 'detail-weakness-cta',
            onClick: () => switchDetailTab('similar'),
          },
          '去平铺类似题拆招 →'
        )
      )
    : null;

  // 原题手稿区（宣纸暖底 + 高清原图 + 全量 KaTeX 渲染 + 离线回查 614 张书本原图）
  const p = data.problem || {};
  const stemParts = (p.sentences || []).map((s) => splitStemSourceQuote(stripLeadingQuestionIndex(s.text)));
  const stemHtml = renderFormulaHtml(stemParts.map((part) => part.stem).filter(Boolean).join('\n'));
  const stemSources = stemParts.flatMap((part) => part.sources);
  const realSubQuestions = filterRealSubQuestions(p.subQuestions || []);

  const stemGalleryHost = h('div', { className: 'fg-orig-gallery-host' });
  function renderStemGallery(resolvedImgs) {
    clear(stemGalleryHost);
    if (!resolvedImgs.length) return;
    stemGalleryHost.appendChild(
      h(
        'div',
        { className: 'fg-orig-gallery', 'data-testid': 'detail-stem-gallery' },
        ...resolvedImgs.map((im) =>
          h(
            'button',
            {
              type: 'button',
              className: 'fg-orig-img-btn',
              title: '点击放大查看高清原图',
              onClick: () => openLightbox({ title: im.name || '原题图', imgSrc: im.src }),
            },
            h('img', {
              src: im.src,
              alt: im.name || '原题图',
              onError: (e) => {
                const btn = e.target?.closest?.('.fg-orig-img-btn');
                if (btn) btn.remove();
              },
            })
          )
        )
      )
    );
  }
  const initUploaded = fileRecs.map((f) => ({ src: f.url, name: f.meta.name }));
  const initStemImgs = resolveProblemStemImages(rec, { uploadedImages: initUploaded });
  renderStemGallery(initStemImgs);
  if (!initStemImgs.length) {
    getReservePool({ subject: card.subject })
      .then((pool) => {
        const recovered = resolveProblemStemImages(rec, { uploadedImages: initUploaded, reservePool: pool });
        if (recovered.length) renderStemGallery(recovered);
      })
      .catch(() => {});
  }

  const reflow = h(
    'div',
    { className: 'reflow fg-manuscript-body' },
    stemHtml ? h('p', { className: 'reflow-text', html: stemHtml }) : null,
    ...stemSources.map((src) => h('p', { className: 'fg-stem-source', 'data-testid': 'fg-stem-source', html: renderFormulaHtml(src) })),
    stemGalleryHost,
    realSubQuestions.length
      ? h('div', { className: 'pc-subq' }, ...realSubQuestions.map((q, i) => h('div', null, h('b', null, `(${i + 1}) `), h('span', { html: renderFormulaHtml(stripLeadingQuestionIndex(q.text)) }))))
      : null,
    (p.options || []).length
      ? h('div', { className: 'pc-opts' }, ...p.options.map((o) => h('div', null, h('b', null, `${o.key}. `), h('span', { html: renderFormulaHtml(o.text) }))))
      : null
  );

  // 原书完整解析 / 原始答案（默认折叠防剧透，支持 KaTeX + 原图灯箱 + 随时贴字/贴图补充）
  const origAnswerFold = createOriginalAnswerFold({
    getRec: () => rec,
    onRecUpdated: (updated) => {
      rec = updated;
      card = normalizeMistakeCard(rec);
    },
    registerUrl: (u) => urls.push(u),
  });

  // 主动开启式「五步深析工作台」（交互动图 + 模型骨架 + 标准五步拆解法）
  // 取消按星级强制展开：所有理数错题（含 ★4~★5 压轴题）默认仅展示四格决策卡、逐行遮罩与默认折叠原书解析；
  // 仅当用户主动点击顶部「开启五步深析」时展开工作台，且随时可收起。
  let deepWorkbenchOpen = Boolean(card.deepWorkbenchEnabled);
  let activeDeepPanel = null;
  const bossFiveStepHost = h('div', { className: 'detail-five-step-host', 'data-testid': 'detail-deep-workbench-host' });
  const deepToggleHost = h('span', { className: 'detail-deep-toggle-host' });

  async function setDeepWorkbenchOpen(nextOpen, { scrollIntoView = false } = {}) {
    deepWorkbenchOpen = Boolean(nextOpen);
    const updated = applyMistakeCardPatch(rec, { deepWorkbenchEnabled: deepWorkbenchOpen });
    await db.put('problems', updated).catch(() => {});
    rec = updated;
    card = normalizeMistakeCard(rec);
    renderDeepToggle();
    renderBossFiveStep();
    if (deepWorkbenchOpen && scrollIntoView) {
      requestAnimationFrame(() => {
        bossFiveStepHost.scrollIntoView?.({ behavior: 'smooth', block: 'start' });
      });
    }
  }

  function renderDeepToggle() {
    clear(deepToggleHost);
    deepToggleHost.appendChild(
      h(
        'button',
        {
          type: 'button',
          className: `btn btn-sm ${deepWorkbenchOpen ? 'btn-primary is-deep-on' : 'btn-outline'}`,
          'data-testid': 'toggle-deep-workbench',
          'aria-expanded': String(deepWorkbenchOpen),
          title: deepWorkbenchOpen ? '点击收起五步深析工作台（动图 + 模型骨架 + 五步拆解）' : '展开交互动图、模型骨架与标准五步拆解工作台',
          onClick: () => setDeepWorkbenchOpen(!deepWorkbenchOpen, { scrollIntoView: !deepWorkbenchOpen }),
        },
        deepWorkbenchOpen ? '已开启五步深析' : '开启五步深析'
      )
    );
  }

  function renderBossFiveStep() {
    if (activeDeepPanel) {
      activeDeepPanel.destroy?.();
      activeDeepPanel = null;
    }
    clear(bossFiveStepHost);
    if (!deepWorkbenchOpen) return;
    activeDeepPanel = createFiveStepAnatomyPanel({
      getRec: () => rec,
      getOriginalAnswerText: () => origAnswerFold.getText(),
      onRecUpdated: (updated) => {
        rec = updated;
        card = normalizeMistakeCard(rec);
      },
      onCollapse: () => setDeepWorkbenchOpen(false),
      headingTitle: '五步深析工作台 · 动图 + 模型骨架 + 标准五步拆解',
      headingSub: '交互动图演示 · 三轴模型骨架 · ① 破题切入口 → ② 核心推演链 → ③ 核心知识点 → ④ 万能模板 → ⑤ 易错坑位',
    });
    bossFiveStepHost.appendChild(activeDeepPanel.el);
  }
  renderDeepToggle();
  renderBossFiveStep();

  const fourGridHost = h('div', { className: 'fg-host', 'data-testid': 'four-grid-host' });

  function renderFourGrid() {
    clear(fourGridHost);
    card = normalizeMistakeCard(rec);

    // 编辑态（建档态全不遮，修改配角接口实时同步索引）
    if (editMode) {
      const dict = getSubjectDictionary(card.subject) || getSubjectDictionary('physics');
      const leads = dict?.leadModels || [];
      const supports = dict?.supportModels || [];
      const chosenSup = new Set(card.supportModels);

      const leadSel = h(
        'select',
        { className: 'select', 'data-testid': 'fg-edit-lead' },
        ...(!leads.includes(card.leadModel) && card.leadModel ? [h('option', { value: card.leadModel, selected: true }, card.leadModel)] : []),
        ...leads.map((m) => h('option', { value: m, selected: card.leadModel === m }, m))
      );
      const pathSel = h(
        'select',
        { className: 'select', 'data-testid': 'fg-edit-pathology' },
        ...PATHOLOGIES.map((pt) => h('option', { value: pt.code, selected: card.pathology === pt.code }, pt.label))
      );
      const diffSel = h(
        'select',
        { className: 'select', 'data-testid': 'fg-edit-diff' },
        ...DIFFICULTY_SCALE.map((d) => h('option', { value: String(d.level), selected: card.difficulty === d.level }, `${d.star} · ${d.name}`))
      );
      const statusSel = h(
        'select',
        { className: 'select', 'data-testid': 'fg-edit-status' },
        ...Object.values(MISTAKE_STATUS_META).map((m) => h('option', { value: m.key, selected: card.cardStatus === m.key }, `${m.label} (${m.short})`))
      );
      const wrongIn = h('textarea', { className: 'textarea', rows: 2, 'data-testid': 'fg-edit-wrong' }, card.wrongChain);
      const rightIn = h('textarea', { className: 'textarea', rows: 2, 'data-testid': 'fg-edit-right' }, card.rightChain);
      const sigIn = h('input', { className: 'input', 'data-testid': 'fg-edit-signals', value: card.triggerSignals.join('，'), placeholder: '多个触发词用逗号分隔' });
      const stepsIn = h('textarea', { className: 'textarea', rows: 4, 'data-testid': 'fg-edit-steps', placeholder: '每行 1 个关键推理步（供逐行遮罩接力）' }, card.relaySteps.join('\n'));
      const origAnsIn = h('textarea', { className: 'textarea', rows: 4, 'data-testid': 'fg-edit-original-answer', placeholder: '原书完整解析 / 原始参考答案（支持 $...$ 与 $$...$$ 公式）' }, card.originalAnalysis || origAnswerFold.getText() || '');
      let editAnsBlob = null;
      let editAnsName = '';
      const editAnsHint = h('span', { className: 'muted', style: { fontSize: '12.5px' } }, '选填：可附原始答案截图 / 拍照');
      const editAnsFile = h('input', {
        type: 'file',
        accept: 'image/*',
        className: 'hidden',
        onChange: async () => {
          const f = editAnsFile.files?.[0];
          if (!f) return;
          try {
            const c = await compressImage(f);
            editAnsBlob = c.blob || f;
            editAnsName = f.name || `answer-${Date.now()}.jpg`;
          } catch {
            editAnsBlob = f;
            editAnsName = f.name || `answer-${Date.now()}.jpg`;
          }
          editAnsHint.textContent = `已选答案图：${editAnsName}`;
        },
      });

      const supWrap = h('div', { className: 'qc-chip-grid' });
      function drawSup() {
        clear(supWrap);
        for (const s of supports) {
          const on = chosenSup.has(s);
          supWrap.appendChild(
            h(
              'button',
              {
                type: 'button',
                className: `qc-chip${on ? ' is-on' : ''}`,
                onClick: () => {
                  if (chosenSup.has(s)) chosenSup.delete(s);
                  else chosenSup.add(s);
                  drawSup();
                },
              },
              s
            )
          );
        }
      }
      drawSup();

      fourGridHost.appendChild(
        h(
          'section',
          { className: 'card card-pad stack fg-edit-card', 'data-testid': 'fg-edit-form' },
          h(
            'div',
            { className: 'row-between' },
            h('h2', { className: 'card-title' }, '编辑四格决策卡（建档态全展开）'),
            h('button', { type: 'button', className: 'btn btn-ghost btn-sm', onClick: () => { editMode = false; renderFourGrid(); } }, '取消')
          ),
          h('div', { className: 'qc-row-2' },
            h('label', { className: 'field' }, h('span', { className: 'field-label' }, '主角模型'), leadSel),
            h('label', { className: 'field' }, h('span', { className: 'field-label' }, '错题状态'), statusSel)
          ),
          h('div', { className: 'qc-row-2' },
            h('label', { className: 'field' }, h('span', { className: 'field-label' }, '强制病灶'), pathSel),
            h('label', { className: 'field' }, h('span', { className: 'field-label' }, '结构拼装星级（仅参考）'), diffSel)
          ),
          h('div', { className: 'field' }, h('span', { className: 'field-label' }, '配角接口（保存后实时更新模型库索引）'), supWrap),
          h('label', { className: 'field' }, h('span', { className: 'field-label qc-err-label' }, '✗ 错误决策链'), wrongIn),
          h('label', { className: 'field' }, h('span', { className: 'field-label qc-ok-label' }, '✓ 正确触发路径（第一刀）'), rightIn),
          h('label', { className: 'field' }, h('span', { className: 'field-label' }, '硬触发词（逗号分隔）'), sigIn),
          h('label', { className: 'field' }, h('span', { className: 'field-label' }, '逐行遮罩接力步骤（每行 1 步）'), stepsIn),
          h('label', { className: 'field' }, h('span', { className: 'field-label' }, '原书完整解析 / 原始答案（默认折叠防剧透）'), origAnsIn),
          h(
            'div',
            { className: 'row', style: { gap: '8px', flexWrap: 'wrap' } },
            editAnsFile,
            h('button', { type: 'button', className: 'btn btn-outline btn-sm', onClick: () => editAnsFile.click() }, '+ 附原始答案图片'),
            editAnsHint
          ),
          h(
            'div',
            { className: 'qc-foot-actions' },
            h(
              'button',
              {
                type: 'button',
                className: 'btn btn-primary',
                'data-testid': 'fg-edit-save',
                onClick: async () => {
                  try {
                    const prevStatus = card.cardStatus;
                    const nextAnsImgs = [...(card.originalAnalysisImages || [])];
                    if (editAnsBlob) {
                      const imgId = uid('img');
                      const now = Date.now();
                      await db.put('images', {
                        id: imgId,
                        problemId: rec.id,
                        role: 'answer',
                        name: editAnsName || `answer-${now}.jpg`,
                        size: editAnsBlob.size || 0,
                        blob: editAnsBlob,
                        createdAt: now,
                        updatedAt: now,
                      });
                      nextAnsImgs.push({ imgId, name: editAnsName || '原始答案图' });
                    }
                    const updated = applyMistakeCardPatch(rec, {
                      leadModel: leadSel.value,
                      supportModels: [...chosenSup],
                      pathology: pathSel.value,
                      difficulty: Number(diffSel.value),
                      cardStatus: statusSel.value,
                      wrongChain: wrongIn.value,
                      rightChain: rightIn.value,
                      triggerSignals: sigIn.value,
                      relaySteps: stepsIn.value,
                      originalAnalysis: origAnsIn.value,
                      originalAnalysisImages: nextAnsImgs,
                    });
                    await db.put('problems', updated);
                    if (statusSel.value !== prevStatus) {
                      await syncReviewWithManualCardStatus(rec.id, statusSel.value, { prevStatus });
                    }
                    rec = updated;
                    card = normalizeMistakeCard(rec);
                    relay = createRelayMaskState(card.relaySteps, { mode: 'browse' });
                    editMode = false;
                    bus.emit('ledger:changed');
                    toast('四格决策卡已保存，主配角索引与复习队列已实时同步', 'ok');
                    renderFourGrid();
                    origAnswerFold.refresh();
                    renderBossFiveStep();
                  } catch (err) {
                    toast(err?.message || '保存失败', 'err');
                  }
                },
              },
              '保存并同步索引'
            )
          )
        )
      );
      return;
    }

    const blindMode = !relay.allCellsRevealed;
    const openedCells = relay.revealedCellCount;
    const allCellsOpen = relay.allCellsRevealed;

    // 顶部控制栏：四格盲测总控 + 编辑四格卡
    const ctrlBar = h(
      'div',
      { className: 'fg-ctrl-bar' },
      h(
        'div',
        { className: 'fg-ctrl-left' },
        h('span', { className: 'fg-section-kicker' }, '四格决策卡 · 2×2'),
        h('span', { className: 'mb-star-badge' }, `${card.difficultyMeta.star} ${card.difficultyMeta.name}`),
        h('span', { className: 'fg-status-chip' }, MISTAKE_STATUS_META[card.cardStatus]?.label || '活性在库')
      ),
      h(
        'div',
        { className: 'row', style: { gap: '6px', flexWrap: 'wrap' } },
        h(
          'button',
          {
            type: 'button',
            className: `btn btn-sm ${blindMode ? 'btn-primary' : 'btn-outline'}`,
            'data-testid': 'fg-blind-toggle',
            onClick: () => {
              if (allCellsOpen) {
                relay.maskAllCells();
                relay.resetSteps();
              } else {
                relay.revealAllCells();
              }
              renderFourGrid();
            },
          },
          allCellsOpen ? '全部遮盖 · 进入盲测' : `全部揭晓（已开 ${openedCells}/4）`
        ),
        h(
          'button',
          {
            type: 'button',
            className: 'btn btn-outline btn-sm',
            'data-testid': 'fg-edit-btn',
            onClick: () => {
              editMode = true;
              renderFourGrid();
            },
          },
          '编辑四格卡'
        )
      )
    );

    // 四格共用：可点击的虚线遮罩 + 已揭晓格右上角的轻量「重新遮盖」
    const cellMask = (key, hint) =>
      h(
        'button',
        {
          type: 'button',
          className: 'fg-blind-mask',
          'data-testid': `fg-mask-${key}`,
          title: '点击揭晓本格',
          onClick: () => {
            relay.revealCell(key);
            renderFourGrid();
          },
        },
        `${hint} · 点击揭晓本格`
      );
    const cellRemask = (key) =>
      blindMode && relay.isCellRevealed(key)
        ? h(
            'button',
            {
              type: 'button',
              className: 'fg-remask-btn',
              'data-testid': `fg-remask-${key}`,
              onClick: () => {
                relay.maskCell(key);
                renderFourGrid();
              },
            },
            '重新遮盖'
          )
        : null;

    // 格 ①：模型拆解（主角 + 配角接口 + 去练该模型单点纸 →）
    const drillTargetAction = card.supportModels[0] || card.leadModel || '';
    const drillModelHref = `#/train?mode=action&action=${encodeURIComponent(drillTargetAction)}&subject=${encodeURIComponent(card.subject)}`;
    const modelRevealed = relay.isCellRevealed('model');
    const cell1 = h(
      'div',
      { className: `fg-cell${modelRevealed ? '' : ' is-blind'}`, 'data-testid': 'fg-cell-model' },
      h(
        'div',
        { className: 'fg-cell-head row-between' },
        h('div', { className: 'row', style: { gap: '8px' } }, h('span', { className: 'fg-num' }, '01'), h('strong', null, '模型拆解')),
        h(
          'div',
          { className: 'row', style: { gap: '6px', flexWrap: 'wrap' } },
          modelRevealed ? h('a', { href: drillModelHref, className: 'fg-sup-link fg-drill-cta', 'data-testid': 'fg-drill-model-sheet' }, '去练该模型单点纸 →') : null,
          cellRemask('model')
        )
      ),
      modelRevealed
        ? h(
            'div',
            { className: 'fg-cell-body' },
            h('div', { className: 'fg-kv' }, h('span', { className: 'fg-k' }, '主角'), h('span', { className: 'fg-lead-tag' }, card.leadModel)),
            h(
              'div',
              { className: 'fg-kv' },
              h('span', { className: 'fg-k' }, '配角接口'),
              card.supportModels.length
                ? h(
                    'div',
                    { className: 'fg-sup-pills' },
                    ...card.supportModels.map((sm) =>
                      h(
                        'a',
                        {
                          href: `#/train?mode=action&action=${encodeURIComponent(sm)}&subject=${card.subject}`,
                          className: 'fg-sup-link',
                          title: `点击直达「${sm}」单点连击`,
                          'data-testid': 'fg-support-pill',
                        },
                        `${sm} ↗`
                      )
                    )
                  )
                : h('span', { className: 'muted', style: { fontSize: '12.5px' } }, '未挂配角接口（可点「编辑四格卡」添加）')
            )
          )
        : cellMask('model', '盲测中：先独立判断主角模型与配角接口')
    );

    // 格 ②：精准病灶枚举（含 A/B/C 四字概括标签）
    const diagGroupTag =
      card.pathology === 'A_knowledge'
        ? 'A · 概念公式'
        : card.pathology === 'C_execution' || card.pathology === 'P4_calc'
          ? 'C · 动作失误'
          : 'B · 模型思路';
    const pathologyRevealed = relay.isCellRevealed('pathology');
    const cell2 = h(
      'div',
      { className: `fg-cell${pathologyRevealed ? '' : ' is-blind'}`, 'data-testid': 'fg-cell-pathology' },
      h(
        'div',
        { className: 'fg-cell-head row-between' },
        h('div', { className: 'row', style: { gap: '8px' } }, h('span', { className: 'fg-num' }, '02'), h('strong', null, '精准病灶枚举')),
        cellRemask('pathology')
      ),
      pathologyRevealed
        ? h(
            'div',
            { className: 'fg-cell-body' },
            h('div', { className: 'fg-kv' }, h('span', { className: 'fg-k' }, '归口'), h('span', { className: 'fg-lead-tag' }, diagGroupTag)),
            h('div', { className: 'fg-kv' }, h('span', { className: 'fg-k' }, '病灶'), h('span', { className: 'fg-path-tag' }, card.pathologyMeta.label))
          )
        : cellMask('pathology', '盲测中：先回忆本题属于概念、思路还是动作失误')
    );

    // 格 ③：红绿核心对比（柔粉底「我当时想错了（惯性错路）」vs 浅松绿底「正确触发路径（通用念头）」）
    const genCb = h('input', {
      type: 'checkbox',
      checked: card.generalizable,
      'data-testid': 'fg-generalizable-cb',
      onChange: async () => {
        const updated = applyMistakeCardPatch(rec, { generalizable: genCb.checked });
        await db.put('problems', updated);
        rec = updated;
        toast(genCb.checked ? '已确认通用性：换一道题依然可用' : '已取消通用性标记', 'info');
      },
    });

    const chainsRevealed = relay.isCellRevealed('chains');
    const cell3 = h(
      'div',
      { className: `fg-cell${chainsRevealed ? '' : ' is-blind'}`, 'data-testid': 'fg-cell-chains' },
      h(
        'div',
        { className: 'fg-cell-head row-between' },
        h('div', { className: 'row', style: { gap: '8px' } }, h('span', { className: 'fg-num' }, '03'), h('strong', null, '红绿核心对比')),
        cellRemask('chains')
      ),
      chainsRevealed
        ? h(
            'div',
            { className: 'fg-chains-wrap' },
            h(
              'div',
              { className: 'fg-dual-cols' },
              h(
                'div',
                { className: 'fg-chain-box is-wrong' },
                h('div', { className: 'fg-chain-label' }, '✗ 我当时想错了（惯性错路）'),
                h('div', { className: 'fg-chain-text', html: card.wrongChain ? renderFormulaHtml(card.wrongChain) : '<span class="muted">尚未填写（点击编辑补充）</span>' })
              ),
              h(
                'div',
                { className: 'fg-chain-box is-right' },
                h('div', { className: 'fg-chain-label' }, '✓ 正确触发路径（通用念头）'),
                h('div', { className: 'fg-chain-text', html: card.rightChain ? renderFormulaHtml(card.rightChain) : '<span class="muted">尚未填写（点击编辑补充）</span>' })
              )
            ),
            h('label', { className: 'fg-gen-check' }, genCb, h('span', null, '通用性自检：这条触发路径换一道同模型题还能直接用'))
          )
        : cellMask('chains', '盲测中：先说出你的第一刀，再核对红绿双链')
    );

    // 格 ④：硬触发信号（自动汇入《个人高频触发词总表》）
    const triggersRevealed = relay.isCellRevealed('triggers');
    const cell4 = h(
      'div',
      { className: `fg-cell${triggersRevealed ? '' : ' is-blind'}`, 'data-testid': 'fg-cell-triggers' },
      h(
        'div',
        { className: 'fg-cell-head row-between' },
        h('div', { className: 'row', style: { gap: '8px' } }, h('span', { className: 'fg-num' }, '04'), h('strong', null, '硬触发信号')),
        h(
          'div',
          { className: 'row', style: { gap: '6px', flexWrap: 'wrap' } },
          triggersRevealed
            ? h('a', { href: `#/library/bank?subject=${encodeURIComponent(card.subject)}&openTriggers=1`, className: 'fg-sup-link' }, '自动汇入总表 ↗')
            : null,
          cellRemask('triggers')
        )
      ),
      triggersRevealed
        ? h(
            'div',
            { className: 'fg-cell-body' },
            card.triggerSignals.length
              ? h('div', { className: 'fg-sig-list' }, ...card.triggerSignals.map((sig) => h('span', { className: 'fg-sig-chip is-amber', html: renderFormulaHtml(sig) })))
              : h('span', { className: 'muted', style: { fontSize: '12.5px' } }, '暂未提取硬触发词（点击「编辑四格卡」补充，将自动汇总至个人高频触发词总表）')
          )
        : cellMask('triggers', '盲测中：从题干圈出决定第一刀的硬触发词')
    );

    // 下半屏：逐行遮罩接力揭晓（独立全宽卡片区，彻底淘汰空壳深度审题）
    const stepsList = card.relaySteps;
    const relaySection = h(
      'section',
      { className: 'fg-cell fg-relay-panel', 'data-testid': 'fg-cell-relay' },
      h(
        'div',
        { className: 'fg-cell-head fg-relay-head' },
        h('div', { className: 'row', style: { gap: '8px' } }, h('span', { className: 'fg-num' }, '接力'), h('strong', null, '逐行遮罩接力揭晓'), h('span', { className: 'fg-relay-stat' }, `已揭晓 ${relay.revealedCount}/${relay.total} 行`)),
        h(
          'div',
          { className: 'row', style: { gap: '6px', flexWrap: 'wrap' } },
          relay.revealedCount > 0
            ? h('button', { type: 'button', className: 'btn btn-ghost btn-sm', 'data-testid': 'relay-reset-btn', onClick: () => { relay.resetSteps(); renderFourGrid(); } }, '重新遮罩')
            : null,
          !relay.allRevealed
            ? h('button', { type: 'button', className: 'btn btn-outline btn-sm', 'data-testid': 'relay-next-btn', onClick: () => { relay.revealNext(); renderFourGrid(); } }, '再放开一行线索 →')
            : null,
          !relay.allRevealed
            ? h(
                'button',
                {
                  type: 'button',
                  className: 'btn btn-primary btn-sm',
                  'data-testid': 'relay-reveal-all-btn',
                  onClick: () => {
                    relay.revealAll();
                    renderFourGrid();
                    toast('全解已展开，对照检查你的推演链条吧！', 'ok');
                  },
                },
                '✓ 我自己推通了 · 核对全解'
              )
            : h('span', { className: 'fg-relay-done' }, '✓ 已核对全解')
        )
      ),
      stepsList.length
        ? h(
            'ol',
            { className: 'fg-relay-list' },
            ...stepsList.map((st, idx) => {
              const visible = relay.isStepVisible(idx);
              const revealFromRow = () => {
                if (!visible) {
                  relay.revealNext();
                  renderFourGrid();
                }
              };
              return h(
                'li',
                {
                  className: `fg-relay-row${visible ? ' is-open' : ' is-masked'}`,
                  role: visible ? null : 'button',
                  tabindex: visible ? null : '0',
                  'data-step-idx': String(idx),
                  'data-masked': String(!visible),
                  onClick: revealFromRow,
                  onKeydown: (e) => {
                    if (!visible && (e.key === 'Enter' || e.key === ' ')) {
                      e.preventDefault();
                      revealFromRow();
                    }
                  },
                },
                h('span', { className: 'fg-relay-no' }, String(idx + 1).padStart(2, '0')),
                visible
                  ? h('div', { className: 'fg-relay-text', html: renderFormulaHtml(st) })
                  : h(
                      'div',
                      { className: 'fg-relay-veil' },
                      idx === relay.revealedCount
                        ? '磨砂遮罩 · 点整行放开本行线索'
                        : '磨砂遮罩 · 点整行按序放开下一行线索'
                    )
              );
            })
          )
        : h('p', { className: 'muted', style: { fontSize: '13px', margin: '8px 0 0' } }, '暂无分步线索，点击「编辑四格卡」可拆出 3~5 行接力步。')
    );

    fourGridHost.appendChild(ctrlBar);
    fourGridHost.appendChild(h('div', { className: 'fg-grid fg-grid-2x2' }, cell1, cell2, cell3, cell4));
    fourGridHost.appendChild(relaySection);

    // 踩坑附例紧凑子卡片区（防错题库裂变：变式做错挂在这里，不另建活性主卡）
    if (card.pitfallExamples.length > 0) {
      fourGridHost.appendChild(
        h(
          'section',
          { className: 'fg-pitfalls-card', 'data-testid': 'pitfall-examples-zone' },
          h(
            'div',
            { className: 'fg-pitfalls-head' },
            h('strong', null, `踩坑附例（${card.pitfallExamples.length} 条 · 不另建活性主卡）`),
            h('span', { className: 'muted', style: { fontSize: '12px' } }, '与原题做差异触发词对照，避免同类题无限裂变')
          ),
          h(
            'div',
            { className: 'fg-pitfalls-list' },
            ...card.pitfallExamples.map((pe) =>
              h(
                'details',
                { className: 'fg-pitfall-item' },
                h(
                  'summary',
                  { className: 'fg-pitfall-sum' },
                  h('span', { className: 'mb-star-badge' }, `★${pe.difficulty || 3}`),
                  h('strong', { className: 'fg-pitfall-src' }, pe.sourceLabel || pe.title),
                  h('span', { className: 'fg-pitfall-note' }, pe.note || pe.summaryLine)
                ),
                h(
                  'div',
                  { className: 'fg-pitfall-body' },
                  pe.stem ? h('div', { className: 'reflow-text', html: renderFormulaHtml(pe.stem) }) : h('p', { className: 'muted' }, pe.summaryLine || '暂无完整题干')
                )
              )
            )
          )
        )
      );
    }
  }

  renderFourGrid();

  /* ==================== Tab 2：平铺「类似题与 A4 组卷」（废除旧弹窗） ==================== */
  const simState = {
    mode: SIMILAR_MODE_SAME,
    count: 5,
    loaded: false,
    loading: false,
    rawCandidates: [],
    existingIds: [],
    lockedIds: new Set(),
    expandedIds: new Set(),
    seenIds: new Set(),
    currentBatch: [],
    appendAnalysisPage: true,
    markFullDoneAfterPrint: true,
    nakedSheet: false,
  };

  const simHost = h('section', { className: 'sim-tab-host hidden', 'data-testid': 'detail-similar-tab' });

  async function loadSimilarCandidatesIfNeeded() {
    if (simState.loaded || simState.loading) return;
    simState.loading = true;
    renderSimilarTab();
    try {
      const [allProbs, scored] = await Promise.all([
        db.getAll('problems').catch(() => []),
        findSimilarPastPapers({
          ...buildQueryFromProblem(rec.data),
          boost: getBoostSets(weaknessStats),
          limit: 120,
          minPct: 1,
          includeReserve: true,
        }),
      ]);
      simState.existingIds = allProbs.filter((p) => p?.isReserve !== true).map((p) => p.id);
      simState.rawCandidates = scored;
      simState.loaded = true;
    } catch (err) {
      console.warn('[detail-similar] 检索类似题失败', err);
      toast('类似题检索失败，请稍后重试', 'err');
    } finally {
      simState.loading = false;
      renderSimilarTab();
    }
  }

  function computeCurrentSimilarBatch({ refresh = false } = {}) {
    if (refresh) {
      for (const it of simState.currentBatch) {
        if (!simState.lockedIds.has(it.id)) simState.seenIds.add(it.id);
      }
    }
    const pool = readBankUsagePool();
    const res = routeSimilarCandidates(rec, simState.rawCandidates, {
      mode: simState.mode,
      usagePool: pool,
      existingProblemIds: simState.existingIds,
      count: simState.count,
      lockedIds: [...simState.lockedIds],
      seenIds: [...simState.seenIds],
      allowRelaxedFallback: true,
    });
    simState.currentBatch = res.items;
    return res;
  }

  function renderSimilarTab() {
    clear(simHost);
    if (simState.loading) {
      simHost.appendChild(h('div', { className: 'card empty-card' }, h('p', { className: 'muted' }, '正在按四维相似度与 14 天冷却规则筛题…')));
      return;
    }

    const routed = computeCurrentSimilarBatch();
    const firstAction = card.supportModels[0] || '';
    const actionHref = firstAction
      ? `#/train?mode=action&action=${encodeURIComponent(firstAction)}&subject=${encodeURIComponent(card.subject)}`
      : `#/train?mode=action&subject=${encodeURIComponent(card.subject)}`;

    // 顶部精简筛选条
    const filterBar = h(
      'div',
      { className: 'sim-filter-bar card', 'data-testid': 'sim-filter-bar' },
      h(
        'div',
        { className: 'sim-filter-left' },
        h(
          'div',
          { className: 'qc-pill-group' },
          h(
            'button',
            {
              type: 'button',
              className: `qc-pill${simState.mode === SIMILAR_MODE_SAME ? ' is-on' : ''}`,
              'data-testid': 'sim-mode-same',
              onClick: () => {
                simState.mode = SIMILAR_MODE_SAME;
                simState.seenIds.clear();
                renderSimilarTab();
              },
            },
            '同频同类 (≥75%)'
          ),
          h(
            'button',
            {
              type: 'button',
              className: `qc-pill${simState.mode === SIMILAR_MODE_VARIANT ? ' is-on' : ''}`,
              'data-testid': 'sim-mode-variant',
              onClick: () => {
                simState.mode = SIMILAR_MODE_VARIANT;
                simState.seenIds.clear();
                renderSimilarTab();
              },
            },
            '略高换皮变式 (55%~74%)'
          )
        ),
        h('a', { href: actionHref, className: 'btn btn-ghost btn-sm', 'data-testid': 'sim-jump-action' }, firstAction ? `跳转「${firstAction}」动作纸 ↗` : '跳转局部动作纸 ↗')
      ),
      h(
        'div',
        { className: 'sim-filter-right' },
        h(
          'div',
          { className: 'qc-pill-group' },
          ...[3, 5].map((n) =>
            h(
              'button',
              {
                type: 'button',
                className: `qc-pill${simState.count === n ? ' is-on' : ''}`,
                'data-testid': `sim-count-${n}`,
                onClick: () => {
                  simState.count = n;
                  renderSimilarTab();
                },
              },
              `${n} 题`
            )
          )
        ),
        h(
          'button',
          {
            type: 'button',
            className: 'btn btn-outline btn-sm',
            'data-testid': 'sim-refresh-btn',
            onClick: () => {
              computeCurrentSimilarBatch({ refresh: true });
              renderSimilarTab();
              toast(simState.lockedIds.size ? `已换一批未勾选题，已锁定保留 ${simState.lockedIds.size} 道已勾项` : '已换一批候选题', 'info');
            },
          },
          '↻ 换一批'
        )
      )
    );

    const metaHint = h(
      'div',
      { className: 'sim-meta-strip' },
      h('span', null, `靶向模型：${card.leadModel}（${card.difficultyMeta.star}）`),
      routed.relaxedUsed ? h('span', { className: 'sim-soft-note' }, '严格高分池题量较少，已补充同模型参考题') : null,
      routed.stats.filteredCooldown > 0 ? h('span', { className: 'sim-soft-note' }, `已跳过 ${routed.stats.filteredCooldown} 道 14 天冷却期内题`) : null,
      routed.stats.filteredFullDone > 0 ? h('span', { className: 'sim-soft-note' }, `已过滤 ${routed.stats.filteredFullDone} 道整题已做`) : null
    );

    // 细横线平铺清单（取消旧弹窗与厚重卡片墙）
    const listWrap = h('div', { className: 'mb-hairline-list sim-list', 'data-testid': 'sim-flat-list' });
    if (!routed.items.length) {
      listWrap.appendChild(
        h(
          'div',
          { className: 'mb-empty-inline' },
          h('p', null, `当前「${simState.mode === SIMILAR_MODE_SAME ? '同频同类' : '略高换皮变式'}」下暂无新的可选题（可能已全部做完或仍在 14 天冷却期内）。`),
          h('a', { href: actionHref, className: 'btn btn-outline btn-sm' }, '去局部动作纸练单项 →')
        )
      );
    } else {
      for (const c of routed.items) {
        const checked = simState.lockedIds.has(c.id);
        const expanded = simState.expandedIds.has(c.id);
        const cb = h('input', {
          type: 'checkbox',
          checked,
          'aria-label': `勾选 ${c.sourceLabel}`,
          'data-testid': 'sim-row-cb',
          onChange: () => {
            if (cb.checked) simState.lockedIds.add(c.id);
            else simState.lockedIds.delete(c.id);
            renderSimilarTab();
          },
        });

        const accordion = expanded
          ? h(
              'div',
              { className: 'sim-accordion', 'data-testid': 'sim-accordion' },
              h('div', { className: 'sim-full-stem reflow-text', html: renderFormulaHtml(c.stem) }),
              c.stemImages.length
                ? h(
                    'div',
                    { className: 'fg-orig-gallery', style: { marginTop: '10px' } },
                    ...c.stemImages.map((im) => {
                      const src = typeof im === 'string' ? im : im?.src;
                      return src
                        ? h(
                            'button',
                            { type: 'button', className: 'fg-orig-img-btn', onClick: () => openLightbox({ title: c.sourceLabel, imgSrc: src }) },
                            h('img', { src, alt: '题干原图' })
                          )
                        : null;
                    })
                  )
                : null,
              h(
                'details',
                { className: 'fold sim-analysis-fold' },
                h('summary', null, '查看参考解析与去壳骨架（默认折叠不剧透）'),
                h(
                  'div',
                  { className: 'fold-body stack', style: { gap: '8px' } },
                  c.skeleton ? h('div', { html: `<b>去壳骨架：</b>${renderFormulaHtml(c.skeleton)}` }) : null,
                  c.analysis ? h('div', { html: renderFormulaHtml(c.analysis) }) : h('p', { className: 'muted' }, '请结合原书页码核对详尽步骤。'),
                  c.answer ? h('div', { html: `<b>参考答案：</b>${renderFormulaHtml(c.answer)}` }) : null,
                  c.analysisImages.length
                    ? h(
                        'div',
                        { className: 'fg-orig-gallery' },
                        ...c.analysisImages.map((im) => {
                          const src = typeof im === 'string' ? im : im?.src;
                          return src
                            ? h('button', { type: 'button', className: 'fg-orig-img-btn', onClick: () => openLightbox({ title: `${c.sourceLabel} · 解析图`, imgSrc: src }) }, h('img', { src, alt: '解析图' }))
                            : null;
                        })
                      )
                    : null
                )
              ),
              h(
                'div',
                { className: 'sim-acc-actions' },
                h(
                  'button',
                  {
                    type: 'button',
                    className: 'btn btn-primary btn-sm',
                    'data-testid': 'sim-attach-pitfall-btn',
                    onClick: async () => {
                      try {
                        const res = await attachPitfallExampleToProblem(id, c);
                        rec = res.problem;
                        card = normalizeMistakeCard(rec);
                        renderFourGrid();
                        toast('已挂为原题踩坑附例，原主卡已退回第 1 天做差异检索（不新增活性错题）', 'ok', 4200);
                      } catch (err) {
                        toast(err?.message || '挂接失败', 'err');
                      }
                    },
                  },
                  '做错了 · 挂为原题踩坑附例'
                ),
                h(
                  'button',
                  {
                    type: 'button',
                    className: 'btn btn-outline btn-sm',
                    'data-testid': 'sim-independent-save-btn',
                    onClick: async () => {
                      await savePastPaperToWrongBank(c.paper);
                      simState.existingIds.push(c.id);
                      simState.lockedIds.delete(c.id);
                      toast('已作为全新模型题独立收入模型错题库', 'ok');
                      renderSimilarTab();
                    },
                  },
                  '遇全新模型 · 独立收入错题库'
                )
              )
            )
          : null;

        listWrap.appendChild(
          h(
            'article',
            { className: `sim-item${checked ? ' is-sel' : ''}${expanded ? ' is-open' : ''}`, dataset: { id: c.id }, 'data-testid': 'sim-row' },
            h(
              'div',
              { className: 'sim-row-main' },
              h('label', { className: 'mb-row-check' }, cb),
              h(
                'div',
                { className: 'sim-row-info' },
                h(
                  'div',
                  { className: 'sim-row-top' },
                  h('span', { className: 'mb-star-badge' }, c.difficultyMeta.star),
                  h('span', { className: `sim-target-pill${c.strictHit ? ' is-strict' : ''}` }, `${c.targetTag} ${c.matchPct}%`),
                  h('strong', { className: 'sim-src-bold' }, c.sourceLabel),
                  c.hasImage ? h('span', { className: 'sim-img-badge' }, '[含原图]') : null,
                  c.drilledBefore ? h('span', { className: 'sim-cooled-badge', title: '曾练局部动作且已过 14 天冷却期' }, '曾练局部') : null,
                  checked ? h('span', { className: 'sim-lock-badge' }, '已锁定') : null
                ),
                h('div', { className: 'sim-row-summary' }, c.summaryLine || '（纯图题，点击展开全文查看原图）')
              ),
              h(
                'div',
                { className: 'sim-row-ops' },
                h(
                  'button',
                  {
                    type: 'button',
                    className: 'btn btn-ghost btn-sm',
                    'data-testid': 'sim-expand-btn',
                    onClick: () => {
                      if (simState.expandedIds.has(c.id)) simState.expandedIds.delete(c.id);
                      else simState.expandedIds.add(c.id);
                      renderSimilarTab();
                    },
                  },
                  expanded ? '收起 ∧' : '展开全文 ∨'
                ),
                h(
                  'button',
                  {
                    type: 'button',
                    className: 'btn btn-outline btn-sm',
                    'data-testid': 'sim-mark-done-btn',
                    onClick: () => {
                      markBankFullDone(c.id);
                      simState.lockedIds.delete(c.id);
                      simState.expandedIds.delete(c.id);
                      toast('已标为整题已做，后续类似题将自动过滤', 'ok');
                      renderSimilarTab();
                    },
                  },
                  '标记已做'
                )
              )
            ),
            accordion
          )
        );
      }
    }

    // 底部悬浮 A4 组卷栏
    const selectedItems = routed.items.filter((x) => simState.lockedIds.has(x.id));
    const anaCb = h('input', {
      type: 'checkbox',
      checked: simState.appendAnalysisPage,
      'data-testid': 'sim-opt-analysis',
      onChange: () => { simState.appendAnalysisPage = anaCb.checked; },
    });
    const doneCb = h('input', {
      type: 'checkbox',
      checked: simState.markFullDoneAfterPrint,
      'data-testid': 'sim-opt-fulldone',
      onChange: () => { simState.markFullDoneAfterPrint = doneCb.checked; },
    });
    const nakedCb = h('input', {
      type: 'checkbox',
      checked: simState.nakedSheet,
      'data-testid': 'sim-opt-naked',
      onChange: () => { simState.nakedSheet = nakedCb.checked; },
    });

    const builderBar = h(
      'div',
      { className: 'sim-builder-bar', 'data-testid': 'sim-builder-bar' },
      h(
        'div',
        { className: 'sim-builder-left' },
        h('strong', { className: 'sim-sel-count' }, `已选 ${selectedItems.length} 题`),
        selectedItems.length > 0
          ? h('button', { type: 'button', className: 'btn btn-ghost btn-sm', onClick: () => { simState.lockedIds.clear(); renderSimilarTab(); } }, '清空')
          : null,
        h(
          'div',
          { className: 'sim-builder-opts' },
          h('label', { className: 'sim-chk' }, anaCb, h('span', null, '卷尾另起一页附解析')),
          h('label', { className: 'sim-chk' }, doneCb, h('span', null, '打印后标为整题已做（自动过滤防重复）')),
          h('label', { className: 'sim-chk' }, nakedCb, h('span', null, '打印为去标签裸卷'))
        )
      ),
      h(
        'button',
        {
          type: 'button',
          className: 'btn btn-primary btn-sm',
          'data-testid': 'sim-print-sheet-btn',
          disabled: selectedItems.length === 0,
          onClick: () => {
            const html = buildSpecialSheetPrintHtml(selectedItems, {
              sheetTitle: `思彦自学 · ${card.leadModel} 专项练习卷`,
              sourceLead: card.leadModel,
              appendAnalysisPage: simState.appendAnalysisPage,
              naked: simState.nakedSheet,
            });
            triggerSystemPrint(html);
            if (simState.markFullDoneAfterPrint) {
              commitPrintedSpecialSheet(selectedItems.map((x) => x.id), { markFullDone: true });
              for (const x of selectedItems) simState.lockedIds.delete(x.id);
              toast(`已生成 A4 专项卷并标记 ${selectedItems.length} 题为整题已做`, 'ok');
              renderSimilarTab();
            } else {
              toast(`已生成 ${selectedItems.length} 题 A4 专项练习卷`, 'ok');
            }
          },
        },
        `生成 A4 专项练习卷 (${selectedItems.length})`
      )
    );

    simHost.appendChild(filterBar);
    simHost.appendChild(metaHint);
    simHost.appendChild(listWrap);
    simHost.appendChild(builderBar);
  }

  // 原始文件与 OCR 折叠留档
  const fileBlock = h(
    'div',
    { className: 'file-block', 'data-testid': 'file-block' },
    h('div', { className: 'file-block-title' }, '原始文件（本地留档）'),
    fileRecs.length
      ? h(
          'div',
          { className: 'file-list' },
          ...fileRecs.map((f) =>
            h(
              'a',
              { className: 'file-row', href: f.url, download: f.meta.name, 'data-testid': 'file-download' },
              h('span', { className: 'file-dl' }, '↓'),
              h('span', { className: 'file-name' }, f.meta.name),
              h('span', { className: 'file-info' }, `图片 · ${formatSize(f.blob.size)}`)
            )
          )
        )
      : h('p', { className: 'muted', style: { fontSize: '13.5px' } }, rec.isDemo ? '内置公开示范题。' : '未保存上传原件。')
  );

  const originalFold = h(
    'details',
    { className: 'fold', 'data-testid': 'fold-original' },
    h('summary', null, '查看上传原件（已存数据库）'),
    h(
      'div',
      { className: 'fold-body' },
      fileRecs.length
        ? h('div', { className: 'orig-grid' }, ...fileRecs.map((f) => h('button', { type: 'button', className: 'orig-thumb', title: f.meta.name, onClick: () => openLightbox({ title: f.meta.name, imgSrc: f.url }) }, h('img', { src: f.url, alt: f.meta.name }))))
        : h('p', { className: 'muted', style: { fontSize: '13.5px' } }, '暂无上传原件。')
    )
  );

  const fallbackOcr = [
    ...(data?.problem?.sentences || []).map((s) => stripLeadingQuestionIndex(s.text)),
    ...(data?.problem?.subQuestions || []).map((q, i) => `(${i + 1}) ${stripLeadingQuestionIndex(q.text)}`),
    ...(data?.problem?.options || []).map((o) => `${o.key}. ${o.text}`),
  ].join('\n');
  const ocrText = (rec.ocrText && rec.ocrText.trim()) || fallbackOcr;
  const ocrFold = h(
    'details',
    { className: 'fold', 'data-testid': 'fold-ocr' },
    h('summary', null, '查看提取文字（OCR / PDF 文本）'),
    h('div', { className: 'fold-body ocr-text', html: ocrText ? renderFormulaHtml(ocrText) : '<span class="muted">暂无提取文字。</span>' })
  );

  const mistakes = progress?.mistakes || [];
  const canResetAnswer = hasResettableContent(progress);
  const resetAnswerBtn = h(
    'button',
    {
      type: 'button',
      className: 'btn btn-outline btn-sm',
      'data-testid': 'reset-answer-mistakes',
      disabled: !canResetAnswer,
      title: canResetAnswer ? '清空这道题的作答记录与错因归类，可重新作答' : '这道题目前没有作答或错因记录',
      onClick: () =>
        openModal({
          title: '重置作答与错因？',
          body: h(
            'p',
            { className: 'muted', style: { fontSize: '14px' } },
            '将清空这道题的作答记录（已选选项 / 审题作答）与错因归类、错因笔记。题干、配图、解析、结构指纹、书目出处与复习队列保持不变，重置后可重新作答、重新勾选错因。'
          ),
          actions: [
            { label: '取消', variant: 'btn-outline' },
            {
              label: '确认重置',
              variant: 'btn-danger',
              onClick: async () => {
                const res = await resetAnswerAndMistakes(id);
                if (res.ok) {
                  toast('已重置作答与错因，可重新作答', 'ok');
                  refreshCurrentView();
                } else {
                  toast('这道题目前没有可重置的作答或错因', 'info');
                }
              },
            },
          ],
        }),
    },
    '重置作答与错因'
  );

  const canUndoCheckin = hasSnapshot(rev);
  const undoCheckinBtn = canUndoCheckin
    ? h(
        'button',
        {
          type: 'button',
          className: 'btn btn-ghost btn-sm',
          'data-testid': 'undo-last-checkin',
          onClick: async () => {
            const res = await undoLastCheckin('problem', id);
            if (res.ok) {
              toast('已撤销上次打卡，复习轮次与排期已恢复', 'ok');
              refreshCurrentView();
            } else {
              toast('没有可撤销的打卡记录', 'info');
            }
          },
        },
        '撤销上次打卡'
      )
    : null;

  const delBtn = rec.isDemo
    ? h('span', { className: 'pill pill-line', title: '内置示范题随站点提供，不可删除' }, '内置示范题不可删除')
    : h(
        'button',
        {
          type: 'button',
          className: 'btn btn-danger btn-sm',
          'data-testid': 'delete-problem',
          onClick: () =>
            openModal({
              title: '删除该题？',
              body: h('p', { className: 'muted', style: { fontSize: '14px' } }, '将同时删除原图、复习计划、答题进度与认知卡片，并写入删除墓碑（另一台设备同步后也会移除）。此操作不可恢复。'),
              actions: [
                { label: '取消', variant: 'btn-outline' },
                {
                  label: '确认删除',
                  variant: 'btn-danger',
                  onClick: async () => {
                    await db.deleteProblem(id, { confirmed: true });
                    toast('已删除该题', 'ok');
                    location.hash = '#/library/bank';
                  },
                },
              ],
            }),
        },
        '删除该题'
      );

  const retCtx = loadBankReturnContext();
  const returnModelName = (retCtx?.selectedModel && retCtx.selectedModel !== '__ALL__')
    ? retCtx.selectedModel
    : (card.leadModel || '全部模型');
  const returnHref = buildBankReturnHref(
    retCtx || { subject: card.subject, selectedModel: card.leadModel, status: card.cardStatus }
  );
  const subjLabel = card.subject === 'math' ? '数学' : '物理';

  const masterActionHost = h('span', { className: 'row', style: { gap: '6px', flexWrap: 'wrap' } });
  function renderMasterActions() {
    clear(masterActionHost);
    const isMaster = Boolean(normalizeMistakeCard(rec).isClassicMaster);
    masterActionHost.appendChild(
      h(
        'button',
        {
          type: 'button',
          className: `btn btn-sm ${isMaster ? 'btn-soft is-master-on' : 'btn-outline'}`,
          'data-testid': 'toggle-classic-master',
          onClick: async () => {
            const nextVal = !isMaster;
            const updated = applyMistakeCardPatch(rec, { isClassicMaster: nextVal });
            await db.put('problems', updated);
            rec = updated;
            card = normalizeMistakeCard(rec);
            bus.emit('ledger:changed');
            toast(
              nextVal
                ? `已晋升为「${card.leadModel}」经典母题，置顶于该模型列表顶部`
                : '已取消该题的经典母题置顶标记',
              'ok'
            );
            renderMasterActions();
            renderBossFiveStep();
          },
        },
        isMaster ? '★ 已为经典母题（取消）' : '★ 设为本模型经典母题'
      )
    );
    if (isMaster) {
      masterActionHost.appendChild(
        h(
          'a',
          {
            href: `#/library/master/${encodeURIComponent(id)}`,
            className: 'btn btn-primary btn-sm',
            'data-testid': 'open-master-anatomy',
          },
          '进入五步解剖 →'
        )
      );
    }
  }
  renderMasterActions();

  const tab1Host = h(
    'div',
    { className: 'detail-tab1-host', 'data-testid': 'detail-card-tab' },
    // 顶部原题手稿区（宣纸暖底 + 经典母题晋升开关 + 默认折叠原书完整解析）
    h(
      'section',
      { className: 'card card-pad stack fg-manuscript-card', 'data-testid': 'fg-manuscript-card' },
      h(
        'div',
        { className: 'fg-manuscript-head' },
        h(
          'div',
          { className: 'fg-manuscript-meta' },
          h('h1', { className: 'detail-title', html: renderFormulaHtml(rec.title) }),
          h(
            'div',
            { className: 'case-tags' },
            h('span', { className: 'pill pill-pine' }, getTypeLabel(rec.type)),
            h('span', { className: 'pill pill-apricot' }, getDomainConfig(rec.domain).label)
          )
        ),
        h(
          'div',
          { className: 'fg-manuscript-actions' },
          deepToggleHost,
          masterActionHost,
          rev && isDue(rev) ? h('a', { href: `#/library/retest/${encodeURIComponent(id)}`, className: 'btn btn-soft btn-sm' }, '立即复习') : null
        )
      ),
      reflow,
      origAnswerFold.el
    ),
    // 核心四格决策卡 + 逐行遮罩接力 + 踩坑附例
    fourGridHost,
    // 压轴题（★4~★5）与经典母题专属「标准五步拆解法」深析区
    bossFiveStepHost,
    // 复习状态、导出与原始留档折叠区
    h(
      'section',
      { className: 'card card-pad stack', style: { marginTop: '18px' } },
      h(
        'div',
        { className: 'detail-stats' },
        rev ? h('span', { className: 'pill pill-pine' }, `复习进度 ${rev.round || 0}/${rev.totalRounds || 3} 轮${isDue(rev) ? ' · 今日待检' : rev.nextDue ? ` · 下次 ${fmtDate(rev.nextDue)}` : ' · 已掌握'}`) : null,
        rev ? h('span', { className: 'pill' }, `排期 ${scheduleOf(rev).map(fmtDate).join(' → ')}`) : null,
        mistakes.length ? h('span', { className: 'pill pill-err' }, `审题踩坑 ${mistakes.length} 处`) : h('span', { className: 'pill' }, '暂无审题踩坑'),
        undoCheckinBtn
      ),
      h(
        'div',
        { className: 'row', style: { flexWrap: 'wrap', gap: '8px' } },
        h('button', { type: 'button', className: 'btn btn-outline btn-sm', onClick: () => openProblemsPrintModal([rec]) }, 'A4 打印 / 存 PDF'),
        h('button', { type: 'button', className: 'btn btn-outline btn-sm', onClick: async () => { const r = await exportOfflineHtml(data); toast(`已导出离线单文件：${r.filename}`, 'ok'); } }, '导出离线 HTML'),
        (data?.calculation?.audit?.length || data?.choice?.audit?.length)
          ? h('a', { href: `#/learn/${encodeURIComponent(id)}`, className: 'btn btn-ghost btn-sm', 'data-testid': 'open-learn' }, '进入深度审题交互 →')
          : null,
        resetAnswerBtn
      ),
      fileBlock,
      originalFold,
      ocrFold
    )
  );

  const tabBtnCard = h('button', { type: 'button', role: 'tab', className: 'detail-seg-btn is-on', 'aria-selected': 'true', 'data-testid': 'detail-tab-card' }, '原题与四格决策卡');
  const tabBtnSim = h('button', { type: 'button', role: 'tab', className: 'detail-seg-btn', 'aria-selected': 'false', 'data-testid': 'detail-tab-similar' }, '类似题与 A4 组卷');

  switchDetailTab = (tab) => {
    activeDetailTab = tab === 'similar' ? 'similar' : 'card';
    const isSim = activeDetailTab === 'similar';
    tabBtnCard.classList.toggle('is-on', !isSim);
    tabBtnCard.setAttribute('aria-selected', String(!isSim));
    tabBtnSim.classList.toggle('is-on', isSim);
    tabBtnSim.setAttribute('aria-selected', String(isSim));
    tab1Host.classList.toggle('hidden', isSim);
    simHost.classList.toggle('hidden', !isSim);
    if (isSim) loadSimilarCandidatesIfNeeded();
  };

  tabBtnCard.addEventListener('click', () => switchDetailTab('card'));
  tabBtnSim.addEventListener('click', () => switchDetailTab('similar'));

  const detailTabBar = h(
    'div',
    { className: 'detail-seg-bar', role: 'tablist', 'aria-label': '错题详情视图切换' },
    tabBtnCard,
    tabBtnSim
  );

  const stickyReturnBar = h(
    'div',
    { className: 'sticky-return-bar', 'data-testid': 'sticky-return-bar' },
    h(
      'div',
      { className: 'sticky-return-left' },
      h(
        'a',
        {
          href: returnHref,
          className: 'sticky-back-btn',
          'data-testid': 'sticky-back-btn',
          onClick: (e) => {
            e.preventDefault();
            if (location.hash === returnHref) {
              window.dispatchEvent(new HashChangeEvent('hashchange'));
            } else {
              location.hash = returnHref;
            }
          },
        },
        h('span', { html: icon('arrowLeft'), style: { display: 'inline-flex' } }),
        `返回「${returnModelName}」列表`
      ),
      h(
        'nav',
        { className: 'sticky-breadcrumb', 'aria-label': '面包屑导航' },
        h('span', null, '模型错题库'),
        h('span', { className: 'crumb-sep' }, '/'),
        h('span', null, subjLabel),
        h('span', { className: 'crumb-sep' }, '/'),
        h('span', null, card.leadModel || '未归类模型'),
        h('span', { className: 'crumb-sep' }, '/'),
        h('strong', { html: renderFormulaHtml(rec.title) })
      )
    ),
    h('div', { className: 'sticky-return-right' }, delBtn)
  );

  const page = h(
    'div',
    { className: 'container lib-page detail-page' },
    stickyReturnBar,
    weaknessBanner,
    detailTabBar,
    tab1Host,
    simHost
  );

  rootEl.appendChild(page);
  return () => {
    activeDeepPanel?.destroy?.();
    urls.forEach((u) => URL.revokeObjectURL(u));
  };
}
