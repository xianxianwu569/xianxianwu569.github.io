/**
 * A4 打印与双版本 PDF 导出引擎（APP_SPEC §10.2）
 * 支持三种版式：
 * 1. 空白重做版（Blank Practice Sheet）：严格零剧透（无知识点、错因、提示、答案），可选留白高度与 5mm 点阵草稿底纹
 * 2. 含解答复盘版（Annotated Review Sheet）：题面 + 错因 + 模型结论 + 解题推演 + AI 视角 + 同步打印逐项中文批注开关
 * 3. 认知自测清单版（Cognitive Self-Test Sheet）：按原理/方法/思想动机分类输出问题列+答案列（可选仅打印问题留白自测）
 */
import { h, clear, escapeHTML, stripLeadingQuestionIndex } from './dom.js';
import { db } from './db.js';
import { renderRichText, safeRenderMath } from './tex.js';
import { normalizeAnnotatedTerms, extractDerivationLines } from '../engines/calc/equation.js';

/** 取第一个非空的字符串候选值 */
function firstPrintText(...vals) {
  for (const v of vals) {
    if (v === null || v === undefined) continue;
    const s = String(v).trim();
    if (s) return s;
  }
  return '';
}
import { blobToDataURL } from './image-utils.js';
import { CARD_GROUPS, normalizeCardCategory } from './knowledge-extract.js';
import { sanitizeSVG } from '../visual/svg-sanitize.js';
import { openModal } from '../components/modal.js';
import { toast } from '../components/toast.js';

function ensurePrintRoot() {
  let root = document.getElementById('print-root');
  if (!root) {
    root = h('div', { id: 'print-root' });
    document.body.appendChild(root);
  }
  return root;
}

async function resolveProblemFigureHtml(rec) {
  const data = rec.data || {};
  // 优先读取本地上传原图
  const imgs = await db.getAll('images').catch(() => []);
  const matched = imgs.find((im) => im.problemId === rec.id || im.id === data.problem?.originalImage);
  if (matched?.blob) {
    const dataUrl = await blobToDataURL(matched.blob);
    return `<div class="pr-figure"><img src="${dataUrl}" alt="原题图" /></div>`;
  }
  if (data.problem?.figure?.type === 'svg') {
    const clean = sanitizeSVG(data.problem.figure.svg);
    if (clean) return `<div class="pr-figure">${clean}</div>`;
  }
  return '';
}

function renderPrintEquationHtml(eq) {
  const headerHtml =
    eq.header && (eq.header.object || eq.header.process || eq.header.reference)
      ? `<div class="pr-eq-head">${renderRichText([eq.header.object, eq.header.process, eq.header.reference].filter(Boolean).join(' · '))}</div>`
      : '';

  const terms = normalizeAnnotatedTerms(eq);

  if (eq.kind === 'law' && terms.length) {
    const cells = terms
      .map((t) => {
        const isOp = t.isOp;
        // 与页面一致：限长后显式加省略号，避免打印稿出现"硬截断"
        const noteText = isOp ? '' : t.note;
        const shown = noteText.length > 10 ? `${noteText.slice(0, 10)}…` : noteText;
        return `<div>${safeRenderMath(t.tex, false)}</div><div class="pr-eq-note${isOp ? ' is-op' : ''}">${escapeHTML(isOp ? '\u00A0' : shown)}</div>`;
      })
      .join('');
    return `<div class="pr-eq">${headerHtml}<div><div class="pr-eq-terms">${cells}</div></div></div>`;
  }

  const plain = firstPrintText(eq?.tex, eq?.latex, eq?.expr, eq?.formula, eq?.math, eq?.content, eq?.text);
  const lines = plain
    ? [plain]
    : extractDerivationLines(eq);
  const body = lines.length
    ? lines.map((l) => `<div>${safeRenderMath(l, true)}</div>`).join('')
    : '';
  if (!body) return '';
  return `<div class="pr-eq">${headerHtml}${body}</div>`;
}

