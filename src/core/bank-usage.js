/**
 * 题库双状态复用池（bankUsagePool）与 执行失误动作日志（actionLogs）
 *
 * 【核心铁律】
 * 1. 资产复用与 14 天冷却：
 *    - 局部动作特训或 60 秒裸题盲测只写 `drilledActions` 与 `lastDrilledAt`，
 *      **绝不**将 `fullDone` 设为 `true`，保留该题作为后续整题/变式验收的资格。
 *    - 仅当整题独立完成或打印为整题专项卷时才写入 `fullDone = true`。
 *    - 整题验收三级优先：① 100% 纯新题 → ② 距上次局部练习 ≥ 14 天（已过冷却期）→ ③ 冷却期内禁推。
 * 2. 双端同步：
 *    - `bankUsagePool` 在 `merge.js` 中按**纯并集**合并（`fullDone` 逻辑或、`drilledActions` 去重并集、时间戳取较大值）。
 *    - `actionLogs` 按 ID 并集同步，绝不丢失任一端记录。
 * 3. 与旧版 `siyan_ladder_cleared_v1` 兼容：绝不破坏 `ladder.js` 原有逻辑。
 */
import { bus } from './bus.js';
import { uid } from './dom.js';
import { PATHOLOGY_CODES, normalizeSubjectKey } from './taxonomy-dictionary.js';

export const BANK_USAGE_STORAGE_KEY = 'siyan.bankUsagePool.v1';
export const ACTION_LOGS_STORAGE_KEY = 'siyan.actionLogs.v1';

export const DAY_MS = 86400000;
export const COOLDOWN_DAYS = 14;
export const COOLDOWN_MS = COOLDOWN_DAYS * DAY_MS;

/** 禁用模糊词（全站严禁“粗心/马虎”） */
export const BANNED_FAULT_WORDS = Object.freeze(['粗心', '马虎', '粗心大意', '马虎了', '不细心']);

export function containsBannedFaultWord(text) {
  const s = String(text || '').trim();
  if (!s) return false;
  return BANNED_FAULT_WORDS.some((w) => s.includes(w));
}

/** 规范化单条复用池记录 */
export function normalizeUsageEntry(raw) {
  if (!raw || typeof raw !== 'object') {
    return { fullDone: false, drilledActions: [], lastDrilledAt: 0, lastUsedAt: 0 };
  }
  const drilled = Array.isArray(raw.drilledActions)
    ? [...new Set(raw.drilledActions.map((s) => String(s || '').trim()).filter(Boolean))]
    : [];
  const lastDrilledAt = Number.isFinite(Number(raw.lastDrilledAt)) ? Math.max(0, Number(raw.lastDrilledAt)) : 0;
  const lastUsedAt = Number.isFinite(Number(raw.lastUsedAt)) ? Math.max(lastDrilledAt, Number(raw.lastUsedAt)) : lastDrilledAt;
  return {
    fullDone: Boolean(raw.fullDone),
    drilledActions: drilled,
    lastDrilledAt,
    lastUsedAt,
  };
}

/** 规范化整个 bankUsagePool 对象 */
export function normalizeBankUsagePool(raw) {
  const out = {};
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return out;
  for (const [id, entry] of Object.entries(raw)) {
    const key = String(id || '').trim();
    if (!key) continue;
    out[key] = normalizeUsageEntry(entry);
  }
  return out;
}

/**
 * 纯函数：记录一次局部动作练习或 60 秒盲测。
 * 【红线】绝不将 `fullDone` 设为 `true`（仅保留原值，新条目恒为 `false`）。
 */
