/**
 * 定向意见修订区（APP_SPEC §8.1）
 * - 支持文字修改意见 + 可选参考图/手写草稿上传与 Ctrl+V 粘贴（自动压缩）
 * - API 模式：直连 Gemini 原地局部更新当前题目 JSON，自动保留版本历史并支持「撤销至上一版本」
 * - 免 API 模式：一键生成修订提示词并复制 + 折叠槽粘贴新版 JSON 覆盖更新（同样支持撤销）
 */
import { h, copyText } from '../core/dom.js';
import { settings } from '../core/settings.js';
import { bus } from '../core/bus.js';
import { buildRevisePrompt } from '../core/prompts.js';
import { compressImage } from '../core/image-utils.js';
import { safeParsePhysicsJSON } from '../core/safe-json.js';
import { reviseProblemViaApi } from '../core/gemini.js';
import { icon } from './icons.js';
import { toast } from './toast.js';

export function createRevisePanel({ problemData, canUndo = false, onApplyProblem = null, onUndo = null } = {}) {
  let draftImg = null; // { url, blob }
  let busy = false;

  const ta = h('textarea', {
    className: 'textarea',
    rows: 3,
    'data-testid': 'revise-input',
    placeholder: '写下你的修订要求，例如：“C 选项补充几何速解法”“第 2 步改用动量定理推导”…',
  });

  const fileInput = h('input', {
    type: 'file',
    accept: 'image/*',
    className: 'sr-only',
  });

  const imgPreviewSlot = h('div', {
    className: 'revise-paste',
    tabindex: '0',
    title: '点击选择参考图，或聚焦后按 Ctrl+V 粘贴手写草稿',
  });

  function renderSlot() {
    imgPreviewSlot.innerHTML = '';
    if (draftImg) {
      imgPreviewSlot.appendChild(h('img', { src: draftImg.url, alt: '参考草稿图' }));
      imgPreviewSlot.appendChild(h('span', { className: 'grow muted' }, '已附带 1 张手写草稿 / 参考图（已压缩）'));
      imgPreviewSlot.appendChild(
        h(
          'button',
          {
            type: 'button',
            className: 'btn btn-ghost btn-sm',
            onClick: (e) => {
              e.stopPropagation();
              URL.revokeObjectURL(draftImg.url);
              draftImg = null;
              renderSlot();
            },
          },
          '移除'
        )
      );
    } else {
      imgPreviewSlot.appendChild(h('span', { html: icon('image'), style: { width: '18px', height: '18px', display: 'inline-flex' } }));
      imgPreviewSlot.appendChild(h('span', null, '可选：点击上传或 Ctrl+V 粘贴手写草稿 / 参考图'));
    }
  }

  async function attachFile(file) {
    if (!file || !file.type.startsWith('image/')) return;
    try {
      const c = await compressImage(file);
      if (draftImg?.url) URL.revokeObjectURL(draftImg.url);
      draftImg = { blob: c.blob, url: URL.createObjectURL(c.blob) };
      renderSlot();
      toast('已附带手写草稿 / 参考图', 'ok');
    } catch (err) {
      toast(err.message, 'err');
    }
  }

  imgPreviewSlot.addEventListener('click', () => fileInput.click());
  fileInput.addEventListener('change', () => {
    if (fileInput.files?.[0]) attachFile(fileInput.files[0]);
    fileInput.value = '';
  });
  imgPreviewSlot.addEventListener('paste', (e) => {
    const item = Array.from(e.clipboardData?.items || []).find((it) => it.type.startsWith('image/'));
    if (item) {
      e.preventDefault();
      attachFile(item.getAsFile());
    }
  });

  const submitBtn = h('button', { type: 'button', className: 'btn btn-primary btn-sm', 'data-testid': 'revise-submit' });
  const undoBtn = canUndo
    ? h(
        'button',
        {
          type: 'button',
          className: 'btn btn-outline btn-sm',
          'data-testid': 'revise-undo',
          onClick: () => onUndo?.(),
        },
        '撤销至上一版本'
      )
    : null;

  // 免 API 模式：粘贴新版 JSON 覆盖更新折叠槽
  const pasteJsonTa = h('textarea', {
    className: 'textarea',
    rows: 4,
    style: { fontFamily: 'var(--mono)', fontSize: '12px', marginTop: '6px' },
    placeholder: '将 Gemini 网页版返回的新版完整 JSON 粘贴到这里，立即原地覆盖更新…',
  });
  const applyPasteBtn = h(
    'button',
    {
      type: 'button',
      className: 'btn btn-soft btn-sm',
      style: { marginTop: '8px' },
      onClick: () => {
        const parsed = safeParsePhysicsJSON(pasteJsonTa.value);
        if (!parsed.ok) {
          toast(parsed.error, 'err', 4200);
          return;
        }
        parsed.data.meta.id = problemData.meta.id;
        parsed.data.meta.isDemo = problemData.meta.isDemo;
        parsed.data.problem.originalImage = problemData.problem.originalImage || null;
        onApplyProblem?.(parsed.data);
        toast('已应用新版 JSON 并保留上一版本可随时撤销', 'ok');
      },
    },
    '应用新版 JSON 覆盖更新'
  );
  const pasteFold = h(
    'details',
    { className: 'fold', style: { marginTop: '8px', borderTop: '1px dashed var(--line)', paddingTop: '4px' } },
    h('summary', null, '免 API 粘贴新版 JSON 覆盖本页'),
    h('div', { style: { paddingBottom: '4px' } }, pasteJsonTa, applyPasteBtn)
  );

  function syncBtnLabel() {
    const isApi = settings.hasApiKey();
    submitBtn.disabled = busy;
    if (busy) {
      submitBtn.textContent = 'API 局部修订中…';
      return;
    }
    submitBtn.innerHTML = isApi
      ? `${icon('spark')}<span>提交定向修订</span>`
      : `${icon('copy')}<span>生成修订提示词并复制</span>`;
    pasteFold.style.display = isApi ? 'none' : 'block';
  }

  submitBtn.addEventListener('click', async () => {
    const text = ta.value.trim();
    if (!text) {
      toast('请先输入你希望修改或补充的意见', 'err');
      ta.focus();
      return;
    }
    if (!settings.hasApiKey()) {
      const prompt = buildRevisePrompt({ problemData, instruction: text });
      const ok = await copyText(prompt);
      toast(ok ? '已复制定向修订提示词！发给 Gemini 网页版后，可在下方展开粘贴覆盖更新' : '复制失败，请重试', ok ? 'ok' : 'err', 3800);
      pasteFold.open = true;
      return;
    }

    busy = true;
    syncBtnLabel();
    const res = await reviseProblemViaApi({
      problemData,
      instruction: text,
      imageBlob: draftImg?.blob || null,
    });
    busy = false;
    syncBtnLabel();

    if (!res.ok) {
      toast(res.error || '修订失败', 'err', 5000);
      return;
    }
    onApplyProblem?.(res.data);
    toast('已完成原地局部修订！若不满意可点击「撤销至上一版本」', 'ok', 3800);
  });

  renderSlot();
  syncBtnLabel();
  const unsub = bus.on('settings:change', syncBtnLabel);

  const panel = h(
    'section',
    { className: 'card revise-panel' },
    h(
      'div',
      { className: 'card-pad' },
      h('h3', { className: 'revise-title' }, h('span', { html: icon('edit') }), '定向意见修订'),
      h('p', { className: 'revise-desc' }, '对某一步推导或某个选项不满意？写下修改意见，局部精修而不推倒重来。'),
      ta,
      fileInput,
      imgPreviewSlot,
      h('div', { className: 'revise-actions' }, undoBtn, submitBtn),
      pasteFold
    )
  );

  panel._cleanup = () => {
    unsub();
    if (draftImg?.url) URL.revokeObjectURL(draftImg.url);
  };
  return panel;
}