/**
 * 构建题目打印 DOM（空白重做版 / 含解答复盘版）
 */
export async function buildProblemsPrintHtml(records, opts = {}) {
  const mode = opts.mode || 'blank'; // blank | review
  const blankSmallMm = Number(opts.blankSmallMm ?? 30);
  const blankCalcMm = Number(opts.blankCalcMm ?? 95);
  const dotted = opts.dotted !== false;
  const showAnnotations = opts.showAnnotations !== false;
  const title = opts.sheetTitle || (mode === 'blank' ? '剥茧物理 · 空白重做练习卷' : '剥茧物理 · 精析复盘讲义');
  const today = new Date().toLocaleDateString('zh-CN');

  const progresses = mode === 'review' ? await db.getAll('progress').catch(() => []) : [];
  const progMap = new Map(progresses.map((p) => [p.problemId, p]));

  const blocks = [];
  for (let i = 0; i < records.length; i++) {
    const rec = records[i];
    const d = rec.data || {};
    const p = d.problem || {};
    const isCalc = d.meta?.type === 'calculation';
    const figHtml = await resolveProblemFigureHtml(rec);
    const stemHtml = renderRichText((p.sentences || []).map((s) => stripLeadingQuestionIndex(s.text)).join(''));
    const subQHtml = (p.subQuestions || []).length
      ? `<div class="pr-subq">${p.subQuestions.map((q, k) => `<div><b>(${k + 1})</b> ${renderRichText(stripLeadingQuestionIndex(q.text))}</div>`).join('')}</div>`
      : '';
    const optsHtml = (p.options || []).length
      ? `<div class="pr-opts">${p.options.map((o) => `<div><b>${escapeHTML(o.key)}.</b> ${renderRichText(o.text)}</div>`).join('')}</div>`
      : '';

    if (mode === 'blank') {
      // 零剧透硬规则：绝不输出知识点、错因、提示、标题（防止标题泄露模型）或答案！
      const hMm = isCalc ? blankCalcMm : blankSmallMm;
      blocks.push(`
        <article class="pr-item${isCalc ? '' : ' is-small'}">
          <div class="pr-qhead">
            <span class="pr-qno">第 ${i + 1} 题</span>
            <span class="pr-header-meta">${isCalc ? '计算题' : '选择题 / 小题'}</span>
          </div>
          <div class="pr-stem">${stemHtml}</div>
          ${figHtml}
          ${subQHtml}
          ${optsHtml}
          <div class="pr-blank${dotted ? ' is-dotted' : ''}" style="height:${hMm}mm">
            <span class="pr-blank-label">作答区</span>
          </div>
        </article>
      `);
    } else {
      // 含解答复盘版
      const prog = progMap.get(rec.id);
      const mistakes = Array.isArray(prog?.mistakes) ? prog.mistakes : [];
      const errTags = Array.from(new Set(mistakes.map((m) => m.errorType).filter(Boolean)));
      const modTags = (d.meta?.modules || []).map((m) => `<span class="pr-tag is-pine">${escapeHTML(m)}</span>`).join('');
      const errHtml = errTags.map((e) => `<span class="pr-tag is-err">历史错因：${escapeHTML(e)}</span>`).join('');

      let solutionHtml = '';
      if (isCalc && d.calculation) {
        const mods = (d.calculation.modules || [])
          .filter((m) => m.conclusion)
          .map((m) => `<li><b>${escapeHTML(m.title)}</b>：${renderRichText(m.conclusion)}</li>`)
          .join('');
        const steps = (d.calculation.derivation?.steps || [])
          .map((st, k) => {
            const eqs = (st.equations || []).map(renderPrintEquationHtml).join('');
            const crits = (st.criticalChecks || [])
              .map(
                (cc) =>
                  `<div class="pr-crit"><b>临界检验 · ${renderRichText(cc.item)}</b><br/>判据：${renderRichText(cc.derivation)}<br/>结论：<b>${renderRichText(cc.conclusion)}</b></div>`
              )
              .join('');
            const res = st.result ? `<div style="margin-top:4px;"><b>本问结论：</b>${renderRichText(st.result)}</div>` : '';
            return `<div style="margin:8px 0;">
              <div class="pr-sec-title">步骤 ${k + 1} · ${escapeHTML(st.title)}</div>
              <div style="margin-bottom:4px;">${renderRichText(st.skeleton)}</div>
              ${eqs}${crits}${res}
            </div>`;
          })
          .join('');
        const ai = d.calculation.derivation?.aiPerspective;
        const aiHtml = ai?.points?.length
          ? `<div class="pr-ai"><b>✦ ${escapeHTML(ai.title || 'AI 巧妙视角')}</b><ul style="margin:4px 0 0;padding-left:18px;">${ai.points.map((pt) => `<li>${renderRichText(pt)}</li>`).join('')}</ul></div>`
          : '';
        solutionHtml = `
          ${mods ? `<div class="pr-sec-title">子过程模型结论</div><ul style="margin:0;padding-left:18px;font-size:12.5px;">${mods}</ul>` : ''}
          ${steps}
          ${aiHtml}
        `;
      } else if (d.choice) {
        const ch = d.choice;
        const ansStr = (ch.answer || []).join('') || (ch.blanks || []).join('；');
        const optsAna = (ch.optionAnalyses || [])
          .map(
            (a) =>
              `<div class="pr-opt-row"><b>选项 ${escapeHTML(a.key)}（${a.verdict ? '✓ 正确' : '✕ 错误'}）</b>：${(a.derivation || []).map((x) => renderRichText(x)).join(' ')}</div>`
          )
          .join('');
        const aiPts = ch.methodSummary?.aiPerspective || [];
        const aiHtml = aiPts.length
          ? `<div class="pr-ai"><b>✦ AI 巧妙视角 / 速解</b><ul style="margin:4px 0 0;padding-left:18px;">${aiPts.map((pt) => `<li>${renderRichText(pt)}</li>`).join('')}</ul></div>`
          : '';
        solutionHtml = `
          <div style="margin:6px 0;"><b>标准答案：</b><span class="pr-tag is-pine">${escapeHTML(ansStr)}</span>　<b>母题模型：</b>${escapeHTML(ch.modeling?.motherModel || '—')}</div>
          <div style="font-size:12.5px;color:#5E6862;margin-bottom:6px;">${renderRichText(ch.scene || '')}</div>
          <div class="pr-sec-title">逐选项精讲</div>
          ${optsAna}
          ${aiHtml}
        `;
      }

      blocks.push(`
        <article class="pr-item">
          <div class="pr-qhead">
            <span class="pr-qno">第 ${i + 1} 题</span>
            <span class="pr-qtitle">${escapeHTML(d.meta?.title || '')}</span>
          </div>
          <div class="pr-tags">${modTags}${errHtml}</div>
          <div class="pr-stem">${stemHtml}</div>
          ${figHtml}
          ${subQHtml}
          ${optsHtml}
          ${solutionHtml}
        </article>
      `);
    }
  }

  return `
    <div class="a4-sheet">
      <div class="pr-doc${showAnnotations ? '' : ' no-annot'}">
        <header class="pr-header">
          <h1>${escapeHTML(title)}</h1>
          <div class="pr-header-meta">
            <span>共 ${records.length} 题</span>
            <span>日期：${today}</span>
            ${mode === 'blank' ? '<span>姓名：__________</span><span>用时：______ min</span>' : '<span>含完整推演复盘</span>'}
          </div>
        </header>
        ${blocks.join('')}
      </div>
    </div>
  `;
}

