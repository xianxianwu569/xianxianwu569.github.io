/**
 * Gemini REST API 全链路引擎（APP_SPEC §2.3 / §4.2.4 / §7 / §8）
 * 覆盖：
 * 1. detectQuestionsViaApi — 多图/单图轻量 OCR 与题型判定（大题 / 小题）
 * 2. generateProblemViaApi — 完整剥茧拆题（含参考答案暗校验 + 个人知识库 RAG 注入）
 * 3. reviseProblemViaApi — 定向意见原地局部修订（支持文字 + 参考草稿图）
 * 4. redrawVisualViaApi — 图形右上角「重绘此图」局部重写
 * 5. askSocraticViaApi — 「卡壳追问」苏格拉底多轮启发式对话
 * 所有请求严格使用用户在设置抽屉中填写的 API Key、自定义模型 ID 与 Base URL。
 */
import { settings } from './settings.js';
import { stripLeadingQuestionIndex } from './dom.js';
import { blobToDataURL } from './image-utils.js';
import { buildSolvePrompt, buildRevisePrompt, buildRedrawPrompt } from './prompts.js';
import { safeParsePhysicsJSON } from './safe-json.js';
import { inferSubject, getSubjectLabel } from './schema.js';
import { buildClassicalPrompt, parseClassicalJSON } from './classical.js';
import { buildLiberalFingerprintPrompt, parseLiberalFingerprintsJSON } from './workbook.js';

export async function buildInlineImagePart(blob) {
  if (!blob) throw new Error('图片数据为空');
  const dataUrl = await blobToDataURL(blob);
  const str = String(dataUrl || '');
  const m = str.match(/^data:([^;]+);base64,(.+)$/i);
  const mimeType = (m && m[1] && m[1].startsWith('image/'))
    ? m[1]
    : (blob.type && String(blob.type).startsWith('image/') ? blob.type : 'image/jpeg');
  const base64 = m ? m[2] : (str.split(',')[1] || '');
  if (!base64) throw new Error('图片 Base64 编码失败，请重新拍照或换一张图片');
  return { inlineData: { mimeType, data: base64 } };
}

async function blobToInlinePart(blob) {
  return buildInlineImagePart(blob);
}

function extractText(resp) {
  const parts = resp?.candidates?.[0]?.content?.parts || [];
  return parts.map((p) => p.text || '').join('');
}

function extractBalancedJson(raw) {
  let s = String(raw || '').trim();
  const m = s.match(/```(?:json|JSON)?\s*([\s\S]*?)```/);
  if (m && m[1]) s = m[1].trim();
  const objIdx = s.indexOf('{');
  const arrIdx = s.indexOf('[');
  const start = objIdx === -1 ? arrIdx : arrIdx === -1 ? objIdx : Math.min(objIdx, arrIdx);
  if (start === -1) return s;
  return s.slice(start);
}

export async function callGemini({ contents, systemInstruction = null, responseMimeType = null, temperature = 0.3, signal, timeoutMs = 60000 } = {}) {
  const cfg = settings.get();
  if (!cfg.apiKey) return { ok: false, error: '尚未配置 Gemini API Key，请点击右上角「设置」填写' };

  const body = {
    contents,
    generationConfig: { temperature },
  };
  if (responseMimeType) body.generationConfig.responseMimeType = responseMimeType;
  if (systemInstruction) {
    body.systemInstruction = { parts: [{ text: systemInstruction }] };
  }

  const url = `${settings.getBaseUrl()}/v1beta/models/${encodeURIComponent(cfg.model)}:generateContent`;
  const controller = typeof AbortController !== 'undefined' ? new AbortController() : null;
  let timedOut = false;
  let timerId = null;
  const onExternalAbort = () => controller?.abort();
  if (signal && controller) {
    if (signal.aborted) controller.abort();
    else signal.addEventListener('abort', onExternalAbort, { once: true });
  }
  if (controller && Number(timeoutMs) > 0) {
    timerId = setTimeout(() => {
      timedOut = true;
      controller.abort();
    }, Number(timeoutMs));
  }

  let res;
  try {
    res = await fetch(url, {
      method: 'POST',
      signal: controller ? controller.signal : signal,
      headers: { 'Content-Type': 'application/json', 'x-goog-api-key': cfg.apiKey },
      body: JSON.stringify(body),
    });
  } catch (err) {
    if (timedOut) {
      return { ok: false, error: `请求超时（超过 ${Math.round(Number(timeoutMs) / 1000)} 秒），请检查网络或切换「免 API 助手」` };
    }
    if (err?.name === 'AbortError') return { ok: false, error: '已取消请求' };
    return { ok: false, error: `网络请求失败：${err?.message || '请检查网络或代理 Base URL'}` };
  } finally {
    if (timerId) clearTimeout(timerId);
    if (signal && controller) signal.removeEventListener('abort', onExternalAbort);
  }

  const rawBodyText = await res.text().catch(() => '');
  let data = {};
  try {
    data = rawBodyText ? JSON.parse(rawBodyText) : {};
  } catch {
    data = {};
  }
  if (!res.ok) {
    const detail = data?.error?.message || (rawBodyText ? rawBodyText.replace(/<[^>]+>/g, ' ').trim().slice(0, 120) : '') || `HTTP ${res.status}`;
    return { ok: false, error: `API 错误（HTTP ${res.status}）：${detail}` };
  }
  const raw = extractText(data);
  if (!raw.trim()) {
    const reason = data?.promptFeedback?.blockReason || data?.candidates?.[0]?.finishReason || '空响应';
    return { ok: false, error: `模型未返回内容（${reason}）`, raw: JSON.stringify(data).slice(0, 1200) };
  }
  return { ok: true, raw };
}

