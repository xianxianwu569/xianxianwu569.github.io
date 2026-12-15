/**
 * V1.7 「原题与答案库」纯函数核心引擎（严格单科隔离：数学 / 物理，绝不混排）
 *
 * 统一无损整合两类数据源：
 * 1. 后台书本题库（full_md_books.json 只读，零修改）含 614 张原图与原书解析；
 * 2. 个人自录题（包含普通错题与「仅存入原题与答案库」归档题，含上传题图与答案图）。
 *
 * 支持：
 * - 单科锁定与筛选（全部来源 / 个人自录 / 书本题库 + 模型/章节 + 关键词搜索题号/书名/页码/题干）；
 * - 实时检测是否已在错题本中（避免重复加错题，一键转入错题本或直达四格卡）；
 * - 本地无损「补图 / 改答案」覆盖层（对个人题直接写回 IndexedDB，对书本题写入本地独立覆盖层，绝不改动 full_md_books.json）；
 * - 勾选多题一键生成可打印 A4 练习纸（含高清原图、KaTeX 公式与可选卷尾答案解析页，绝不空白）。
 */
import { escapeHTML, stripLeadingQuestionIndex } from './dom.js';
import { renderRichText } from './tex.js';
import { normalizeSubjectKey } from './taxonomy-dictionary.js';
import { normalizeMistakeCard } from './mistake-card.js';
import {
  cleanOriginalAnalysisText,
  normalizeMasterRichText,
  parseMasterStemAndSource,
  extractOriginalAnswer,
} from './master-anatomy.js';
import { filterRealSubQuestions } from './text-clean.js';
import {
  collectReserveStemImages,
  normalizeBankImageSrc,
  resolveProblemStemImages,
} from './image-resolver.js';

export const SOURCE_OVERRIDES_KEY = 'bojian_source_bank_overrides_v1';

function resolveStorage(storage) {
  if (storage) return storage;
  if (typeof localStorage !== 'undefined') return localStorage;
  return null;
}

export function loadSourceBankOverrides(storage) {
  const store = resolveStorage(storage);
  if (!store) return {};
  try {
    const parsed = JSON.parse(store.getItem(SOURCE_OVERRIDES_KEY) || '{}');
    return parsed && typeof parsed === 'object' ? parsed : {};
  } catch {
    return {};
  }
}

export function saveSourceBankOverride(itemId, patch = {}, storage) {
  const id = String(itemId || '').trim();
  if (!id) return {};
  const store = resolveStorage(storage);
  const all = loadSourceBankOverrides(store);
  const prev = all[id] && typeof all[id] === 'object' ? all[id] : {};
  all[id] = {
    ...prev,
    ...patch,
    updatedAt: Date.now(),
  };
  if (store) {
    try {
      store.setItem(SOURCE_OVERRIDES_KEY, JSON.stringify(all));
    } catch { /* ignore */ }
  }
  return all[id];
}

function stemFingerprint(raw) {
  return String(raw || '')
    .replace(/<!--[\s\S]*?-->/g, '')
    .replace(/!\[[^\]]*\]\([^)]*\)/g, '')
    .replace(/^\s*\d{1,4}\s*[.、．]?\s*/, '')
    .replace(/[\s，。；：、（）()【】\[\]$\\]/g, '')
    .toLowerCase()
    .slice(0, 24);
}

/**
 * 构建指定单科的「原题与答案库」统一列表（严禁物数混排）。
 *
 * @param {{ subject: 'physics' | 'math', problems?: Array, reservePool?: Array, overrides?: object, uploadedImgMap?: Map }} opts
 */
