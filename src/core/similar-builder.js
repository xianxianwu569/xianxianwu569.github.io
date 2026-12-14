/**
 * 平铺「类似题与组卷」、踩坑附例防裂变与 A4 专项练习卷引擎（Task 4）
 *
 * 【精准靶向 + 三级优先复用（含 14 天冷却期）】
 * 1. 同频同类（`same_freq`）：硬门槛 `leadModel` 必中 + `matchPct >= 75`；
 * 2. 略高换皮变式（`variant`）：硬门槛 `leadModel` 必中 + `difficulty >= sourceDifficulty` + `55 <= matchPct <= 74`；
 * 3. 过滤原题本身、活性错题库已有题、`fullDone === true` 的题，以及距上次局部练习 < 14 天（冷却期内）的题；
 * 4. 按 ① 纯新题（fresh）→ ② 曾练局部且 ≥ 14 天已过冷却期（cooldown_passed，附 `曾练局部` 轻角标）排序；
 * 5. `↻ 换一批` 时锁定保留所有已手动勾选的题目（lockedIds），仅替换未勾选项。
 *
 * 【踩坑附例防裂变】
 * 变式做错默认挂为原主卡的紧凑子卡片（`mistakeCardExt.pitfallExamples`），
 * 同时将原主卡退回 Day 1 做「原题 + 变式差异检索」，绝不另建新活性错题卡。
 *
 * 【A4 专项练习卷】
 * 严格遵循 `APP_SPEC §10.2` 打印排版铁律：空白重做版零剧透、默认卷尾另起一页附解析、
 * 默认打印后标为整题已做（`fullDone = true`）、可选去标签裸卷。
 */
import { db } from './db.js';
import { bus } from './bus.js';
import { escapeHTML, stripLeadingQuestionIndex } from './dom.js';
import { renderRichText } from './tex.js';
import { getReuseEligibility, markBankFullDone, markFullDoneInPool } from './bank-usage.js';
import { normalizeMistakeCard, getDifficultyMeta } from './mistake-card.js';
import { resetProblemByPitfallExample } from './dual-track-review.js';

export const SIMILAR_MODE_SAME = 'same_freq';
export const SIMILAR_MODE_VARIANT = 'variant';

export const SAME_FREQ_MIN_PCT = 75;
export const VARIANT_MIN_PCT = 55;
export const VARIANT_MAX_PCT = 74;

/** 规范化提取候选条目的结构元数据 */
export function normalizeCandidateEntry(entry) {
  if (!entry || typeof entry !== 'object') return null;
  const paper = entry.paper || entry.item || entry;
  const item = entry.item || entry.paper || entry;
  const fp = paper?.fingerprint || item?.fingerprint || {};
  const id = String(paper?.id || item?.id || entry.id || '').trim();
  if (!id) return null;

  const leadModel = String(fp.leadModel || paper?.modelRole?.main || paper?.topic || item?.leadModel || '').trim();
  const supportModels = Array.isArray(fp.supportModels)
    ? fp.supportModels.filter(Boolean)
    : Array.isArray(paper?.modelRole?.supporting)
      ? paper.modelRole.supporting.filter(Boolean)
      : [];
  const difficulty = Math.max(1, Math.min(5, Math.round(Number(fp.difficulty ?? paper?.difficulty ?? 3) || 3)));
  const matchPct = Math.max(0, Math.min(100, Math.round(Number(entry.matchPct ?? 0))));
  const bookName = String(paper?.bookName || item?.bookName || paper?.region || '题库精选').trim();
  const printedPage = paper?.printedPage ?? item?.printedPage ?? null;
  const qKey = String(item?.qKey || paper?.qKey || '').trim();
  const stem = String(paper?.stem || item?.stem || '').trim();
  const analysis = String(paper?.analysis || item?.analysis || paper?.idea || '').trim();
  const answer = String(paper?.answer || '').trim();
  const skeleton = String(fp.skeleton || paper?.idea || '').trim();
  const stemImages = Array.isArray(paper?.stemImages) && paper.stemImages.length
    ? paper.stemImages
    : Array.isArray(paper?.orphanImages) && paper.orphanImages.length
      ? paper.orphanImages
      : Array.isArray(paper?.images)
        ? paper.images
        : [];
  const analysisImages = Array.isArray(paper?.analysisImages) ? paper.analysisImages : [];

  // 生成加粗出处串：《书名》P页码 · 第X题
  const cleanBook = bookName.replace(/^《|》$/g, '');
  const locParts = [];
  if (cleanBook) locParts.push(`《${cleanBook}》`);
  if (printedPage) locParts.push(`P${printedPage}`);
  const titleNum = qKey ? `第${qKey}题` : (paper?.title && paper.title.length <= 24 ? paper.title : '');
  const sourceLabel = [locParts.join(''), titleNum].filter(Boolean).join(' · ') || paper?.title || id;

  const summaryLine = stripLeadingQuestionIndex(stem).replace(/\s+/g, ' ').trim();

  return {
    id,
    leadModel,
    supportModels,
    difficulty,
    difficultyMeta: getDifficultyMeta(difficulty),
    matchPct,
    bookName: cleanBook,
    printedPage,
    qKey,
    sourceLabel,
    title: String(paper?.title || sourceLabel).trim(),
    stem,
    summaryLine: summaryLine.length > 68 ? `${summaryLine.slice(0, 67)}…` : summaryLine,
    analysis,
    answer,
    skeleton,
    stemImages,
    analysisImages,
    hasImage: stemImages.length > 0,
    isReserve: Boolean(entry.isReserve ?? paper?.isReserve),
    hits: Array.isArray(entry.hits) ? entry.hits : [],
    paper,
    item,
    raw: entry,
  };
}

