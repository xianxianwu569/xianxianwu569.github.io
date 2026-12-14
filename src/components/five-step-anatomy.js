/**
 * 共享组件：
 * 1. 「原书完整解析 / 原始答案」默认折叠防剧透区块（KaTeX 全渲染 + 原图灯箱 + 手动贴图/贴字补充）
 * 2. 「五步深析工作台」（错题详情页用户主动开启 + 经典母题剖析页共用）：
 *    - 顶部主视区：还原原版「交互式物理动图演示」（src/visual/visual-router.js + player.js + 15 套 Canvas 模板）
 *      与原版「三轴拆解 · 模型骨架视图」（src/engines/calc/modeling.js & sketch.js），
 *      无对应动图的数学题或非动画题型自动优雅隐藏动图区并保留模型骨架；
 *    - 下方标准五步拆解卡（① 破题切入口 / ② 核心推演链 / ③ 核心知识点 / ④ 万能解题模板 / ⑤ 易错点与坑位）
 *      配套「AI 一键五步深析」「免 API 五步助手」与每步独立编辑保存，彻底禁止标签词假填充。
 */
import { h, clear, uid } from '../core/dom.js';
import { db } from '../core/db.js';
import { bus } from '../core/bus.js';
import { settings } from '../core/settings.js';
import { callGemini } from '../core/gemini.js';
import { renderRichText } from '../core/tex.js';
import { compressImage } from '../core/image-utils.js';
import { getReservePool } from '../core/reserve-bank.js';
import { normalizeMistakeCard, applyMistakeCardPatch } from '../core/mistake-card.js';
import {
  FIVE_STEP_DEFS,
  normalizeMasterRichText,
  extractOriginalAnswer,
  readFiveStepAnatomy,
  buildFiveStepAiPrompt,
  parseFiveStepAiJson,
} from '../core/master-anatomy.js';
import {
  resolveInteractiveVisualForProblem,
  buildModelSkeletonData,
} from '../core/deep-workbench.js';
import { renderVisual } from '../visual/visual-router.js';
import { createSketchBoard } from '../engines/calc/sketch.js';
import { openLightbox } from './lightbox.js';
import { toast } from './toast.js';

export const renderFormulaHtml = (raw) => renderRichText(normalizeMasterRichText(raw));

/**
 * 构建可复用的「原书完整解析 / 原始答案」折叠区（默认折叠防剧透）。
 */
