/**
 * 文言文红灯区排雷与自适应闪卡速刷引擎
 * - 过滤白区：忽略人名、地名、专有名词及不影响主干理解的形容词/副词同义替换
 * - 锁定三类红灯区：核心实词 / 语法与逻辑反转 / 词类活用（严格禁表格）
 * - 复习节奏：当天快刷（Day 0）→ 第 1 天 → 第 3 天（秒懂直跳第 15 天；卡壳则走第 7 天和第 15 天）
 */
import { db } from './db.js';
import { bus } from './bus.js';
import { enrollToFourRoundReview, applyReviewStatus } from './review-enroll.js';
import { DAY, startOfDay, fmtDate } from './review.js';
import { buildSnapshot, SNAPSHOT_KEY } from './review-snapshot.js';
import { compressImage } from './image-utils.js';

export const CLASSICAL_OFFSETS = [1, 3, 7, 15];
export const CLASSICAL_TOTAL_ROUNDS = 4;

export const RED_CATEGORIES = [
  {
    key: 'shici',
    label: '核心实词',
    short: '核心实词',
    dot: '红灯 ①',
    tone: 'red',
    desc: '容易产生“意料之外”误解的高频动词或实词',
  },
  {
    key: 'syntax',
    label: '语法与逻辑反转',
    short: '语法反转',
    dot: '红灯 ②',
    tone: 'amber',
    desc: '导致主谓错位、句子方向反转的倒装、被动、省略等特殊句式',
  },
  {
    key: 'huoyong',
    label: '词类活用',
    short: '词类活用',
    dot: '红灯 ③',
    tone: 'plum',
    desc: '所有“身份造假”的活用现象（名作动、使动、意动、名作状等）',
  },
];

export const RED_CAT_MAP = Object.fromEntries(RED_CATEGORIES.map((c) => [c.key, c]));

export function normalizeCategory(raw) {
  const s = String(raw || '').trim().toLowerCase();
  if (s === 'shici' || s.includes('实词') || s.includes('动词')) return 'shici';
  if (s === 'syntax' || s.includes('语法') || s.includes('句式') || s.includes('反转') || s.includes('倒装') || s.includes('省略') || s.includes('被动')) return 'syntax';
  if (s === 'huoyong' || s.includes('活用') || s.includes('造假') || s.includes('使动') || s.includes('意动')) return 'huoyong';
  return 'shici';
}

export function buildClassicalPrompt(rawText = '') {
  const extra = String(rawText || '').trim();
  return `请帮我排查以下上传的文言文原文和题目。请严格遵循以下规则，直接给出精炼的排雷候选清单，不要使用表格：

1. 过滤白区 + 过滤普通常见词：
   - 自动忽略人名、地名、专有名词、以及不影响主干理解的形容词/副词同义替换。
   - **只挑有难度、考场容易做错的难点**；普通的、常见的、一眼能看懂的基础词汇或常规句式**不要挑出来**，宁缺毋滥。
2. 锁定红灯区（只提取三类有难度的核心内容）：
   - 核心实词（category="shici"）：容易产生“意料之外”误解的高频动词或冷门实词义。
   - 语法与逻辑反转（category="syntax"）：导致主谓错位、句子方向反转的特殊句式（如倒装、被动、关键省略）。
   - 词类活用（category="huoyong"）：所有“身份造假”的活用现象（名作动、使动、意动、名作状等）。
3. 题目陷阱定位（questionTraps）：如果图片或文本中包含文言文题目，只用 1–2 句话简短点出题目踩了哪个红灯陷阱，不长篇展开；若未提供题目则返回空数组 []。
4. 严禁输出 Markdown 表格（不要出现 | --- |）。
5. 闪卡正面提问（prompt）严禁剧透：只能问字词意思或词句翻译（如「请说出『谢』在此句中的意思」或「请翻译『忌不自信』」），**绝对不要**在 prompt 里提示“不是……”“什么活用”“什么特殊句式”！

请只返回一个合法的 JSON 对象（不要用 Markdown 代码块以外的多余说明），结构如下：
{
  "title": "篇目标题（如：《史记·廉颇蔺相如列传》节选）",
  "source": "朝代/出处或试卷来源（可选）",
  "summary": "1-2句主干脉络概括（剥离白区人名官职干扰）",
  "whiteZoneNote": "一句话说明已过滤哪些白区与普通常见词干扰",
  "points": [
    {
      "category": "shici | syntax | huoyong",
      "term": "锁定的红灯字词或关键句段（必须能在原句 sentence 中找到）",
      "sentence": "包含该考点的简短文言原句",
      "prompt": "无剧透自测提问（只问意思或词句翻译，绝对不能泄露活用/句式/误解提示）",
      "meaning": "正确的意思 / 还原后的正常语序 / 准确译法（简明扼要，不要长篇大论）",
      "misconception": "易错点（一句话点出最容易产生的误解）"
    }
  ],
  "questionTraps": [
    {
      "label": "题号或选项标识（如：第11题 C项）",
      "trap": "简短点破踩了哪个红灯陷阱",
      "linkedTerm": "对应的红灯字词（可选）"
    }
  ]
}${extra ? `\n\n【补充文本/原文与题目】\n${extra}` : ''}`;
}