/** 判定候选题是否命中目标主角模型（精确匹配或标准名一致） */
export function matchesLeadModel(sourceLead, candLead) {
  const s = String(sourceLead || '').trim();
  const c = String(candLead || '').trim();
  if (!s || !c) return false;
  return s === c;
}

/**
 * 精准靶向 + 三级优先复用 + 勾选锁定换一批（纯函数）
 *
 * @param {object} sourceRec 源错题记录（或 { id, leadModel, difficulty }）
 * @param {Array}  candidates findSimilarPastPapers() 返回的打分列表
 * @param {object} opts
 *   - mode: 'same_freq' | 'variant'
 *   - usagePool: bankUsagePool 对象
 *   - existingProblemIds: 前台活性错题库已有题 ID（过滤重复）
 *   - count: 抽取数量（3 / 5）
 *   - lockedIds: 已手动勾选锁定的题 ID（换一批绝不丢失！）
 *   - seenIds: 上一批已展示的未勾选题 ID（换一批尽量避开，耗尽时自动回环）
 *   - allowRelaxedFallback: 严格靶向不足时是否补充同模型近分题（默认 false 保持严格门槛）
 *   - now: 当前时间戳
 */
export function routeSimilarCandidates(
  sourceRec,
  candidates = [],
  {
    mode = SIMILAR_MODE_SAME,
    usagePool = {},
    existingProblemIds = [],
    count = 5,
    lockedIds = [],
    seenIds = [],
    allowRelaxedFallback = false,
    now = Date.now(),
  } = {}
) {
  const srcCard = sourceRec?.data || sourceRec?.mistakeCardExt
    ? normalizeMistakeCard(sourceRec)
    : {
        id: String(sourceRec?.id || ''),
        leadModel: String(sourceRec?.leadModel || ''),
        difficulty: Math.max(1, Math.min(5, Math.round(Number(sourceRec?.difficulty) || 3))),
      };

  const sourceId = srcCard.id;
  const sourceLead = srcCard.leadModel;
  const sourceDiff = srcCard.difficulty;

  const existingSet = new Set(Array.isArray(existingProblemIds) ? existingProblemIds : [...(existingProblemIds || [])]);
  if (sourceId) existingSet.add(sourceId);
  const lockedSet = new Set(Array.isArray(lockedIds) ? lockedIds : [...(lockedIds || [])]);
  const seenSet = new Set(Array.isArray(seenIds) ? seenIds : [...(seenIds || [])]);

  const normalized = (Array.isArray(candidates) ? candidates : [])
    .map(normalizeCandidateEntry)
    .filter(Boolean);

  // 去重（按 id 保留分最高者）
  const dedupMap = new Map();
  for (const c of normalized) {
    const prev = dedupMap.get(c.id);
    if (!prev || c.matchPct > prev.matchPct) dedupMap.set(c.id, c);
  }

  let filteredCooldown = 0;
  let filteredFullDone = 0;
  let filteredExisting = 0;

  const eligibleStrict = [];
  const eligibleRelaxed = [];
  const lockedPool = [];

  for (const cand of dedupMap.values()) {
    if (existingSet.has(cand.id)) {
      filteredExisting += 1;
      continue;
    }
    const reuse = getReuseEligibility(cand.id, usagePool, now);
    if (!reuse.eligible) {
      if (reuse.reason === 'full_done') filteredFullDone += 1;
      else if (reuse.reason === 'in_cooldown') filteredCooldown += 1;
      continue;
    }

    const enriched = {
      ...cand,
      reuse,
      drilledBefore: Boolean(reuse.drilledBefore),
      targetTag: mode === SIMILAR_MODE_VARIANT ? '略高换皮变式' : '同频同类',
    };

    // 已勾选锁定的题：不受当前换一批筛选丢弃
    if (lockedSet.has(cand.id)) {
      lockedPool.push({ ...enriched, locked: true });
      continue;
    }

    const leadHit = matchesLeadModel(sourceLead, cand.leadModel);
    if (mode === SIMILAR_MODE_SAME) {
      if (leadHit && cand.matchPct >= SAME_FREQ_MIN_PCT) {
        eligibleStrict.push({ ...enriched, strictHit: true });
      } else if (allowRelaxedFallback && (leadHit || cand.matchPct >= 45)) {
        eligibleRelaxed.push({ ...enriched, strictHit: false, targetTag: '同模型参考' });
      }
    } else {
      // 略高换皮变式：leadModel 必中 + 星级 >= 原题 + matchPct 55% ~ 74%
      if (leadHit && cand.difficulty >= sourceDiff && cand.matchPct >= VARIANT_MIN_PCT && cand.matchPct <= VARIANT_MAX_PCT) {
        eligibleStrict.push({ ...enriched, strictHit: true });
      } else if (allowRelaxedFallback && leadHit && cand.difficulty >= sourceDiff && cand.matchPct >= 35) {
        eligibleRelaxed.push({ ...enriched, strictHit: false, targetTag: '变式参考' });
      }
    }
  }

  // 三级优先排序：① 纯新题（tier 1）→ ② 已过 14 天冷却期（tier 2）；同级按相似度降序
  const sortTiered = (arr) =>
    arr.sort(
      (a, b) =>
        (a.reuse.tier - b.reuse.tier) ||
        (b.matchPct - a.matchPct) ||
        (b.hasImage ? 1 : 0) - (a.hasImage ? 1 : 0)
    );

  sortTiered(eligibleStrict);
  sortTiered(eligibleRelaxed);
  lockedPool.sort((a, b) => b.matchPct - a.matchPct);

  const desired = Math.max(1, Number(count) || 5);
  const needSlots = Math.max(0, desired - lockedPool.length);

  // 换一批优先抽尚未展示过的题；若未展示池不足，再从已展示池平滑补足
  const pickWithRefresh = (pool, slots) => {
    if (slots <= 0 || !pool.length) return [];
    const unseen = pool.filter((x) => !seenSet.has(x.id));
    const seen = pool.filter((x) => seenSet.has(x.id));
    return [...unseen, ...seen].slice(0, slots);
  };

  let pickedFresh = pickWithRefresh(eligibleStrict, needSlots);
  let relaxedUsed = false;
  if (pickedFresh.length < needSlots && allowRelaxedFallback && eligibleRelaxed.length) {
    const extra = pickWithRefresh(eligibleRelaxed, needSlots - pickedFresh.length);
    if (extra.length) {
      pickedFresh = [...pickedFresh, ...extra];
      relaxedUsed = true;
    }
  }

  const items = [...lockedPool, ...pickedFresh];

  return {
    mode,
    sourceLead,
    sourceDifficulty: sourceDiff,
    items,
    lockedCount: lockedPool.length,
    strictTotal: eligibleStrict.length + lockedPool.length,
    relaxedUsed,
    stats: {
      filteredCooldown,
      filteredFullDone,
      filteredExisting,
    },
  };
}