export function buildSourceBankItems({
  subject = 'physics',
  problems = [],
  reservePool = [],
  overrides = null,
  uploadedImgMap = null,
} = {}) {
  const subj = normalizeSubjectKey(subject) === 'math' ? 'math' : 'physics';
  const ovMap = overrides && typeof overrides === 'object' ? overrides : loadSourceBankOverrides();
  const items = [];

  // 构建前台错题索引（用于反查某道书本题是否已在错题本中）
  const wrongByBankId = new Map();
  const wrongByStem = new Map();
  const personalProbs = (Array.isArray(problems) ? problems : []).filter((p) => {
    if (!p || p.isReserve === true) return false;
    return normalizeSubjectKey(p.subject || p.data?.meta?.subject || p.data?.fingerprint?.subject) === subj;
  });

  for (const rec of personalProbs) {
    const card = normalizeMistakeCard(rec);
    const isArchiveOnly = Boolean(rec.sourceArchiveOnly || rec.mistakeCardExt?.sourceArchiveOnly);
    const data = rec.data || {};
    const rawStem = (data.problem?.sentences || []).map((s) => s?.text || '').join('\n') || rec.ocrText || rec.stem || '';
    const { sourceLine, stem } = parseMasterStemAndSource(rawStem, data.meta?.source || rec.source || '');
    const subQuestions = filterRealSubQuestions(data.problem?.subQuestions || [])
      .map((q) => normalizeMasterRichText(stripLeadingQuestionIndex(typeof q === 'string' ? q : q.text)))
      .filter(Boolean);
    const options = (data.problem?.options || []).map((o) => ({
      key: o.key,
      text: normalizeMasterRichText(o.text),
    }));

    const uploaded = uploadedImgMap?.get(rec.id) || [];
    const stemImages = resolveProblemStemImages(rec, { uploadedImages: uploaded, reservePool });
    const ansData = extractOriginalAnswer(rec, reservePool);

    const bankId = String(card.sourceBankId || '').trim();
    if (!isArchiveOnly) {
      if (bankId) wrongByBankId.set(bankId, rec.id);
      const sf = stemFingerprint(stem);
      if (sf.length >= 14) wrongByStem.set(sf, rec.id);
    }

    items.push({
      id: `personal:${rec.id}`,
      rawId: rec.id,
      subject: subj,
      sourceKind: 'personal',
      sourceBadge: isArchiveOnly ? '个人自录 · 收藏留档' : '个人自录 · 已入错题本',
      title: normalizeMasterRichText(rec.title || card.title || '自录题目'),
      sourceLabel: sourceLine || '个人自录',
      bookName: '',
      printedPage: null,
      qKey: '',
      leadModel: card.leadModel && card.leadModel !== '未归类模型' ? card.leadModel : '未归类模型',
      chapter: card.leadModel || '',
      difficulty: card.difficulty || 3,
      stem: stem || normalizeMasterRichText(rec.title || ''),
      subQuestions,
      options,
      stemImages,
      originalAnalysis: ansData.text,
      analysisImages: ansData.images,
      inWrongBank: !isArchiveOnly,
      isArchiveOnly,
      wrongProblemId: !isArchiveOnly ? rec.id : '',
      createdAt: Number(rec.updatedAt || rec.createdAt) || 0,
      rec,
    });
  }

  // 合并书本题库（只读 full_md_books.json）
  const bookItems = (Array.isArray(reservePool) ? reservePool : []).filter((it) => {
    if (!it) return false;
    return normalizeSubjectKey(it.subject || it.fingerprint?.subject) === subj;
  });

  for (const it of bookItems) {
    const fp = it.fingerprint || {};
    const ov = ovMap[it.id] || {};
    const srcLabel = [
      it.bookName || '',
      it.printedPage ? `P${it.printedPage}` : '',
      it.qKey ? `第${it.qKey}题` : '',
    ]
      .filter(Boolean)
      .join(' · ') || it.source || '书本题库';

    const { stem } = parseMasterStemAndSource(it.stem || '', srcLabel);
    const baseStemImgs = collectReserveStemImages(it);
    const extraStemImgs = Array.isArray(ov.extraStemImages) ? ov.extraStemImages : [];
    const stemImages = [...extraStemImgs, ...baseStemImgs];

    const baseAnalysis = cleanOriginalAnalysisText([it.analysis, it.answer].filter(Boolean).join('\n\n'));
    const finalAnalysis = ov.originalAnalysis !== undefined ? cleanOriginalAnalysisText(ov.originalAnalysis) : baseAnalysis;

    const baseAnsImgs = (Array.isArray(it.analysisImages) ? it.analysisImages : [])
      .map((im) => ({ src: normalizeBankImageSrc(typeof im === 'string' ? im : im?.src), name: im?.name || '原书解析图' }))
      .filter((im) => im.src);
    const extraAnsImgs = Array.isArray(ov.extraAnalysisImages) ? ov.extraAnalysisImages : [];
    const analysisImages = [...baseAnsImgs, ...extraAnsImgs];

    const sf = stemFingerprint(stem);
    const linkedWrongId = wrongByBankId.get(it.id) || (sf.length >= 14 ? wrongByStem.get(sf) : '') || '';

    items.push({
      id: `book:${it.id}`,
      rawId: it.id,
      subject: subj,
      sourceKind: 'book',
      sourceBadge: '书本题库',
      title: normalizeMasterRichText(it.title || `${fp.leadModel || '书本题'} · ${srcLabel}`),
      sourceLabel: srcLabel,
      bookName: it.bookName || '',
      printedPage: it.printedPage ?? null,
      qKey: String(it.qKey || ''),
      leadModel: String(fp.leadModel || '').trim() || '综合',
      chapter: String(fp.subPattern || fp.leadModel || '').trim(),
      difficulty: Number(fp.difficulty) || 3,
      stem,
      subQuestions: [],
      options: [],
      stemImages,
      originalAnalysis: finalAnalysis,
      analysisImages,
      inWrongBank: Boolean(linkedWrongId),
      isArchiveOnly: false,
      wrongProblemId: linkedWrongId,
      createdAt: 0,
      reserveItem: it,
    });
  }

  return items;
}

