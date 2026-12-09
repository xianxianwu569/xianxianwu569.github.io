/**
 * 顶部固定栏（APP_SPEC §2.1）
 * 左侧：「剥茧自学台」回首页 + 「我的题库」（带已存题数角标）
 * 右侧：当前模式状态胶囊（API 直传 / 免 API 粘贴）+ 设置齿轮按钮
 */
import { h, clear } from '../core/dom.js';
import { bus } from '../core/bus.js';
import { settings } from '../core/settings.js';
import { db } from '../core/db.js';
import { countClassicalDue } from '../core/classical.js';
import { foregroundOnly } from '../core/review-enroll.js';
import { icon } from './icons.js';
import { openSettingsDrawer } from './settings-drawer.js?v=2';

export function mountTopbar(rootEl) {
  let problemCount = 0;
  let classicalDue = 0;

  async function refreshCount() {
    try {
      const [problems, cs] = await Promise.all([db.getAll('problems'), countClassicalDue()]);
      // 顶栏「我的题库」角标只计前台题，后台储备题不计入
      problemCount = foregroundOnly(problems).length;
      classicalDue = cs.day0Due;
    } catch {
      problemCount = 0;
      classicalDue = 0;
    }
    render();
  }

  function render() {
    const isApi = settings.hasApiKey();
    const hash = location.hash || '#/';
    const onLibrary = hash.startsWith('#/library');
    const onRead = hash.startsWith('#/read');

    clear(rootEl);

    const modeBtn = h(
      'button',
      {
        type: 'button',
        className: `mode-pill${isApi ? ' is-api' : ''}`,
        title: isApi ? '当前已配置 API Key（点击修改设置）' : '未配置 API Key，使用免 API 粘贴模式（点击配置）',
        onClick: () => openSettingsDrawer(),
      },
      h('span', { className: 'dot', 'aria-hidden': 'true' }),
      h('span', { className: 'mode-long' }, isApi ? 'API 直传' : '免 API 粘贴'),
      h('span', { className: 'mode-short' }, isApi ? 'API' : '免API')
    );

    const gearBtn = h('button', {
      type: 'button',
      className: 'gear-btn',
      'aria-label': '打开设置抽屉',
      title: '设置',
      html: icon('gear'),
      onClick: () => openSettingsDrawer(),
    });

    rootEl.appendChild(
      h(
        'div',
        { className: 'container topbar-inner' },
        h(
          'div',
          { className: 'topbar-left' },
          h(
            'a',
            { href: '#/', className: 'brand', 'aria-label': '思彦自学台首页' },
            h('span', { className: 'brand-mark', html: icon('leaf'), style: { color: '#F6F5F0' } }),
            h('span', null, '思彦自学', h('span', { className: 'brand-desktop-tail' }, '台'))
          ),
          h(
            'a',
            { href: '#/library', className: `nav-link${onLibrary ? ' is-active' : ''}` },
            '错题库',
            h('span', { className: 'badge', 'aria-label': `已存 ${problemCount} 题` }, String(problemCount))
          ),
          h(
            'a',
            { href: '#/read', className: `nav-link${onRead ? ' is-active' : ''}` },
            '精读',
            classicalDue > 0 ? h('span', { className: 'badge badge-warm', 'aria-label': `今日待刷 ${classicalDue} 条` }, String(classicalDue)) : null
          )
        ),
        h('div', { className: 'topbar-right' }, modeBtn, gearBtn)
      )
    );
  }

  bus.on('settings:change', render);
  bus.on('db:problems-changed', refreshCount);
  bus.on('db:classical-changed', refreshCount);
  window.addEventListener('hashchange', render);

  render();
  refreshCount();
}