/* ==================== 踩坑附例（防错题库裂变） ==================== */

/** 构造紧凑踩坑附例对象（纯函数） */
export function buildPitfallExampleEntry(candidate, { note = '', now = Date.now() } = {}) {
  const c = candidate?.sourceLabel ? candidate : normalizeCandidateEntry(candidate);
  if (!c) throw new Error('无效的变式题条目');
  return {
    id: c.id,
    title: c.title || c.sourceLabel,
    sourceLabel: c.sourceLabel,
    leadModel: c.leadModel,
    difficulty: c.difficulty,
    matchPct: c.matchPct,
    summaryLine: c.summaryLine,
    stem: c.stem,
    note: String(note || '').trim() || '变式踩坑：与原主卡对照差异触发词',
    attachedAt: now,
  };
}

/** 纯函数：将踩坑附例挂接到原主卡 `mistakeCardExt.pitfallExamples`（按 id 去重） */
export function appendPitfallExample(problemRec, entry, now = Date.now()) {
  if (!problemRec || typeof problemRec !== 'object') throw new Error('无效的原主卡记录');
  const prevExt = problemRec.mistakeCardExt || problemRec.data?.mistakeCardExt || {};
  const list = Array.isArray(prevExt.pitfallExamples) ? [...prevExt.pitfallExamples] : [];
  const idx = list.findIndex((x) => x && x.id === entry.id);
  if (idx >= 0) list[idx] = { ...list[idx], ...entry };
  else list.unshift(entry);

  const mistakeCardExt = {
    ...prevExt,
    cardStatus: 'active',
    pitfallExamples: list,
  };
  const nextData = problemRec.data ? { ...problemRec.data, mistakeCardExt } : problemRec.data;
  return {
    ...problemRec,
    mistakeCardExt,
    data: nextData,
    updatedAt: now,
  };
}

