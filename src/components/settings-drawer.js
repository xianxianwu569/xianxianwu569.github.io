/**
 * 设置抽屉（APP_SPEC §2.2）
 * 1. Gemini API Key（密码框 + 显隐开关 + 测试连接）
 * 2. 模型配置（常用下拉预设 + 手动输入任意模型 ID）
 * 3. API Base URL（选填，默认 generativelanguage.googleapis.com）
 * 4. 一键清除本地密钥与缓存
 */
import { h } from '../core/dom.js';
import { settings, MODEL_PRESETS, DEFAULT_BASE_URL } from '../core/settings.js';
import { db } from '../core/db.js';
import { getSyncConfig, setSyncConfig, syncNow, pushToCloud, pullFromCloud } from '../core/cloud-sync.js';
import { icon } from './icons.js';
import { toast } from './toast.js';
import { openModal } from './modal.js';

let activeClose = null;

export function openSettingsDrawer() {
  if (activeClose) {
    activeClose();
    return;
  }

  const root = document.getElementById('overlay-root') || document.body;
  const cur = settings.get();
  const isPreset = MODEL_PRESETS.some((p) => p.id !== 'custom' && p.id === cur.model);

  let showKey = false;

  const keyInput = h('input', {
    type: 'password',
    className: 'input',
    placeholder: 'AIzaSy...（仅存于本机浏览器 localStorage）',
    value: cur.apiKey,
    autocomplete: 'off',
    spellcheck: 'false',
  });

  const eyeBtn = h('button', {
    type: 'button',
    className: 'btn btn-outline btn-icon',
    'aria-label': '显示或隐藏 API Key',
    html: icon('eye'),
    onClick: () => {
      showKey = !showKey;
      keyInput.type = showKey ? 'text' : 'password';
      eyeBtn.innerHTML = icon(showKey ? 'eyeOff' : 'eye');
    },
  });

  const testStatus = h('div', { className: 'field-help', style: { minHeight: '20px' } });

  const modelSelect = h(
    'select',
    { className: 'select' },
    ...MODEL_PRESETS.map((p) =>
      h('option', { value: p.id, selected: (isPreset ? cur.model : 'custom') === p.id }, p.label)
    )
  );

  const customModelInput = h('input', {
    type: 'text',
    className: 'input',
    placeholder: '例如：gemini-4-neon 或 gemini-4-hydrogen',
    value: cur.model,
    style: { marginTop: '8px', display: isPreset ? 'none' : 'block' },
  });

  modelSelect.addEventListener('change', () => {
    if (modelSelect.value === 'custom') {
      customModelInput.style.display = 'block';
      customModelInput.focus();
    } else {
      customModelInput.style.display = 'none';
      customModelInput.value = modelSelect.value;
    }
  });

  const baseUrlInput = h('input', {
    type: 'url',
    className: 'input',
    placeholder: DEFAULT_BASE_URL,
    value: cur.baseUrl || DEFAULT_BASE_URL,
  });

  const syncCfg = getSyncConfig();
  const syncKeyInput = h('input', {
    type: 'text',
    className: 'input',
    placeholder: '至少 4 位字符，例如 siyan-2026',
    value: syncCfg.syncKey || 'siyan-2026',
    autocomplete: 'off',
    spellcheck: 'false',
  });
  const syncStatusEl = h(
    'div',
    { className: 'field-help', style: { minHeight: '18px' } },
    syncCfg.lastSyncedAt
      ? `上次同步：${new Date(syncCfg.lastSyncedAt).toLocaleString()}（${syncCfg.lastStatus || '已同步'}）`
      : '电脑与手机填写相同同步口令即可自动同步错题、精读与电子书'
  );
  const syncNowBtn = h(
    'button',
    {
      type: 'button',
      className: 'btn btn-soft btn-sm',
      'data-testid': 'cloud-sync-now',
      onClick: async () => {
        setSyncConfig({ syncKey: syncKeyInput.value.trim() || 'siyan-2026' });
        syncNowBtn.disabled = true;
        syncNowBtn.textContent = '同步中…';
        const res = await syncNow();
        syncNowBtn.disabled = false;
        syncNowBtn.textContent = '立即同步';
        syncStatusEl.textContent = res.message || (res.ok ? '同步完成' : '同步失败');
        syncStatusEl.style.color = res.ok ? 'var(--pine)' : 'var(--err)';
        toast(res.message || (res.ok ? '云同步完成' : '云同步失败'), res.ok ? 'ok' : 'err');
      },
    },
    '立即同步'
  );
  const syncPushBtn = h(
    'button',
    {
      type: 'button',
      className: 'btn btn-outline btn-sm',
      onClick: async () => {
        setSyncConfig({ syncKey: syncKeyInput.value.trim() || 'siyan-2026' });
        syncPushBtn.disabled = true;
        // 【铁律】不再有「上传覆盖云端」：强制先拉取合并再上传
        const res = await pushToCloud();
        syncPushBtn.disabled = false;
        syncStatusEl.textContent = res.message || (res.ok ? '已上传' : '上传失败');
        syncStatusEl.style.color = res.ok ? 'var(--pine)' : 'var(--err)';
        toast(res.message || (res.ok ? '已先合并再上传到云端' : '上传失败'), res.ok ? 'ok' : 'err');
      },
    },
    '安全上传（先合并再推）'
  );
  const syncPullBtn = h(
    'button',
    {
      type: 'button',
      className: 'btn btn-outline btn-sm',
      onClick: async () => {
        setSyncConfig({ syncKey: syncKeyInput.value.trim() || 'siyan-2026' });
        syncPullBtn.disabled = true;
        // 【铁律】不再有「拉取覆盖本机」：云端记录并入本地，不清空本地新题
        const res = await pullFromCloud({ force: true, silent: false });
        syncPullBtn.disabled = false;
        syncStatusEl.textContent = res.message || (res.ok ? '已合并' : '合并失败');
        syncStatusEl.style.color = res.ok ? 'var(--pine)' : 'var(--err)';
        toast(res.message || (res.ok ? '已从云端合并（不覆盖）' : '合并失败'), res.ok ? 'ok' : 'err');
      },
    },
    '从云端合并（不覆盖）'
  );

  const backupImportInput = h('input', {
    type: 'file',
    accept: '.json,application/json',
    style: { display: 'none' },
    onChange: async () => {
      const f = backupImportInput.files?.[0];
      backupImportInput.value = '';
      if (!f) return;
      try {
        const dump = JSON.parse(await f.text());
        // 【铁律】导入 = 只并集、不覆盖、不清空
        const stats = await db.importAll(dump);
        const n = Object.values(stats).reduce((a, s) => a + (s?.total || 0), 0);
        toast(`已合并导入备份（当前共 ${n} 条记录，未删除任何本地数据）`, 'ok', 3500);
      } catch (err) {
        toast(`导入失败：${err?.message || err}`, 'err');
      }
    },
  });
  const backupExportBtn = h(
    'button',
    {
      type: 'button',
      className: 'btn btn-outline btn-sm',
      onClick: async () => {
        try {
          const dump = await db.exportAll();
          const blob = new Blob([JSON.stringify(dump, null, 2)], { type: 'application/json' });
          const url = URL.createObjectURL(blob);
          const a = document.createElement('a');
          a.href = url;
          a.download = `siyan-backup-${new Date().toISOString().slice(0, 10)}.json`;
          a.click();
          setTimeout(() => URL.revokeObjectURL(url), 1000);
          toast('已导出全站备份 (.json)', 'ok');
        } catch (err) {
          toast(`导出失败：${err?.message || err}`, 'err');
        }
      },
    },
    '一键导出全站数据 JSON 备份'
  );
  const backupImportBtn = h(
    'button',
    {
      type: 'button',
      className: 'btn btn-outline btn-sm',
      onClick: () => backupImportInput.click(),
    },
    '导入合并备份（只并集、不覆盖）'
  );
  const restoreBackupBtn = h(
    'button',
    {
      type: 'button',
      className: 'btn btn-outline btn-sm',
      onClick: async () => {
        const rec = await db.getPreSyncBackup();
        if (!rec?.dump) {
          toast('暂无同步前备份（首次云同步后自动生成）', 'info');
          return;
        }
        openModal({
          title: '从同步前备份合并恢复？',
          body: h(
            'p',
            { className: 'muted', style: { fontSize: '14px' } },
            `备份时间：${new Date(rec.createdAt).toLocaleString()}。恢复采用「只并集、不覆盖」策略，不会删除备份之后新增的任何数据。`
          ),
          actions: [
            { label: '取消', variant: 'btn-outline' },
            {
              label: '确认合并恢复',
              variant: 'btn-primary',
              onClick: async () => {
                const res = await db.restoreFromPreSyncBackup();
                toast(res.message, res.ok ? 'ok' : 'err');
              },
            },
          ],
        });
      },
    },
    '恢复同步前备份'
  );

  const getSelectedModel = () =>
    modelSelect.value === 'custom' ? customModelInput.value.trim() : modelSelect.value;

  const testBtn = h(
    'button',
    {
      type: 'button',
      className: 'btn btn-soft btn-sm',
      onClick: async () => {
        testBtn.disabled = true;
        testBtn.textContent = '测试中…';
        testStatus.textContent = '正在向 Gemini API 发起轻量连通性校验…';
        testStatus.style.color = 'var(--ink-2)';
        const res = await settings.testConnection({
          apiKey: keyInput.value,
          model: getSelectedModel(),
          baseUrl: baseUrlInput.value,
        });
        testBtn.disabled = false;
        testBtn.textContent = '测试连接';
        testStatus.textContent = res.message;
        testStatus.style.color = res.ok ? 'var(--pine)' : 'var(--err)';
      },
    },
    '测试连接'
  );

  const thresholdSelect = h(
    'select',
    { className: 'input', 'aria-label': '高频顽固点判定阈值', 'data-testid': 'weakness-threshold' },
    h('option', { value: '2', selected: (settings.get().weaknessThreshold || 2) !== 3 }, '累计出错 ≥ 2 次（默认）'),
    h('option', { value: '3', selected: (settings.get().weaknessThreshold || 2) === 3 }, '累计出错 ≥ 3 次（更严格）')
  );

  const saveBtn = h(
    'button',
    {
      type: 'button',
      className: 'btn btn-primary btn-block',
      onClick: () => {
        const mdl = getSelectedModel() || 'gemini-4-neon';
        settings.update({
          apiKey: keyInput.value.trim(),
          model: mdl,
          baseUrl: baseUrlInput.value.trim() || DEFAULT_BASE_URL,
          weaknessThreshold: Number(thresholdSelect.value) === 3 ? 3 : 2,
        });
        const sk = syncKeyInput.value.trim() || 'siyan-2026';
        setSyncConfig({ syncKey: sk });
        toast(keyInput.value.trim() ? '已保存设置，当前为「API 直传」模式' : '已保存设置，当前为「免 API 粘贴」模式', 'ok');
        close();
      },
    },
    '保存设置'
  );

  const clearBtn = h(
    'button',
    {
      type: 'button',
      className: 'btn btn-danger btn-sm btn-block',
      onClick: () => {
        openModal({
          title: '清除本地密钥与缓存？',
          body: h(
            'p',
            { className: 'muted', style: { fontSize: '14px' } },
            '将清空已保存的 API Key 与模型配置。答题进度缓存将逐条写入删除墓碑后移除（同步时不会从云端重新合并回来）。此操作不可恢复。'
          ),
          actions: [
            { label: '取消', variant: 'btn-outline' },
            {
              label: '确认清除',
              variant: 'btn-danger',
              onClick: async () => {
                settings.clearSecretsAndCache();
                // 【铁律】不再使用整表 clear()：改为逐条写墓碑后移除
                await db.clearStoreWithTombstones('progress', { confirmed: true });
                keyInput.value = '';
                baseUrlInput.value = DEFAULT_BASE_URL;
                modelSelect.value = 'gemini-4-neon';
                customModelInput.style.display = 'none';
                customModelInput.value = 'gemini-4-neon';
                toast('已清除本地密钥与学习进度缓存', 'ok');
              },
            },
          ],
        });
      },
    },
    '一键清除本地密钥与缓存'
  );

  const scrim = h('div', { className: 'scrim' });
  const drawer = h(
    'aside',
    { className: 'drawer', role: 'dialog', 'aria-modal': 'true', 'aria-label': '平台设置' },
    h(
      'div',
      { className: 'drawer-head' },
      h('h2', { className: 'drawer-title' }, '运行模式与 API 设置'),
      h('button', {
        type: 'button',
        className: 'btn btn-ghost btn-icon',
        'aria-label': '关闭设置',
        html: icon('close'),
        onClick: close,
      })
    ),
    h(
      'div',
      { className: 'drawer-body' },
      h(
        'div',
        { className: 'card card-pad', style: { padding: '14px 16px', marginBottom: '18px', background: 'var(--paper-2)' } },
        h('div', { style: { fontSize: '13.5px', fontWeight: 700, marginBottom: '4px' } }, '双模式零门槛运行'),
        h(
          'p',
          { className: 'muted', style: { fontSize: '13px', lineHeight: 1.7 } },
          '填写 Gemini API Key 后自动切换为「API 直传」；留空则保持「免 API 粘贴」模式，可零配置配合 Gemini 网页版使用。密钥仅保存在你的本机浏览器中。'
        )
      ),
      h(
        'label',
        { className: 'field' },
        h('span', { className: 'field-label' }, 'Gemini API Key'),
        h('div', { className: 'input-group' }, keyInput, eyeBtn),
        h('div', { className: 'row-between', style: { marginTop: '8px' } }, testBtn),
        testStatus
      ),
      h(
        'label',
        { className: 'field' },
        h('span', { className: 'field-label' }, '模型配置'),
        modelSelect,
        customModelInput,
        h('div', { className: 'field-help' }, '兼容 Flash 免费档与任意自定义模型 ID（如 Gemini 4 系列）。')
      ),
      h(
        'label',
        { className: 'field' },
        h('span', { className: 'field-label' }, 'API Base URL（选填）'),
        baseUrlInput,
        h('div', { className: 'field-help' }, `默认为 ${DEFAULT_BASE_URL}，如使用自建反代可在此替换。`)
      ),
      h(
        'div',
        { style: { marginTop: '20px', paddingTop: '16px', borderTop: '1px dashed var(--line-2)' } },
        h('div', { className: 'field-label', style: { marginBottom: '6px' } }, '多端云同步（Supabase · 双向并集合并）'),
        syncKeyInput,
        h('div', { style: { display: 'flex', flexWrap: 'wrap', gap: '8px', marginTop: '8px' } }, syncNowBtn, syncPushBtn, syncPullBtn),
        syncStatusEl,
        h(
          'div',
          { className: 'field-help', style: { marginTop: '6px' } },
          '同步为双向按 ID 并集合并：只增不减，不会因另一端缺少某条记录而删除它。只有你手动删除的题目才会被同步移除。'
        )
      ),
      h(
        'div',
        { style: { marginTop: '16px', paddingTop: '14px', borderTop: '1px dashed var(--line-2)' } },
        h('div', { className: 'field-label', style: { marginBottom: '8px' } }, '本地备份（双保险）'),
        h('div', { style: { display: 'flex', flexWrap: 'wrap', gap: '8px' } }, backupExportBtn, backupImportBtn, restoreBackupBtn),
        h(
          'div',
          { className: 'field-help', style: { marginTop: '6px' } },
          '导入与恢复均采用「只并集、不覆盖」策略，绝不会删除本机已有数据。'
        ),
        backupImportInput
      ),
      h(
        'div',
        { style: { marginTop: '16px', paddingTop: '14px', borderTop: '1px dashed var(--line-2)' } },
        h('div', { className: 'field-label', style: { marginBottom: '8px' } }, '屡错雷达'),
        h('label', { className: 'field' }, h('span', { className: 'field-label' }, '高频顽固点判定阈值'), thresholdSelect),
        h(
          'div',
          { className: 'field-help', style: { marginTop: '6px' } },
          '某个模型 / 坑点 / 知识点累计出错达到该次数即标记为「高频顽固点」，会在错题本与详情页弹出预警横幅，并在类似题检索时自动拉高该坑点的匹配权重。'
        )
      ),
      h(
        'div',
        { style: { marginTop: '20px', paddingTop: '16px', borderTop: '1px dashed var(--line-2)' } },
        clearBtn
      )
    ),
    h('div', { className: 'drawer-foot' }, saveBtn)
  );

  const onKey = (e) => {
    if (e.key === 'Escape') close();
  };

  function close() {
    document.removeEventListener('keydown', onKey);
    scrim.classList.remove('is-open');
    drawer.classList.remove('is-open');
    activeClose = null;
    setTimeout(() => {
      scrim.remove();
      drawer.remove();
    }, 260);
  }

  activeClose = close;
  scrim.addEventListener('click', close);
  document.addEventListener('keydown', onKey);

  root.appendChild(scrim);
  root.appendChild(drawer);
  requestAnimationFrame(() => {
    scrim.classList.add('is-open');
    drawer.classList.add('is-open');
  });
}