function stripJsonFences(raw) {
  let s = String(raw || '').trim();
  const m = s.match(/```(?:json|JSON)?\s*([\s\S]*?)```/);
  if (m && m[1]) s = m[1].trim();
  const start = s.indexOf('{');
  const end = s.lastIndexOf('}');
  if (start !== -1 && end > start) s = s.slice(start, end + 1);
  return s;
}

export function parseClassicalJSON(raw) {
  try {
    const cleaned = stripJsonFences(raw);
    const obj = JSON.parse(cleaned);
    if (!obj || typeof obj !== 'object') return { ok: false, error: '返回内容不是合法对象' };
    const rawPts = Array.isArray(obj.points) ? obj.points : [];
    const points = rawPts
      .map((p) => ({
        category: normalizeCategory(p.category || p.type),
        term: String(p.term || p.word || p.focus || '').trim(),
        sentence: String(p.sentence || p.quote || p.context || '').trim(),
        prompt: String(p.prompt || p.question || '').trim(),
        misconception: String(p.misconception || p.trap || p.surface || '').trim(),
        meaning: String(p.meaning || p.answer || p.explain || '').trim(),
        hook: String(p.hook || p.tip || '').trim(),
      }))
      .filter((p) => p.term && p.meaning);

    if (!points.length) {
      return { ok: false, error: '未提取到有效的红灯区考点（points 为空）' };
    }

    const questionTraps = (Array.isArray(obj.questionTraps) ? obj.questionTraps : [])
      .map((q) => ({
        label: String(q.label || q.q || '题目排雷').trim(),
        trap: String(q.trap || q.note || q.text || '').trim(),
        linkedTerm: String(q.linkedTerm || '').trim(),
      }))
      .filter((q) => q.trap);

    return {
      ok: true,
      data: {
        title: String(obj.title || '未命名文言文精读').trim(),
        source: String(obj.source || '').trim(),
        summary: String(obj.summary || '').trim(),
        whiteZoneNote: String(obj.whiteZoneNote || '已自动过滤人名、地名、专有名词及非主干修饰词').trim(),
        points,
        questionTraps,
      },
    };
  } catch (err) {
    return { ok: false, error: `JSON 解析失败：${err.message}` };
  }
}

export function pointScheduleOf(pt) {
  const start = startOfDay(pt.startAt || pt.nextDue || Date.now());
  return CLASSICAL_OFFSETS.map((o) => start + o * DAY);
}

export function isPointFinished(pt) {
  if (!pt) return false;
  if (pt.reviewStatus === 'graduated' || pt.mastered === true) return true;
  return Boolean(pt.day0Done) && (pt.round || 0) >= (pt.totalRounds || CLASSICAL_TOTAL_ROUNDS);
}

export function isPointDue(pt, now = Date.now()) {
  if (!pt || isPointFinished(pt)) return false;
  if (!pt.day0Done) return true;
  if (pt.inReview === false || pt.reviewStatus === 'not_enrolled') return false;
  if (!pt.nextDue) return false;
  return pt.nextDue <= startOfDay(now) + DAY - 1;
}

