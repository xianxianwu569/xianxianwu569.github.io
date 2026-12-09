/**
 * 单题留档卡片（APP_SPEC §9.1）：返回 / 删除该题 / 知识点胶囊 / 原始文件区块 / 查看上传原件 / 查看提取文字 OCR / 重排题面 / 直达精析
 */
import { h, stripLeadingQuestionIndex } from '../../core/dom.js';
import { db } from '../../core/db.js';
import { getDomainConfig, getTypeLabel } from '../../core/schema.js';
import { renderRichText } from '../../core/tex.js';
import { formatSize } from '../../core/image-utils.js';
import { classifyBoards } from '../../core/boards.js';
import { isDue, fmtDate, scheduleOf } from '../../core/review.js';
import { icon } from '../../components/icons.js';
import { toast } from '../../components/toast.js';
import { openModal } from '../../components/modal.js';
import { openLightbox } from '../../components/lightbox.js';
import { openProblemsPrintModal } from '../../core/print-engine.js';
import { exportOfflineHtml } from '../../core/offline-export.js';
import { loadWeaknessStats, getWarningsForProblem } from '../../core/weakness-stats.js';
import { buildQueryFromProblem } from '../../core/past-papers.js';
import { openLadderPracticeModal } from './similar-card.js?v=7';
import { resetAnswerAndMistakes, hasResettableContent } from '../../core/answer-reset.js';
import { undoLastCheckin } from '../../core/review-undo.js';
import { hasSnapshot } from '../../core/review-snapshot.js';
import { refreshCurrentView } from '../../core/view-refresh.js';

