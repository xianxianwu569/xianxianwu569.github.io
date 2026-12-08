import {
  collectWhiteboardTags,
  collectTrainingNodeCount,
  normalizeColumnKey,
  findReadingTrainingNodes,
} from '../src/engines/calc/whiteboard-data.js';

let pass = 0, fail = 0;
function check(name, cond, detail = '') {
  if (cond) { pass++; console.log(`  PASS  ${name} ${detail}`); }
  else { fail++; console.log(`  FAIL  ${name} ${detail}`); }
}

const PHYS_COLS = ['object', 'geometry', 'contact'];

console.log('=== 列名归一 ===');
check('object', normalizeColumnKey('object') === 'object');
check('objectState', normalizeColumnKey('objectState') === 'object', `→ ${normalizeColumnKey('objectState')}`);
check('object_state', normalizeColumnKey('object_state') === 'object');
check('contactForce', normalizeColumnKey('contactForce') === 'contact', `→ ${normalizeColumnKey('contactForce')}`);
check('geometry', normalizeColumnKey('geometry') === 'geometry');
check('中文列名', normalizeColumnKey('对象与状态') === 'object');
check('未知列名', normalizeColumnKey('zzz') === null);
check('空值', normalizeColumnKey('') === null);

console.log('\n=== 场景1：现状（白板Tag 缺失 → 0/0）===');
{
  const pd = {
    meta: { domain: 'mechanics' },
    calculation: {
      audit: [{ step: 'object', questions: [
        { id: 'A1', stem: '对象是什么？' },
        { id: 'A2', stem: '几何关系？' },
        { id: 'A3', stem: '受力？' },
      ] }],
    },
  };
  const tags = collectWhiteboardTags(pd, PHYS_COLS);
  check('无标签源时为空数组', tags.length === 0, `得到 ${tags.length}`);
  check('训练节点数可统计', collectTrainingNodeCount(pd) === 3, `= ${collectTrainingNodeCount(pd)}`);
}

console.log('\n=== 场景2：readingTraining + unlockTags 反推 ===');
{
  const pd = {
    meta: { domain: 'mechanics' },
    problem: {
      readingTraining: [{
        step: 'object',
        questions: [
          { id: 'R1', unlockTags: [{ column: 'objectState', label: '子弹初动量' }, { column: 'geometry', label: '共线加速' }] },
          { id: 'R2', boardTag: { column: 'contactForce', label: '无摩擦接触' } },
          { id: 'R3', highlights: ['受力分析', '动量守恒'] },
        ],
      }],
    },
  };
  const tags = collectWhiteboardTags(pd, PHYS_COLS);
  console.log('   →', JSON.stringify(tags.map(t => `${t.column}:${t.label}`), null, 0));
  check('反推出 5 个标签', tags.length === 5, `得到 ${tags.length}`);
  const cols = new Set(tags.map(t => t.column));
  check('三列全覆盖', cols.has('object') && cols.has('geometry') && cols.has('contact'),
    `列: ${[...cols].join(',')}`);
  check('objectState 映射到 object', tags.some(t => t.label === '子弹初动量' && t.column === 'object'));
  check('contactForce 映射到 contact', tags.some(t => t.label === '无摩擦接触' && t.column === 'contact'));
  check('highlights 字符串可解析', tags.some(t => t.label === '受力分析'));
}

console.log('\n=== 场景3：主白板数组 problem.whiteboard / boardItems / clues ===');
{
  const pd = {
    meta: { domain: 'mechanics' },
    problem: {
      whiteboard: [{ column: 'object', label: '木块与子弹' }],
      boardItems: [{ column: 'geometry', label: '光滑水平面' }],
      clues: ['接触:木块与地面'],
    },
    calculation: { audit: [] },
  };
  const tags = collectWhiteboardTags(pd, PHYS_COLS);
  console.log('   →', JSON.stringify(tags.map(t => `${t.column}:${t.label}`)));
  check('三种主数组都被读取', tags.length === 3, `得到 ${tags.length}`);
  check('clues 字符串的列前缀可解析',
    tags.some(t => t.label === '木块与地面' && t.column === 'contact'),
    JSON.stringify(tags.map(t => t.column)));
}

console.log('\n=== 场景4：主数组 + 训练节点合并去重 ===');
{
  const pd = {
    meta: { domain: 'mechanics' },
    problem: { whiteboard: [{ id: 'A1', column: 'object', label: '系统动量' }] },
    calculation: { audit: [{ step: 'object', questions: [
      { id: 'A1', whiteboardTag: { column: 'object', label: '系统动量' } },
      { id: 'A2', whiteboardTag: { column: 'contact', label: '光滑接触' } },
    ] }] },
  };
  const tags = collectWhiteboardTags(pd, PHYS_COLS);
  check('重复标签已去重', tags.length === 2, `得到 ${tags.length}: ${JSON.stringify(tags.map(t => t.label))}`);
}

console.log('\n=== 场景5：未知列名落到首栏，不丢数据 ===');
{
  const pd = {
    meta: { domain: 'mechanics' },
    calculation: { audit: [{ step: 'x', questions: [{ id: 'A1', whiteboardTag: { column: 'unknownCol', label: '某标签' } }] }] },
  };
  const tags = collectWhiteboardTags(pd, PHYS_COLS);
  check('未知列落首栏', tags.length === 1 && tags[0].column === 'object', JSON.stringify(tags));
}

console.log('\n=== 场景6：两栏白板（数学）===');
{
  const pd = {
    meta: { domain: 'math_func' },
    calculation: { audit: [{ step: 'object', questions: [{ id: 'A1', whiteboardTag: { column: 'contact', label: '定义域' } }] }] },
  };
  const tags = collectWhiteboardTags(pd, ['object', 'contact']);
  check('数学两栏也正确', tags.length === 1 && tags[0].column === 'contact', JSON.stringify(tags));
}

console.log('\n=== 场景7：finding readingTraining 节点 ===');
{
  check('calculation.audit 优先', findReadingTrainingNodes({
    calculation: { audit: [{ questions: [] }] }, problem: { readingTraining: [{ questions: [] }] },
  }).length === 1);
  check('回退到 problem.readingTraining', findReadingTrainingNodes({
    problem: { readingTraining: [{ questions: [] }, { questions: [] }] },
  }).length === 2);
  check('都为空时返回空数组', findReadingTrainingNodes({}).length === 0);
}

console.log(`\n=== 结果: ${pass} 通过, ${fail} 失败 ===`);
process.exit(fail ? 1 : 0);