export function pointStageInfo(pt) {
  if (!pt) return { label: '', code: 'day0' };
  if (isPointFinished(pt)) return { label: '已彻底掌握', code: 'done' };
  if (!pt.day0Done) return { label: '当天快刷', code: 'day0' };
  const r = Math.min(pt.round || 0, CLASSICAL_TOTAL_ROUNDS - 1);
  const day = CLASSICAL_OFFSETS[r];
  if (r === 1 && !pt.r2Failed) {
    return { label: `第 ${day} 天 · 秒懂直跳第 15 天`, short: `第${day}天`, code: 'day3_jump' };
  }
  if (r === 1 && pt.r2Failed) {
    return { label: `第 ${day} 天（曾错 · 走 7→15 天）`, short: `第${day}天`, code: 'day3_seq' };
  }
  return { label: `第 ${day} 天复刷`, short: `第${day}天`, code: `day${day}` };
}

/**
 * 闪卡正面纯盲考提问（不泄露词类活用、特殊句式或易错提示，只考意思或词句翻译）
 */
export function makeDefaultPrompt(pt) {
  const term = String(pt?.term || '').trim();
  if (pt?.category === 'syntax' || term.length >= 3) {
    return `请口头翻译「${term}」（或结合原句说出准确意思）`;
  }
  return `请说出「${term}」在此句中的意思（或翻译）`;
}

export async function syncPassageDay0Flag(passageId, now = Date.now()) {
  const passage = await db.get('passages', passageId);
  if (!passage) return;
  const pts = (await db.getAll('classicalPoints')).filter((p) => p.passageId === passageId);
  const allDay0Done = pts.length > 0 && pts.every((p) => p.day0Done);
  if (Boolean(passage.todayDrilled) !== allDay0Done) {
    await db.put('passages', {
      ...passage,
      todayDrilled: allDay0Done,
      todayDrilledAt: allDay0Done ? now : null,
    });
  }
}

/**
 * 闪卡「秒懂 ✓」：
 * - 当天快刷（day0Done=false）→ 打卡当天完成，排到第 1 天
 * - 第 1 天（round=0）→ 进第 3 天（round=1）
 * - 第 3 天（round=1）：未曾错则直接跳过第 7 天直达第 15 天（round=3）；曾错则进第 7 天（round=2）
 * - 第 7 天（round=2）→ 进第 15 天（round=3）
 * - 第 15 天（round=3）→ 彻底掌握（round=4）
 */
export async function passPoint(pointId, now = Date.now()) {
  const pt = await db.get('classicalPoints', pointId);
  if (!pt) return null;
  const total = pt.totalRounds || CLASSICAL_TOTAL_ROUNDS;

  if (!pt.day0Done) {
    const sched = pointScheduleOf(pt);
    const next = applyReviewStatus(
      {
        ...pt,
        day0Done: true,
        round: 0,
        totalRounds: total,
        nextDue: Math.max(sched[0], startOfDay(now) + DAY),
        [SNAPSHOT_KEY]: buildSnapshot(pt, 'day0-pass', now),
        history: [...(pt.history || []), { stage: 'day0', at: now, result: 'pass' }],
      },
      now
    );
    await db.put('classicalPoints', next);
    await syncPassageDay0Flag(pt.passageId, now);
    bus.emit('review:changed', { store: 'classicalPoints', id: pointId, kind: 'day0-pass', at: now });
    return { ...next, completedDay0: true, jumpedToFinal: false };
  }

  const prevRound = pt.round || 0;
  const jumpedToFinal = prevRound === 1 && !pt.r2Failed && total >= 4;
  const round = jumpedToFinal ? total - 1 : Math.min(prevRound + 1, total);
  const next = applyReviewStatus(
    {
      ...pt,
      totalRounds: total,
      round,
      skippedRounds: jumpedToFinal ? [2] : (pt.skippedRounds || []),
      [SNAPSHOT_KEY]: buildSnapshot(pt, 'round-pass', now),
      history: [
        ...(pt.history || []),
        jumpedToFinal
          ? { round, jumpedFrom: 2, at: now, result: 'pass_jump15' }
          : { round, at: now, result: 'pass' },
      ],
    },
    now
  );

  if (round >= total) {
    next.nextDue = null;
  } else {
    const sched = pointScheduleOf(next);
    next.nextDue = Math.max(sched[round], startOfDay(now) + DAY);
  }
  // nextDue 定稿后再刷新一次复习状态
  const finalRec = applyReviewStatus(next, now);
  await db.put('classicalPoints', finalRec);
  bus.emit('review:changed', { store: 'classicalPoints', id: pointId, kind: 'round-pass', at: now });
  return { ...finalRec, completedDay0: false, jumpedToFinal };
}