/**
 * 1. 全学科轻量 OCR 识图、自动分学科与多题切分判定（APP_SPEC §4.2.4）
 */
export async function detectQuestionsViaApi({ images = [], text = '', signal } = {}) {
  const parts = [];
  const prompt = `你是高中全学科试卷切题与自动分科助手。请快速扫描用户上传的 ${images.length} 张图片${text.trim() ? '和补充文字' : ''}，列出其中包含的全部独立题目，自动判定每道题所属学科 subject（physics 物理 / math 数学 / english 英语 / chinese 语文）、细分领域 domain、以及题型（calculation 解答大题 / choice 选择题 / fill 填空题）。

严格输出以下 JSON（只输出 JSON）：
{
  "questions": [
    {
      "index": 1,
      "subject": "physics | math | english | chinese",
      "title": "简短标题（10–22字，概括模型与情景）",
      "type": "calculation | choice | fill",
      "domain": "mechanics | em_field | em_induction | math_conic | math_func | math_solid | math_trig_vec | en_reading | en_cloze | cn_modern | cn_classical",
      "modules": ["专题标签"],
      "ocrText": "该题完整题干与小问/选项文字（行内公式用 $...$）",
      "imageIndices": [0]
    }
  ]
}
注意：imageIndices 是从 0 开始的图片序号数组；如果只有 1 道题，questions 数组长度就为 1。`;

  parts.push({ text: prompt });
  if (text.trim()) parts.push({ text: `【补充纯文字题干】\n${text.trim()}` });
  for (let i = 0; i < images.length; i++) {
    parts.push({ text: `【第 ${i} 张图】` });
    parts.push(await blobToInlinePart(images[i]));
  }

  const res = await callGemini({
    contents: [{ role: 'user', parts }],
    responseMimeType: 'application/json',
    temperature: 0.1,
    signal,
  });
  if (!res.ok) return res;

  try {
    const parsed = JSON.parse(extractBalancedJson(res.raw));
    const list = Array.isArray(parsed?.questions) ? parsed.questions : [];
    if (list.length === 0) {
      return {
        ok: true,
        questions: [{
          index: 1,
          subject: 'physics',
          title: '未识别标题（按单题直接拆解）',
          type: 'calculation',
          domain: 'mechanics',
          modules: ['力学'],
          ocrText: text.trim(),
          imageIndices: images.map((_, i) => i),
        }],
      };
    }
    return {
      ok: true,
      questions: list.map((q) => ({ ...q, subject: inferSubject(q) })),
    };
  } catch (err) {
    return { ok: false, error: `识图清单解析失败：${err.message}`, raw: res.raw };
  }
}

/**
 * 2. 单题完整剥茧拆解（支持参考答案图后台暗校验 + 个人知识库 RAG 注入）
 */
