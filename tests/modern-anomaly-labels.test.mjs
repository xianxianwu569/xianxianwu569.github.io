/**
 * 现代文细读卡标签极简纯中文（去掉单字代号与 R1~R9 前缀）专项验收测试
 *
 * 覆盖：
 * 1. 九类语言反常标签映射 R1~R9 → 极简 4~5 字纯中文，后台编码保持不变；
 * 2. 旧存档 / 旧中文名（如「R1 · 搭 · 超常搭配」）读取时自动清洗为纯中文标签；
 * 3. 细读卡规范化与盲区统计只展示纯中文标签，不出现 R1~R9 前缀或单字代号；
 * 4. 前端源码（精读室 / 录入弹窗 / 复盘统计）不再拼接编码前缀或单字代号。
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { test } from 'node:test';

import {
  READING_ANOMALIES,
  getModernAnomalyLabel,
  normalizeModernAnnotation,
} from '../src/core/chinese-study.js';
import { buildSubjectAttributionStats } from '../src/core/weakness-stats.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const read = (rel) => fs.readFileSync(path.join(ROOT, rel), 'utf8');

const EXPECTED_LABELS = Object.freeze({
  R1: '搭配反常',
  R2: '详略反常',
  R3: '拟人称谓',
  R4: '重复反常',
  R5: '句式反常',
  R6: '多余动作',
  R7: '逻辑反常',
  R8: '用词分量',
  R9: '叙述层反常',
});

test('R1~R9 标签映射为极简 4~5 字纯中文，后台编码协议保留', () => {
  assert.equal(READING_ANOMALIES.length, 9);
  for (const a of READING_ANOMALIES) {
    assert.equal(EXPECTED_LABELS[a.code], a.label, `${a.code} 标签应为 ${EXPECTED_LABELS[a.code]}`);
    assert.equal(a.short, a.label, `${a.code} short 必须与 label 一致（去掉单字代号）`);
    assert.equal(a.name, a.label, `${a.code} name 必须与 label 一致（去掉 R 前缀与单字代号）`);
    assert.match(a.label, /^[\u4e00-\u9fa5]{4,5}$/, '标签必须是 4~5 字纯中文');
    assert.ok(!/R\d/.test(a.label), '标签不得含 R1~R9 前缀');
  }
  assert.deepEqual(
    READING_ANOMALIES.map((a) => a.code),
    ['R1', 'R2', 'R3', 'R4', 'R5', 'R6', 'R7', 'R8', 'R9']
  );
});

test('getModernAnomalyLabel 兼容编码、纯中文标签与旧存档脏名称', () => {
  assert.equal(getModernAnomalyLabel('R1'), '搭配反常');
  assert.equal(getModernAnomalyLabel('R3'), '拟人称谓');
  assert.equal(getModernAnomalyLabel('R9'), '叙述层反常');
  assert.equal(getModernAnomalyLabel('搭配反常'), '搭配反常');
  // 旧存档名称：含 R 前缀 / 单字代号 / 旧中文名
  assert.equal(getModernAnomalyLabel('R1 · 搭 · 超常搭配'), '搭配反常');
  assert.equal(getModernAnomalyLabel('搭 · 超常搭配'), '搭配反常');
  assert.equal(getModernAnomalyLabel('叙 · 叙述视角与时序反常'), '叙述层反常');
  assert.equal(getModernAnomalyLabel(''), '');
});

test('细读卡规范化：后台 anomalyCode 保留 R1~R9，anomalyName 统一输出纯中文标签', () => {
  const ann = normalizeModernAnnotation({
    quote: '秋天的风把枯叶吹得满地乱跑。',
    kind: 'anomaly',
    anomalyCode: 'R5',
    anomalyName: 'R5 · 句 · 句式与标点反常',
    plainRewrite: '秋天刮风，叶子落了一地。',
    lossContrast: '失去了拟人化的动态与节奏。',
    naming: '以物写人',
  });
  assert.equal(ann.anomalyCode, 'R5', '后台协议仍保留 anomalyCode=R5');
  assert.equal(ann.anomalyName, '句式反常', '前端只展示纯中文标签');
  assert.ok(!/R\d/.test(ann.anomalyName) && !ann.anomalyName.includes('·'));

  // 旧存档若只有 anomalyName 而无编码，也能清洗成纯中文标签
  const legacy = normalizeModernAnnotation({ quote: '月光如水。', kind: 'anomaly', anomalyName: 'R3 · 拟 · 拟人拟物与通感' });
  assert.equal(legacy.anomalyName, '拟人称谓');
});

test('盲区统计条目带纯中文 label，仍可按 R1~R9 编码定位', () => {
  const now = Date.now();
  const stats = buildSubjectAttributionStats({
    now,
    modernEssays: [
      {
        id: 'e1',
        annotations: [
          { anomalyCode: 'R1', source: 'ai' },
          { anomalyCode: 'R3', source: 'user' },
        ],
      },
    ],
  });
  assert.equal(stats.modern.anomalyCoverage.length, 9);
  const r1 = stats.modern.anomalyCoverage.find((a) => a.code === 'R1');
  assert.equal(r1.label, '搭配反常');
  assert.equal(r1.name, '搭配反常');
  assert.equal(r1.short, '搭配反常');
  assert.equal(r1.isBlindSpot, true);
  assert.ok(
    stats.modern.anomalyCoverage.every((a) => /^[\u4e00-\u9fa5]{4,5}$/.test(a.label)),
    '盲区统计全部标签必须为 4~5 字纯中文'
  );
});

test('前端视图不再拼接编码前缀或单字代号（精读室 / 录入弹窗 / 复盘统计）', () => {
  const sr = read('src/views/read/study-room.js');
  const qcm = read('src/components/quick-capture-modal.js');
  const mb = read('src/views/library/model-bank.js');

  // 细读卡胶囊与下拉选项改为纯中文 label
  assert.ok(sr.includes('anomObj.label || anomObj.name'), '精读室细读卡胶囊应展示纯中文标签');
  assert.ok(sr.includes("h('option', { value: a.code, selected: ann.anomalyCode === a.code }, a.label || a.name)"), '下拉选框只显示纯中文标签，value 仍存 R 编码');
  assert.ok(!sr.includes('${a.code} · ${a.name}'), '下拉选项不得再拼接 R1~R9 前缀');
  assert.ok(!sr.includes('${anomObj.code} · ${anomObj.name}'), '细读卡胶囊不得再拼接编码前缀');
  assert.ok(!/R1~R9/.test(sr), '精读室界面文案不得残留 R1~R9 字样');

  // 录入弹窗预览卡
  assert.ok(qcm.includes('getModernAnomalyLabel('), '录入弹窗应使用统一纯中文标签映射');
  assert.ok(!qcm.includes('${ann.anomalyCode} · ${ann.anomalyName'), '弹窗标签不得再拼接编码前缀');
  assert.ok(!/R1~R9/.test(qcm), '录入弹窗界面文案不得残留 R1~R9 字样');

  // 复盘统计盲区条
  assert.ok(mb.includes('a.label || a.name || a.short'), '盲区条应展示纯中文标签');
  assert.ok(!mb.includes('${a.code} ${a.short}'), '盲区统计不得再展示 R 编码 + 单字代号');
  assert.ok(!/R1~R9/.test(mb), '复盘统计界面文案不得残留 R1~R9 字样');
});