/**
 * 闪卡「卡壳 · 本轮再刷」：
 * - 若处于第 3 天（day0Done=true 且 round=1），标记 r2Failed=true，后续即使本轮刷过也必须走第 7 天和第 15 天！
 * - 当次速刷队列会将其插回队尾，直到本次刷通为止。
 */
export async function failPoint(pointId, now = Date.now()) {
  const pt = await db.get('classicalPoints', pointId);
  if (!pt) return null;
  const prevRound = pt.round || 0;
  const isDay3 = Boolean(pt.day0Done) && prevRound === 1;
  const next = applyReviewStatus(
    {
      ...pt,
      r2Failed: isDay3 ? true : Boolean(pt.r2Failed),
      [SNAPSHOT_KEY]: buildSnapshot(pt, 'point-fail', now),
      history: [...(pt.history || []), { stage: pt.day0Done ? `r${prevRound + 1}` : 'day0', at: now, result: 'fail' }],
    },
    now
  );
  await db.put('classicalPoints', next);
  bus.emit('review:changed', { store: 'classicalPoints', id: pointId, kind: 'point-fail', at: now });
  return { ...next, markedDay3Fail: isDay3 };
}

export async function saveClassicalPassage(parsed, { imageBlobs = [], rawText = '', isDemo = false, demoId = null, demoVersion = 1, pointOverrides = null } = {}) {
  const now = Date.now();
  const id = demoId || `cl-${now.toString(36)}-${Math.random().toString(36).slice(2, 6)}`;

  const imageIds = [];
  for (let i = 0; i < imageBlobs.length; i++) {
    const rawBlob = imageBlobs[i];
    if (!rawBlob) continue;
    const compressed = await compressImage(rawBlob).catch(() => ({ blob: rawBlob }));
    const imgId = `img-${id}-${i}`;
    await db.put('images', {
      id: imgId,
      problemId: id,
      blob: compressed.blob || rawBlob,
      createdAt: now,
    });
    imageIds.push(imgId);
  }

  const pointIds = [];
  for (let i = 0; i < parsed.points.length; i++) {
    const p = parsed.points[i];
    const ptId = `${id}-pt-${i + 1}`;
    const ov = typeof pointOverrides === 'function' ? pointOverrides(i, now) : {};
    const record = enrollToFourRoundReview(
      {
        id: ptId,
        passageId: id,
        passageTitle: parsed.title,
        category: normalizeCategory(p.category),
        term: p.term,
        sentence: p.sentence,
        prompt: makeDefaultPrompt(p),
        misconception: p.misconception,
        meaning: p.meaning,
        hook: p.hook,
        day0Done: false,
        round: 0,
        totalRounds: CLASSICAL_TOTAL_ROUNDS,
        startAt: now,
        nextDue: startOfDay(now),
        r2Failed: false,
        skippedRounds: [],
        history: [],
        ...ov,
      },
      now
    );
    await db.put('classicalPoints', record);
    pointIds.push(ptId);
  }

  const ptsSaved = await Promise.all(pointIds.map((pid) => db.get('classicalPoints', pid)));
  const todayDrilled = ptsSaved.length > 0 && ptsSaved.every((x) => x?.day0Done);

  const passage = {
    id,
    title: parsed.title,
    source: parsed.source || '',
    summary: parsed.summary || '',
    whiteZoneNote: parsed.whiteZoneNote || '',
    questionTraps: parsed.questionTraps || [],
    rawText: String(rawText || '').trim(),
    imageIds,
    pointIds,
    todayDrilled,
    todayDrilledAt: todayDrilled ? now : null,
    isDemo: Boolean(isDemo),
    demoVersion,
    createdAt: now,
  };
  await db.put('passages', passage);
  return passage;
}

export async function addPointToPassage(passageId, pointInput) {
  const passage = await db.get('passages', passageId);
  if (!passage) return null;
  const now = Date.now();
  const ptId = `${passageId}-pt-${now.toString(36)}-${Math.random().toString(36).slice(2, 5)}`;
  const cat = normalizeCategory(pointInput.category);
  const term = String(pointInput.term || '').trim();
  const sentence = String(pointInput.sentence || term).trim();
  const meaning = String(pointInput.meaning || '').trim();
  if (!term || !meaning) return null;

  const record = enrollToFourRoundReview(
    {
      id: ptId,
      passageId,
      passageTitle: passage.title,
      category: cat,
      term,
      sentence,
      prompt: makeDefaultPrompt({ category: cat, term }),
      misconception: String(pointInput.misconception || '').trim(),
      meaning,
      hook: String(pointInput.hook || '').trim(),
      day0Done: false,
      round: 0,
      totalRounds: CLASSICAL_TOTAL_ROUNDS,
      startAt: now,
      nextDue: startOfDay(now),
      r2Failed: false,
      skippedRounds: [],
      history: [],
    },
    now
  );
  await db.put('classicalPoints', record);
  await db.put('passages', {
    ...passage,
    pointIds: [...(passage.pointIds || []), ptId],
    todayDrilled: false,
  });
  return record;
}