export function recordPartialDrillInPool(pool, bankId, actionName, now = Date.now()) {
  const key = String(bankId || '').trim();
  if (!key) return normalizeBankUsagePool(pool);
  const next = normalizeBankUsagePool(pool);
  const prev = normalizeUsageEntry(next[key]);
  const act = String(actionName || '').trim();
  const drilledActions = act && !prev.drilledActions.includes(act)
    ? [...prev.drilledActions, act]
    : [...prev.drilledActions];
  const ts = Number.isFinite(Number(now)) ? Number(now) : Date.now();
  next[key] = {
    fullDone: Boolean(prev.fullDone), // 绝不因此变为 true
    drilledActions,
    lastDrilledAt: Math.max(prev.lastDrilledAt || 0, ts),
    lastUsedAt: Math.max(prev.lastUsedAt || 0, ts),
  };
  return next;
}

/**
 * 纯函数：将题目记为「整题已做 / 已印专项卷」（fullDone = true）。
 */
export function markFullDoneInPool(pool, bankId, now = Date.now()) {
  const key = String(bankId || '').trim();
  if (!key) return normalizeBankUsagePool(pool);
  const next = normalizeBankUsagePool(pool);
  const prev = normalizeUsageEntry(next[key]);
  const ts = Number.isFinite(Number(now)) ? Number(now) : Date.now();
  next[key] = {
    ...prev,
    fullDone: true,
    lastUsedAt: Math.max(prev.lastUsedAt || 0, ts),
  };
  return next;
}

/**
 * 判定题目参与「整题验收 / 变式抽题」的资格与优先级（三级优先 + 14 天冷却）：
 * - tier 1: 100% 纯新题（未 fullDone 且无 drilledActions / lastDrilledAt）
 * - tier 2: 曾练局部且距上次局部练习 ≥ 14 天（已过冷却期，可复出）
 * - tier 3: 曾练局部且距今 < 14 天（冷却期内，禁止推送）
 * - tier 0: fullDone === true（整题已做，过滤）
 */
export function getReuseEligibility(bankId, pool, now = Date.now()) {
  const key = String(bankId || '').trim();
  const entry = key && pool && typeof pool === 'object' ? pool[key] : null;
  if (!entry) {
    return { eligible: true, tier: 1, reason: 'fresh', drilledBefore: false, daysLeft: 0 };
  }
  const norm = normalizeUsageEntry(entry);
  if (norm.fullDone) {
    return { eligible: false, tier: 0, reason: 'full_done', drilledBefore: norm.drilledActions.length > 0, daysLeft: 0 };
  }
  if (!norm.drilledActions.length && !norm.lastDrilledAt) {
    return { eligible: true, tier: 1, reason: 'fresh', drilledBefore: false, daysLeft: 0 };
  }
  const elapsed = Math.max(0, Number(now) - (norm.lastDrilledAt || 0));
  if (elapsed >= COOLDOWN_MS) {
    return { eligible: true, tier: 2, reason: 'cooldown_passed', drilledBefore: true, daysLeft: 0 };
  }
  const daysLeft = Math.max(1, Math.ceil((COOLDOWN_MS - elapsed) / DAY_MS));
  return { eligible: false, tier: 3, reason: 'in_cooldown', drilledBefore: true, daysLeft };
}

/**
 * 按三级优先过滤并排序候选题（① 纯新题 → ② 已过 14 天冷却期；过滤 fullDone 与冷却期内）。
 */
export function rankByReusePriority(items, pool, now = Date.now()) {
  const fresh = [];
  const cooled = [];
  for (const it of Array.isArray(items) ? items : []) {
    const id = it?.id || it?.item?.id || it?.paper?.id || '';
    const elig = getReuseEligibility(id, pool, now);
    if (!elig.eligible) continue;
    if (elig.tier === 1) fresh.push({ ...it, _reuse: elig });
    else cooled.push({ ...it, _reuse: elig });
  }
  return [...fresh, ...cooled];
}

/* ==================== localStorage 持久化读写 ==================== */

export function readBankUsagePool() {
  try {
    if (typeof localStorage === 'undefined') return {};
    const raw = localStorage.getItem(BANK_USAGE_STORAGE_KEY);
    if (!raw) return {};
    return normalizeBankUsagePool(JSON.parse(raw));
  } catch {
    return {};
  }
}

