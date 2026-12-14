/**
 * 「经典母题 · 标准五步拆解法」剖析视图（#/library/master/:id）
 *
 * - 顶部吸顶返回栏：← 返回「当前模型名」列表 + 面包屑
 * - 原题干手稿区（规范清洗出处行与 KaTeX 公式 + 原图灯箱）
 * - 默认折叠防剧透「原书完整解析 / 原始答案」区块（点击展开 + 支持编辑/贴图补充）
 * - 标准五步拆解法（① 破题切入口 / ② 核心推演链 .ma-timeline / ③ 核心知识点 / ④ 万能解题模板 / ⑤ 易错点与坑位）
 *   支持「AI 一键五步深析」「免 API 五步助手」与每步独立编辑保存，严禁标签词假填充
 * - 底部关联同模型变式错题列表
 */
import { h, clear } from '../../core/dom.js';
import { db } from '../../core/db.js';
import { normalizeMistakeCard } from '../../core/mistake-card.js';
import { filterRealSubQuestions } from '../../core/text-clean.js';
import { getReservePool } from '../../core/reserve-bank.js';
import { resolveProblemStemImages } from '../../core/image-resolver.js';
import {
  loadBankReturnContext,
  buildBankReturnHref,
  parseMasterStemAndSource,
  findVariantMistakesForMaster,
} from '../../core/master-anatomy.js';
import {
  createOriginalAnswerFold,
  createFiveStepAnatomyPanel,
  renderFormulaHtml,
} from '../../components/five-step-anatomy.js';
import { openLightbox } from '../../components/lightbox.js';
import { icon } from '../../components/icons.js';

