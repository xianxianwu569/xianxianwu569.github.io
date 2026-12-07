/**
 * 按需可视化路由器（APP_SPEC §7）
 * visual: null -> 不画图
 * visual.type === "svg" -> 消毒内联 SVG + 读图要点
 * visual.type === "parametric" -> 8 类参数化 Canvas 模板 + 播放/暂停 + 滑块 + 实时字幕
 * visual.type === "sandbox_html" -> 隔离 iframe 沙箱 + 超时降级
 * 所有图形均带防翻车降级保护与右上角「重绘此图」（API 模式真局部重写 / 免 API 模式复制提示词或粘贴 JSON 原位替换）。
 */
import { h, copyText } from '../core/dom.js';
import { renderRichText } from '../core/tex.js';
import { settings } from '../core/settings.js';
import { buildRedrawPrompt } from '../core/prompts.js';
import { redrawVisualViaApi } from '../core/gemini.js';
import { icon } from '../components/icons.js';
import { openModal } from '../components/modal.js';
import { openLightbox } from '../components/lightbox.js';
import { toast } from '../components/toast.js';
import { sanitizeSVG } from './svg-sanitize.js';
import { getDomainPalette } from './templates/kit.js';
import { getVisualTemplate } from './templates/registry.js';
import { mountPlayer } from './player.js';
import { mountSandboxVisual } from './sandbox.js';

export function renderVisual(
  visual,
  { domain = 'mechanics', problemTitle = '', contextLabel = '配图', cleanups = [], onVisualChanged = null } = {}
) {
  if (!visual || typeof visual !== 'object') return null;

  const host = h('div');
  let curVisual = visual;
  let prevVisual = null;
  let innerCleanups = [];

  function disposeInner() {
    for (const fn of innerCleanups) {
      try { fn(); } catch { /* ignore */ }
    }
    innerCleanups = [];
  }
  cleanups.push(disposeInner);

  function mountCurrent() {
    disposeInner();
    host.innerHTML = '';
    const v = curVisual;
    const wrap = h('div', { className: 'vis' });

    const tools = h('div', { className: 'row', style: { gap: '2px' } });
    if (prevVisual) {
      tools.appendChild(
        h(
          'button',
          {
            type: 'button',
            className: 'link-btn',
            onClick: () => {
              curVisual = prevVisual;
              prevVisual = null;
              onVisualChanged?.(curVisual);
              mountCurrent();
              toast('已撤销重绘，恢复上一版图形', 'ok');
            },
          },
          '撤销重绘'
        )
      );
    }

    tools.appendChild(
      h(
        'button',
        {
          type: 'button',
          className: 'link-btn',
          onClick: () =>
            openRedrawDialog({
              visual: curVisual,
              problemTitle,
              contextLabel,
              onApply: (nextVis) => {
                prevVisual = curVisual;
                curVisual = nextVis;
                onVisualChanged?.(curVisual);
                mountCurrent();
              },
            }),
        },
        h('span', { html: icon('refresh'), style: { display: 'inline-flex' } }),
        h('span', null, '重绘此图')
      )
    );

    const isDyn = v.type === 'parametric' || v.type === 'sandbox_html';
    const typeTag = h(
      'span',
      { className: `vis-type${isDyn ? ' is-dyn' : ''}` },
      h('i', { 'aria-hidden': 'true' }),
      v.type === 'svg' ? '静态矢量图' : v.type === 'parametric' ? '交互动图（可拖滑块定格）' : '沙箱动图'
    );

    wrap.appendChild(h('div', { className: 'vis-head' }, typeTag, tools));

    function showFallback(reason) {
      wrap.appendChild(
        h(
          'div',
          { className: 'vis-fallback' },
          h('span', { html: icon('alert'), style: { display: 'inline-flex' } }),
          h(
            'div',
            null,
            h('strong', null, '已自动切换为文字图景描述（图形防翻车保护）'),
            h('div', { html: renderRichText(v.fallbackText || v.caption || reason || '图形数据暂不可用，可点击右上角「重绘此图」。') })
          )
        )
      );
    }

    try {
      if (v.type === 'svg') {
        const cleanSvg = sanitizeSVG(v.svg);
        if (!cleanSvg) {
          showFallback('SVG 格式校验未通过');
        } else {
          wrap.appendChild(
            h('div', {
              className: 'vis-svg',
              style: { cursor: 'zoom-in' },
              title: '点击放大看图',
              html: cleanSvg,
              onClick: () => openLightbox({ title: v.caption || contextLabel, svgHtml: cleanSvg }),
            })
          );
        }
      } else if (v.type === 'parametric') {
        const tpl = getVisualTemplate(v.template);
        if (!tpl) {
          showFallback(`未找到参数化模板：${v.template}`);
        } else {
          const stage = h('div', { className: 'vis-stage' });
          const canvas = h('canvas');
          stage.appendChild(canvas);
          wrap.appendChild(stage);

          const pal = getDomainPalette(domain || tpl.defaultDomain);
          const sliderCfg = v.slider || { label: '参数', min: 0, max: 100, step: 1, initial: 0 };
          const instance = tpl.create(canvas, v.params || {}, pal, sliderCfg);

          const player = mountPlayer({
            containerEl: wrap,
            sliderCfg,
            playCfg: v.play || { autoplay: false, duration: 6, loop: true },
            captions: v.captions || [],
            defaultKeyframes: typeof instance.keyframes === 'function' ? instance.keyframes() : [],
            onRender: (val) => {
              try { instance.render(val); } catch (err) { console.error('[visual render]', err); }
            },
            getDescribe: (val) => (typeof instance.describe === 'function' ? instance.describe(val) : ''),
          });

          let ro = null;
          if (typeof ResizeObserver !== 'undefined') {
            ro = new ResizeObserver(() => player.rerender());
            ro.observe(stage);
          }
          requestAnimationFrame(() => player.rerender());

          innerCleanups.push(() => {
            player.destroy();
            instance.destroy?.();
            ro?.disconnect();
          });
        }
      } else if (v.type === 'sandbox_html') {
        const stage = h('div', { className: 'vis-stage' });
        wrap.appendChild(stage);
        let player = null;
        const sb = mountSandboxVisual({
          stageEl: stage,
          html: v.html,
          initialValue: v.slider?.initial ?? 0,
          onFail: (reason) => {
            stage.remove();
            player?.destroy();
            showFallback(reason);
          },
        });
        if (v.slider) {
          player = mountPlayer({
            containerEl: wrap,
            sliderCfg: v.slider,
            playCfg: v.play || { autoplay: false, duration: 6, loop: true },
            captions: v.captions || [],
            onRender: (val) => sb.setParam(val),
          });
        }
        innerCleanups.push(() => {
          player?.destroy();
          sb.destroy();
        });
      } else {
        showFallback('未知图形类型');
      }
    } catch (err) {
      console.error('[visual-router]', err);
      showFallback(err?.message);
    }

    if (v.caption) {
      wrap.appendChild(
        h(
          'div',
          { className: 'vis-caption' },
          h('b', null, '读图要点'),
          h('span', { html: renderRichText(v.caption) })
        )
      );
    }

    host.appendChild(wrap);
  }

  mountCurrent();
  return host;
}

