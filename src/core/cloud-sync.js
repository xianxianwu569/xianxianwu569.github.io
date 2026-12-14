/**
 * Supabase 多端云同步引擎（电脑 / 手机免登录口令同步）
 *
 * 【双设备绝对防丢铁律 —— 同步侧实现】
 * 1. 废除「整包快照覆盖」：Pull 与 Push 全部走 db.importAll()（按 ID 并集、只增不减）。
 * 2. 自动上传前强制「先 Pull → 合并 → 写回本地 → 再 Push」，绝不跳过拉取直接推本地缓存。
 * 3. 云端快照维护递增 syncVersion；Push 前若云端版本比刚拉取时更新，自动重拉重并再提交（最多 2 次）。
 * 4. 手机后台切回前台 / 网络恢复时，自动静默执行一次安全的 Pull-Merge 并刷新页面列表。
 * 5. 每次写入合并结果前，在本地保留最近 1 份同步前备份。
 */
import { db } from './db.js';
import { bus } from './bus.js';

export const SUPABASE_URL = 'https://islwrnuexkaskqomrbdq.supabase.co';
export const SUPABASE_ANON_KEY =
  'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6ImlzbHdybnVleGthc2txb21yYmRxIiwicm9sZSI6ImFub24iLCJpYXQiOjE3OTY2NTQxNDcsImV4cCI6MjExMjIzMDE0N30.ciR1dsUw0aPmo6YmP14Q9AZYf2N64AMX5fg8iZJ4EHE';

const SYNC_CFG_KEY = 'siyan.cloudSync.v1';

const DEFAULT_CFG = {
  syncKey: 'siyan-2026',
  autoSync: true,
  lastSyncedAt: '',
  lastStatus: '',
  lastVersion: 0,
};

/** Push 并发撞车时最多重拉重并重试次数 */
const MAX_PUSH_RETRY = 2;
/** 自动上传防抖（毫秒） */
const AUTO_PUSH_DEBOUNCE = 1500;
/** 同一 pull 合并写回期间的最大静默时间窗，防止写入风暴触发回环上传 */
const APPLY_GUARD_MS = 20000;

let pushTimer = null;
let syncing = false;
let applyingCloud = false;
let applyGuardUntil = 0;
/** 串行化同步队列，避免 visibilitychange / online / db:changed 同时触发多次并发同步 */
let syncChain = Promise.resolve();

export function getSyncConfig() {
  try {
    const raw = localStorage.getItem(SYNC_CFG_KEY);
    if (!raw) return { ...DEFAULT_CFG };
    const parsed = JSON.parse(raw);
    return {
      ...DEFAULT_CFG,
      ...(parsed && typeof parsed === 'object' ? parsed : {}),
    };
  } catch {
    return { ...DEFAULT_CFG };
  }
}

export function setSyncConfig(patch) {
  const next = { ...getSyncConfig(), ...patch };
  try {
    localStorage.setItem(SYNC_CFG_KEY, JSON.stringify(next));
  } catch { /* ignore */ }
  return next;
}

async function callRpc(fnName, body, timeoutMs = 8000) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    const res = await fetch(`${SUPABASE_URL}/rest/v1/rpc/${fnName}`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        apikey: SUPABASE_ANON_KEY,
        Authorization: `Bearer ${SUPABASE_ANON_KEY}`,
      },
      body: JSON.stringify(body),
      signal: ctrl.signal,
    });
    if (!res.ok) {
      const txt = await res.text().catch(() => '');
      throw new Error(`HTTP ${res.status}: ${txt.slice(0, 160)}`);
    }
    return await res.json();
  } finally {
    clearTimeout(timer);
  }
}

function getKey() {
  const cfg = getSyncConfig();
  return String(cfg.syncKey || '').trim();
}

/** 读取云端快照行（不修改本地） */
async function fetchCloudRow(key) {
  const rows = await callRpc('siyan_pull', { p_key: key }, 8000);
  if (!Array.isArray(rows) || rows.length === 0) return null;
  return rows[0];
}

/** 云端快照版本号：优先 payload.syncVersion，兼容旧数据用 updated_at 兜底 */
function rowVersion(row) {
  const v = row?.payload?.syncVersion;
  if (typeof v === 'number' && Number.isFinite(v)) return v;
  const t = new Date(row?.updated_at || 0).getTime();
  return Number.isFinite(t) ? t : 0;
}

/**
 * 把云端快照「并集」进本地 —— 绝不清空本地未上传的新题。
 * 写入前保留 1 份同步前备份。
 */
async function applyCloudMerge(row, { backup = true } = {}) {
  if (!row?.payload?.stores) return { changed: false, stats: {} };
  applyingCloud = true;
  applyGuardUntil = Date.now() + APPLY_GUARD_MS;
  try {
    if (backup) await db.savePreSyncBackup('pull-merge');
    const stats = await db.importAll(row.payload, { silent: true });
    return { changed: true, stats };
  } finally {
    applyingCloud = false;
    applyGuardUntil = 0;
  }
}