/**
 * 构建错题知识点与公式自测清单打印 HTML（按「方法要点 / 定义与公式 / 题型结论与思想」分表）
 */
export function buildCardsPrintHtml(cards, { hideAnswers = false } = {}) {
  const today = new Date().toLocaleDateString('zh-CN');

  const sections = CARD_GROUPS.map((grp) => {
    const list = cards.filter((c) => normalizeCardCategory(c.category) === grp.key);
    if (!list.length) return '';
    const rows = list
      .map(
        (c, i) => `
          <tr>
            <td class="col-q">
              <span class="pr-no-badge">${i + 1}</span>
              <span>${renderRichText(c.q)}</span>
            </td>
            <td class="col-a">
              ${
                hideAnswers
                  ? '<div class="pr-blank-cell">自测默写区</div>'
                  : `<div>${renderRichText(c.a)}</div><div class="pr-topic-line"><span class="pr-tag is-pine">${escapeHTML(c.topic || '物理综合')}</span><span style="color:#8D948F;font-size:10.5px;">${escapeHTML(c.problemTitle || '')}</span></div>`
              }
            </td>
          </tr>`
      )
      .join('');
    return `
      <div class="pr-cat-head">
        <span>${escapeHTML(grp.key)}（${list.length}）</span>
        <small style="font-family:var(--sans);font-weight:400;font-size:11.5px;color:#5E6862;margin-left:8px;">${escapeHTML(grp.desc)}</small>
      </div>
      <table class="pr-table">
        <thead><tr><th class="col-q">问题</th><th class="col-a">${hideAnswers ? '默写留白区' : '答案与所属知识点'}</th></tr></thead>
        <tbody>${rows}</tbody>
      </table>
    `;
  })
    .filter(Boolean)
    .join('');

  return `
    <div class="a4-sheet">
      <div class="pr-doc">
        <header class="pr-header">
          <h1>剥茧物理 · 错题公式与知识点速记清单</h1>
          <div class="pr-header-meta">
            <span>共 ${cards.length} 条</span>
            <span>${hideAnswers ? '隐藏答案·考前默写版' : '问答对照·考前速记版'}</span>
            <span>日期：${today}</span>
          </div>
        </header>
        ${sections}
      </div>
    </div>
  `;
}

