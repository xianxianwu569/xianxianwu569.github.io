/**
 * 右下角悬浮「卡壳追问」苏格拉底多轮对话抽屉（APP_SPEC §8.2）
 * - API 模式：自动携带当前题目与聚焦步骤上下文，多轮苏格拉底引导（支持 KaTeX 渲染）
 * - 免 API 模式：一键复制当前步骤上下文与苏格拉底提问模板
 */
import { h, copyText } from '../core/dom.js';
import { settings } from '../core/settings.js';
import { bus } from '../core/bus.js';
import { buildAskPrompt } from '../core/prompts.js';
import { askSocraticViaApi } from '../core/gemini.js';
import { renderRichText } from '../core/tex.js';
import { icon } from './icons.js';
import { toast } from './toast.js';

export function mountAskDrawer(problemData) {
  const root = document.getElementById('overlay-root') || document.body;
  let isOpen = false;
  let sending = false;
  let currentContext = '整道题的解题思路';
  const messages = [];
  let abortCtrl = null;

  const fab = h(
    'button',
    {
      type: 'button',
      className: 'fab no-print',
      'aria-label': '打开卡壳追问',
      'data-testid': 'ask-fab',
      onClick: () => open(),
    },
    h('span', { html: icon('chat'), style: { display: 'inline-flex' } }),
    h('span', null, '卡壳追问')
  );

  const scrim = h('div', { className: 'scrim hidden', onClick: () => close() });
  const ctxPill = h('div', { className: 'pill pill-pine', style: { maxWidth: '100%', overflow: 'hidden', textOverflow: 'ellipsis' } });
  const msgList = h('div', { className: 'stack', style: { paddingBottom: '12px', display: 'flex', flexDirection: 'column', gap: '10px' } });
  const drawerBody = h('div', { className: 'drawer-body', style: { padding: '12px 16px' } }, h('div', { style: { marginBottom: '12px' } }, ctxPill), msgList);

  const input = h('textarea', {
    className: 'textarea',
    rows: 2,
    style: { minHeight: '62px' },
    'data-testid': 'ask-input',
    placeholder: '写下你卡住的地方，例如：“为什么这一步可以忽略摩擦？”（Ctrl+Enter 发送）',
  });

  const actionBtn = h('button', { type: 'button', className: 'btn btn-primary btn-sm', 'data-testid': 'ask-send' });
  const clearBtn = h(
    'button',
    {
      type: 'button',
      className: 'btn btn-ghost btn-sm',
      style: { display: 'none' },
      onClick: () => {
        messages.length = 0;
        renderMessages();
      },
    },
    '清空对话'
  );

  function renderMessages() {
    msgList.innerHTML = '';
    clearBtn.style.display = messages.length ? 'inline-flex' : 'none';
    if (messages.length === 0) {
      msgList.appendChild(
        h(
          'div',
          {
            className: 'card',
            style: { padding: '14px', background: 'var(--paper-2)', fontSize: '13.5px', color: 'var(--ink-2)', lineHeight: 1.75 },
          },
          h('strong', { style: { color: 'var(--ink)', display: 'block', marginBottom: '4px' } }, '苏格拉底启发式答疑'),
          '不会直接甩出冷冰冰的完整解答，而是顺着你卡住的这一步，反问一个能帮你打通思路的关键问题。'
        )
      );
      return;
    }
    for (const m of messages) {
      const bubble = h('div', {
        style: {
          padding: '10px 14px',
          borderRadius: '12px',
          fontSize: '13.5px',
          lineHeight: 1.78,
          background: m.role === 'user' ? 'var(--pine-soft)' : m.isError ? 'var(--err-bg)' : '#fff',
          border: `1px solid ${m.isError ? '#F1D3D3' : 'var(--line)'}`,
          color: m.isError ? 'var(--err)' : 'var(--ink)',
          alignSelf: m.role === 'user' ? 'flex-end' : 'flex-start',
          maxWidth: '92%',
        },
      });
      bubble.innerHTML = renderRichText(m.text);
      msgList.appendChild(bubble);
    }
    if (sending) {
      msgList.appendChild(
        h('div', { style: { padding: '10px 14px', borderRadius: '12px', fontSize: '13px', color: 'var(--ink-3)', background: '#fff', border: '1px dashed var(--line-2)', alignSelf: 'flex-start' } }, '教练正在顺着这一步构思引导问题…')
      );
    }
    requestAnimationFrame(() => { drawerBody.scrollTop = drawerBody.scrollHeight; });
  }

  function syncMode() {
    ctxPill.textContent = `当前聚焦：${currentContext}`;
    const isApi = settings.hasApiKey();
    actionBtn.disabled = sending;
    if (sending) {
      actionBtn.textContent = '思考中…';
      return;
    }
    actionBtn.innerHTML = isApi
      ? `${icon('spark')}<span>发送追问</span>`
      : `${icon('copy')}<span>复制上下文与提问模板</span>`;
  }

  async function handleSubmit() {
    if (sending) return;
    const q = input.value.trim() || '这一步为什么能这样列式？物理依据是什么？';
    if (!settings.hasApiKey()) {
      const prompt = buildAskPrompt({ problemData, stepContext: currentContext, question: q });
      const ok = await copyText(prompt);
      toast(ok ? '已复制当前步骤上下文与苏格拉底提问模板，可直接发给 Gemini 网页版' : '复制失败', ok ? 'ok' : 'err', 3600);
      return;
    }

    const historySnapshot = messages.filter((m) => !m.isError).slice(-10);
    messages.push({ role: 'user', text: q });
    input.value = '';
    sending = true;
    syncMode();
    renderMessages();

    abortCtrl = new AbortController();
    const res = await askSocraticViaApi({
      problemData,
      stepContext: currentContext,
      history: historySnapshot,
      question: q,
      signal: abortCtrl.signal,
    });

    sending = false;
    abortCtrl = null;
    if (res.ok) {
      messages.push({ role: 'assistant', text: res.reply });
    } else {
      messages.push({ role: 'assistant', text: `追问请求失败：${res.error}`, isError: true });
    }
    syncMode();
    renderMessages();
  }

  actionBtn.addEventListener('click', handleSubmit);
  input.addEventListener('keydown', (e) => {
    if ((e.ctrlKey || e.metaKey) && e.key === 'Enter') {
      e.preventDefault();
      handleSubmit();
    }
  });

  const sheet = h(
    'aside',
    { className: 'sheet sheet-float no-print', role: 'dialog', 'aria-label': '卡壳追问' },
    h(
      'div',
      { className: 'drawer-head' },
      h('h3', { className: 'drawer-title' }, '卡壳追问'),
      h('div', { className: 'row', style: { gap: '4px' } }, clearBtn, h('button', { type: 'button', className: 'btn btn-ghost btn-icon', 'aria-label': '关闭追问', html: icon('close'), onClick: () => close() }))
    ),
    drawerBody,
    h(
      'div',
      { className: 'drawer-foot', style: { padding: '12px 16px' } },
      input,
      h('div', { className: 'row-between', style: { marginTop: '8px' } },
        h('span', { className: 'faint', style: { fontSize: '12px' } }, '点任意步骤「追问这一步」切换焦点'),
        actionBtn
      )
    )
  );

  function open(ctxLabel = null) {
    if (ctxLabel) currentContext = ctxLabel;
    syncMode();
    renderMessages();
    isOpen = true;
    if (window.innerWidth < 761) {
      scrim.classList.remove('hidden');
      requestAnimationFrame(() => scrim.classList.add('is-open'));
    }
    sheet.classList.add('is-open');
    fab.classList.add('hidden');
  }

  function close() {
    isOpen = false;
    scrim.classList.remove('is-open');
    sheet.classList.remove('is-open');
    fab.classList.remove('hidden');
    setTimeout(() => {
      if (!isOpen) scrim.classList.add('hidden');
    }, 240);
  }

  const unsub = bus.on('settings:change', syncMode);
  root.appendChild(scrim);
  root.appendChild(sheet);
  root.appendChild(fab);
  syncMode();

  return {
    open,
    close,
    destroy() {
      unsub();
      abortCtrl?.abort();
      scrim.remove();
      sheet.remove();
      fab.remove();
    },
  };
}
