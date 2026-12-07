/**
 * 动图交互控制条播放器（APP_SPEC §7.2）
 * 播放 / 暂停按钮 + 手动拖动参数滑块 + 临界定格按钮 + 随参数实时切换的底部解说字幕
 */
import { h } from '../core/dom.js';
import { renderRichText } from '../core/tex.js';
import { icon } from '../components/icons.js';

export function mountPlayer({ containerEl, sliderCfg, playCfg, captions = [], onRender, getDescribe, defaultKeyframes = [] }) {
  const min = Number(sliderCfg?.min ?? 0);
  const max = Number(sliderCfg?.max ?? 100);
  const step = Number(sliderCfg?.step ?? 1);
  const unit = sliderCfg?.unit ?? '';
  const label = sliderCfg?.label ?? '参数';
  const durationSec = Math.max(2, Number(playCfg?.duration ?? 6));
  const loop = playCfg?.loop !== false;
  const keyframes = Array.isArray(sliderCfg?.keyframes) && sliderCfg.keyframes.length
    ? sliderCfg.keyframes
    : defaultKeyframes;

  let value = Number(sliderCfg?.initial ?? min);
  let playing = Boolean(playCfg?.autoplay);
  let rafId = null;
  let lastTs = 0;
  let lastCaptionText = '';

  const playBtn = h('button', {
    type: 'button',
    className: 'vctl-play',
    'aria-label': '播放或暂停动画',
    html: icon(playing ? 'pause' : 'play'),
  });

  const outVal = h('output', null, formatVal(value));

  const range = h('input', {
    type: 'range',
    min: String(min),
    max: String(max),
    step: String(step),
    value: String(value),
    'aria-label': label,
  });

  const keyBtns = keyframes.map((kf) =>
    h(
      'button',
      {
        type: 'button',
        className: 'vctl-key',
        title: `定格到 ${kf}${unit}`,
        onClick: () => {
          stop();
          setValue(kf);
        },
      },
      `${kf}${unit}`
    )
  );

  const subMain = h('div', { className: 'vsub-main' });
  const subLive = h('div', { className: 'vsub-live' });

  function formatVal(v) {
    const decimals = step < 1 ? Math.min(2, String(step).split('.')[1]?.length || 1) : 0;
    return `${Number(v).toFixed(decimals)}${unit}`;
  }

  function matchCaption(v) {
    if (!Array.isArray(captions) || captions.length === 0) return '';
    for (const c of captions) {
      if (Array.isArray(c.range) && c.range.length === 2) {
        if (v >= c.range[0] - 1e-6 && v <= c.range[1] + 1e-6) return c.text;
      }
    }
    return captions[captions.length - 1]?.text || '';
  }

  function syncUI() {
    const pct = max > min ? ((value - min) / (max - min)) * 100 : 0;
    range.value = String(value);
    range.style.setProperty('--p', `${Math.max(0, Math.min(100, pct))}%`);
    outVal.textContent = formatVal(value);

    // 高亮命中的关键帧定格点
    keyframes.forEach((kf, i) => {
      const near = Math.abs(value - kf) <= Math.max(step * 1.1, (max - min) * 0.015);
      keyBtns[i]?.classList.toggle('is-on', near);
    });

    // 触发画布绘制
    onRender(value);

    // 实时解说字幕
    const cap = matchCaption(value);
    const live = typeof getDescribe === 'function' ? getDescribe(value) : '';
    const mainText = cap || live || `${label} = ${formatVal(value)}`;
    if (mainText !== lastCaptionText) {
      lastCaptionText = mainText;
      subMain.innerHTML = renderRichText(mainText);
      subMain.classList.remove('is-swap');
      void subMain.offsetWidth;
      subMain.classList.add('is-swap');
    }
    subLive.textContent = cap && live ? live : '';
    subLive.style.display = cap && live ? 'block' : 'none';
  }

  function setValue(v) {
    value = Math.max(min, Math.min(max, Number(v)));
    syncUI();
  }

  function tick(ts) {
    if (!playing) return;
    if (!lastTs) lastTs = ts;
    const dt = Math.min(0.1, (ts - lastTs) / 1000);
    lastTs = ts;
    const speed = (max - min) / durationSec;
    let next = value + speed * dt;
    if (next >= max) {
      if (loop) next = min;
      else {
        next = max;
        stop();
      }
    }
    setValue(next);
    if (playing) rafId = requestAnimationFrame(tick);
  }

  function start() {
    if (playing) return;
    playing = true;
    lastTs = 0;
    if (value >= max - step * 0.5) value = min;
    playBtn.innerHTML = icon('pause');
    rafId = requestAnimationFrame(tick);
  }

  function stop() {
    playing = false;
    playBtn.innerHTML = icon('play');
    if (rafId) {
      cancelAnimationFrame(rafId);
      rafId = null;
    }
  }

  playBtn.addEventListener('click', () => (playing ? stop() : start()));
  range.addEventListener('input', () => {
    stop();
    setValue(parseFloat(range.value));
  });

  const controls = h(
    'div',
    { className: 'vctl' },
    playBtn,
    h(
      'div',
      { className: 'vctl-slider' },
      h('div', { className: 'vctl-label' }, h('span', null, label), outVal),
      range
    ),
    keyBtns.length
      ? h('div', { className: 'vctl-keys' }, h('span', { className: 'vctl-keys-label' }, '定格：'), ...keyBtns)
      : null
  );

  const subtitle = h('div', { className: 'vsub' }, subMain, subLive);

  containerEl.appendChild(controls);
  containerEl.appendChild(subtitle);

  syncUI();
  if (playing) rafId = requestAnimationFrame(tick);

  return {
    rerender: () => syncUI(),
    stop,
    destroy() {
      stop();
    },
  };
}