export async function renderProblemDetailView(rootEl, { id }) {
  const rec = await db.get('problems', id);
  const urls = [];

  if (!rec) {
    rootEl.appendChild(
      h('div', { className: 'container', style: { paddingTop: '48px' } }, h('div', { className: 'card empty-card' }, h('h2', null, '未找到这道题'), h('p', null, '它可能已被删除。'), h('a', { href: '#/library/bank', className: 'btn btn-primary' }, '返回我的题库')))
    );
    return () => {};
  }

  const data = rec.data;
  const rev = await db.get('reviews', id);
  const progress = await db.get('progress', id);
  const fileRecs = [];
  const seenImg = new Set();
  for (const f of rec.files || []) {
    const im = await db.get('images', f.id);
    if (im?.blob) {
      seenImg.add(f.id);
      fileRecs.push({ meta: f, blob: im.blob, url: URL.createObjectURL(im.blob) });
    }
  }
  // 向后兼容：若早期记录仅写入 originalImage 或按 problemId 存在图片，也自动补齐
  if (fileRecs.length === 0) {
    const allImgs = await db.getAll('images').catch(() => []);
    for (const im of allImgs) {
      if ((im.problemId === id || im.id === data?.problem?.originalImage) && im.blob && !seenImg.has(im.id)) {
        seenImg.add(im.id);
        fileRecs.push({ meta: { id: im.id, name: im.name || 'original.jpg', size: im.size || im.blob.size }, blob: im.blob, url: URL.createObjectURL(im.blob) });
      }
    }
  }
  fileRecs.forEach((f) => urls.push(f.url));

  const boards = [...classifyBoards(rec)];
  const modules = (data?.meta?.modules || []).filter((m) => !boards.includes(m));

  // 原始文件（数据库留档）
  const fileBlock = h(
    'div',
    { className: 'file-block', 'data-testid': 'file-block' },
    h('div', { className: 'file-block-title' }, '原始文件（数据库留档）'),
    fileRecs.length
      ? h(
          'div',
          { className: 'file-list' },
          ...fileRecs.map((f) =>
            h(
              'a',
              { className: 'file-row', href: f.url, download: f.meta.name, 'data-testid': 'file-download' },
              h('span', { className: 'file-dl' }, '↓'),
              h('span', { className: 'file-name' }, f.meta.name),
              h('span', { className: 'file-info' }, `图片 · ${formatSize(f.blob.size)}`)
            )
          )
        )
      : h('p', { className: 'muted', style: { fontSize: '13.5px' } }, rec.isDemo ? '这是内置公开示范题，题面为内置示意图，没有上传原件。' : '这道题没有保存上传原件。')
  );

  const originalFold = h(
    'details',
    { className: 'fold', 'data-testid': 'fold-original' },
    h('summary', null, '查看上传原件（已存数据库，上方链接可直接下载）'),
    h(
      'div',
      { className: 'fold-body' },
      fileRecs.length
        ? h('div', { className: 'orig-grid' }, ...fileRecs.map((f) => h('button', { type: 'button', className: 'orig-thumb', title: f.meta.name, onClick: () => openLightbox({ title: f.meta.name, imgSrc: f.url }) }, h('img', { src: f.url, alt: f.meta.name }))))
        : h('p', { className: 'muted', style: { fontSize: '13.5px' } }, '暂无上传原件。')
    )
  );

  const fallbackOcr = [
    ...(data?.problem?.sentences || []).map((s) => stripLeadingQuestionIndex(s.text)),
    ...(data?.problem?.subQuestions || []).map((q, i) => `(${i + 1}) ${stripLeadingQuestionIndex(q.text)}`),
    ...(data?.problem?.options || []).map((o) => `${o.key}. ${o.text}`),
  ].join('\n');
  const ocrText = (rec.ocrText && rec.ocrText.trim()) || fallbackOcr;
  const ocrFold = h(
    'details',
    { className: 'fold', 'data-testid': 'fold-ocr' },
    h('summary', null, '查看提取文字（OCR / PDF 文本）'),
    h('div', { className: 'fold-body ocr-text', html: ocrText ? renderRichText(ocrText) : '<span class="muted">暂无提取文字。</span>' })
  );

  // 重排题面
  const p = data.problem || {};
  const reflow = h(
    'div',
    { className: 'reflow' },
    h('p', { className: 'reflow-text', html: renderRichText((p.sentences || []).map((s) => stripLeadingQuestionIndex(s.text)).join('')) }),
    (p.subQuestions || []).length ? h('div', { className: 'pc-subq' }, ...p.subQuestions.map((q, i) => h('div', null, h('b', null, `(${i + 1})`), h('span', { html: renderRichText(stripLeadingQuestionIndex(q.text)) })))) : null,
    (p.options || []).length ? h('div', { className: 'pc-opts' }, ...p.options.map((o) => h('div', null, h('b', null, `${o.key}.`), h('span', { html: renderRichText(o.text) })))) : null
  );

  const mistakes = progress?.mistakes || [];

  // 「重置作答与错因」：只清 progress，题干 / 配图 / 解析 / 指纹 / 出处 / 复习队列一律保留
  const canResetAnswer = hasResettableContent(progress);
  const resetAnswerBtn = h(
    'button',
    {
      type: 'button',
      className: 'btn btn-outline btn-sm',
      'data-testid': 'reset-answer-mistakes',
      disabled: !canResetAnswer,
      title: canResetAnswer ? '清空这道题的作答记录与错因归类，可重新作答' : '这道题目前没有作答或错因记录',
      onClick: () =>
        openModal({
          title: '重置作答与错因？',
          body: h(
            'p',
            { className: 'muted', style: { fontSize: '14px' } },
            '将清空这道题的作答记录（已选选项 / 审题作答）与错因归类、错因笔记。题干、配图、解析、结构指纹、书目出处与复习队列保持不变，重置后可重新作答、重新勾选错因。'
          ),
          actions: [
            { label: '取消', variant: 'btn-outline' },
            {
              label: '确认重置',
              variant: 'btn-danger',
              onClick: async () => {
                const res = await resetAnswerAndMistakes(id);
                if (res.ok) {
                  toast('已重置作答与错因，可重新作答', 'ok');
                  refreshCurrentView();
                } else {
                  toast('这道题目前没有可重置的作答或错因', 'info');
                }
              },
            },
          ],
        }),
    },
    '重置作答与错因'
  );

  // 「撤销上次打卡」：仅当存在单步快照时显示；撤销成功后快照即被清空
  const canUndoCheckin = hasSnapshot(rev);
  const undoCheckinBtn = canUndoCheckin
    ? h(
        'button',
        {
          type: 'button',
          className: 'btn btn-ghost btn-sm',
          'data-testid': 'undo-last-checkin',
          onClick: async () => {
            const res = await undoLastCheckin('problem', id);
            if (res.ok) {
              toast('已撤销上次打卡，复习轮次与排期已恢复', 'ok');
              refreshCurrentView();
            } else {
              toast('没有可撤销的打卡记录', 'info');
            }
          },
        },
        '撤销上次打卡'
      )
    : null;

  // 屡错雷达预警横幅（任务 3.2）：本题命中的高频顽固点
  const weaknessStats = await loadWeaknessStats();
  const myWarnings = getWarningsForProblem(rec, weaknessStats);
  const weaknessBanner = myWarnings.length
    ? h(
        'div',
        { className: 'weakness-banner', 'data-testid': 'detail-weakness-banner', role: 'status' },
        h(
          'div',
          { className: 'weakness-banner-text' },
          h('span', { className: 'weakness-banner-icon' }, '⚠️'),
          h(
            'span',
            null,
            myWarnings
              .slice(0, 2)
              .map((w) => `【${w.name}】已累计出错 ${w.count} 次`)
              .join('；')
          )
        ),
        h(
          'button',
          {
            type: 'button',
            className: 'btn btn-primary btn-sm',
            'data-testid': 'detail-weakness-cta',
            onClick: () =>
              openLadderPracticeModal({
                title: `专项闯关 · ${myWarnings[0].name}`,
                query: buildQueryFromProblem(rec.data),
              }),
          },
          '点击开启五阶专项闯关'
        )
      )
    : null;

  const delBtn = rec.isDemo
    ? h('span', { className: 'pill pill-line', title: '内置示范题随站点提供，不可删除' }, '内置示范题不可删除')
    : h(
        'button',
        {
          type: 'button',
          className: 'btn btn-danger btn-sm',
          'data-testid': 'delete-problem',
          onClick: () =>
            openModal({
              title: '删除该题？',
              body: h('p', { className: 'muted', style: { fontSize: '14px' } }, '将同时删除原图、复习计划、答题进度与认知卡片，并写入删除墓碑（另一台设备同步后也会移除）。此操作不可恢复。'),
              actions: [
                { label: '取消', variant: 'btn-outline' },
                {
                  label: '确认删除',
                  variant: 'btn-danger',
                  onClick: async () => {
                    // 【铁律】仅此二次确认后的显式删除才写墓碑
                    await db.deleteProblem(id, { confirmed: true });
                    toast('已删除该题', 'ok');
                    location.hash = '#/library/bank';
                  },
                },
              ],
            }),
        },
        '删除该题'
      );

  const page = h(
    'div',
    { className: 'container lib-page detail-page' },
    h('div', { className: 'page-head' }, h('a', { href: '#/library/bank', className: 'back-link' }, h('span', { html: icon('arrowLeft'), style: { display: 'inline-flex' } }), '返回我的题库'), delBtn),
    weaknessBanner,
    h(
      'section',
      { className: 'card card-pad stack' },
      h('h1', { className: 'detail-title' }, rec.title),
      h('div', { className: 'case-tags' }, h('span', { className: 'pill pill-pine' }, getTypeLabel(rec.type)), h('span', { className: 'pill pill-apricot' }, getDomainConfig(rec.domain).label), ...boards.map((b) => h('span', { className: 'pill' }, b)), ...modules.map((m) => h('span', { className: 'pill pill-line' }, m))),
      fileBlock,
      originalFold,
      ocrFold
    ),
    h(
      'section',
      { className: 'card card-pad stack', style: { marginTop: '18px' } },
      h('div', { className: 'card-head' }, h('h2', { className: 'card-title' }, '题目与解答'), h('span', { className: 'card-sub' }, '题面已重新排版，公式按 LaTeX 渲染')),
      reflow,
      h(
        'div',
        { className: 'detail-stats' },
        rev ? h('span', { className: 'pill pill-pine' }, `复习进度 ${rev.round || 0}/${rev.totalRounds || 5} 轮${isDue(rev) ? ' · 今日待复习' : rev.nextDue ? ` · 下次 ${fmtDate(rev.nextDue)}` : ' · 已过关'}`) : null,
        rev ? h('span', { className: 'pill' }, `排期 ${scheduleOf(rev).map(fmtDate).join(' → ')}`) : null,
        mistakes.length ? h('span', { className: 'pill pill-err' }, `审题踩坑 ${mistakes.length} 处`) : h('span', { className: 'pill' }, '暂无错因记录'),
        undoCheckinBtn
      ),
      h(
        'div',
        { className: 'row' },
        h('a', { href: `#/learn/${encodeURIComponent(id)}`, className: 'btn btn-primary', 'data-testid': 'open-learn' }, '打开互动精析页 →'),
        rev && isDue(rev) ? h('a', { href: `#/library/retest/${encodeURIComponent(id)}`, className: 'btn btn-soft' }, '立即复习') : null,
        h('button', { type: 'button', className: 'btn btn-outline btn-sm', onClick: () => openProblemsPrintModal([rec]) }, 'A4 打印 / 存 PDF'),
        h('button', { type: 'button', className: 'btn btn-outline btn-sm', onClick: async () => { const r = await exportOfflineHtml(data); toast(`已导出离线单文件：${r.filename}`, 'ok'); } }, '导出离线 HTML'),
        resetAnswerBtn
      )
    )
  );

  rootEl.appendChild(page);
  return () => urls.forEach((u) => URL.revokeObjectURL(u));
}
