/**
 * 精析页双栏响应式骨架（APP_SPEC §5.1 / §6 / §8 / §10.2 / §10.3）
 * - ≥ 1024px：左栏（39% 粘性独立滚动）放原题卡 / 白板 / 定向修订；右栏（61%）放主体互动区
 * - < 1024px：上下单栏，底部提供呼出「定向意见修订」抽屉按钮
 * - 顶栏右侧集成「打印 / 存 PDF」「导出离线 HTML」「查看验算稿」
 */
import { h } from '../../core/dom.js';
import { getDomainConfig, getTypeLabel, inferSubject, getSubjectLabel } from '../../core/schema.js';
import { exportOfflineHtml } from '../../core/offline-export.js';
import { openProblemsPrintModal } from '../../core/print-engine.js';
import { formatSize } from '../../core/image-utils.js';
import { icon } from '../../components/icons.js';
import { toast } from '../../components/toast.js';
import { createRevisePanel, openReviseSheet } from '../../components/revise-panel.js';
import { openVerifyModal } from './verify-sheet.js';
import { createNoteRefPills } from './note-refs.js';

export function createSplitLayout({
  problemData,
  leftBlocks = [],
  rightBlocks = [],
  cleanups = [],
  canUndo = false,
  onApplyProblem = null,
  onUndo = null,
}) {
  const { meta } = problemData;
  const domainCfg = getDomainConfig(meta.domain);
  const typeLabel = getTypeLabel(meta.type);

  const reviseOpts = { problemData, canUndo, onApplyProblem, onUndo };
  const revisePanel = createRevisePanel(reviseOpts);
  cleanups.push(() => revisePanel._cleanup?.());

  const mobileReviseBtn = h(
    'button',
    {
      type: 'button',
      className: 'btn btn-outline btn-block revise-open-btn',
      onClick: () => openReviseSheet(reviseOpts),
    },
    h('span', { html: icon('edit'), style: { display: 'inline-flex' } }),
    h('span', null, '对讲解有修改意见？打开「定向意见修订」')
  );

  const printBtn = h(
    'button',
    {
      type: 'button',
      className: 'link-btn',
      'data-testid': 'learn-print-btn',
      title: 'A4 空白重做版 / 含解答复盘版打印与 PDF 导出',
      onClick: () => openProblemsPrintModal([{ id: meta.id, data: problemData }]),
    },
    h('span', { html: icon('list'), style: { display: 'inline-flex' } }),
    h('span', null, 'A4 打印')
  );

  const offlineBtn = h(
    'button',
    {
      type: 'button',
      className: 'link-btn',
      'data-testid': 'export-offline-btn',
      title: '导出单个自包含离线 HTML 文件，免联网免 API 永久复习',
      onClick: async () => {
        offlineBtn.disabled = true;
        try {
          const { filename, size } = await exportOfflineHtml(problemData);
          toast(`已导出离线单文件：${filename}（${formatSize(size)}）`, 'ok', 4000);
        } catch (err) {
          console.error('[offline-export]', err);
          toast(`离线 HTML 导出失败：${err?.message || err}`, 'err');
        } finally {
          offlineBtn.disabled = false;
        }
      },
    },
    h('span', { html: icon('copy'), style: { display: 'inline-flex' } }),
    h('span', null, '导出离线 HTML')
  );

  const verifyBtn = h(
    'button',
    {
      type: 'button',
      className: 'link-btn',
      title: '查看 AI 前置硬验算草稿（默认对学生隐藏）',
      onClick: () => openVerifyModal(problemData),
    },
    h('span', { html: icon('shield'), style: { display: 'inline-flex' } }),
    h('span', null, '查看验算稿')
  );

  const kbRefPills = createNoteRefPills(problemData.knowledgeRefs);

  const page = h(
    'div',
    { className: 'learn', dataset: { domain: meta.domain } },
    h(
      'div',
      { className: 'container learn-container' },
      h(
        'div',
        { className: 'learn-head no-print' },
        h(
          'div',
          { className: 'row', style: { gap: '12px', flexWrap: 'wrap' } },
          h('a', { href: '#/', className: 'back-link' }, h('span', { html: icon('arrowLeft'), style: { display: 'inline-flex' } }), '返回首页'),
          meta?.id
            ? h('a', { href: `#/library/problem/${encodeURIComponent(meta.id)}`, className: 'back-link' }, '返回错题四格解析')
            : null
        ),
        h('div', { className: 'learn-head-tools' }, printBtn, offlineBtn, verifyBtn)
      ),
      h(
        'div',
        { className: 'learn-title-row' },
        h(
          'div',
          { style: { flex: '1 1 360px', minWidth: 0 } },
          h('h1', { className: 'learn-title' }, meta.title),
          h(
            'div',
            { className: 'learn-tags' },
            h('span', { className: 'pill pill-pine' }, getSubjectLabel(inferSubject(problemData))),
            h('span', { className: 'pill pill-apricot' }, domainCfg.label),
            h('span', { className: 'pill' }, typeLabel),
            ...(meta.modules || []).map((m) => h('span', { className: 'pill' }, m)),
            meta.isDemo ? h('span', { className: 'pill pill-line' }, '零配置公开示范题') : null
          ),
          kbRefPills ? h('div', { style: { marginTop: '6px' } }, kbRefPills) : null
        )
      ),
      h(
        'div',
        { className: 'learn-grid' },
        h('aside', { className: 'learn-left' }, ...leftBlocks, revisePanel),
        h('div', { className: 'learn-right' }, ...rightBlocks, mobileReviseBtn)
      )
    )
  );

  return page;
}