export async function generateProblemViaApi({
  images = [],
  refImage = null,
  text = '',
  subject = 'auto',
  questionHint = null,
  kbSnippets = [],
  kbIndex = [],
  signal,
} = {}) {
  const parts = [];
  const resolvedSubject = questionHint?.subject || subject || 'auto';
  let prompt = buildSolvePrompt({ subject: resolvedSubject, kbSnippets, kbIndex });
  if (questionHint) {
    prompt += `\n\n【本次聚焦拆解的指定题目】\n只拆解这一道题：学科「${getSubjectLabel(inferSubject(questionHint))}」（subject=${inferSubject(questionHint)}），标题「${questionHint.title}」，建议题型：${questionHint.type}，参考提取文字：\n${questionHint.ocrText || '（见附图）'}`;
  }
  if (refImage) {
    prompt += '\n\n【参考答案/解析图（暗校验模式）】\n我附带了一张参考答案图。请仅在顶层隐藏字段 internalVerification 中核对你的方程、临界条件与最终答案是否与参考答案一致（记录在 referenceConsistency）；面向学生的审题、建模、推演仍需独立循序渐进引导，严禁直接照搬剧透。';
  }
  if (text && text.trim()) {
    prompt += `\n\n【补充题干文字】\n${text.trim()}`;
  }

  parts.push({ text: prompt });
  for (const img of images) parts.push(await blobToInlinePart(img));
  if (refImage) {
    parts.push({ text: '以下为参考答案/解析图（仅后台暗校验用）：' });
    parts.push(await blobToInlinePart(refImage));
  }

  const res = await callGemini({
    contents: [{ role: 'user', parts }],
    responseMimeType: 'application/json',
    temperature: 0.25,
    signal,
  });
  if (!res.ok) return res;

  const parsed = safeParsePhysicsJSON(res.raw);
  if (!parsed.ok) return { ok: false, error: parsed.error, raw: res.raw };

  // 自动补挂已命中的知识库引用，避免模型遗漏
  if (kbSnippets.length) {
    const refIds = Array.from(new Set(kbSnippets.map((s) => s.noteId).filter(Boolean)));
    const existing = Array.isArray(parsed.data.knowledgeRefs) ? parsed.data.knowledgeRefs : [];
    parsed.data.knowledgeRefs = Array.from(new Set([...existing, ...refIds]));
  }
  return { ok: true, data: parsed.data, raw: res.raw };
}

/**
 * 6. 五阶闯关「本阶后台题库暂缺」时，按本阶难度现场改编 1 题（任务 4.3）
 *
 * 只产出**题面 + 去壳骨架 + 坑点**，不产出完整剥茧 JSON —— 闯关场景要的是裸题，
 * 解析留给用户自己做，避免剧透。
 *
 * @param {{subject?: string, level?: number, leadModel?: string, pitfalls?: string[],
 *          tools?: string[], skeleton?: string, difficulty?: number, signal?: AbortSignal}} [opts]
 * @returns {Promise<{ok: boolean, item?: object, error?: string, prompt?: string}>}
 */
export function buildVariantPrompt({
  subject = 'physics',
  level = 1,
  leadModel = '',
  pitfalls = [],
  tools = [],
  skeleton = '',
  difficulty = 3,
} = {}) {
  const subjLabel = getSubjectLabel(subject);
  return `你是${subjLabel}命题专家。请**按指定难度现场改编 1 道新题**，用于学生做错同类题后的阶梯闯关。

【本阶要求】
- 阶梯：第 ${level} 阶（共 5 阶，一阶最基础，五阶为压轴）
- 目标难度：${difficulty} 级（1–5）
- 必须沿用的主角模型：${leadModel || '与原题相同'}
- 必须命中的坑点：${(pitfalls || []).join('；') || '与原题同类'}
- 必须用到的方法：${(tools || []).join('；') || '与原题同类'}
${skeleton ? `- 原题去壳骨架（供你参照结构，**严禁照抄**）：${skeleton}` : ''}

【硬性要求】
1. 只出 1 道题，题面自洽、条件充分、可独立求解。
2. 严禁出现人名与生活场景外壳（如「小明」「某快递员」），直接用物理 / 数学对象描述。
3. 不要给出答案、解析或提示 —— 学生要自己独立完成。
4. skeleton 字段写 20–60 字去壳骨架。
5. difficulty 必须是 1–5 的整数，且与本阶目标难度一致。
6. skeleton、pitfalls、triggerSignals 必须用高中一线教学的平实大白话，写清具体物理过程或代数变形动作；严禁生造「尾和上界估值」「下界放缩」等晦涩学术缩写词。

请只返回合法 JSON：
{
  "title": "8-15字标题",
  "stem": "完整题面（可含 LaTeX，命令用双反斜杠转义）",
  "difficulty": ${difficulty},
  "fingerprint": {
    "leadModel": "主角模型",
    "supportModels": [],
    "subPattern": "子模式",
    "tools": ["核心方法"],
    "pitfalls": ["具体坑点"],
    "triggerSignals": ["触发信号"],
    "crossCuts": [],
    "knowledgePoints": ["知识点"],
    "skeleton": "去壳骨架"
  }
}`;
}