/**
 * 将做错的变式题「挂为原题踩坑附例」：
 * 1. 不新增任何新活性错题（零裂变）；
 * 2. 紧凑附例挂在原主卡 `mistakeCardExt.pitfallExamples` 下；
 * 3. 调用 `resetProblemByPitfallExample()` 将原主卡退回 Day 1 做原题+变式差异检索。
 */
export async function attachPitfallExampleToProblem(
  problemId,
  candidate,
  { note = '', now = Date.now(), dbRef = db } = {}
) {
  const prob = await dbRef.get('problems', problemId);
  if (!prob) throw new Error('未找到原主卡错题');
  const entry = buildPitfallExampleEntry(candidate, { note, now });
  const updated = appendPitfallExample(prob, entry, now);
  await dbRef.put('problems', updated);
  const reviewRes = await resetProblemByPitfallExample(problemId, { now, dbRef });
  bus.emit('ledger:changed');
  return { problem: updated, entry, review: reviewRes?.record || null };
}

/* ==================== A4 专项练习卷打印引擎 ==================== */

/**
 * 标记已打印专项卷的题目为整题已做（`fullDone = true`）。
 */
export function commitPrintedSpecialSheet(
  ids = [],
  { markFullDone = true, pool = null, now = Date.now() } = {}
) {
  if (!markFullDone) return pool || {};
  const list = (Array.isArray(ids) ? ids : []).filter(Boolean);
  if (pool !== null) {
    let next = pool;
    for (const id of list) next = markFullDoneInPool(next, id, now);
    return next;
  }
  let latest = {};
  for (const id of list) latest = markBankFullDone(id, now);
  return latest;
}

/**
 * 生成 A4 专项练习卷打印 HTML（严格遵循 APP_SPEC §10.2）：
 * - 空白重做版零剧透（配 5mm 浅灰点阵作答区）；
 * - `appendAnalysisPage`（默认 true）：卷尾另起一页（`pr-page-break`）附参考解析、骨架与解析图；
 * - `naked`（可选）：去标签裸卷模式，剥离书名、页码、星级与模型标签，仅留题号、题干与原图。
 */
