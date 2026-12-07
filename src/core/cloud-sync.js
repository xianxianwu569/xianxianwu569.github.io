/**
 * Supabase 多端云同步引擎（电脑 / 手机免登录口令同步）
 * - 使用 Supabase PostgREST RPC（siyan_pull / siyan_push）按 syncKey 读写全站快照
 * - 启动时自动拉取云端较新快照；本地数据变更后防抖 1.5s 自动上传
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
};

let pushTimer = null;
let syncing = false;
let applyingCloud = false;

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

export async function pullFromCloud({ force = false } = {}) {
  const cfg = getSyncConfig();
  const key = String(cfg.syncKey || '').trim();
  if (key.length < 4) {
    return { ok: false, message: '同步口令至少需要 4 个字符' };
  }
  if (syncing) return { ok: false, message: '正在同步中…' };
  syncing = true;
  try {
    const rows = await callRpc('siyan_pull', { p_key: key }, 5000);
    if (!Array.isArray(rows) || rows.length === 0) {
      return { ok: true, action: 'empty', message: '云端暂无记录，可点击立即同步上传本机数据' };
    }
    const row = rows[0];
    const cloudMs = new Date(row.updated_at || 0).getTime();
    const localMs = new Date(cfg.lastSyncedAt || 0).getTime();
    if (force || cloudMs > localMs) {
      if (row.payload && row.payload.stores) {
        applyingCloud = true;
        try {
          await db.importAll(row.payload, { replace: true, silent: true });
        } finally {
          applyingCloud = false;
        }
      }
      setSyncConfig({
        lastSyncedAt: row.updated_at || new Date().toISOString(),
        lastStatus: '已从云端同步到本地',
      });
      return { ok: true, action: 'pulled', updatedAt: row.updated_at, message: '已从云端拉取最新记录' };
    }
    return { ok: true, action: 'up_to_date', updatedAt: row.updated_at, message: '本地已是最新' };
  } catch (err) {
    const msg = err?.name === 'AbortError' ? '连接云端超时' : (err?.message || String(err));
    setSyncConfig({ lastStatus: `同步失败：${msg}` });
    return { ok: false, message: msg };
  } finally {
    syncing = false;
  }
}

export async function pushToCloud() {
  const cfg = getSyncConfig();
  const key = String(cfg.syncKey || '').trim();
  if (key.length < 4) {
    return { ok: false, message: '同步口令至少需要 4 个字符' };
  }
  if (syncing) return { ok: false, message: '正在同步中…' };
  syncing = true;
  try {
    const dump = await db.exportAll();
    const updatedAt = await callRpc('siyan_push', { p_key: key, p_payload: dump }, 12000);
    const ts = typeof updatedAt === 'string' ? updatedAt : new Date().toISOString();
    setSyncConfig({
      lastSyncedAt: ts,
      lastStatus: '已自动备份到云端',
    });
    return { ok: true, action: 'pushed', updatedAt: ts, message: '已上传本机最新记录到云端' };
  } catch (err) {
    const msg = err?.name === 'AbortError' ? '上传云端超时' : (err?.message || String(err));
    setSyncConfig({ lastStatus: `上传失败：${msg}` });
    return { ok: false, message: msg };
  } finally {
    syncing = false;
  }
}

export async function syncNow() {
  const pullRes = await pullFromCloud({ force: false });
  if (!pullRes.ok) return pullRes;
  if (pullRes.action === 'pulled') return pullRes;
  return await pushToCloud();
}

export function scheduleAutoPush() {
  if (applyingCloud) return;
  const cfg = getSyncConfig();
  if (!cfg.autoSync || String(cfg.syncKey || '').trim().length < 4) return;
  if (pushTimer) clearTimeout(pushTimer);
  pushTimer = setTimeout(() => {
    pushTimer = null;
    pushToCloud().catch(() => {});
  }, 1500);
}

export function initCloudSync() {
  bus.on('db:changed', () => {
    scheduleAutoPush();
  });
}