export function writeBankUsagePool(pool, { silent = false } = {}) {
  const normalized = normalizeBankUsagePool(pool);
  try {
    if (typeof localStorage !== 'undefined') {
      localStorage.setItem(BANK_USAGE_STORAGE_KEY, JSON.stringify(normalized));
    }
  } catch { /* ignore */ }
  if (!silent) {
    bus.emit('bankUsage:changed', normalized);
    bus.emit('db:changed', { storeName: 'bankUsagePool' });
  }
  return normalized;
}

export function recordPartialDrill(bankId, actionName, now = Date.now()) {
  const next = recordPartialDrillInPool(readBankUsagePool(), bankId, actionName, now);
  return writeBankUsagePool(next);
}

export function markBankFullDone(bankId, now = Date.now()) {
  const next = markFullDoneInPool(readBankUsagePool(), bankId, now);
  return writeBankUsagePool(next);
}

/* ==================== 执行失误动作 / 计算失误日志（统一总账通道） ==================== */

export function normalizeActionLog(raw) {
  if (!raw || typeof raw !== 'object') return null;
  const action = String(raw.action || raw.model || '').trim();
  if (!action) return null;
  if (containsBannedFaultWord(action)) return null;
  const pathology = PATHOLOGY_CODES.includes(raw.pathology) ? raw.pathology : 'C_execution';
  const ts = Number.isFinite(Number(raw.createdAt)) ? Number(raw.createdAt) : Date.now();
  const updatedAt = Number.isFinite(Number(raw.updatedAt)) ? Number(raw.updatedAt) : ts;
  return {
    id: String(raw.id || uid('act')),
    subject: normalizeSubjectKey(raw.subject) || 'physics',
    model: String(raw.model || action).trim(),
    action,
    pathology,
    note: String(raw.note || '').trim(),
    count: Math.max(1, Math.round(Number(raw.count) || 1)),
    createdAt: ts,
    updatedAt,
  };
}

export function readActionLogs() {
  try {
    if (typeof localStorage === 'undefined') return [];
    const raw = localStorage.getItem(ACTION_LOGS_STORAGE_KEY);
    if (!raw) return [];
    const arr = JSON.parse(raw);
    if (!Array.isArray(arr)) return [];
    return arr.map(normalizeActionLog).filter(Boolean);
  } catch {
    return [];
  }
}

export function writeActionLogs(logs, { silent = false } = {}) {
  const normalized = (Array.isArray(logs) ? logs : []).map(normalizeActionLog).filter(Boolean);
  try {
    if (typeof localStorage !== 'undefined') {
      localStorage.setItem(ACTION_LOGS_STORAGE_KEY, JSON.stringify(normalized));
    }
  } catch { /* ignore */ }
  if (!silent) {
    bus.emit('actionLogs:changed', normalized);
    bus.emit('db:changed', { storeName: 'actionLogs' });
  }
  return normalized;
}

/**
 * 0 AI 极速记一次 失误动作/计算失误，直接进入统一病灶总账。
 */
export function recordActionMistake({ subject = 'physics', model = '', action = '', pathology = 'C_execution', note = '' } = {}, now = Date.now()) {
  const cleanAction = String(action || model || '').trim();
  if (!cleanAction) throw new Error('请选择失误动作或计算类型');
  if (containsBannedFaultWord(cleanAction) || containsBannedFaultWord(note)) {
    throw new Error('全站禁用“粗心/马虎”，请定位具体动作或计算环节');
  }
  const entry = normalizeActionLog({
    id: uid('act'),
    subject,
    model: String(model || cleanAction).trim(),
    action: cleanAction,
    pathology: PATHOLOGY_CODES.includes(pathology) ? pathology : 'C_execution',
    note,
    count: 1,
    createdAt: now,
    updatedAt: now,
  });
  const list = [...readActionLogs(), entry];
  writeActionLogs(list);
  return entry;
}