function triggerSystemPrint(html) {
  const root = ensurePrintRoot();
  root.innerHTML = html;
  const cleanup = () => {
    clear(root);
    window.removeEventListener('afterprint', cleanup);
  };
  window.addEventListener('afterprint', cleanup);
  requestAnimationFrame(() => {
    window.print();
  });
}

/**
 * 打开「题目 A4 双版本打印配置弹窗」
 */
export function openProblemsPrintModal(records) {
  if (!records || records.length === 0) {
    toast('请先勾选至少一道题目', 'err');
    return;
  }
  const opts = {
    mode: 'blank',
    blankSmallMm: 30,
    blankCalcMm: 95,
    dotted: true,
    showAnnotations: true,
  };

  const blankModeBtn = h('button', { type: 'button', className: 'pr-mode-btn is-on', 'data-testid': 'print-mode-blank' }, h('strong', null, '空白重做版（零剧透）'), h('span', null, '仅题面与原图，隐藏知识点、错因与答案，配作答留白'));
  const reviewModeBtn = h('button', { type: 'button', className: 'pr-mode-btn', 'data-testid': 'print-mode-review' }, h('strong', null, '含解答复盘版'), h('span', null, '含历史错因、模型结论、方程推演与 AI 巧妙视角'));

  const blankOptsBox = h('div', { className: 'stack' });
  const reviewOptsBox = h('div', { className: 'stack hidden' });

  const sizeSel = h(
    'select',
    { className: 'select', 'aria-label': '作答留白尺寸' },
    h('option', { value: 'standard', selected: true }, '标准留白（小题 30mm / 大题 95mm）'),
    h('option', { value: 'compact' }, '紧凑留白（小题 20mm / 大题 65mm）'),
    h('option', { value: 'spacious' }, '宽松留白（小题 45mm / 大题 125mm）')
  );
  sizeSel.addEventListener('change', () => {
    if (sizeSel.value === 'compact') { opts.blankSmallMm = 20; opts.blankCalcMm = 65; }
    else if (sizeSel.value === 'spacious') { opts.blankSmallMm = 45; opts.blankCalcMm = 125; }
    else { opts.blankSmallMm = 30; opts.blankCalcMm = 95; }
    refreshPreview();
  });

  const dotCb = h('input', { type: 'checkbox', checked: true, 'data-testid': 'print-dotted-cb', onChange: () => { opts.dotted = dotCb.checked; refreshPreview(); } });
  const annotCb = h('input', { type: 'checkbox', checked: true, 'data-testid': 'print-annot-cb', onChange: () => { opts.showAnnotations = annotCb.checked; refreshPreview(); } });

  blankOptsBox.appendChild(h('label', { className: 'field' }, h('span', { className: 'field-label' }, '作答留白尺寸'), sizeSel));
  blankOptsBox.appendChild(h('label', { className: 'switch' }, dotCb, h('span', { className: 'switch-track' }), h('span', null, '叠加 5mm 浅灰点阵草稿底纹')));

  reviewOptsBox.appendChild(h('label', { className: 'switch' }, annotCb, h('span', { className: 'switch-track' }), h('span', null, '同步打印公式逐项中文批注')));

  const previewHost = h('div', { className: 'a4-preview-wrap', 'data-testid': 'a4-preview' }, '正在排版 A4 预览…');
  let latestHtml = '';

  async function refreshPreview() {
    latestHtml = await buildProblemsPrintHtml(records, opts);
    previewHost.innerHTML = latestHtml;
  }

  function setMode(m) {
    opts.mode = m;
    blankModeBtn.classList.toggle('is-on', m === 'blank');
    reviewModeBtn.classList.toggle('is-on', m === 'review');
    blankOptsBox.classList.toggle('hidden', m !== 'blank');
    reviewOptsBox.classList.toggle('hidden', m !== 'review');
    refreshPreview();
  }

  blankModeBtn.addEventListener('click', () => setMode('blank'));
  reviewModeBtn.addEventListener('click', () => setMode('review'));

  const body = h(
    'div',
    { className: 'pr-cfg-grid' },
    h('div', { className: 'pr-mode-cards' }, blankModeBtn, reviewModeBtn),
    blankOptsBox,
    reviewOptsBox,
    h('div', { className: 'section-label', style: { marginTop: '4px' } }, 'A4 排版实时预览（已启用防跨页截断规则）'),
    previewHost
  );

  openModal({
    title: `A4 打印与 PDF 导出（已选 ${records.length} 题）`,
    body,
    large: true,
    actions: [
      { label: '关闭', variant: 'btn-outline' },
      {
        label: '立即打印 / 另存为 PDF',
        variant: 'btn-primary',
        onClick: async () => {
          const html = latestHtml || (await buildProblemsPrintHtml(records, opts));
          triggerSystemPrint(html);
        },
      },
    ],
  });

  refreshPreview();
}