export function buildSpecialSheetPrintHtml(
  items = [],
  {
    sheetTitle = '思彦自学 · 专项验收练习卷',
    sourceLead = '',
    appendAnalysisPage = true,
    naked = false,
    blankMm = 72,
    dotted = true,
    dateLabel = '',
  } = {}
) {
  const list = (Array.isArray(items) ? items : []).map((x) => (x?.sourceLabel ? x : normalizeCandidateEntry(x))).filter(Boolean);
  const today = dateLabel || new Date().toLocaleDateString('zh-CN');
  const displayTitle = naked ? '思彦自学 · 专项盲测验收卷（去标签裸卷）' : sheetTitle;

  const questionBlocks = list
    .map((c, i) => {
      const metaTag = naked
        ? ''
        : `<span class="pr-header-meta">${escapeHTML(c.difficultyMeta.star)} · ${escapeHTML(c.targetTag || '专项验收')} · ${escapeHTML(c.sourceLabel)}</span>`;
      const figs = (c.stemImages || [])
        .map((im) => {
          const src = typeof im === 'string' ? im : im?.src;
          return src ? `<div class="pr-figure"><img src="${escapeHTML(src)}" alt="原题图" /></div>` : '';
        })
        .join('');
      return `
        <article class="pr-item">
          <div class="pr-qhead">
            <span class="pr-qno">第 ${i + 1} 题</span>
            ${metaTag}
          </div>
          <div class="pr-stem">${renderRichText(stripLeadingQuestionIndex(c.stem))}</div>
          ${figs}
          <div class="pr-blank${dotted ? ' is-dotted' : ''}" style="height:${Number(blankMm) || 72}mm">
            <span class="pr-blank-label">作答区</span>
          </div>
        </article>
      `;
    })
    .join('');

  let analysisSection = '';
  if (appendAnalysisPage && list.length) {
    const ansBlocks = list
      .map((c, i) => {
        const aImgs = (c.analysisImages || [])
          .map((im) => {
            const src = typeof im === 'string' ? im : im?.src;
            return src ? `<div class="pr-figure"><img src="${escapeHTML(src)}" alt="解析图" /></div>` : '';
          })
          .join('');
        const bodyParts = [
          c.leadModel ? `<div><b>核心模型：</b>${escapeHTML(c.leadModel)}${c.supportModels.length ? ` · 配角接口：${escapeHTML(c.supportModels.join(' / '))}` : ''}</div>` : '',
          c.skeleton ? `<div style="margin-top:4px;"><b>去壳骨架：</b>${renderRichText(c.skeleton)}</div>` : '',
          c.analysis ? `<div style="margin-top:4px;"><b>参考解析：</b>${renderRichText(c.analysis)}</div>` : '',
          c.answer ? `<div style="margin-top:4px;"><b>参考答案：</b>${renderRichText(c.answer)}</div>` : '',
        ].filter(Boolean);
        return `
          <article class="pr-item is-small">
            <div class="pr-qhead">
              <span class="pr-qno">第 ${i + 1} 题解析</span>
              <span class="pr-header-meta">${escapeHTML(c.sourceLabel)}</span>
            </div>
            <div class="pr-stem">${bodyParts.join('') || '<span style="color:#8D948F;">请对照原书页码核对详尽解析。</span>'}</div>
            ${aImgs}
          </article>
        `;
      })
      .join('');

    analysisSection = `
      <section class="pr-page-break pr-analysis-sheet" data-testid="print-analysis-page">
        <header class="pr-header">
          <h1>参考解析与去壳骨架（卷尾附页）</h1>
          <div class="pr-header-meta">
            <span>共 ${list.length} 题</span>
            <span>日期：${escapeHTML(today)}</span>
          </div>
        </header>
        ${ansBlocks}
      </section>
    `;
  }

  return `
    <div class="a4-sheet">
      <div class="pr-doc">
        <header class="pr-header">
          <h1>${escapeHTML(displayTitle)}</h1>
          <div class="pr-header-meta">
            ${!naked && sourceLead ? `<span>聚焦模型：${escapeHTML(sourceLead)}</span>` : ''}
            <span>共 ${list.length} 题</span>
            <span>日期：${escapeHTML(today)}</span>
            <span>用时：______ min</span>
          </div>
        </header>
        ${questionBlocks || '<p style="color:#8D948F;">未勾选题目。</p>'}
        ${analysisSection}
      </div>
    </div>
  `;
}