/**
 * 筛选「原题与答案库」：来源（全部 / 个人自录 / 书本题库）+ 模型/章节 + 关键词（题号/书名/页码/题干）。
 */
export function filterSourceBankItems(
  items = [],
  { sourceFilter = 'all', modelFilter = 'all', query = '' } = {}
) {
  const list = Array.isArray(items) ? items : [];
  const kw = String(query || '').trim().toLowerCase();

  return list.filter((it) => {
    if (sourceFilter === 'personal' && it.sourceKind !== 'personal') return false;
    if (sourceFilter === 'book' && it.sourceKind !== 'book') return false;
    if (modelFilter && modelFilter !== 'all') {
      if (it.leadModel !== modelFilter && it.chapter !== modelFilter) return false;
    }
    if (kw) {
      const hay = [
        it.qKey,
        it.bookName,
        it.printedPage ? `p${it.printedPage}` : '',
        it.printedPage ? `第${it.printedPage}页` : '',
        it.sourceLabel,
        it.title,
        it.leadModel,
        it.chapter,
        it.stem,
      ]
        .filter(Boolean)
        .join(' ')
        .toLowerCase();
      if (!hay.includes(kw)) return false;
    }
    return true;
  });
}

/**
 * 从后台书本题库（reservePool）为当前攻克中的个人错题/模型推荐「同模型变式」。
 *
 * 匹配规则（与需求一致）：
 * - 优先按相同模型/章节匹配：reserve 的 `fingerprint.leadModel` 或 `fingerprint.subPattern`（章节）
 *   与目标 `leadModel`/`chapter` 相等（含双向包含的兜底）；
 * - 其次参考难度等级：优先取相近难度（|Δ| ≤ 1），其次高一阶难度，作为排序加权而非硬门槛；
 * - 自动排除已收录进个人自录的同页同号题（`sourceBankId` 命中 reserve.id，或 `bookId+qKey` 相同）。
 *
 * @param {object} opts
 * @param {'physics'|'math'} opts.subject 单科
 * @param {Array} opts.reservePool 后台书本题库条目（reserve item）
 * @param {Array} opts.problems 个人错题/自录题（用于排除已收录）
 * @param {string} [opts.leadModel] 当前模型
 * @param {string} [opts.chapter] 当前章节
 * @param {number} [opts.difficulty] 当前难度（1~5）
 * @param {number} [opts.limit] 返回条数（默认 3）
 * @returns {Array<object>} 推荐变式题（含 match 理由与 difficulty）
 */