/**
 * 打开「认知自测清单打印配置弹窗」
 */
export function openCardsPrintModal(cards) {
  if (!cards || cards.length === 0) {
    toast('请先勾选至少一条认知卡片', 'err');
    return;
  }
  let hideAnswers = false;
  let latestHtml = '';

  const hideCb = h('input', {
    type: 'checkbox',
    checked: false,
    'data-testid': 'print-cards-blank-cb',
    onChange: () => {
      hideAnswers = hideCb.checked;
      refresh();
    },
  });
  const previewHost = h('div', { className: 'a4-preview-wrap', 'data-testid': 'a4-cards-preview' });

  function refresh() {
    latestHtml = buildCardsPrintHtml(cards, { hideAnswers });
    previewHost.innerHTML = latestHtml;
  }

  const body = h(
    'div',
    { className: 'pr-cfg-grid' },
    h('label', { className: 'switch' }, hideCb, h('span', { className: 'switch-track' }), h('span', null, '仅打印问题列并留白自测（隐藏答案列）')),
    previewHost
  );

  openModal({
    title: `导出考前认知自测清单（${cards.length} 条）`,
    body,
    large: true,
    actions: [
      { label: '关闭', variant: 'btn-outline' },
      {
        label: '立即打印 / 另存为 PDF',
        variant: 'btn-primary',
        onClick: () => triggerSystemPrint(latestHtml),
      },
    ],
  });

  refresh();
}

