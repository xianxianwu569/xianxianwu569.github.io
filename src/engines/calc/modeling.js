/**
 * 「分模块建模」内嵌面板（接入「审题训练」第 5 个选项卡「分模型」）
 * - 横向子过程标签页（如：圆弧下滑 | B 点圆周压力 | 板块相对滑动（动图））
 * - 显示 1/3 分模型 + 过程标题 + 浅松绿左边框原文摘录框 + SVG/动图（含滑块与 v-t 图像）+ 建模切入题 + 二级结论
 */
import { h, clear } from '../../core/dom.js';
import { renderRichText } from '../../core/tex.js';
import { normalizeErrorType, inferSubject } from '../../core/schema.js';
import { inferPhysicsModelKey } from '../../core/past-papers.js';
import { renderVisual } from '../../visual/visual-router.js';

export function createModelingPanel(problemData, { progress, onModuleSolved, onPersist = null, cleanups = [], onSubStateChange = null }) {
  const modules = problemData.calculation?.modules || [];
  const sentences = problemData.problem?.sentences || [];
  const solvedMod = new Set(progress.solvedModules || []);
  // 「直接展开过程结论」也视为该子模型已看完，与答对建模切入题等价地打 ✓
  const revealedConclusions = new Set();
  let activeIdx = 0;
  let localCleanups = [];

  const tabsWrap = h('div', { className: 'mod-tabs mod-tabs-inline', role: 'tablist', 'data-testid': 'model-subtabs' });
  const bodyWrap = h('div');

  function clearLocalVisuals() {
    localCleanups.forEach((fn) => { try { fn(); } catch { /* ignore */ } });
    localCleanups = [];
  }
  cleanups.push(clearLocalVisuals);

  function renderTabs() {
    clear(tabsWrap);
    modules.forEach((m, idx) => {
      const btn = h(
        'button',
        {
          type: 'button',
          role: 'tab',
          className: `mod-tab${solvedMod.has(m.id) ? ' is-done' : ''}`,
          'aria-selected': String(idx === activeIdx),
          onClick: () => {
            activeIdx = idx;
            renderTabs();
            renderBody();
            onSubStateChange?.();
          },
        },
        h('small', null, `0${idx + 1}`),
        m.title
      );
      tabsWrap.appendChild(btn);
    });
  }

  function renderFeatureCard(items) {
    if (!Array.isArray(items) || items.length === 0) return null;
    const dl = h('dl', { className: 'feature-card' });
    for (const row of items) {
      dl.appendChild(h('dt', null, row.k));
      dl.appendChild(h('dd', { html: renderRichText(row.v) }));
    }
    return dl;
  }

  function renderBody() {
    clearLocalVisuals();
    clear(bodyWrap);
    const mod = modules[activeIdx];
    if (!mod) return;

    bodyWrap.appendChild(
      h(
        'div',
        { className: 'audit-progress-line' },
        h('span', { className: 'audit-step-counter' }, `${activeIdx + 1} / ${modules.length}`),
        h('span', { className: 'muted' }, '分模型')
      )
    );
    bodyWrap.appendChild(h('h3', { className: 'audit-big-stem', style: { marginBottom: '10px' } }, mod.title));

    // 1. 浅松绿左边框原文节选摘录框
    const excerptIds = mod.excerptSentenceIds || [];
    const excerptText = excerptIds
      .map((id) => {
        const s = sentences.find((x) => x.id === id);
        return s ? `<sup class="sent-id">${s.id}</sup>${renderRichText(s.text)}` : '';
      })
      .filter(Boolean)
      .join(' ');
    if (excerptText) {
      bodyWrap.appendChild(h('div', { className: 'audit-quote-box', html: excerptText }));
    }

    // 2. 可视化图形（静图 SVG / 带滑块和 v-t 图的交互动图）
    if (mod.visual) {
      const visEl = renderVisual(mod.visual, {
        domain: problemData.meta.domain,
        problemTitle: problemData.meta.title,
        contextLabel: `子过程「${mod.title}」图示`,
        cleanups: localCleanups,
        onVisualChanged: (nextVis) => {
          mod.visual = nextVis;
          onPersist?.();
        },
      });
      if (visEl) bodyWrap.appendChild(visEl);
    }

    if (mod.featureCard?.length) {
      bodyWrap.appendChild(renderFeatureCard(mod.featureCard));
    }

    // 3. 1 道建模切入题
    const eq = mod.entryQuestion;
    const solved = solvedMod.has(mod.id);
    if (eq) {
      const fbSlot = h('div');
      const optsWrap = h('div', { className: 'q-opts' });

      (eq.options || []).forEach((opt) => {
        const btn = h(
          'button',
          {
            type: 'button',
            className: `q-opt${solved && opt.correct ? ' is-right' : ''}`,
            disabled: solved,
            onClick: () => {
              if (opt.correct) {
                btn.classList.add('is-right');
                solvedMod.add(mod.id);
                revealedConclusions.add(mod.id);
                optsWrap.querySelectorAll('button').forEach((b) => { b.disabled = true; });
                clear(fbSlot);
                fbSlot.appendChild(
                  h('div', { className: 'solved-note' }, h('span', { className: 'tag-word' }, '✓ 建模切入正确'), '已解锁本过程二级结论小结。')
                );
                onModuleSolved?.(mod.id);
                renderTabs();
                conclEl.classList.remove('is-locked');
                conclText.innerHTML = renderRichText(mod.conclusion || '');
              } else {
                btn.classList.add('is-wrong', 'shake');
                setTimeout(() => btn.classList.remove('shake'), 460);
                clear(fbSlot);
                const c = opt.correction || {};
                fbSlot.appendChild(
                  h(
                    'div',
                    { className: 'correction' },
                    h('div', { className: 'correction-head' }, h('span', { className: 'err-type t-model' }, normalizeErrorType(opt.errorType || '执行崩溃'))),
                    h(
                      'ol',
                      null,
                      c.diagnosis ? h('li', null, h('b', null, '错因'), h('span', { html: renderRichText(c.diagnosis) })) : null,
                      c.principle ? h('li', null, h('b', null, '依据'), h('span', { html: renderRichText(c.principle) })) : null,
                      c.action ? h('li', null, h('b', null, '切入'), h('span', { html: renderRichText(c.action) })) : null
                    )
                  )
                );
              }
            },
          },
          h('span', { className: 'k' }, opt.key),
          h('span', { className: 't', html: renderRichText(opt.text) })
        );
        optsWrap.appendChild(btn);
      });

      bodyWrap.appendChild(
        h(
          'div',
          { className: `q-card${solved ? ' is-solved' : ''}` },
          h('div', { className: 'q-stem' }, h('span', { className: 'q-no' }, '建模切入'), h('span', { html: renderRichText(eq.stem) })),
          h('div', { style: { height: '10px' } }),
          optsWrap,
          fbSlot
        )
      );
    }

    // 4. 二级结论小结
    // 无建模切入题的结论默认展开，并计入完成态；否则答对切入题或主动展开结论均计入完成态。
    const conclusionSeen = solved || !eq || revealedConclusions.has(mod.id);
    if (!eq) revealedConclusions.add(mod.id);
    const conclText = h('span', {
      html: conclusionSeen ? renderRichText(mod.conclusion || '') : '完成上方建模切入题，或点击此处直接展开过程结论',
    });
    const conclEl = h(
      'div',
      {
        className: `mod-conclusion${conclusionSeen ? '' : ' is-locked'}`,
        style: { cursor: conclusionSeen ? 'default' : 'pointer' },
        onClick: () => {
          if (conclEl.classList.contains('is-locked')) {
            conclEl.classList.remove('is-locked');
            conclText.innerHTML = renderRichText(mod.conclusion || '');
            revealedConclusions.add(mod.id);
            // 看完结论即视为完成：子模型标签与「分模型」页签同步打 ✓，并落盘防丢
            if (!solvedMod.has(mod.id)) {
              solvedMod.add(mod.id);
              onModuleSolved?.(mod.id);
            }
            renderTabs();
          }
        },
      },
      h('b', null, '过程结论'),
      conclText
    );
    if (mod.conclusion) bodyWrap.appendChild(conclEl);
  }

  // 物理专属：模型角色（主角+接口配角）与过程切分/事件点总览（宁缺毋滥，绝不拿结论充白送条件或拿标题充事件点）
  let overviewEl = null;
  if (inferSubject(problemData) === 'physics') {
    const mm = problemData.calculation?.modelMap || {};
    const mainModel = String(mm.main || inferPhysicsModelKey({ data: problemData }) || '').trim() || '待归类';
    const supporting = Array.isArray(mm.supporting) && mm.supporting.length
      ? mm.supporting.filter(Boolean)
      : [];
    const coupling = String(mm.coupling || '').trim();
    const freeConds = Array.isArray(mm.freeConditions)
      ? mm.freeConditions.map((x) => String(x || '').trim()).filter(Boolean)
      : [];
    const events = Array.isArray(mm.events)
      ? mm.events.map((x) => String(x || '').trim()).filter(Boolean)
      : [];

    overviewEl = h(
      'div',
      { className: 'phys-overview', 'data-testid': 'phys-model-overview' },
      h(
        'div',
        { className: 'phys-ov-head' },
        h('strong', null, '三轴拆解 · 模型角色与过程切分'),
        h('span', { className: 'pill pill-pine', html: renderRichText(`主角：${mainModel}`) }),
        ...supporting.map((s) => h('span', { className: 'pill', html: renderRichText(`接口配角：${s}`) }))
      ),
      coupling
        ? h('div', { className: 'phys-ov-line', html: renderRichText(`**过程线与衔接**：${coupling}`) })
        : null,
      events.length
        ? h(
            'div',
            { className: 'phys-ov-events' },
            h('span', { className: 'phys-ov-lbl' }, '事件点切分：'),
            ...events.map((ev) => h('span', { className: 'phys-ev-chip', html: renderRichText(ev) }))
          )
        : null,
      freeConds.length
        ? h(
            'div',
            { className: 'phys-ov-free' },
            h('span', { className: 'phys-ov-lbl' }, '认出模型白赚条件：'),
            h('span', { html: renderRichText(freeConds.join(' ； ')) })
          )
        : null,
      !coupling && !events.length && !freeConds.length
        ? h('div', { className: 'muted', style: { fontSize: '12.5px', marginTop: '4px' } }, '本题暂未录入模型白送条件与事件点切分，可通过 AI / 免 API 精析补全。')
        : null
    );
  }

  const panel = h('div', { className: 'model-panel', 'data-testid': 'model-panel' }, overviewEl, tabsWrap, bodyWrap);

  renderTabs();
  renderBody();

  return {
    el: panel,
    reset() {
      solvedMod.clear();
      revealedConclusions.clear();
      activeIdx = 0;
      renderTabs();
      renderBody();
      onSubStateChange?.();
    },
    isDone() {
      return modules.length > 0 && modules.every((m) => solvedMod.has(m.id));
    },
    /** 当前是否为最后一个子模型（末尾判断由面板自身持有，外部无需重复索引运算） */
    isLastSub() {
      return modules.length > 0 && activeIdx === modules.length - 1;
    },
    /** 当前子模型是否已答对切入题或已展示结论 */
    isCurrentSubDone() {
      const mod = modules[activeIdx];
      return Boolean(mod && (solvedMod.has(mod.id) || revealedConclusions.has(mod.id)));
    },
    nextSub() {
      if (activeIdx < modules.length - 1) {
        activeIdx++;
        renderTabs();
        renderBody();
        onSubStateChange?.();
        return true;
      }
      return false;
    },
    prevSub() {
      if (activeIdx > 0) {
        activeIdx--;
        renderTabs();
        renderBody();
        onSubStateChange?.();
        return true;
      }
      return false;
    },
  };
}