/**
 * 【显式删除】仅在用户点击删除并通过二次确认后调用。
 * 写入墓碑（篇目 + 考点）后再本地移除，保证另一端同步时不会把它们合并回来。
 */
export async function deleteClassicalPassage(passageId, { confirmed = false } = {}) {
  if (!confirmed) {
    throw new Error('删除文言文篇目必须经过用户二次确认（confirmed: true）');
  }
  const passage = await db.get('passages', passageId);
  const pts = (await db.getAll('classicalPoints')).filter((p) => p.passageId === passageId);
  await db.addTombstone('passages', passageId);
  for (const pt of pts) {
    await db.addTombstone('classicalPoints', pt.id);
    await db.hardDelete('classicalPoints', pt.id);
  }
  const imgs = (await db.getAll('images')).filter((im) => im.problemId === passageId);
  for (const im of imgs) await db.hardDelete('images', im.id);
  if (passage) await db.hardDelete('passages', passageId);
  bus.emit('db:classical-changed');
}

export async function countClassicalDue(now = Date.now()) {
  const pts = await db.getAll('classicalPoints').catch(() => []);
  let day0Due = 0;
  let spacedDue = 0;
  let mastered = 0;
  for (const pt of pts) {
    if (isPointFinished(pt)) {
      mastered++;
    } else if (!pt.day0Done) {
      day0Due++;
    } else if (isPointDue(pt, now)) {
      spacedDue++;
    }
  }
  return { totalDue: day0Due + spacedDue, day0Due, spacedDue, mastered, total: pts.length };
}

export function fmtPointDue(pt) {
  if (isPointFinished(pt)) return '全部掌握';
  if (!pt.day0Done) return '今天快刷';
  return pt.nextDue ? fmtDate(pt.nextDue) : '—';
}

/**
 * 灌入 2 篇文言文红灯区示范篇目：
 * 1) 邹忌讽齐王纳谏（新录状态 · 当天待快刷）
 * 2) 廉颇蔺相如列传（第 3 天到期状态 · 立即可体验「第3天秒懂直跳第15天 / 卡壳走7→15天」与跨篇混刷）
 */