/**
 * 构建「同类题训练卷」A4 打印 HTML（空白练习版 / 含思路答案版）
 */
export function buildPastPapersPrintHtml(papers, opts = {}) {
  const mode = opts.mode || 'blank'; // 'blank' | 'review'
  const blankMm = Number(opts.blankMm ?? 75);
  const dotted = opts.dotted !== false;
  const title = opts.sheetTitle || (mode === 'blank' ? '思彦自学台 · 同类题阶梯练习卷' : '思彦自学台 · 同类题解析讲义');
  const today = new Date().toLocaleDateString('zh-CN');
  const tierNames = { 1: '一阶·母题', 2: '二阶·变式', 3: '三阶·压轴' };

  const blocks = papers.map((p, i) => {
    const tierLabel = tierNames[Number(p.tier)] || '二阶·变式';
    const stemHtml = renderRichText(p.stem || '');
    if (mode === 'blank') {
      return `
        <article class="pr-item">
          <div class="pr-qhead">
            <span class="pr-qno">第 ${i + 1} 题</span>
            <span class="pr-header-meta">${escapeHTML(tierLabel)} · ${escapeHTML(p.year || '')} ${escapeHTML(p.region || '')}</span>
          </div>
          <div class="pr-stem">${stemHtml}</div>
          <div class="pr-blank${dotted ? ' is-dotted' : ''}" style="height:${blankMm}mm">
            <span class="pr-blank-label">作答区</span>
          </div>
        </article>
      `;
    }

    const mr = p.modelRole || {};
    const tools = Array.isArray(p.toolSkeleton) ? p.toolSkeleton : [];
    const pits = Array.isArray(p.pitfalls) ? p.pitfalls : [];
    const anchors = Array.isArray(p.anchors) ? p.anchors : [];

    return `
      <article class="pr-item">
        <div class="pr-qhead">
          <span class="pr-qno">第 ${i + 1} 题 · ${escapeHTML(p.title || '')}</span>
          <span class="pr-header-meta">${escapeHTML(tierLabel)} · ${escapeHTML(p.topic || '')}</span>
        </div>
        <div class="pr-stem">${stemHtml}</div>
        ${mr.main ? `<div class="pr-sec-title">模型识别</div><div style="font-size:12.5px;">${renderRichText(mr.main)}</div>` : ''}
        ${anchors.length ? `<div class="pr-sec-title">触发信号</div><div style="font-size:12.5px;">${renderRichText(anchors.join(' ｜ '))}</div>` : ''}
        ${tools.length ? `<div class="pr-sec-title">解题骨架</div><ol style="margin:4px 0 0;padding-left:18px;font-size:12.5px;">${tools.map((t) => `<li>${renderRichText(t)}</li>`).join('')}</ol>` : ''}
        ${p.idea ? `<div class="pr-sec-title">破题思路</div><div style="font-size:12.5px;">${renderRichText(p.idea)}</div>` : ''}
        ${pits.length ? `<div class="pr-sec-title">高频坑点</div><ul style="margin:4px 0 0;padding-left:18px;font-size:12.5px;">${pits.map((pt) => `<li>${renderRichText(pt)}</li>`).join('')}</ul>` : ''}
        ${p.answer ? `<div class="pr-ans" style="margin-top:6px;"><b>参考答案：</b>${renderRichText(p.answer)}</div>` : ''}
      </article>
    `;
  });

  return `
    <div class="pr-doc">
      <header class="pr-sheet-head">
        <div>
          <h1 class="pr-sheet-title">${escapeHTML(title)}</h1>
          <div class="pr-sheet-sub">共 ${papers.length} 题 · ${mode === 'blank' ? '空白练习卷（零剧透）' : '含思路与答案复盘卷'}</div>
        </div>
        <div class="pr-sheet-date">打印日期：${escapeHTML(today)}</div>
      </header>
      ${blocks.join('')}
    </div>
  `;
}