/**
 * 手机端底部呼出修订抽屉
 */
export function openReviseSheet(opts) {
  const root = document.getElementById('overlay-root') || document.body;
  const scrim = h('div', { className: 'scrim' });
  const panel = createRevisePanel({
    ...opts,
    onApplyProblem: (newData) => {
      close();
      opts.onApplyProblem?.(newData);
    },
    onUndo: () => {
      close();
      opts.onUndo?.();
    },
  });
  panel.style.border = '0';
  panel.style.boxShadow = 'none';
  panel.style.background = 'transparent';

  const sheet = h(
    'div',
    { className: 'sheet', role: 'dialog', 'aria-modal': 'true', 'aria-label': '定向意见修订' },
    h(
      'div',
      { className: 'drawer-head' },
      h('h3', { className: 'drawer-title' }, '定向意见修订'),
      h('button', { type: 'button', className: 'btn btn-ghost btn-icon', 'aria-label': '关闭', html: icon('close'), onClick: close })
    ),
    h('div', { className: 'drawer-body', style: { padding: '10px 14px 24px' } }, panel)
  );

  function close() {
    scrim.classList.remove('is-open');
    sheet.classList.remove('is-open');
    setTimeout(() => {
      panel._cleanup?.();
      scrim.remove();
      sheet.remove();
    }, 260);
  }

  scrim.addEventListener('click', close);
  root.appendChild(scrim);
  root.appendChild(sheet);
  requestAnimationFrame(() => {
    scrim.classList.add('is-open');
    sheet.classList.add('is-open');
  });
}