/** 通知视图刷新列表（静默同步后调用） */
function notifyRefresh() {
  bus.emit('db:problems-changed');
  bus.emit('db:classical-changed');
  bus.emit('sync:merged', { at: Date.now() });
}

/**
 * 从云端拉取并「并集」到本地。
 * 【铁律】不再有 force 覆盖语义：force 仅表示「即使云端版本不新也执行一次合并」。
 */
export async function pullFromCloud({ force = false, silent = true } = {}) {
  const key = getKey();
  if (key.length < 4) {
    return { ok: false, message: '同步口令至少需要 4 个字符' };
  }
  if (syncing) return { ok: false, message: '正在同步中…' };
  syncing = true;
  try {
    const row = await fetchCloudRow(key);
    if (!row) {
      return { ok: true, action: 'empty', message: '云端暂无记录，可点击立即同步上传本机数据' };
    }
    const cloudVer = rowVersion(row);
    const localVer = Number(getSyncConfig().lastVersion || 0);
    // 云端不比本地新时默认跳过（force 时仍然合并一次，幂等且安全）
    if (!force && cloudVer <= localVer) {
      return { ok: true, action: 'up_to_date', version: cloudVer, message: '本地已是最新' };
    }
    const { changed } = await applyCloudMerge(row);
    if (changed) {
      setSyncConfig({
        lastSyncedAt: row.updated_at || new Date().toISOString(),
        lastVersion: Math.max(localVer, cloudVer),
        lastStatus: '已与云端合并（并集，不覆盖）',
      });
      if (!silent) notifyRefresh();
    }
    return {
      ok: true,
      action: 'pulled',
      version: cloudVer,
      updatedAt: row.updated_at,
      message: '已从云端合并最新记录（只并集、不覆盖）',
    };
  } catch (err) {
    const msg = err?.name === 'AbortError' ? '连接云端超时' : (err?.message || String(err));
    setSyncConfig({ lastStatus: `同步失败：${msg}` });
    return { ok: false, message: msg };
  } finally {
    syncing = false;
  }
}

/**
 * 【铁律】安全上传：强制 先 Pull → 合并 → 写回本地 → 再 Push。
 * Push 前校验云端版本，若已被其他设备更新则重拉重并再提交（最多 MAX_PUSH_RETRY 次）。
 */
export async function pushToCloud() {
  const key = getKey();
  if (key.length < 4) {
    return { ok: false, message: '同步口令至少需要 4 个字符' };
  }
  if (syncing) return { ok: false, message: '正在同步中…' };
  syncing = true;
  try {
    let lastErr = null;
    for (let attempt = 0; attempt <= MAX_PUSH_RETRY; attempt++) {
      // ① 强制先拉取云端最新快照
      const row = await fetchCloudRow(key);

      const cloudVer = row ? rowVersion(row) : 0;
      const localVer = Number(getSyncConfig().lastVersion || 0);

      // ② 合并云端 → 本地（并集，写回本地），绝不跳过
      if (row?.payload?.stores) {
        await applyCloudMerge(row, { backup: attempt === 0 });
      }

      // ③ 基于「本地 ∪ 云端」后的完整数据构造上传包
      const dump = await db.exportAll({ includeTombstones: true });
      dump.syncVersion = Math.max(cloudVer, localVer) + 1;

      // ④ 并发撞车检测：提交前再确认云端版本没有比刚拉取时更新
      const recheck = await fetchCloudRow(key).catch(() => null);
      if (recheck && rowVersion(recheck) > cloudVer) {
        // 云端已被其他设备更新 → 重拉重并后再提交（下一轮循环）
        lastErr = new Error('云端已被其他设备更新，正在重拉重并');
        continue;
      }

      const updatedAt = await callRpc('siyan_push', { p_key: key, p_payload: dump }, 15000);
      const ts = typeof updatedAt === 'string' ? updatedAt : new Date().toISOString();
      setSyncConfig({
        lastSyncedAt: ts,
        lastVersion: dump.syncVersion,
        lastStatus: '已与云端双向合并并备份',
      });
      return {
        ok: true,
        action: 'pushed',
        version: dump.syncVersion,
        updatedAt: ts,
        attempts: attempt + 1,
        message: '已先拉取合并再上传，本机与云端数据完整',
      };
    }
    const msg = lastErr?.message || '云端版本持续变化，已放弃本次上传（本地数据完好）';
    setSyncConfig({ lastStatus: `上传中止：${msg}` });
    return { ok: false, message: msg };
  } catch (err) {
    const msg = err?.name === 'AbortError' ? '上传云端超时' : (err?.message || String(err));
    setSyncConfig({ lastStatus: `上传失败：${msg}` });
    return { ok: false, message: msg };
  } finally {
    syncing = false;
  }
}