export function recommendReserveVariants({
  subject = 'physics',
  reservePool = [],
  problems = [],
  leadModel = '',
  chapter = '',
  difficulty = 3,
  limit = 3,
} = {}) {
  const subj = normalizeSubjectKey(subject) === 'math' ? 'math' : 'physics';
  const pool = Array.isArray(reservePool) ? reservePool : [];
  const lm = String(leadModel || '').trim();
  const ch = String(chapter || '').trim();
  const targetDiff = Number.isFinite(Number(difficulty)) ? Math.max(1, Math.min(5, Math.round(Number(difficulty)))) : 3;

  // 收集已收录进个人自录的「同页同号」标识（sourceBankId + bookId::qKey）
  const claimedBankIds = new Set();
  const claimedBookKeys = new Set();
  for (const rec of Array.isArray(problems) ? problems : []) {
    if (!rec) continue;
    const ext = rec.mistakeCardExt || {};
    const bankId = String(ext.sourceBankId || rec.sourceBankId || '').trim();
    if (bankId) claimedBankIds.add(bankId);
    // 兼容旧数据：若自录题记录了书名+页码+题号，也视为已收录
    const bookName = String(rec.bookName || ext.bookName || '').trim();
    const pg = rec.printedPage ?? ext.printedPage ?? null;
    const qk = String(rec.qKey || ext.qKey || '').trim();
    if (bookName && qk) claimedBookKeys.add(`${bookName}::${qk}`);
    void pg;
  }

  const isClaimed = (it) => {
    if (!it) return true;
    if (claimedBankIds.has(String(it.id || ''))) return true;
    if (claimedBookKeys.has(`${it.bookName || ''}::${it.qKey || ''}`)) return true;
    return false;
  };

  const norm = (s) => String(s || '').trim();
  const modelHit = (it) => {
    const fp = it.fingerprint || {};
    const rLead = norm(fp.leadModel);
    const rChapter = norm(fp.subPattern);
    if (lm) {
      if (rLead === lm) return 3; // 模型严格相等，最高优先级
      if (rLead && lm && (rLead.includes(lm) || lm.includes(rLead))) return 2; // 双向包含
    }
    if (ch) {
      if (rChapter === ch) return 3;
      if (rChapter && ch && (rChapter.includes(ch) || ch.includes(rChapter))) return 2;
      // 章节与模型兜底匹配
      if (lm && rChapter && (rChapter.includes(lm) || lm.includes(rChapter))) return 2;
    }
    return 0;
  };

  const candidates = [];
  for (const it of pool) {
    if (!it) continue;
    if (normalizeSubjectKey(it.subject || it.fingerprint?.subject) !== subj) continue;
    if (isClaimed(it)) continue;
    const hit = modelHit(it);
    if (hit <= 0) continue;
    const d = Number(it.fingerprint?.difficulty);
    const diff = Number.isFinite(d) ? Math.max(1, Math.min(5, Math.round(d))) : 3;
    const delta = Math.abs(diff - targetDiff);
    // 难度加权：相近（Δ≤1）优先，高一阶（diff = targetDiff+1）次之，其余靠后
    const diffScore = delta <= 1 ? 3 : diff === targetDiff + 1 ? 2 : delta <= 2 ? 1 : 0;
    candidates.push({
      item: it,
      hit,
      diff,
      delta,
      score: hit * 10 + diffScore,
    });
  }

  candidates.sort((a, b) => b.score - a.score || a.delta - b.delta);
  return candidates.slice(0, Math.max(0, Number(limit) || 3)).map((c) => ({
    item: c.item,
    leadModel: c.item.fingerprint?.leadModel || '',
    chapter: c.item.fingerprint?.subPattern || '',
    difficulty: c.diff,
    matchReason: c.hit >= 3 ? '同模型' : '同章节/近似模型',
  }));
}