/**
 * 打开「同类题 A4 打印配置弹窗」
 */
export function openPastPapersPrintModal(papers, { sheetTitle = '' } = {}) {
  if (!papers || papers.length === 0) {
    toast('请先勾选至少 1 道要打印的题目', 'info');
    return;
  }
  const opts = { mode: 'blank', blankMm: 75, dotted: true, sheetTitle };
  let latestHtml = '';

  const blankBtn = h('button', { type: 'button', className: 'pr-mode-card is-on', 'data-testid': 'pp-print-blank' }, h('strong', null, '空白练习卷（推荐）'), h('span', null, '零剧透只印题干 + 作答留白区'));
  const reviewBtn = h('button', { type: 'button', className: 'pr-mode-card', 'data-testid': 'pp-print-review' }, h('strong', null, '含思路与答案卷'), h('span', null, '同步打印模型、思路、坑点与参考答案'));

  const dotCb = h('input', { type: 'checkbox', checked: true, onChange: () => { opts.dotted = dotCb.checked; refresh(); } });
  const sizeSel = h(
    'select',
    { className: 'input', onChange: () => { opts.blankMm = Number(sizeSel.value) || 75; refresh(); } },
    h('option', { value: '50' }, '紧凑留白（50mm）'),
    h('option', { value: '75', selected: true }, '标准留白（75mm）'),
    h('option', { value: '105' }, '大题充足留白（105mm）')
  );
  const blankOpts = h(
    'div',
    { className: 'stack' },
    h('label', { className: 'field' }, h('span', { className: 'field-label' }, '每题作答留白高度'), sizeSel),
    h('label', { className: 'switch' }, dotCb, h('span', { className: 'switch-track' }), h('span', null, '叠加 5mm 浅灰点阵草稿底纹'))
  );

  const previewHost = h('div', { className: 'a4-preview-wrap', 'data-testid': 'a4-pp-preview' });

  function refresh() {
    latestHtml = buildPastPapersPrintHtml(papers, opts);
    previewHost.innerHTML = latestHtml;
  }

  function setMode(m) {
    opts.mode = m;
    blankBtn.classList.toggle('is-on', m === 'blank');
    reviewBtn.classList.toggle('is-on', m === 'review');
    blankOpts.classList.toggle('hidden', m !== 'blank');
    refresh();
  }

  blankBtn.addEventListener('click', () => setMode('blank'));
  reviewBtn.addEventListener('click', () => setMode('review'));

  const body = h(
    'div',
    { className: 'pr-cfg-grid' },
    h('div', { className: 'pr-mode-cards' }, blankBtn, reviewBtn),
    blankOpts,
    h('div', { className: 'section-label', style: { marginTop: '4px' } }, 'A4 排版预览'),
    previewHost
  );

  openModal({
    title: `打印同类练习题（已选 ${papers.length} 题）`,
    body,
    large: true,
    actions: [
      { label: '关闭', variant: 'btn-outline' },
      {
        label: '立即打印 / 另存为 PDF',
        variant: 'btn-primary',
        onClick: () => triggerSystemPrint(latestHtml),
      },
    ],
  });

  refresh();
}
