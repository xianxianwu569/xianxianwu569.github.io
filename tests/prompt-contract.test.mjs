/**
 * 任务 6 · Prompt ↔ 前端 Schema 契约一致性测试
 *
 * 保证「电子书选中 → 分析录入」这条链路（upload.js → gemini.js → prompts.js
 * → AI JSON → schema.js 归一 → 推演页 / 白板 / 动图）里：
 *   ① 渲染给 AI 的 JSON Schema 骨架是**合法 JSON**
 *   ② 前端每个真正会去读的字段，都能在骨架里找到（100% 一一对应）
 *   ③ 骨架里没有「声明了却没人读」的孤儿字段
 *   ④ 历史 AI 产物的旧键名（condition / question 等）仍能被归一
 */
import {
  PROBLEM_SCHEMA,
  FRONTEND_FIELD_CONTRACT,
  FIELD_SHAPE_ALIASES,
  SCHEMA_ALLOWLIST,
  buildSchemaSkeletonText,
  hasFieldPath,
  collectSchemaPaths,
  expandContractPaths,
  isPathPrefix,
} from '../src/core/problem-schema.js';
import { buildSolvePrompt } from '../src/core/prompts.js';
import { normalizeProblem } from '../src/core/schema.js';

let pass = 0, fail = 0;
function check(name, cond, detail = '') {
  if (cond) { pass++; console.log(`  PASS  ${name} ${detail}`); }
  else { fail++; console.log(`  FAIL  ${name} ${detail}`); }
}

// ============ 1. 骨架必须是合法 JSON ============
console.log('=== 1. JSON Schema 骨架合法性 ===');
let skeletonObj = null;
{
  const text = buildSchemaSkeletonText({ subject: 'auto', domainEnum: 'mechanics' });
  check('骨架非空', text.length > 500, `${text.length} 字符`);
  try {
    skeletonObj = JSON.parse(text);
    check('骨架是合法 JSON', true);
  } catch (e) {
    check('骨架是合法 JSON', false, e.message);
  }
  check('顶层含 problem / calculation / choice', !!(skeletonObj?.problem && skeletonObj?.calculation && skeletonObj?.choice));
  check('顶层不含 visual（前端无此读取点）', !('visual' in (skeletonObj || {})));
}
{
  const t = buildSchemaSkeletonText({ subject: 'math', domainEnum: 'math_func' });
  const o = JSON.parse(t);
  check('subject 指定时骨架内 meta.subject 已替换', o.meta.subject === 'math', o.meta.subject);
  check('domain 指定时骨架内 meta.domain 已替换', o.meta.domain === 'math_func', o.meta.domain);
}

// ============ 2. Prompt 正文确实用的是这份骨架 ============
console.log('\n=== 2. Prompt 与骨架同源 ===');
{
  const p = buildSolvePrompt({ subject: 'auto' });
  const i = p.indexOf('【JSON Schema 骨架】');
  const j = p.indexOf('请根据我下面发给你的题目图片或文字生成上述 JSON');
  check('Prompt 含骨架标题', i > 0);
  check('Prompt 含收尾语', j > i);
  const json = p.slice(p.indexOf('{', i), j).trim();
  let ok = false;
  try { JSON.parse(json); ok = true; } catch { ok = false; }
  check('Prompt 内嵌的骨架可被解析为 JSON', ok);
  check('Prompt 含 visual 图形契约铁律', /图形契约/.test(p));
  check('Prompt 铁律写明 criticalChecks 用 item', /"item":"检验项"/.test(p) && /不要写成 condition/.test(p));
  check('Prompt 铁律写明 probes 用 q', /"q":"追问内容"/.test(p));
  check('Prompt 铁律写明选项必须带 correct', /"correct"/.test(p));
}

// ============ 3. 前端读取的每个字段，骨架里都必须有 ============
console.log('\n=== 3. 前端字段 → 骨架 一一对应 ===');
{
  const missing = FRONTEND_FIELD_CONTRACT.filter((c) => !hasFieldPath(PROBLEM_SCHEMA, c.path));
  check(
    `契约清单 ${FRONTEND_FIELD_CONTRACT.length} 条字段全部在骨架中存在`,
    missing.length === 0,
    missing.length ? `缺失: ${missing.map((m) => m.path).join(', ')}` : ''
  );
}

// ============ 4. 骨架里没有孤儿字段（声明了却没人读） ============
console.log('\n=== 4. 骨架无孤儿字段 ===');
{
  const declared = collectSchemaPaths(PROBLEM_SCHEMA);
  const expanded = expandContractPaths();
  const orphans = declared.filter((p) => {
    // 白名单（版本标记等无消费点字段）
    if (p in SCHEMA_ALLOWLIST) return false;
    // 契约里登记了父路径 → 整棵子树都算被消费
    for (const c of expanded) {
      if (c === p) return false;
      if (isPathPrefix(c, p)) return false;
    }
    return true;
  });
  check(
    `骨架 ${declared.length} 个叶子路径均有前端消费点`,
    orphans.length === 0,
    orphans.length ? `孤儿: ${orphans.join(', ')}` : ''
  );
  check(
    '同构形状复用表非空（visual 等多挂载点结构已登记）',
    FIELD_SHAPE_ALIASES.length > 0,
    `${FIELD_SHAPE_ALIASES.length} 组`
  );
}