/** 完整双向同步：Pull-Merge → Push */
export async function syncNow() {
  return enqueueSync(async () => {
    const pullRes = await pullFromCloud({ force: true, silent: false });
    if (!pullRes.ok) return pullRes;
    return await pushToCloud();
  });
}

/**
 * 【用户显式清空学习数据后的云端重置】覆盖推送一个「空状态快照 + 全量墓碑 + 重置时间戳」，
 * 确保电脑 / iPad / 手机刷新同步后，旧测试题与旧复习数据不会再次回弹。
 *
 * 说明：本函数是唯一允许「覆盖云端」的路径，只服务于「用户二次确认清空全部学习数据」；
 * 日常 Push 仍走 pushToCloud() 的「先拉后推并集合并」，绝不覆盖。
 */
export async function pushResetSnapshot() {
  const key = getKey();
  if (key.length < 4) {
    return { ok: false, message: '同步口令至少需要 4 个字符' };
  }
  if (syncing) return { ok: false, message: '正在同步中…' };
  syncing = true;
  try {
    const row = await fetchCloudRow(key);
    const cloudVer = row ? rowVersion(row) : 0;
    const localVer = Number(getSyncConfig().lastVersion || 0);

    // 本地已清空：exportAll 导出即「空 stores + 全量墓碑」
    const dump = await db.exportAll({ includeTombstones: true });
    dump.stores = {};
    dump.ebooks = [];
    dump.bankUsagePool = {};
    dump.actionLogs = [];
    dump.modernEssays = [];
    dump.pauseNotes = [];
    dump.classicalLayerCuts = {};
    dump.classicalLayerAnalyses = {};
    dump.classicalWhiteZoneSelections = {};
    dump.calcCheckins = [];
    dump.resetAt = Date.now();
    // 大步推进版本号，保证重置快照在任意设备上都判为「最新」，覆盖旧快照
    dump.syncVersion = Math.max(cloudVer, localVer) + 100000;

    const updatedAt = await callRpc('siyan_push', { p_key: key, p_payload: dump }, 15000);
    const ts = typeof updatedAt === 'string' ? updatedAt : new Date().toISOString();
    setSyncConfig({
      lastSyncedAt: ts,
      lastVersion: dump.syncVersion,
      lastStatus: '已清空并重置云端快照',
    });
    return {
      ok: true,
      action: 'reset',
      version: dump.syncVersion,
      updatedAt: ts,
      message: '本地与云端学习数据已清空重置，其他设备同步后不会回弹',
    };
  } catch (err) {
    const msg = err?.name === 'AbortError' ? '重置云端超时' : (err?.message || String(err));
    setSyncConfig({ lastStatus: `云端重置失败：${msg}` });
    return { ok: false, message: msg };
  } finally {
    syncing = false;
  }
}

/** 串行化执行同步，避免多个触发源并发撞车 */
function enqueueSync(fn) {
  syncChain = syncChain.then(fn, fn).catch(() => {});
  return syncChain;
}

/** 防抖自动上传（1.5s）—— 触发的是「先拉后推」的安全 Push */
export function scheduleAutoPush() {
  if (applyingCloud || Date.now() < applyGuardUntil) return;
  const cfg = getSyncConfig();
  if (!cfg.autoSync || String(cfg.syncKey || '').trim().length < 4) return;
  if (pushTimer) clearTimeout(pushTimer);
  pushTimer = setTimeout(() => {
    pushTimer = null;
    enqueueSync(() => pushToCloud()).catch(() => {});
  }, AUTO_PUSH_DEBOUNCE);
}

/**
 * 手机后台切回前台 / 网络恢复时的静默安全同步：
 * 只做 Pull-Merge（并集），然后刷新页面列表，不覆盖任何本地数据。
 */
export async function silentRefreshFromCloud(reason = 'visibility') {
  const cfg = getSyncConfig();
  if (!cfg.autoSync || String(cfg.syncKey || '').trim().length < 4) return { ok: false, skipped: true };
  if (syncing || applyingCloud) return { ok: false, skipped: true };
  return enqueueSync(async () => {
    const res = await pullFromCloud({ force: true, silent: true });
    if (res.ok && res.action === 'pulled') {
      notifyRefresh();
    }
    return { ...res, reason };
  });
}

let listenersBound = false;

export function initCloudSync() {
  bus.on('db:changed', () => {
    scheduleAutoPush();
  });

  if (listenersBound || typeof document === 'undefined') return;
  listenersBound = true;

  // 手机后台标签页切回前台 → 静默 Pull-Merge 并刷新列表
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible') {
      silentRefreshFromCloud('visibilitychange').catch(() => {});
    }
  });

  // 网络恢复 → 静默 Pull-Merge 并刷新列表
  window.addEventListener('online', () => {
    silentRefreshFromCloud('online').catch(() => {});
  });

  // 页面从后台冻结恢复（移动端 bfcache / 标签页休眠）
  window.addEventListener('pageshow', (e) => {
    if (e.persisted) silentRefreshFromCloud('pageshow').catch(() => {});
  });
}