/**
 * 调用 API 现场改编 1 题。
 * 免 API 模式下返回 `{ ok: false, needPaste: true, prompt }`，由界面提供「复制提示词」入口。
 */
export async function generateVariantViaApi(opts = {}) {
  const prompt = buildVariantPrompt(opts);
  const cfg = settings.get();
  if (!cfg.apiKey) {
    return { ok: false, needPaste: true, prompt, error: '尚未配置 Gemini API Key，可复制提示词到 Gemini 网页版手动生成' };
  }

  const res = await callGemini({
    contents: [{ role: 'user', parts: [{ text: prompt }] }],
    responseMimeType: 'application/json',
    temperature: 0.5,
    signal: opts.signal,
  });
  if (!res.ok) return { ...res, prompt };

  let parsed;
  try {
    parsed = JSON.parse(extractBalancedJson(res.raw));
  } catch (err) {
    return { ok: false, error: `改编题 JSON 解析失败：${err.message}`, raw: res.raw, prompt };
  }

  const fp = parsed.fingerprint || {};
  return {
    ok: true,
    prompt,
    item: {
      id: `ai-variant-${Date.now().toString(36)}`,
      subject: opts.subject || 'physics',
      title: String(parsed.title || 'AI 现场改编题').trim(),
      stem: String(parsed.stem || '').trim(),
      sourceType: 'AI 现场改编',
      isReserve: true,
      transient: true,
      isAiVariant: true,
      topic: fp.leadModel || opts.leadModel || '',
      modelRole: { main: fp.leadModel || opts.leadModel || '', supporting: fp.supportModels || [], freeConditions: fp.triggerSignals || [] },
      pitfalls: fp.pitfalls || [],
      toolSkeleton: fp.tools || [],
      anchors: fp.triggerSignals || [],
      idea: fp.skeleton || '',
      answer: '',
      analysis: '',
      fingerprint: {
        subject: opts.subject || 'physics',
        leadModel: fp.leadModel || opts.leadModel || '',
        supportModels: fp.supportModels || [],
        subPattern: fp.subPattern || '',
        tools: fp.tools || [],
        pitfalls: fp.pitfalls || [],
        triggerSignals: fp.triggerSignals || [],
        crossCuts: fp.crossCuts || [],
        knowledgePoints: fp.knowledgePoints || [],
        examOrigin: 'AI 现场改编',
        skeleton: fp.skeleton || '',
        difficulty: Math.max(1, Math.min(5, Number(parsed.difficulty || opts.difficulty || 3))),
      },
    },
  };
}

/**
 * 3. 定向意见局部修订（APP_SPEC §8.1）
 */
export async function reviseProblemViaApi({ problemData, instruction, imageBlob = null, signal } = {}) {
  const parts = [{ text: buildRevisePrompt({ problemData, instruction }) }];
  if (imageBlob) {
    parts.push({ text: '以下是用户附带的手写草稿 / 参考图，请结合其中的思路进行定向修订：' });
    parts.push(await blobToInlinePart(imageBlob));
  }

  const res = await callGemini({
    contents: [{ role: 'user', parts }],
    responseMimeType: 'application/json',
    temperature: 0.25,
    signal,
  });
  if (!res.ok) return res;

  const parsed = safeParsePhysicsJSON(res.raw);
  if (!parsed.ok) return { ok: false, error: parsed.error, raw: res.raw };
  // 保留原题 ID、原图索引与示范标记
  parsed.data.meta.id = problemData.meta.id;
  parsed.data.meta.isDemo = problemData.meta.isDemo;
  parsed.data.problem.originalImage = problemData.problem.originalImage || null;
  return { ok: true, data: parsed.data, raw: res.raw };
}

/**
 * 4. 图形右上角「重绘此图」局部重写（APP_SPEC §7.3）
 */