export function createOriginalAnswerFold({
  getRec,
  onRecUpdated,
  registerUrl,
}) {
  const host = h('div', { className: 'orig-answer-host' });
  let editOpen = false;
  let pendingBlob = null;
  let pendingName = '';
  let reservePoolCache = null;
  let loadedReserve = false;
  const imgUrlMap = new Map();

  async function resolveImgSrc(im) {
    if (im.src) return im.src;
    if (!im.imgId) return '';
    if (imgUrlMap.has(im.imgId)) return imgUrlMap.get(im.imgId);
    const stored = await db.get('images', im.imgId).catch(() => null);
    if (stored?.blob) {
      const u = URL.createObjectURL(stored.blob);
      imgUrlMap.set(im.imgId, u);
      registerUrl?.(u);
      return u;
    }
    return '';
  }

  function getAnswerData() {
    return extractOriginalAnswer(getRec(), reservePoolCache);
  }

  async function render() {
    clear(host);
    const rec = getRec();
    const ans = getAnswerData();
    const resolvedImages = [];
    for (const im of ans.images) {
      const src = await resolveImgSrc(im);
      if (src) resolvedImages.push({ ...im, resolvedSrc: src });
    }

    const badgeText = ans.hasContent
      ? [
          ans.fromReserveFallback ? '原书题库直附' : '原始解析',
          resolvedImages.length ? `含 ${resolvedImages.length} 张原图` : '',
        ]
          .filter(Boolean)
          .join(' · ')
      : '尚未录入';

    const bodyChildren = [];

    if (editOpen) {
      const textArea = h(
        'textarea',
        {
          className: 'textarea',
          rows: 6,
          'data-testid': 'orig-answer-edit-text',
          placeholder: '粘贴或编辑原书完整解析 / 原始参考答案（支持 $...$ 与 $$...$$ 公式）…',
        },
        ans.text
      );
      const fileStatus = h('span', { className: 'muted', style: { fontSize: '12.5px' } }, pendingName ? `已选答案图：${pendingName}` : '支持附原始答案截图 / 拍照');
      const fileInput = h('input', {
        type: 'file',
        accept: 'image/*',
        className: 'hidden',
        'data-testid': 'orig-answer-file-input',
        onChange: async () => {
          const file = fileInput.files?.[0];
          if (!file) return;
          try {
            const compressed = await compressImage(file);
            pendingBlob = compressed.blob || file;
            pendingName = file.name || `answer-${Date.now()}.jpg`;
            fileStatus.textContent = `已选答案图：${pendingName}`;
          } catch {
            pendingBlob = file;
            pendingName = file.name || `answer-${Date.now()}.jpg`;
            fileStatus.textContent = `已选答案图：${pendingName}`;
          }
        },
      });

      bodyChildren.push(
        h(
          'div',
          { className: 'orig-answer-editor stack', 'data-testid': 'orig-answer-editor' },
          textArea,
          h(
            'div',
            { className: 'row-between', style: { flexWrap: 'wrap', gap: '8px' } },
            h(
              'div',
              { className: 'row', style: { gap: '8px', flexWrap: 'wrap' } },
              fileInput,
              h('button', { type: 'button', className: 'btn btn-outline btn-sm', onClick: () => fileInput.click() }, '+ 附原始答案图片'),
              fileStatus
            ),
            h(
              'div',
              { className: 'row', style: { gap: '8px' } },
              h('button', { type: 'button', className: 'btn btn-ghost btn-sm', onClick: () => { editOpen = false; pendingBlob = null; pendingName = ''; render(); } }, '取消'),
              h(
                'button',
                {
                  type: 'button',
                  className: 'btn btn-primary btn-sm',
                  'data-testid': 'orig-answer-save-btn',
                  onClick: async () => {
                    const curRec = getRec();
                    const card = normalizeMistakeCard(curRec);
                    const nextImgs = [...(card.originalAnalysisImages || [])];
                    if (pendingBlob) {
                      const imgId = uid('img');
                      const now = Date.now();
                      await db.put('images', {
                        id: imgId,
                        problemId: curRec.id,
                        role: 'answer',
                        name: pendingName || `answer-${now}.jpg`,
                        size: pendingBlob.size || 0,
                        blob: pendingBlob,
                        createdAt: now,
                        updatedAt: now,
                      });
                      nextImgs.push({ imgId, name: pendingName || '原始答案图' });
                    }
                    const updated = applyMistakeCardPatch(curRec, {
                      originalAnalysis: textArea.value.trim(),
                      originalAnalysisImages: nextImgs,
                    });
                    await db.put('problems', updated);
                    pendingBlob = null;
                    pendingName = '';
                    editOpen = false;
                    onRecUpdated?.(updated);
                    bus.emit('ledger:changed');
                    toast('原始答案 / 完整解析已保存', 'ok');
                    await render();
                  },
                },
                '保存原始答案'
              )
            )
          )
        )
      );
    } else {
      if (ans.text) {
        bodyChildren.push(
          h('div', {
            className: 'orig-answer-text reflow-text',
            'data-testid': 'orig-answer-text',
            html: renderFormulaHtml(ans.text),
          })
        );
      }
      if (resolvedImages.length) {
        bodyChildren.push(
          h(
            'div',
            { className: 'fg-orig-gallery orig-answer-gallery', 'data-testid': 'orig-answer-gallery' },
            ...resolvedImages.map((im) =>
              h(
                'button',
                {
                  type: 'button',
                  className: 'fg-orig-img-btn',
                  title: '点击放大查看原书解析图',
                  onClick: () => openLightbox({ title: im.name || '原书解析图', imgSrc: im.resolvedSrc }),
                },
                h('img', { src: im.resolvedSrc, alt: im.name || '原书解析图' })
              )
            )
          )
        );
      }
      if (!ans.hasContent) {
        bodyChildren.push(
          h(
            'p',
            { className: 'muted', style: { fontSize: '13px', margin: '0' } },
            '本题尚未附带原始参考答案或原书解析，点击下方按钮可随时贴字或传图补充。'
          )
        );
      }
      bodyChildren.push(
        h(
          'div',
          { className: 'row', style: { justifyContent: 'flex-end', marginTop: '8px' } },
          h(
            'button',
            {
              type: 'button',
              className: 'btn btn-outline btn-sm',
              'data-testid': 'orig-answer-edit-btn',
              onClick: () => {
                editOpen = true;
                render();
              },
            },
            ans.hasContent ? '编辑 / 补充原始答案' : '+ 补充原始答案 / 贴图'
          )
        )
      );
    }

    const detailsEl = h(
      'details',
      {
        className: 'fold orig-answer-fold',
        'data-testid': 'orig-answer-fold',
        ...(editOpen ? { open: true } : {}),
      },
      h(
        'summary',
        { className: 'orig-answer-summary' },
        h('span', { className: 'orig-answer-sum-title' }, ans.hasContent ? '展开原始完整解析 ▾' : '原书完整解析 / 原始答案（点击补充 ▾）'),
        h('span', { className: `orig-answer-badge${ans.hasContent ? ' is-ready' : ''}` }, badgeText)
      ),
      h('div', { className: 'fold-body stack', style: { gap: '10px' } }, ...bodyChildren)
    );

    host.appendChild(detailsEl);

    if (!loadedReserve && (!ans.text || !ans.images.length)) {
      loadedReserve = true;
      const subj = normalizeMistakeCard(rec).subject;
      getReservePool({ subject: subj })
        .then((pool) => {
          reservePoolCache = Array.isArray(pool) ? pool : [];
          const refreshed = extractOriginalAnswer(getRec(), reservePoolCache);
          if (refreshed.hasContent && (!ans.text || refreshed.images.length > ans.images.length)) {
            render();
          }
        })
        .catch(() => {});
    }
  }

  render();

  return {
    el: host,
    refresh: render,
    getText: () => getAnswerData().text,
  };
}