export async function renderMasterAnatomyView(rootEl, { id }) {
  let rec = await db.get('problems', id);
  const allProblems = await db.getAll('problems').catch(() => []);
  const urls = [];

  const retCtx = loadBankReturnContext();
  if (!rec) {
    rootEl.appendChild(
      h(
        'div',
        { className: 'container', style: { paddingTop: '48px' } },
        h(
          'div',
          { className: 'card empty-card' },
          h('h2', null, '未找到该经典母题'),
          h('p', null, '该题目可能已被移除。'),
          h('a', { href: buildBankReturnHref(retCtx), className: 'btn btn-primary' }, '返回模型错题库')
        )
      )
    );
    return () => {};
  }

  // 加载原题上传配图（排除 role === 'answer' 的答案图）
  const stemBlobUrls = [];
  const seenImg = new Set();
  for (const f of rec.files || []) {
    const im = await db.get('images', f.id).catch(() => null);
    if (im?.blob && im.role !== 'answer') {
      seenImg.add(f.id);
      const u = URL.createObjectURL(im.blob);
      urls.push(u);
      stemBlobUrls.push({ src: u, name: f.name || im.name || '题干原图' });
    }
  }
  if (!stemBlobUrls.length) {
    const allImgs = await db.getAll('images').catch(() => []);
    for (const im of allImgs) {
      if ((im.problemId === id || im.id === rec.data?.problem?.originalImage) && im.blob && im.role !== 'answer' && !seenImg.has(im.id)) {
        seenImg.add(im.id);
        const u = URL.createObjectURL(im.blob);
        urls.push(u);
        stemBlobUrls.push({ src: u, name: im.name || '题干原图' });
      }
    }
  }

  let card = normalizeMistakeCard(rec);
  const modelLabel = card.leadModel || '全部模型';
  const subjLabel = card.subject === 'math' ? '数学' : '物理';
  const returnHref = buildBankReturnHref(
    retCtx || { subject: card.subject, selectedModel: card.leadModel, status: card.cardStatus }
  );
  const variants = findVariantMistakesForMaster(allProblems, rec);

  const page = h('div', { className: 'container lib-page ma-page', 'data-testid': 'master-anatomy-page' });

  const stickyBackBar = h(
    'div',
    { className: 'sticky-return-bar', 'data-testid': 'sticky-return-bar' },
    h(
      'div',
      { className: 'sticky-return-left' },
      h(
        'a',
        { href: returnHref, className: 'sticky-back-btn', 'data-testid': 'sticky-back-btn' },
        h('span', { html: icon('arrowLeft'), style: { display: 'inline-flex' } }),
        `返回「${modelLabel}」列表`
      ),
      h(
        'nav',
        { className: 'sticky-breadcrumb', 'aria-label': '面包屑导航' },
        h('span', null, '模型错题库'),
        h('span', { className: 'crumb-sep' }, '/'),
        h('span', null, subjLabel),
        h('span', { className: 'crumb-sep' }, '/'),
        h('span', null, modelLabel),
        h('span', { className: 'crumb-sep' }, '/'),
        h('strong', null, '经典母题五步解剖')
      )
    ),
    h(
      'div',
      { className: 'sticky-return-right' },
      h('a', { href: `#/library/problem/${encodeURIComponent(rec.id)}`, className: 'btn btn-outline btn-sm' }, '查看四格解析 →')
    )
  );

  // 原题手稿卡（清洗 Markdown `> ` 出处行 + 全量 KaTeX + 题干原图 + 默认折叠原书完整解析）
  const data = rec.data || {};
  const sents = data?.problem?.sentences || [];
  const rawStem = sents.length
    ? sents.map((s) => s.text || '').join('\n')
    : String(data?.problem?.ocrText || rec?.ocrText || rec?.stem || rec?.title || '').trim();
  const { sourceLine, stem } = parseMasterStemAndSource(rawStem, data?.meta?.source || rec?.source || '');
  const realSubQs = filterRealSubQuestions(data?.problem?.subQuestions || []);
  const reservePool = await getReservePool({ subject: card.subject }).catch(() => []);
  const allStemImages = resolveProblemStemImages(rec, { uploadedImages: stemBlobUrls, reservePool });

  const origAnswerFold = createOriginalAnswerFold({
    getRec: () => rec,
    onRecUpdated: (updated) => {
      rec = updated;
      card = normalizeMistakeCard(rec);
    },
    registerUrl: (u) => urls.push(u),
  });

  const stemCard = h(
    'section',
    { className: 'card card-pad stack ma-sec', 'data-testid': 'ma-stem-card' },
    h(
      'div',
      { className: 'ma-stem-box', 'data-testid': 'ma-stem-box' },
      h('div', { className: 'ma-box-label' }, '原题干手稿'),
      sourceLine
        ? h('div', { className: 'ma-stem-source', 'data-testid': 'ma-stem-source', html: renderFormulaHtml(`出处：${sourceLine}`) })
        : null,
      h('div', { className: 'ma-stem-text reflow-text', html: renderFormulaHtml(stem || card.title) }),
      allStemImages.length
        ? h(
            'div',
            { className: 'fg-orig-gallery', style: { marginTop: '10px' } },
            ...allStemImages.map((im) =>
              h(
                'button',
                {
                  type: 'button',
                  className: 'fg-orig-img-btn',
                  title: '点击放大查看题干原图',
                  onClick: () => openLightbox({ title: im.name, imgSrc: im.src }),
                },
                h('img', { src: im.src, alt: im.name })
              )
            )
          )
        : null,
      realSubQs.length
        ? h(
            'div',
            { className: 'pc-subq', style: { marginTop: '8px' } },
            ...realSubQs.map((q, i) =>
              h('div', null, h('b', null, `(${i + 1}) `), h('span', { html: renderFormulaHtml(q.text) }))
            )
          )
        : null,
      (data?.problem?.options || []).length
        ? h(
            'div',
            { className: 'pc-opts', style: { marginTop: '8px' } },
            ...data.problem.options.map((o) =>
              h('div', null, h('b', null, `${o.key}. `), h('span', { html: renderFormulaHtml(o.text) }))
            )
          )
        : null
    ),
    origAnswerFold.el
  );

  // 标准五步拆解法主面板（内含 .ma-timeline 竖向推演链）
  const fiveStepPanel = createFiveStepAnatomyPanel({
    getRec: () => rec,
    getOriginalAnswerText: () => origAnswerFold.getText(),
    onRecUpdated: (updated) => {
      rec = updated;
      card = normalizeMistakeCard(rec);
    },
    headingTitle: '经典母题 · 标准五步拆解法',
    headingSub: '① 破题切入口 · ② 核心推演链 · ③ 核心知识点 · ④ 万能解题模板 · ⑤ 易错点与坑位',
    markClassicOnSave: true,
  });

  // 底部同模型关联变式错题区
  const variantsSection = h(
    'section',
    { className: 'card card-pad stack ma-sec', 'data-testid': 'ma-variants-box' },
    h('div', { className: 'ma-box-label' }, `同模型关联变式错题（共 ${variants.length} 道 · 模型：${modelLabel}）`),
    variants.length
      ? h(
          'div',
          { className: 'ma-variant-list' },
          ...variants.map((v) =>
            h(
              'a',
              { href: `#/library/problem/${encodeURIComponent(v.rec.id)}`, className: 'ma-variant-row' },
              h('span', { className: 'ma-variant-title', html: renderFormulaHtml(v.card.title) }),
              h(
                'span',
                {
                  className: 'ma-variant-meta',
                  html: v.card.triggerSignals[0] ? `触发：${renderFormulaHtml(v.card.triggerSignals[0])}` : renderFormulaHtml(v.card.pathologyMeta.label),
                }
              ),
              h('span', { className: 'ma-variant-go' }, '四格解析 →')
            )
          )
        )
      : h('p', { className: 'muted', style: { fontSize: '13px', margin: '4px 0 0' } }, '该模型下暂无其他变式错题，后续录入同模型错题时会自动关联展示在这里。')
  );

  const hero = h(
    'header',
    { className: 'ma-hero' },
    h(
      'div',
      { className: 'ma-hero-kicker' },
      h('span', { className: 'ma-gold-pill' }, '★ 经典母题 · 标准五步拆解'),
      h('span', { className: 'ma-model-pill' }, `${subjLabel} · ${modelLabel} · ${card.difficultyMeta.star}`)
    ),
    h('h1', { className: 'ma-hero-title', html: renderFormulaHtml(card.title) })
  );

  const stageHost = h(
    'div',
    { className: 'ma-stage stack' },
    hero,
    stemCard,
    fiveStepPanel.el,
    variantsSection
  );

  page.appendChild(stickyBackBar);
  page.appendChild(stageHost);
  rootEl.appendChild(page);
  return () => {
    fiveStepPanel.destroy?.();
    urls.forEach((u) => URL.revokeObjectURL(u));
  };
}