/**
 * 生成「原题与答案库」勾选 A4 练习纸 HTML（含高清原图、KaTeX 公式与可选卷尾答案解析页，绝不空白）。
 */
export function buildSourceBankA4PrintHtml(
  selectedItems = [],
  { subject = 'physics', includeAnswers = true, sheetTitle = '' } = {}
) {
  const subjLabel = subject === 'math' ? '数学' : '物理';
  const title = sheetTitle || `思彦自学 · ${subjLabel}原题精选练习纸`;
  const today = new Date().toLocaleDateString('zh-CN');
  const list = Array.isArray(selectedItems) ? selectedItems : [];

  const qBlocks = list
    .map((it, idx) => {
      const stemHtml = renderRichText(normalizeMasterRichText(it.stem || it.title));
      const subHtml = (it.subQuestions || []).length
        ? `<div class="pr-subq">${it.subQuestions.map((q, k) => `<div><b>(${k + 1})</b> ${renderRichText(q)}</div>`).join('')}</div>`
        : '';
      const optsHtml = (it.options || []).length
        ? `<div class="pr-opts">${it.options.map((o) => `<div><b>${escapeHTML(o.key)}.</b> ${renderRichText(o.text)}</div>`).join('')}</div>`
        : '';
      const imgsHtml = (it.stemImages || []).length
        ? `<div class="pr-figure">${it.stemImages
            .map((im) => `<img src="${escapeHTML(im.resolvedSrc || im.src)}" alt="原题图" style="max-height:220px;max-width:100%;margin:4px;" />`)
            .join('')}</div>`
        : '';

      return `
        <article class="pr-item">
          <div class="pr-qhead">
            <span class="pr-qno">第 ${idx + 1} 题</span>
            <span class="pr-qtype">${escapeHTML(it.sourceLabel || it.sourceBadge || subjLabel)}</span>
          </div>
          <div class="pr-stem">${stemHtml}</div>
          ${imgsHtml}
          ${subHtml}
          ${optsHtml}
          <div class="pr-blank pr-dots" style="height:56mm"></div>
        </article>
      `;
    })
    .join('');

  const ansBlocks = includeAnswers
    ? `
      <div class="pr-page-break" style="page-break-before:always;break-before:page;padding-top:8px;">
        <header class="pr-head">
          <div>
            <h1>${escapeHTML(title)} · 参考答案与解析</h1>
            <p class="pr-sub">共 ${list.length} 题 · ${today}</p>
          </div>
        </header>
        ${list
          .map((it, idx) => {
            const ansText = it.originalAnalysis
              ? renderRichText(normalizeMasterRichText(it.originalAnalysis))
              : '<span class="muted">（暂未录文字解析，可结合原书页码核对）</span>';
            const ansImgs = (it.analysisImages || []).length
              ? `<div class="pr-figure">${it.analysisImages
                  .map((im) => `<img src="${escapeHTML(im.resolvedSrc || im.src)}" alt="解析图" style="max-height:220px;max-width:100%;margin:4px;" />`)
                  .join('')}</div>`
              : '';
            return `
              <article class="pr-item" style="margin-bottom:14px;">
                <div class="pr-qhead">
                  <span class="pr-qno">第 ${idx + 1} 题 · 解析</span>
                  <span class="pr-qtype">${escapeHTML(it.leadModel || '')} · ${escapeHTML(it.sourceLabel || '')}</span>
                </div>
                <div class="pr-stem">${ansText}</div>
                ${ansImgs}
              </article>
            `;
          })
          .join('')}
      </div>
    `
    : '';

  return `
    <div class="pr-doc">
      <header class="pr-head">
        <div>
          <h1>${escapeHTML(title)}</h1>
          <p class="pr-sub">共 ${list.length} 题 · ${today} · 独立作答防剧透版</p>
        </div>
        <div class="pr-meta">姓名：________　用时：______ 分钟</div>
      </header>
      ${qBlocks}
      ${ansBlocks}
    </div>
  `;
}