function openRedrawDialog({ visual, problemTitle, contextLabel, onApply }) {
  const ta = h('textarea', {
    className: 'textarea',
    rows: 3,
    placeholder: '一句话描述重绘要求，例如：“把支持力和摩擦力箭头画得更明显，并标出夹角 θ”',
  });
  const statusEl = h('div', { className: 'muted', style: { fontSize: '13px' } });

  const pasteJsonTa = h('textarea', {
    className: 'textarea',
    rows: 4,
    style: { fontFamily: 'var(--mono)', fontSize: '12px', marginTop: '6px' },
    placeholder: '免 API 模式：将 Gemini 网页版返回的新 Visual JSON 粘贴到这里替换本图…',
  });

  const isApi = settings.hasApiKey();
  const body = h(
    'div',
    { className: 'stack' },
    h(
      'p',
      { className: 'muted', style: { fontSize: '13.5px' } },
      isApi
        ? `当前目标：「${contextLabel}」。输入一句话修改要求后，直接调用 Gemini API 原地重绘（不重跑整题）。`
        : `当前为免 API 模式：可一键复制「${contextLabel}」的专用重绘提示词给 Gemini 网页版，再把新图 JSON 粘回下方原地替换。`
    ),
    ta,
    statusEl,
    !isApi
      ? h(
          'details',
          { className: 'fold' },
          h('summary', null, '粘贴新图形 JSON 立即原位替换'),
          h('div', null, pasteJsonTa)
        )
      : null
  );

  const actions = [{ label: '取消', variant: 'btn-outline' }];

  if (isApi) {
    actions.push({
      label: 'API 原位重绘',
      variant: 'btn-primary',
      autoClose: false,
      onClick: async (close) => {
        statusEl.textContent = '正在请求 Gemini API 局部重绘图形…';
        const res = await redrawVisualViaApi({
          problemTitle,
          contextLabel,
          currentVisual: visual,
          instruction: ta.value.trim(),
        });
        if (!res.ok) {
          statusEl.textContent = `重绘失败：${res.error}`;
          statusEl.style.color = 'var(--err)';
          return false;
        }
        onApply?.(res.visual);
        toast('已完成原位局部重绘！如需回退可点图形右上角「撤销重绘」', 'ok', 3400);
        close();
      },
    });
  } else {
    actions.push({
      label: '复制重绘提示词',
      variant: 'btn-soft',
      autoClose: false,
      onClick: async () => {
        const prompt = buildRedrawPrompt({
          problemTitle,
          contextLabel,
          currentVisual: visual,
          instruction: ta.value.trim(),
        });
        const ok = await copyText(prompt);
        toast(ok ? '已复制「重绘此图」专用提示词' : '复制失败', ok ? 'ok' : 'err');
        return false;
      },
    });
    actions.push({
      label: '应用粘贴的新图 JSON',
      variant: 'btn-primary',
      autoClose: false,
      onClick: (close) => {
        const raw = pasteJsonTa.value.trim();
        if (!raw) {
          toast('请先展开下方折叠框并粘贴新图形 JSON', 'err');
          return false;
        }
        try {
          const clean = raw.replace(/```(?:json|JSON)?\s*([\s\S]*?)```/, '$1').trim();
          const obj = JSON.parse(clean);
          if (!obj || !['svg', 'parametric', 'sandbox_html'].includes(obj.type)) {
            throw new Error('缺少合法的 type 字段');
          }
          onApply?.(obj);
          toast('已原地替换新图形！', 'ok');
          close();
        } catch (err) {
          toast(`图形 JSON 解析失败：${err.message}`, 'err');
          return false;
        }
      },
    });
  }

  openModal({ title: '重绘此图', body, actions });
}