export async function redrawVisualViaApi({ problemTitle, contextLabel, currentVisual, instruction, signal } = {}) {
  const prompt = `${buildRedrawPrompt({ problemTitle, contextLabel, currentVisual, instruction })}

请只返回一个合法的 JSON 对象（不要用数组包裹），支持以下两种之一：
1) 静态矢量图：{"type":"svg","svg":"<svg viewBox='0 0 360 190'>...</svg>","caption":"1行读图要点","fallbackText":"降级文字描述"}
2) 参数化动图：{"type":"parametric","template":"8类内置模板名之一","params":{},"slider":{"label":"...","min":0,"max":10,"step":0.1,"initial":0,"unit":"","keyframes":[]},"captions":[{"range":[0,10],"text":"..."}],"caption":"1行读图要点","fallbackText":"..."}`;

  const res = await callGemini({
    contents: [{ role: 'user', parts: [{ text: prompt }] }],
    responseMimeType: 'application/json',
    temperature: 0.3,
    signal,
  });
  if (!res.ok) return res;

  try {
    const obj = JSON.parse(extractBalancedJson(res.raw));
    if (!obj || !['svg', 'parametric', 'sandbox_html'].includes(obj.type)) {
      return { ok: false, error: '返回的新图形缺少合法的 type 字段（svg / parametric）', raw: res.raw };
    }
    return { ok: true, visual: obj };
  } catch (err) {
    return { ok: false, error: `重绘图形 JSON 解析失败：${err.message}`, raw: res.raw };
  }
}

/**
 * 5. 「卡壳追问」苏格拉底启发式多轮对话（APP_SPEC §8.2）
 */
export async function askSocraticViaApi({ problemData, stepContext, history = [], question, signal } = {}) {
  const stem = (problemData?.problem?.sentences || []).map((s) => stripLeadingQuestionIndex(s.text)).join('');
  const subQ = (problemData?.problem?.subQuestions || []).map((q, i) => `(${i + 1}) ${stripLeadingQuestionIndex(q.text)}`).join('；');
  const opts = (problemData?.problem?.options || []).map((o) => `${o.key}. ${o.text}`).join('；');

  const subjLabel = getSubjectLabel(inferSubject(problemData));
  const systemInstruction = `你是高中${subjLabel}「思彦自学台」的苏格拉底式一对一教练。
【教学准则】
1. 每次回复控制在 80–160 字，克制精炼、温暖耐心；
2. 先精准肯定学生已经想对的部分或点破卡点，不要直接灌输完整解题过程；
3. 末尾提出 1 个聚焦、可回答的启发小问，引导学生自己迈出下一步；
4. 理科公式统一用行内 $...$（LaTeX）书写，重点词可用 **加粗**。

【当前题目上下文】
标题：${problemData?.meta?.title || ''}
题干：${stem}
${subQ ? `小问：${subQ}` : ''}
${opts ? `选项：${opts}` : ''}
当前聚焦步骤：${stepContext || '整体思路'}`;

  const contents = [];
  for (const m of history) {
    contents.push({
      role: m.role === 'user' ? 'user' : 'model',
      parts: [{ text: m.text }],
    });
  }
  contents.push({
    role: 'user',
    parts: [{ text: `[当前步骤：${stepContext}] ${question}` }],
  });

  const res = await callGemini({
    contents,
    systemInstruction,
    temperature: 0.45,
    signal,
  });
  if (!res.ok) return res;
  return { ok: true, reply: res.raw.trim() };
}

/**
 * 6. 文言文拍照/文本红灯区排雷分析（严禁表格，只提炼三类红灯区 + 折叠题目陷阱）
 */
export async function analyzeClassicalViaApi({ imageBlobs = [], rawText = '', signal } = {}) {
  const parts = [];
  for (const blob of imageBlobs) {
    if (!blob) continue;
    parts.push(await blobToInlinePart(blob));
  }
  parts.push({ text: buildClassicalPrompt(rawText) });

  const res = await callGemini({
    contents: [{ role: 'user', parts }],
    responseMimeType: 'application/json',
    temperature: 0.25,
    signal,
  });
  if (!res.ok) return res;

  const parsed = parseClassicalJSON(res.raw);
  if (!parsed.ok) return { ok: false, error: parsed.error, raw: res.raw };
  return { ok: true, data: parsed.data, raw: res.raw };
}

/**
 * 7. 电子教辅文科（语文/英语）<=300字轻量化指纹批量提取
 */
export async function extractLiberalFingerprintsViaApi({ bookName = '', subject = 'chinese', passages = [], questions = [], signal } = {}) {
  if (!questions.length) return { ok: false, error: '没有可提取指纹的题目' };
  const prompt = buildLiberalFingerprintPrompt({ bookName, subject, passages, questions });
  const res = await callGemini({
    contents: [{ role: 'user', parts: [{ text: prompt }] }],
    responseMimeType: 'application/json',
    temperature: 0.2,
    signal,
  });
  if (!res.ok) return res;
  const parsed = parseLiberalFingerprintsJSON(res.raw);
  if (!parsed.ok) return { ok: false, error: parsed.error, raw: res.raw };
  return { ok: true, items: parsed.items, raw: res.raw };
}
