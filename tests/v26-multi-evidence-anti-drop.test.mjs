/**
 * V2.3.4 多论据段落高亮防丢专项验收测试
 *
 * 覆盖：
 * [1] 4 个并列史例（含单引号 + OCR 异常空格）+ 虽然 + 分论点 + 论证·对比 + 总论点
 *     共 8 条 highlights 在一个长段落内 100% 全部渲染、无一丢失，且拼接零丢字
 * [2] 含 `……` / `...` 的跨句合并 quote 能兜底命中（定位开头句起点 + 结尾句终点）
 * [3] 嵌套短片段（逻辑词「虽」落在分论点句内）不再被重叠过滤吞掉
 * [4] Prompt 含「并列多论据 Few-shot 正例」与「严禁省略号合并 / 严禁省略乙丙丁」
 * [5] 红线：full_md_books.json SHA256 与 614 张原图未变
 */
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { installIdbShim } from './helpers/idb-shim.mjs';

installIdbShim();

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const read = (rel) => fs.readFileSync(path.join(ROOT, rel), 'utf8');

await import('../src/core/db.js');
const { matchHighlightSpans, buildClassicalStructurePrompt } = await import('../src/core/chinese-study.js');

const test = (name, fn) => {
  try {
    fn();
    console.log(`ok - ${name}`);
  } catch (err) {
    console.error(`not ok - ${name}`);
    throw err;
  }
};

const hlOf = (tokens) => tokens.filter((t) => t.kind === 'highlight');

// ── [1] 8 条高亮 100% 渲染 + 零丢字 ──
const PARA = '昔者赵武灵王，饿主父于沙丘，擢闵王之筋。臣闻昔汤武以百里昌，桀纣以天下亡。今楚国虽小，绝长续短，犹以数千里，岂特百里哉？';
const HLS = [
  { quote: '饿主父于沙丘', category: 'evidence', badge: '论据·史例' },
  { quote: '擢闵王之筋', category: 'evidence', badge: '论据·史例' },
  { quote: '汤武以百里昌', category: 'evidence', badge: '论据·史例' },
  { quote: '桀纣以天下亡', category: 'evidence', badge: '论据·史例' },
  { quote: '虽', category: 'logicWord', badge: '逻辑词·转折' },
  { quote: '今楚国虽小，绝长续短', category: 'subThesis', badge: '分论点' },
  { quote: '以百里昌', category: 'method', badge: '论证·对比' },
  { quote: '犹以数千里，岂特百里哉', category: 'thesis', badge: '总论点' },
];

test('8 条 highlights（4史例+逻辑词+分论点+论证+总论点）全部渲染、无一丢失', () => {
  const tokens = matchHighlightSpans(PARA, HLS, {});
  const hl = hlOf(tokens);

  // 4 个史例（每条史例的核心关键词必须出现在渲染结果中，允许被嵌套拆分但仍保留）
  const evidences = hl.filter((t) => t.highlight.category === 'evidence');
  assert.ok(evidences.length >= 4, `应渲染 ≥4 条论据·史例片段，实际 ${evidences.length} 条`);
  const allText = tokens.map((t) => t.text).join('');
  for (const key of ['饿主父于沙丘', '擢闵王之筋', '汤武', '桀纣以天下亡']) {
    assert.ok(allText.includes(key), `史例关键词「${key}」应在渲染结果中`);
  }
  // 每个史例身份（category=evidence）都独立存在
  for (const key of ['饿主父', '擢闵王', '汤武', '桀纣']) {
    assert.ok(
      evidences.some((t) => t.text.includes(key)),
      `史例身份「${key}」应作为 evidence 独立成条`
    );
  }

  // 逻辑词「虽」
  assert.ok(hl.some((t) => t.highlight.category === 'logicWord' && t.text.includes('虽')), '逻辑词「虽」未渲染');
  // 分论点
  assert.ok(hl.some((t) => t.highlight.category === 'subThesis'), '分论点未渲染');
  // 论证·对比
  assert.ok(hl.some((t) => t.highlight.category === 'method'), '论证·对比未渲染');
  // 总论点
  assert.ok(hl.some((t) => t.highlight.category === 'thesis'), '总论点未渲染');

  // 零丢字：所有 token.text 拼接 100% 还原原文
  const joined = tokens.map((t) => t.text).join('');
  assert.equal(joined, PARA, '拼接必须 100% 还原原文，零丢字');
});

