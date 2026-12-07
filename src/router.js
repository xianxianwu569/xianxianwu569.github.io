/**
 * 极简 Hash 路由器（支持视图卸载 cleanup，切换页面自动停止一切动图 rAF）
 */
import { clear } from './core/dom.js';

export function createRouter(viewEl, routes) {
  let currentCleanup = null;
  let navSeq = 0;

  function parseHash() {
    const raw = (location.hash || '#/').replace(/^#/, '');
    const path = raw.startsWith('/') ? raw : `/${raw}`;
    return path.split('?')[0];
  }

  function matchRoute(path) {
    for (const r of routes) {
      const m = path.match(r.pattern);
      if (m) return { route: r, params: m.groups || {} };
    }
    return { route: routes[0], params: {} };
  }

  async function render() {
    const seq = ++navSeq;
    if (typeof currentCleanup === 'function') {
      try { currentCleanup(); } catch (e) { console.error('[router cleanup]', e); }
      currentCleanup = null;
    }

    const path = parseHash();
    const { route, params } = matchRoute(path);
    const decoded = {};
    for (const [k, v] of Object.entries(params)) {
      decoded[k] = decodeURIComponent(v);
    }

    clear(viewEl);
    window.scrollTo({ top: 0, behavior: 'instant' });

    try {
      const cleanup = await route.render(viewEl, decoded);
      if (seq !== navSeq) {
        if (typeof cleanup === 'function') cleanup();
        return;
      }
      currentCleanup = cleanup || null;
    } catch (err) {
      console.error('[router render]', err);
      viewEl.innerHTML = `<div class="container" style="padding-top:48px"><div class="card empty-card"><h2>页面加载异常</h2><p>${String(err?.message || err)}</p><a href="#/" class="btn btn-primary">返回首页</a></div></div>`;
    }
  }

  window.addEventListener('hashchange', render);
  return { start: render };
}
