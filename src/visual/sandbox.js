/**
 * 隔离沙箱动画运行器（APP_SPEC §7）
 * 仅授予 sandbox="allow-scripts"（不给 allow-same-origin），
 * 通过 postMessage 同步滑块参数，3 秒内未收到 ready 心跳则自动回调 onFail 降级。
 */
import { h } from '../core/dom.js';

export function mountSandboxVisual({ stageEl, html, initialValue = 0, onFail }) {
  const token = `sb-${Math.random().toString(36).slice(2, 9)}`;
  let settled = false;

  const bridgeScript = `<script>
    (function(){
      var TOKEN = ${JSON.stringify(token)};
      window.addEventListener('error', function(e){
        parent.postMessage({ token: TOKEN, type: 'error', msg: String(e.message || 'script error') }, '*');
      });
      window.addEventListener('message', function(e){
        if (e.data && e.data.token === TOKEN && e.data.type === 'param') {
          if (typeof window.onParamChange === 'function') {
            try { window.onParamChange(e.data.value); } catch (err) {
              parent.postMessage({ token: TOKEN, type: 'error', msg: String(err) }, '*');
            }
          }
        }
      });
      window.addEventListener('DOMContentLoaded', function(){
        parent.postMessage({ token: TOKEN, type: 'ready' }, '*');
        if (typeof window.onParamChange === 'function') {
          try { window.onParamChange(${JSON.stringify(initialValue)}); } catch (err) {}
        }
      });
    })();
  <\/script>`;

  const srcdoc = `<!doctype html><html><head><meta charset="utf-8"><style>
    html,body{margin:0;padding:0;width:100%;height:100%;overflow:hidden;background:#FCFBF8;font-family:system-ui,sans-serif;color:#1E2E26;}
    canvas,svg{display:block;max-width:100%;max-height:100%;margin:0 auto;}
  </style>${bridgeScript}</head><body>${html || ''}</body></html>`;

  const iframe = h('iframe', {
    sandbox: 'allow-scripts',
    srcdoc,
    title: '沙箱动态图示',
    style: { width: '100%', height: '280px' },
  });

  const onMessage = (e) => {
    if (!e.data || e.data.token !== token) return;
    if (e.data.type === 'ready') {
      settled = true;
      clearTimeout(watchdog);
    } else if (e.data.type === 'error') {
      if (!settled) {
        settled = true;
        clearTimeout(watchdog);
        onFail?.(e.data.msg || '沙箱脚本异常');
      }
    }
  };

  window.addEventListener('message', onMessage);

  const watchdog = setTimeout(() => {
    if (!settled) {
      settled = true;
      onFail?.('沙箱加载超时（3s），已自动降级为文字描述');
    }
  }, 3000);

  stageEl.appendChild(iframe);

  return {
    setParam(val) {
      try {
        iframe.contentWindow?.postMessage({ token, type: 'param', value: val }, '*');
      } catch {
        // ignore
      }
    },
    destroy() {
      clearTimeout(watchdog);
      window.removeEventListener('message', onMessage);
      iframe.remove();
    },
  };
}