// ============ 5. 重点回归：曾经漂移过的字段 ============
console.log('\n=== 5. 重点字段（历史漂移点）===');
{
  const musts = [
    'calculation.derivation.steps[].criticalChecks[].item',
    'calculation.derivation.steps[].criticalChecks[].derivation',
    'calculation.derivation.steps[].criticalChecks[].conclusion',
    'calculation.derivation.steps[].probes[].q',
    'calculation.derivation.steps[].probes[].a',
    'calculation.derivation.aiPerspective.visual',
    'calculation.audit[].questions[].options[].correct',
    'calculation.audit[].questions[].implicit.word',
    'calculation.audit[].questions[].implicit.physics',
    'calculation.modules[].visual',
    'calculation.modules[].entryQuestion.options[].correct',
    'choice.optionAnalyses[].key',
    'choice.optionAnalyses[].verdict',
    'choice.optionAnalyses[].derivation[]',
    'choice.optionAnalyses[].visual',
    'choice.modeling.visual',
    'choice.blanks[]',
    'choice.auditGuide[].sentenceId',
    'problem.figure.type',
    'problem.visual.type',
    'problem.readingTraining[].step',
  ];
  const miss = musts.filter((p) => !hasFieldPath(PROBLEM_SCHEMA, p));
  check(`重点字段 ${musts.length} 条齐备`, miss.length === 0, miss.length ? `缺: ${miss.join(', ')}` : '');

  // visual 必须在 5 个挂载点都有
  const visualMounts = [
    'problem.visual',
    'calculation.modules[].visual',
    'calculation.derivation.aiPerspective.visual',
    'choice.modeling.visual',
    'choice.optionAnalyses[].visual',
  ];
  const vmiss = visualMounts.filter((p) => !hasFieldPath(PROBLEM_SCHEMA, p));
  check('visual 5 个挂载点齐备', vmiss.length === 0, vmiss.length ? `缺: ${vmiss.join(', ')}` : '');

  // visual 的子字段在 problem.visual 下齐备（其余挂载点共用同一结构）
  const vfields = ['type', 'svg', 'template', 'params', 'slider', 'play', 'captions', 'caption', 'fallbackText', 'html'];
  const vfmiss = vfields.filter((f) => !hasFieldPath(PROBLEM_SCHEMA, `problem.visual.${f}`));
  check('visual 子字段齐备', vfmiss.length === 0, vfmiss.length ? `缺: ${vfmiss.join(', ')}` : '');
}

// ============ 6. 归一层：历史键名必须被兼容 ============
console.log('\n=== 6. 历史产物键名兼容（向后兼容）===');
{
  const legacy = {
    meta: { id: 'p1', title: 'T', type: 'calculation', domain: 'mechanics', subject: 'physics' },
    problem: { sentences: [{ id: 'C1', text: '题干' }] },
    calculation: {
      audit: [{
        step: 'object',
        questions: [{
          id: 'A1', stem: '问？', answerKey: 'B',
          options: [{ key: 'A', text: '甲' }, { key: 'B', text: '乙' }],
        }],
      }],
      derivation: {
        steps: [{
          title: '第1步',
          criticalChecks: [{ condition: '临界条件', conclusion: '结论' }],
          probes: [{ a: '答案' }],
          equations: [],
        }],
      },
    },
  };
  const r = normalizeProblem(legacy);
  check('归一成功', r.ok === true, r.errors?.join('; '));
  const step = r.data?.calculation?.derivation?.steps?.[0];
  check('criticalChecks.condition → item', step?.criticalChecks?.[0]?.item === '临界条件', `item=${step?.criticalChecks?.[0]?.item}`);
  check('criticalChecks 缺 derivation 时留空而非报错', !('derivation' in (step?.criticalChecks?.[0] || {})));
  check('criticalChecks.conclusion 保留', step?.criticalChecks?.[0]?.conclusion === '结论');
  check('probes 缺 q 时把旧 a 迁到 q（避免「思维追问：undefined」）',
    step?.probes?.[0]?.q === '答案', `q=${step?.probes?.[0]?.q}`);
  check('迁移后 a 置空（不重复渲染同一段文字）', step?.probes?.[0]?.a === '', `a=${JSON.stringify(step?.probes?.[0]?.a)}`);
  const q0 = r.data?.calculation?.audit?.[0]?.questions?.[0];
  check('选项 correct 按 answerKey 反推（甲=错）', q0?.options?.[0]?.correct === false, `A.correct=${q0?.options?.[0]?.correct}`);
  check('选项 correct 按 answerKey 反推（乙=对）', q0?.options?.[1]?.correct === true, `B.correct=${q0?.options?.[1]?.correct}`);
}
{
  // 新契约产物：correct / item / q 直接可用
  const fresh = {
    meta: { id: 'p2', title: 'T2', type: 'choice', domain: 'mechanics', subject: 'physics' },
    problem: { sentences: [{ id: 'C1', text: '题干' }] },
    choice: {
      answer: ['A'],
      optionAnalyses: [{ key: 'A', title: 'x' }],
    },
  };
  const r = normalizeProblem(fresh);
  check('choice 归一成功', r.ok === true, r.errors?.join('; '));
  check('optionAnalyses[].verdict 按 choice.answer 反推',
    r.data?.choice?.optionAnalyses?.[0]?.verdict === true,
    `verdict=${r.data?.choice?.optionAnalyses?.[0]?.verdict}`);
}

console.log(`\n=== 结果: ${pass} 通过, ${fail} 失败 ===`);
process.exit(fail > 0 ? 1 : 0);
