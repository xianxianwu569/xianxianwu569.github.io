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
        });
        toast(keyInput.value.trim() ? '已保存设置，当前为「API 直传」模式' : '已保存设置，当前为「免 API 粘贴」模式', 'ok');
        close();
      },
    },
    '保存设置'
  );

  const BACKUP_STORES = ['problems', 'progress', 'reviews', 'cards', 'notes', 'passages', 'classicalPoints', 'pastPapers'];

  const exportBackupBtn = h(
    'button',
    {
      type: 'button',
      className: 'btn btn-soft btn-sm',
      onClick: async () => {
        exportBackupBtn.disabled = true;
        exportBackupBtn.textContent = '打包中…';
        try {
          const stores = {};
          let total = 0;
          for (const s of BACKUP_STORES) {
            const rows = await db.getAll(s).catch(() => []);
            stores[s] = rows;
            total += rows.length;
          }
          const payload = {
            app: 'siyan-study-site',
            version: 1,
            exportedAt: new Date().toISOString(),
            passedPaperIds: JSON.parse(localStorage.getItem('siyan_pp_passed_v1') || '[]'),
            stores,
          };
          const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json;charset=utf-8' });
          const url = URL.createObjectURL(blob);
          const a = document.createElement('a');
          const ts = new Date().toISOString().slice(0, 16).replace(/[-:T]/g, '');
          a.href = url;
          a.download = `siyan-backup-${ts}.json`;
          document.body.appendChild(a);
          a.click();
          a.remove();
          URL.revokeObjectURL(url);
          toast(`已导出全站备份（共 ${total} 条记录）`, 'ok');
        } catch (err) {
          toast(`导出失败：${err?.message || err}`, 'err');
        } finally {
          exportBackupBtn.disabled = false;
          exportBackupBtn.textContent = '导出全站备份 (.json)';
        }
      },
    },
    '导出全站备份 (.json)'
  );

  const importBackupInput = h('input', {
    type: 'file',
    accept: '.json,application/json',
    style: { display: 'none' },
    onChange: async () => {
      const f = importBackupInput.files?.[0];
      importBackupInput.value = '';
      if (!f) return;
      try {
        const parsed = JSON.parse(await f.text());
        const stores = parsed?.stores || {};
        let restored = 0;
        for (const s of BACKUP_STORES) {
          const rows = Array.isArray(stores[s]) ? stores[s] : [];
          for (const row of rows) {
            if (row && typeof row === 'object') {
              await db.put(s, row).catch(() => {});
              restored += 1;
            }
          }
        }
        if (Array.isArray(parsed?.passedPaperIds)) {
          const prev = JSON.parse(localStorage.getItem('siyan_pp_passed_v1') || '[]');
          const merged = Array.from(new Set([...(Array.isArray(prev) ? prev : []), ...parsed.passedPaperIds]));
          localStorage.setItem('siyan_pp_passed_v1', JSON.stringify(merged));
        }
        toast(`已合并恢复 ${restored} 条记录（含错题与文言文精读），即将刷新`, 'ok', 2800);
        setTimeout(() => location.reload(), 700);
      } catch (err) {
        toast(`恢复失败：${err?.message || err}`, 'err');
      }
    },
  });

  const importBackupBtn = h(
    'button',
    {
      type: 'button',
      className: 'btn btn-outline btn-sm',
      onClick: () => importBackupInput.click(),
    },
    '导入恢复备份 (.json)'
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
            '将清空已保存的 API Key、模型配置以及本地答题进度缓存（公开示范题将在刷新后自动保留）。此操作不可恢复。'
          ),
          actions: [
            { label: '取消', variant: 'btn-outline' },
            {
              label: '确认清除',
              variant: 'btn-danger',
              onClick: async () => {
                settings.clearSecretsAndCache();
                await db.clear('progress');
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
        { style: { marginTop: '24px', paddingTop: '16px', borderTop: '1px dashed var(--line-2)' } },
        h('div', { style: { fontSize: '13.5px', fontWeight: 700, marginBottom: '6px' } }, '跨设备同步（电脑 ↔ 手机全站备份）'),
        h(
          'p',
          { className: 'muted', style: { fontSize: '12.5px', lineHeight: 1.6, marginBottom: '10px' } },
          '导出包含错题本、复习进度、笔记与「带我精读」文言文篇目/字词句的完整备份文件，发送到手机导入即可同步。'
        ),
        importBackupInput,
        h('div', { className: 'row', style: { gap: '8px', flexWrap: 'wrap', marginBottom: '16px' } }, exportBackupBtn, importBackupBtn),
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