/**
 * 构建可复用的「五步深析工作台」：
 * - 顶部主视区：原版交互动图演示（无动图时优雅隐藏）+ 原版三轴模型骨架视图
 * - 下方：标准五步拆解卡（AI 一键深析 / 免 API 五步助手 / 逐条编辑保存）
 */
export function createFiveStepAnatomyPanel({
  getRec,
  getOriginalAnswerText,
  onRecUpdated,
  onCollapse = null,
  headingTitle = '五步深析工作台',
  headingSub = '交互动图 + 模型骨架 + 标准五步拆解法（破题切入口 → 核心推演链 → 核心知识点 → 万能模板 → 易错坑位）',
  markClassicOnSave = false,
}) {
  const host = h('section', { className: 'card card-pad stack fs-panel dw-workbench', 'data-testid': 'five-step-panel' });
  let aiBusy = false;
  let showNoApi = false;
  let editingKey = null;
  let pasteBuffer = '';
  let visualTab = 'anim'; // 'anim' | 'sketch'
  let activeSubModIdx = 0;
  let visualCleanups = [];

  function disposeVisuals() {
    for (const fn of visualCleanups) {
      try { fn(); } catch { /* ignore */ }
    }
    visualCleanups = [];
  }

  async function saveFiveStep(nextSteps, msg) {
    const curRec = getRec();
    const pid = String(curRec.id || '').trim();
    const patch = {
      ...(markClassicOnSave ? { isClassicMaster: true } : {}),
      fiveStepAnatomy: {
        problemId: pid,
        steps: nextSteps,
        updatedAt: Date.now(),
      },
    };
    const updated = applyMistakeCardPatch(curRec, patch);
    await db.put('problems', updated);
    onRecUpdated?.(updated);
    bus.emit('ledger:changed');
    toast(msg || '标准五步拆解已保存', 'ok');
    render();
  }

  async function runAiFiveStep() {
    if (aiBusy) return;
    const curRec = getRec();
    const origText = getOriginalAnswerText ? getOriginalAnswerText() : extractOriginalAnswer(curRec).text;
    const promptText = buildFiveStepAiPrompt(curRec, origText);

    if (!settings.hasApiKey()) {
      showNoApi = true;
      render();
      toast('未配置 API Key，已展开「免 API 五步助手」：一键复制提示词给外部 AI 后粘贴回填即可', 'info', 4200);
      return;
    }

    aiBusy = true;
    render();
    try {
      const res = await callGemini({
        contents: [{ role: 'user', parts: [{ text: promptText }] }],
        responseMimeType: 'application/json',
        temperature: 0.25,
      });
      if (!res.ok) throw new Error(res.error || 'AI 五步深析请求失败');
      const card = normalizeMistakeCard(curRec);
      const parsed = parseFiveStepAiJson(res.raw, curRec.id, card.leadModel);
      if (!parsed.ok) throw new Error(parsed.error || 'AI 返回内容格式异常');
      showNoApi = false;
      editingKey = null;
      await saveFiveStep(parsed.data.steps, '已完成 AI 标准五步深析并入库');
    } catch (err) {
      toast(err?.message || 'AI 深析失败，可改用右侧「免 API 五步助手」', 'err');
    } finally {
      aiBusy = false;
      render();
    }
  }

  function renderVisualAndSkeletonZone(rec) {
    const visMatch = resolveInteractiveVisualForProblem(rec);
    const skeleton = buildModelSkeletonData(rec);
    const hasVisualPane = Boolean(visMatch || skeleton.hasSketch);

    const visualPane = hasVisualPane
      ? h(
          'div',
          { className: 'dw-visual-pane', 'data-testid': 'dw-visual-pane' },
          h(
            'div',
            { className: 'dw-pane-head row-between' },
            h(
              'div',
              { className: 'dw-pane-title-wrap' },
              h('span', { className: 'dw-pane-kicker' }, '交互动图演示'),
              h('strong', { className: 'dw-pane-title' }, visMatch ? visMatch.label : '分层物理简图骨架'),
              visMatch?.source === 'preset'
                ? h(
                    'span',
                    {
                      className: 'pill pill-apricot',
                      'data-testid': 'dw-preset-schematic-badge',
                      style: { marginLeft: '6px', fontSize: '11px', height: '22px' },
                    },
                    visMatch.schematicBadge || '通用原理示意（参数非本题）'
                  )
                : null
            ),
            visMatch && skeleton.hasSketch
              ? h(
                  'div',
                  { className: 'dw-vis-tabs', role: 'tablist' },
                  h(
                    'button',
                    {
                      type: 'button',
                      className: `dw-vis-tab${visualTab === 'anim' ? ' is-on' : ''}`,
                      onClick: () => { visualTab = 'anim'; render(); },
                    },
                    '过程动图'
                  ),
                  h(
                    'button',
                    {
                      type: 'button',
                      className: `dw-vis-tab${visualTab === 'sketch' ? ' is-on' : ''}`,
                      onClick: () => { visualTab = 'sketch'; render(); },
                    },
                    '分层简图'
                  )
                )
              : null
          )
        )
      : null;

    if (visualPane) {
      if (visualTab === 'sketch' && skeleton.hasSketch) {
        const allLayerIds = (rec.data?.calculation?.sketch?.layers || []).map((l) => l.id).filter(Boolean);
        const sketchBoard = createSketchBoard(rec.data, { initialUnlocked: allLayerIds });
        visualPane.appendChild(sketchBoard.el);
      } else if (visMatch) {
        const visEl = renderVisual(visMatch.visual, {
          domain: visMatch.domain,
          problemTitle: rec.title || '',
          contextLabel: visMatch.label,
          cleanups: visualCleanups,
          onVisualChanged: async (nextVis) => {
            const curRec = getRec();
            const updated = applyMistakeCardPatch(curRec, { customVisual: nextVis });
            await db.put('problems', updated);
            onRecUpdated?.(updated);
            toast('已保存自定义动图配置', 'ok');
          },
        });
        if (visEl) visualPane.appendChild(visEl);
      } else if (skeleton.hasSketch) {
        const allLayerIds = (rec.data?.calculation?.sketch?.layers || []).map((l) => l.id).filter(Boolean);
        const sketchBoard = createSketchBoard(rec.data, { initialUnlocked: allLayerIds });
        visualPane.appendChild(sketchBoard.el);
      }
    }

    // 模型骨架视图（原版三轴拆解适配 V1.6 宣纸暖米 + 深松绿五色系统）
    const skelBody = [];

    // 1. 主角 + 接口配角角色胶囊
    skelBody.push(
      h(
        'div',
        { className: 'dw-skel-roles' },
        skeleton.leadModel
          ? h('span', { className: 'dw-role-pill is-lead', html: `主角模型：${renderFormulaHtml(skeleton.leadModel)}` })
          : h('span', { className: 'dw-role-pill is-muted' }, '主角模型待归类'),
        ...skeleton.supporting.map((s) =>
          h('span', { className: 'dw-role-pill is-support', html: `接口配角：${renderFormulaHtml(s)}` })
        )
      )
    );

    // 2. 过程线与量传递衔接
    if (skeleton.coupling) {
      skelBody.push(
        h(
          'div',
          { className: 'dw-skel-row' },
          h('span', { className: 'dw-skel-label' }, '过程衔接'),
          h('div', { className: 'dw-skel-val', html: renderFormulaHtml(skeleton.coupling) })
        )
      );
    }

    // 3. 事件点 / 阶段切分箭头链
    if (skeleton.events.length) {
      const chainChildren = [];
      skeleton.events.forEach((ev, idx) => {
        if (idx > 0) chainChildren.push(h('span', { className: 'dw-ev-arrow', 'aria-hidden': 'true' }, '→'));
        chainChildren.push(h('span', { className: 'dw-ev-chip', html: renderFormulaHtml(ev) }));
      });
      skelBody.push(
        h(
          'div',
          { className: 'dw-skel-row' },
          h('span', { className: 'dw-skel-label' }, '事件切分'),
          h('div', { className: 'dw-ev-chain' }, ...chainChildren)
        )
      );
    }

    // 4. 认出模型白赚条件 / 隐含前提
    if (skeleton.freeConditions.length) {
      skelBody.push(
        h(
          'div',
          { className: 'dw-skel-row' },
          h('span', { className: 'dw-skel-label' }, '白赚条件'),
          h(
            'ul',
            { className: 'dw-skel-bullets' },
            ...skeleton.freeConditions.map((fc) => h('li', { html: renderFormulaHtml(fc) }))
          )
        )
      );
    }

    // 5. 底层规律 / 工具骨架
    if (skeleton.laws.length) {
      skelBody.push(
        h(
          'div',
          { className: 'dw-skel-row' },
          h('span', { className: 'dw-skel-label' }, '规律底座'),
          h(
            'div',
            { className: 'dw-law-chips' },
            ...skeleton.laws.slice(0, 6).map((lw) => h('span', { className: 'dw-law-chip', html: renderFormulaHtml(lw) }))
          )
        )
      );
    }

    // 6. 破题触发口诀
    if (skeleton.triggerNote) {
      skelBody.push(
        h(
          'div',
          { className: 'dw-skel-trigger' },
          h('span', { className: 'dw-skel-trigger-tag' }, '破题骨架'),
          h('span', { html: renderFormulaHtml(skeleton.triggerNote) })
        )
      );
    }

    // 7. 原版分过程子模型特征卡（当原题自带 calculation.modules 时还原展示）
    if (skeleton.subModules.length) {
      if (activeSubModIdx >= skeleton.subModules.length) activeSubModIdx = 0;
      const curSub = skeleton.subModules[activeSubModIdx];
      skelBody.push(
        h(
          'div',
          { className: 'dw-submod-box', 'data-testid': 'dw-submod-box' },
          h(
            'div',
            { className: 'dw-submod-tabs' },
            ...skeleton.subModules.map((sm, idx) =>
              h(
                'button',
                {
                  type: 'button',
                  className: `dw-submod-tab${idx === activeSubModIdx ? ' is-on' : ''}`,
                  onClick: () => { activeSubModIdx = idx; render(); },
                },
                `0${idx + 1} ${sm.title}`
              )
            )
          ),
          curSub.featureCard.length
            ? h(
                'dl',
                { className: 'dw-submod-dl' },
                ...curSub.featureCard.flatMap((row) => [
                  h('dt', { html: renderFormulaHtml(row.k) }),
                  h('dd', { html: renderFormulaHtml(row.v) }),
                ])
              )
            : null,
          curSub.conclusion
            ? h('div', { className: 'dw-submod-concl', html: `<strong>二级结论：</strong>${renderFormulaHtml(curSub.conclusion)}` })
            : null
        )
      );
    }

    if (!skeleton.hasRichSkeleton) {
      skelBody.push(
        h(
          'p',
          { className: 'dw-skel-hint' },
          '在下方执行「AI 一键五步深析」「免 API 五步助手」或手动填写后，事件切分链与底层规律骨架会自动同步点亮（严禁使用标签词自动捏造）。'
        )
      );
    }

    const skeletonPane = h(
      'div',
      { className: 'dw-skeleton-pane', 'data-testid': 'dw-skeleton-pane' },
      h(
        'div',
        { className: 'dw-pane-head row-between' },
        h(
          'div',
          { className: 'dw-pane-title-wrap' },
          h('span', { className: 'dw-pane-kicker' }, '模型骨架视图'),
          h('strong', { className: 'dw-pane-title' }, skeleton.subject === 'math' ? '结构拆解 · 破题骨架' : '三轴拆解 · 模型角色与过程切分')
        ),
        !hasVisualPane
          ? h('span', { className: 'dw-no-anim-note' }, skeleton.subject === 'math' ? '数学非动图题 · 已自动聚焦骨架' : '本题无预设动图 · 已聚焦骨架')
          : null
      ),
      h('div', { className: 'dw-skel-body stack' }, ...skelBody)
    );

    return h(
      'div',
      { className: `dw-top-stage${hasVisualPane ? ' has-visual' : ' is-skeleton-only'}`, 'data-testid': 'dw-top-stage' },
      visualPane,
      skeletonPane
    );
  }

  function renderStepBody(def, steps) {
    const val = steps[def.key];
    if (def.key === 'entry') {
      return val
        ? h('div', { className: 'fs-text-body', html: renderFormulaHtml(val) })
        : h('p', { className: 'fs-step-empty' }, '暂未填写，点击右上角「编辑」补充本题题眼与隐藏条件。');
    }
    const list = Array.isArray(val) ? val : [];
    if (!list.length) {
      return h('p', { className: 'fs-step-empty' }, `暂未填写，点击右上角「编辑」补充${def.title}。`);
    }

    if (def.key === 'chain') {
      return h(
        'ol',
        { className: 'ma-timeline fs-chain-timeline', 'data-testid': 'ma-timeline' },
        ...list.map((item, idx) =>
          h(
            'li',
            { className: 'ma-tl-item fs-chain-item' },
            h('span', { className: 'ma-tl-dot' }, String(idx + 1)),
            h('div', { className: 'ma-tl-card fs-chain-card', html: renderFormulaHtml(item) })
          )
        )
      );
    }

    if (def.key === 'template') {
      return h(
        'ol',
        { className: 'fs-template-list' },
        ...list.map((item, idx) =>
          h(
            'li',
            { className: 'fs-template-row' },
            h('span', { className: 'fs-tpl-step-badge' }, `SOP ${idx + 1}`),
            h('div', { className: 'fs-tpl-step-text', html: renderFormulaHtml(item) })
          )
        )
      );
    }

    if (def.key === 'pitfalls') {
      return h(
        'ul',
        { className: 'fs-pitfall-list' },
        ...list.map((item) => h('li', { className: 'fs-pitfall-row', html: renderFormulaHtml(item) }))
      );
    }

    return h(
      'ul',
      { className: 'fs-knowledge-list' },
      ...list.map((item) => h('li', { className: 'fs-knowledge-row', html: renderFormulaHtml(item) }))
    );
  }

  function render() {
    disposeVisuals();
    clear(host);
    const rec = getRec();
    const fiveStep = readFiveStepAnatomy(rec);
    const origText = getOriginalAnswerText ? getOriginalAnswerText() : extractOriginalAnswer(rec).text;

    // 顶部栏：标题 + 并排「AI 一键五步深析」「免 API 五步助手」+ 可选收起按钮
    const headBar = h(
      'div',
      { className: 'fs-head row-between', style: { flexWrap: 'wrap', gap: '10px' } },
      h(
        'div',
        { className: 'fs-head-left' },
        h('h2', { className: 'fs-title' }, headingTitle),
        h('div', { className: 'fs-sub' }, headingSub)
      ),
      h(
        'div',
        { className: 'fs-head-actions row', style: { gap: '8px', flexWrap: 'wrap' } },
        h(
          'button',
          {
            type: 'button',
            className: 'btn btn-primary btn-sm',
            'data-testid': 'five-step-ai-btn',
            disabled: aiBusy,
            onClick: runAiFiveStep,
          },
          aiBusy ? 'AI 五步深析中…' : 'AI 一键五步深析'
        ),
        h(
          'button',
          {
            type: 'button',
            className: `btn btn-sm ${showNoApi ? 'btn-soft' : 'btn-outline'}`,
            'data-testid': 'five-step-noapi-btn',
            onClick: () => {
              showNoApi = !showNoApi;
              render();
            },
          },
          showNoApi ? '收起免 API 助手 ▴' : '免 API 五步助手'
        ),
        onCollapse
          ? h(
              'button',
              {
                type: 'button',
                className: 'btn btn-ghost btn-sm',
                'data-testid': 'dw-collapse-btn',
                onClick: () => onCollapse(),
              },
              '收起深析 ▴'
            )
          : null
      )
    );
    host.appendChild(headBar);

    // 1. 顶部主视区：交互动图演示（按题型自动匹配或优雅隐藏）+ 模型骨架视图
    host.appendChild(renderVisualAndSkeletonZone(rec));

    // 2. 免 API 五步助手抽屉
    if (showNoApi) {
      const pasteArea = h(
        'textarea',
        {
          className: 'textarea',
          rows: 6,
          'data-testid': 'five-step-paste-input',
          placeholder: '把外部 AI（DeepSeek / ChatGPT / Kimi / 豆包等）返回的五步拆解 JSON 或 ①~⑤ 文本粘贴到这里，点击下方按钮自动回填 5 张卡片…',
          onInput: () => { pasteBuffer = pasteArea.value; },
        },
        pasteBuffer
      );

      host.appendChild(
        h(
          'div',
          { className: 'fs-noapi-box stack', 'data-testid': 'five-step-noapi-panel' },
          h(
            'div',
            { className: 'row-between', style: { flexWrap: 'wrap', gap: '8px' } },
            h(
              'span',
              { className: 'fs-noapi-hint' },
              origText
                ? '提示词已自动带入「本题原题干 + 原书完整解析 / 原始答案」，发给任意外部 AI 即可生成高密度五步拆解。'
                : '提示词已自动带入「本题原题干」，若先在上方补充原始答案，拆解准确度更高。'
            ),
            h(
              'button',
              {
                type: 'button',
                className: 'btn btn-outline btn-sm',
                'data-testid': 'five-step-copy-prompt',
                onClick: async () => {
                  const promptText = buildFiveStepAiPrompt(getRec(), getOriginalAnswerText ? getOriginalAnswerText() : origText);
                  try {
                    await navigator.clipboard.writeText(promptText);
                    toast('已复制五步拆解专属提示词（含原题干与原始答案）', 'ok');
                  } catch {
                    toast('复制失败，请检查浏览器剪贴板权限', 'err');
                  }
                },
              },
              '① 一键复制五步拆解提示词'
            )
          ),
          pasteArea,
          h(
            'div',
            { className: 'row', style: { justifyContent: 'flex-end', gap: '8px' } },
            h('button', { type: 'button', className: 'btn btn-ghost btn-sm', onClick: () => { showNoApi = false; render(); } }, '收起'),
            h(
              'button',
              {
                type: 'button',
                className: 'btn btn-primary btn-sm',
                'data-testid': 'five-step-apply-paste',
                onClick: async () => {
                  const curRec = getRec();
                  const curCard = normalizeMistakeCard(curRec);
                  const parsed = parseFiveStepAiJson(pasteArea.value, curRec.id, curCard.leadModel);
                  if (!parsed.ok) {
                    toast(parsed.error || '解析失败，请检查粘贴内容', 'err');
                    return;
                  }
                  pasteBuffer = '';
                  showNoApi = false;
                  editingKey = null;
                  await saveFiveStep(parsed.data.steps, `已解析并回填 ${parsed.data.filledCount}/5 步标准拆解卡片`);
                },
              },
              '② 解析并回填五步卡片'
            )
          )
        )
      );
    }

    // 3. 下方标准五步拆解卡（未拆解时显示清爽空态，绝不自动填充标签词）
    if (!fiveStep.hasData && !editingKey) {
      host.appendChild(
        h(
          'div',
          { className: 'fs-empty-state', 'data-testid': 'five-step-empty' },
          h('div', { className: 'fs-empty-title' }, '本题尚未完成「标准五步拆解」'),
          h(
            'p',
            { className: 'fs-empty-desc' },
            '系统严禁用「牛顿定律」等标签词自动占位。你可以点击上方「AI 一键五步深析」或「免 API 五步助手」生成深度拆解，也可以手动逐条编写。'
          ),
          h(
            'div',
            { className: 'row', style: { justifyContent: 'center', gap: '8px', flexWrap: 'wrap' } },
            h(
              'button',
              {
                type: 'button',
                className: 'btn btn-outline btn-sm',
                'data-testid': 'five-step-manual-start',
                onClick: () => {
                  editingKey = 'entry';
                  render();
                },
              },
              '手动编写五步拆解'
            )
          )
        )
      );
      return;
    }

    const grid = h('div', { className: 'fs-steps-stack', 'data-testid': 'five-step-cards' });
    for (const def of FIVE_STEP_DEFS) {
      const isEditing = editingKey === def.key;
      const curVal = fiveStep.steps[def.key];
      const rawEditable = Array.isArray(curVal) ? curVal.join('\n') : String(curVal || '');

      let cardContent = null;
      if (isEditing) {
        const ta = h(
          'textarea',
          {
            className: 'textarea',
            rows: def.key === 'entry' ? 4 : 5,
            'data-testid': `fs-edit-input-${def.key}`,
            placeholder: def.placeholder,
          },
          rawEditable
        );
        cardContent = h(
          'div',
          { className: 'fs-step-editor stack' },
          ta,
          h(
            'div',
            { className: 'row', style: { justifyContent: 'flex-end', gap: '8px' } },
            h('button', { type: 'button', className: 'btn btn-ghost btn-sm', onClick: () => { editingKey = null; render(); } }, '取消'),
            h(
              'button',
              {
                type: 'button',
                className: 'btn btn-primary btn-sm',
                'data-testid': `fs-save-${def.key}`,
                onClick: async () => {
                  const nextSteps = { ...fiveStep.steps };
                  if (def.key === 'entry') {
                    nextSteps.entry = normalizeMasterRichText(ta.value);
                  } else {
                    nextSteps[def.key] = ta.value
                      .split(/\n+/)
                      .map((s) => normalizeMasterRichText(s.replace(/^\s*(?:\d+[.、．)]|[-•·])\s*/, '')))
                      .filter(Boolean);
                  }
                  editingKey = null;
                  await saveFiveStep(nextSteps, `已保存「${def.num} ${def.title}」`);
                },
              },
              '保存本步'
            )
          )
        );
      } else {
        cardContent = renderStepBody(def, fiveStep.steps);
      }

      grid.appendChild(
        h(
          'article',
          { className: `fs-step-card is-${def.key}`, 'data-testid': `fs-step-${def.key}` },
          h(
            'div',
            { className: 'fs-step-head row-between' },
            h(
              'div',
              { className: 'fs-step-title-wrap' },
              h('span', { className: 'fs-step-num' }, def.num),
              h('strong', { className: 'fs-step-name' }, def.title),
              h('span', { className: 'fs-step-desc' }, def.shortDesc)
            ),
            h(
              'button',
              {
                type: 'button',
                className: 'btn btn-ghost btn-sm fs-edit-btn',
                'data-testid': `fs-edit-btn-${def.key}`,
                onClick: () => {
                  editingKey = isEditing ? null : def.key;
                  render();
                },
              },
              isEditing ? '收起' : '编辑'
            )
          ),
          cardContent
        )
      );
    }

    host.appendChild(grid);
  }

  render();

  return {
    el: host,
    refresh: render,
    destroy: disposeVisuals,
  };
}