export async function seedClassicalDemo() {
  const existing1 = await db.get('passages', 'demo-cl-zouji');
  if (!existing1) {
    await saveClassicalPassage(
      {
        title: '《战国策·邹忌讽齐王纳谏》节选',
        source: '公开示范 · 高考文言高频篇',
        summary: '主人公以照镜比美受蒙蔽类比君主受左右私心蒙蔽，进谏广开言路后终使邻国朝服。',
        whiteZoneNote: '已过滤人名（邹忌、徐公）、地名（城北、燕赵韩魏）及“修八尺有余”等白区修饰细节。',
        points: [
          {
            category: 'shici',
            term: '私',
            sentence: '吾妻之美我者，私我也。',
            prompt: '「私」在这里不是“自私”，语境真义是什么？',
            misconception: '易按现代义误解为“自私、私人”。',
            meaning: '动词，偏爱（因情感亲近而偏袒）。',
            hook: '妻私我、妾畏我、客有求——三层递进，私 = 偏爱。',
          },
          {
            category: 'syntax',
            term: '忌不自信',
            sentence: '忌不自信，而复问其妾曰。',
            prompt: '「忌不自信」存在什么语序反转？请还原正常语序。',
            misconception: '顺读容易误看成现代词“不自信（自卑）”。',
            meaning: '否定句代词宾语前置：应还原为「忌不信自（不相信自己）」。',
            hook: '否定词（不/莫/未）+ 代词（自/之/己）+ 动词 → 立刻把宾语拉回动词后！',
          },
          {
            category: 'huoyong',
            term: '美',
            sentence: '吾妻之美我者，私我也。',
            prompt: '「美」在这里发生了什么“身份造假”？如何翻译？',
            misconception: '表面是形容词“美丽”，若直译会缺谓语动词。',
            meaning: '形容词意动用法：以……为美（认为我美）。',
            hook: '形容词后直接跟代词「我」作宾语 → 必是意动或使动，此处主观看法即“认为……美”。',
          },
          {
            category: 'huoyong',
            term: '面刺',
            sentence: '群臣吏民，能面刺寡人之过者，受上赏。',
            prompt: '「面」在此处是什么活用？不要漏译。',
            misconception: '容易只把「面」当普通名词“脸面”。',
            meaning: '名词作状语：当面（当面指责寡人的过错）。',
            hook: '名词直接贴在动词「刺」前表方式 → 名作状，译为“当面”。',
          },
        ],
        questionTraps: [
          {
            label: '翻译高频雷区',
            trap: '把「不自信」直接照抄为“不自信”，漏掉了否定句宾语前置的「不相信自己」。',
            linkedTerm: '忌不自信',
          },
          {
            label: '实词选择题陷阱',
            trap: '干扰项常把「面刺」的「刺」曲解为“刺杀”，把「私我」的「私」曲解为“私下联系”。',
            linkedTerm: '私',
          },
        ],
      },
      { isDemo: true, demoId: 'demo-cl-zouji', demoVersion: 1 }
    );
  }

  const existing2 = await db.get('passages', 'demo-cl-lianpo');
  if (!existing2) {
    await saveClassicalPassage(
      {
        title: '《史记·廉颇蔺相如列传》节选',
        source: '公开示范 · 第3天复刷示例',
        summary: '使者持璧入秦见对方无意偿城，借指瑕取回宝玉并怒斥失信，以柔克刚保全国家体面。',
        whiteZoneNote: '已过滤人名（秦王、缪贤）、地名（赵、咸阳、章台）及礼仪铺陈等白区内容。',
        points: [
          {
            category: 'shici',
            term: '谢',
            sentence: '秦王恐其破璧，乃辞谢固请。',
            prompt: '「辞谢」中的「谢」不是感谢，语境真义是什么？',
            misconception: '极易按现代义误译为“感谢”。',
            meaning: '道歉、赔礼（婉言道歉并坚决请求）。',
            hook: '文言里「谢」九成不是感谢：对上位/理亏时 = 道歉；拒绝 = 谢绝；告别 = 辞别。',
          },
          {
            category: 'syntax',
            term: '见欺于王',
            sentence: '臣诚恐见欺于王而负赵。',
            prompt: '「见欺于王」的主谓方向是什么？谁欺骗了谁？',
            misconception: '容易把「见」误看成“看见”，导致主被动颠倒。',
            meaning: '双重被动句（「见……于……」）：我实在害怕被大王欺骗而辜负赵国。',
            hook: '「见 + 动词 + 于 + 施动者」= 铁打的被动标志，动作反向打回主语！',
          },
          {
            category: 'huoyong',
            term: '衣褐',
            sentence: '乃使其从者衣褐，怀其璧，从径道亡。',
            prompt: '「衣褐」和「怀其璧」里的「衣」「怀」发生了什么活用？',
            misconception: '表面都是名词（衣服、怀抱），直接按名词翻译句子不通。',
            meaning: '名词作动词：「衣」译为“穿着（粗布衣）”，「怀」译为“怀揣着（宝玉）”。',
            hook: '两个名词并列连用（衣+褐 / 怀+璧），前一个名词必然变身动词！',
          },
        ],
        questionTraps: [
          {
            label: '断句与句意雷区',
            trap: '若忽略「见欺于王」的被动反转，容易把主语错判成“秦王害怕受骗”。',
            linkedTerm: '见欺于王',
          },
        ],
      },
      {
        isDemo: true,
        demoId: 'demo-cl-lianpo',
        demoVersion: 1,
        pointOverrides: (_idx, now) => ({
          day0Done: true,
          round: 1, // 处于第 3 天到期状态，可立刻体验「秒懂直跳第15天」或「卡壳走7→15天」
          startAt: startOfDay(now) - 3 * DAY,
          nextDue: startOfDay(now),
          history: [
            { stage: 'day0', at: now - 3 * DAY, result: 'pass' },
            { round: 1, at: now - 2 * DAY, result: 'pass' },
          ],
        }),
      }
    );
  }
}