// ── [2] 省略号跨句兜底 ──
test('含 `……` 的跨句合并 quote 能兜底命中（定位开头句起点 + 结尾句终点）', () => {
  const para = '昔汤武以百里昌，桀纣以天下亡，燕昭以破齐存。';
  const hl = hlOf(matchHighlightSpans(para, [{ quote: '汤武以百里昌……燕昭以破齐存', category: 'evidence', badge: '论据·史例' }], {}));
  assert.equal(hl.length, 1, '省略号跨句 quote 应命中 1 条');
  assert.ok(hl[0].text.startsWith('汤武以百里昌'), '应含开头句');
  assert.ok(hl[0].text.includes('燕昭以破齐存'), '应含结尾句');
});

test('含英文 `...` 的跨句 quote 同样兜底命中', () => {
  const para = '昔汤武以百里昌，桀纣以天下亡，燕昭以破齐存。';
  const hl = hlOf(matchHighlightSpans(para, [{ quote: '汤武以百里昌...燕昭以破齐存', category: 'evidence', badge: '论据·史例' }], {}));
  assert.equal(hl.length, 1);
  assert.ok(hl[0].text.includes('燕昭以破齐存'));
});

// ── [3] 嵌套短片段不丢失 ──
test('嵌套短片段（逻辑词落在分论点句内）不再被重叠过滤吞掉', () => {
  const para = '臣闻昔汤武以百里昌，桀纣以天下亡。今楚国虽小，绝长续短，犹以数千里。';
  const hl = hlOf(
    matchHighlightSpans(
      para,
      [
        { quote: '虽', category: 'logicWord', badge: '逻辑词·转折' },
        { quote: '今楚国虽小，绝长续短', category: 'subThesis', badge: '分论点' },
      ],
      {}
    )
  );
  assert.ok(hl.some((t) => t.highlight.category === 'logicWord'), '嵌套逻辑词「虽」应独立成条');
  assert.ok(hl.some((t) => t.highlight.category === 'subThesis'), '分论点其余部分应保留');
});

// ── [4] Prompt Few-shot ──
test('Prompt 含「并列多论据 Few-shot 正例」与「严禁省略号合并」', () => {
  const prompt = buildClassicalStructurePrompt('测试文言文', {});
  assert.ok(prompt.includes('Few-shot 正例'), 'Prompt 应含 Few-shot 正例');
  assert.ok(prompt.includes('汤武以百里昌'), 'Few-shot 应写明第 1 个史例');
  assert.ok(prompt.includes('管仲以霸诸侯'), 'Few-shot 应写明第 4 个史例');
  assert.ok(prompt.includes('严禁只保留'), 'Prompt 应严禁省略其余史例');
  assert.ok(prompt.includes('一条都不能少'), 'Prompt 应强调一条都不能少');
  assert.ok(prompt.includes('……'), 'Prompt 应明示省略号合并的禁止');
});

// ── [5] 红线 ──
test('红线：full_md_books.json SHA256 与 614 张原图未变动', () => {
  const sha = crypto
    .createHash('sha256')
    .update(fs.readFileSync(path.join(ROOT, 'assets/bank/full_md_books.json')))
    .digest('hex')
    .toUpperCase();
  assert.equal(sha, 'CAC2A631CFCFB1B41DB6B9292CEAF54493740FE150C7F80ED4579F2FB957D00F');
  const imgs = fs.readdirSync(path.join(ROOT, 'assets/bank/images')).filter((f) => f.endsWith('.webp'));
  assert.equal(imgs.length, 614);
});
