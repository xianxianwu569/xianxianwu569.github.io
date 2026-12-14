/**
 * 本地设置管理（持久化至 localStorage，严禁在源码中硬编码 API Key）
 */
import { bus } from './bus.js';

const STORAGE_KEY = 'bojian.settings.v1';

export const MODEL_PRESETS = [
  { id: 'gemini-4-neon', label: 'Gemini 4 Neon（默认 High · 复杂物理综合压轴题推荐）' },
  { id: 'gemini-4-hydrogen', label: 'Gemini 4 Hydrogen（快速日常 · 性价比高）' },
  { id: 'gemini-3.8-flash', label: 'Gemini 3.8 Flash（极速响应）' },
  { id: 'gemini-2.5-flash', label: 'Gemini 2.5 Flash（经典免费档）' },
  { id: 'custom', label: '手动输入自定义模型 ID…' },
];

export const DEFAULT_BASE_URL = 'https://generativelanguage.googleapis.com';

const DEFAULTS = {
  apiKey: '',
  model: 'gemini-4-neon',
  baseUrl: DEFAULT_BASE_URL,
  showAnnotations: true,
  /** 屡错雷达阈值：累计出错达到该次数即标记为「高频顽固点」（仅支持 2 或 3） */
  weaknessThreshold: 2,
  /** 统一病灶总账「二次暴露预警」阈值（跨主卡/配角/认知自测卡/失误动作，默认 3，可切换 2 或 3） */
  exposureThreshold: 3,
  /** 考前冲刺压缩开关：将检索轨 Day 30 临时压缩为 Day 15（1/7/30 → 1/7/15） */
  examSprintMode: false,
  /** 单日 60 秒裸题盲测推荐上限（防积压雪崩，默认 8，可选 8 / 10） */
  dailyBlindCap: 8,
};

function readRaw() {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return { ...DEFAULTS };
    const parsed = JSON.parse(raw);
    const merged = {
      ...DEFAULTS,
      ...(parsed && typeof parsed === 'object' ? parsed : {}),
    };
    if (merged.model === 'gemini-2.5-pro') {
      merged.model = 'gemini-4-neon';
    }
    return merged;
  } catch {
    return { ...DEFAULTS };
  }
}

let state = readRaw();

export const settings = {
  get() {
    return { ...state };
  },
  hasApiKey() {
    return Boolean(state.apiKey && state.apiKey.trim().length > 0);
  },
  getMode() {
    return this.hasApiKey() ? 'api' : 'paste';
  },
  getBaseUrl() {
    const u = (state.baseUrl || DEFAULT_BASE_URL).trim().replace(/\/+$/, '');
    return u || DEFAULT_BASE_URL;
  },
  update(patch) {
    state = { ...state, ...patch };
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
    } catch {
      // 忽略隐私模式写入异常
    }
    bus.emit('settings:change', this.get());
    return this.get();
  },
  clearSecretsAndCache() {
    state = { ...DEFAULTS };
    try {
      localStorage.removeItem(STORAGE_KEY);
    } catch {
      // ignore
    }
    bus.emit('settings:change', this.get());
  },
  async testConnection({ apiKey, model, baseUrl } = {}) {
    const key = (apiKey ?? state.apiKey ?? '').trim();
    const mdl = (model ?? state.model ?? DEFAULTS.model).trim();
    const base = ((baseUrl ?? state.baseUrl) || DEFAULT_BASE_URL).trim().replace(/\/+$/, '');
    if (!key) return { ok: false, message: '请先输入 Gemini API Key' };
    if (!mdl) return { ok: false, message: '请填写模型 ID' };

    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), 12000);
    try {
      const url = `${base}/v1beta/models/${encodeURIComponent(mdl)}?key=${encodeURIComponent(key)}`;
      const res = await fetch(url, { method: 'GET', signal: ctrl.signal });
      clearTimeout(timer);
      if (res.ok) {
        const data = await res.json().catch(() => ({}));
        return {
          ok: true,
          message: `连接成功：${data.displayName || mdl}`,
        };
      }
      const errBody = await res.json().catch(() => ({}));
      const detail = errBody?.error?.message || `HTTP ${res.status}`;
      return { ok: false, message: `连接失败：${detail}` };
    } catch (err) {
      clearTimeout(timer);
      const msg = err?.name === 'AbortError'
        ? '请求超时（12 秒），请检查网络或代理 Base URL'
        : `网络请求失败：${err?.message || '无法连接到目标地址'}`;
      return { ok: false, message: msg };
    }
  },
};
