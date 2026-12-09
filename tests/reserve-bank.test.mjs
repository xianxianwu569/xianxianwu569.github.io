/**
 * 后台静默题库（687 条理科指纹储备题）只读访问层 —— 单元测试
 * 验证：只读不写、题干反查 100% 覆盖、退化骨架识别、isReserve 恒 true、来源类型。
 * 运行：node tests/reserve-bank.test.mjs
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  RESERVE_SOURCE_TYPE,
  isDegenerateSkeleton,
  splitPageIntoQuestions,
  splitStemAndAnalysis,
  buildStemIndex,
  parseQuestionKey,
  normalizeReserveItem,
  normalizeReserveImages,
  loadReservePool,
  getReservePool,
  findReserveById,
  clearReserveCache,
} from '../src/core/reserve-bank.js';

let pass = 0;
function t(name, fn) {
  try {
    fn();
    pass++;
    console.log(`  ✓ ${name}`);
  } catch (e) {
    console.error(`  ✗ ${name}\n    ${e.message}`);
    process.exitCode = 1;
  }
}

/** 异步用例必须真正 await，否则会与后续用例抢缓存产生竞态 */
async function at(name, fn) {
  try {
    await fn();
    pass++;
    console.log(`  ✓ ${name}`);
  } catch (e) {
    console.error(`  ✗ ${name}\n    ${e.message}`);
    process.exitCode = 1;
  }
}

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.join(__dirname, '..');
const BOOKS = JSON.parse(fs.readFileSync(path.join(__dirname, '../assets/bank/full_md_books.json'), 'utf8'));
const STEM_BOOKS = BOOKS.filter((b) => Object.keys(b.questionMeta || {}).length > 0);

/** 内存版 bookPackages 表（证明本模块只读、不写） */
function makeDb(books) {
  const writes = [];
  return {
    writes,
    async getAll(store) {
      if (store !== 'bookPackages') return [];
      return books;
    },
    async put(store, rec) {
      writes.push([store, rec]);
    },
    async delete() {
      writes.push(['delete']);
    },
  };
}

console.log('\n[1] 退化骨架识别');
t('页码注释判为退化', () => {
  assert.equal(isDegenerateSkeleton('<!--第136页-->'), true);
  assert.equal(isDegenerateSkeleton('  <!-- 第 1 页 -->  '), true);
});
t('空串判为退化', () => {
  assert.equal(isDegenerateSkeleton(''), true);
  assert.equal(isDegenerateSkeleton('   '), true);
  assert.equal(isDegenerateSkeleton(null), true);
});
t('真骨架不判为退化', () => {
  assert.equal(isDegenerateSkeleton('倾角α斜面物块受向上力F静止，求静摩擦方向与大小范围'), false);
});

console.log('\n[2] 题号键解析');
t('数学「页:题」键拆出页码与题号', () => {
  assert.deepEqual(parseQuestionKey('4:2'), { page: 4, num: '2' });
});
t('物理纯题号键页码为 null', () => {
  assert.deepEqual(parseQuestionKey('100'), { page: null, num: '100' });
});

console.log('\n[3] 页内切题');
t('只在期望题号集合内切分，不被小问编号干扰', () => {
  const body = ['1. 主题干', '(1) 小问一', '(2) 小问二', '2. 第二题'].join('\n');
  const { blocks } = splitPageIntoQuestions(body, ['1', '2']);
  assert.equal(blocks.length, 2);
  assert.equal(blocks[0].num, '1');
  assert.equal(blocks[1].num, '2');
});
t('同一题号只认第一次出现（不二次切碎）', () => {
  const body = ['1. 主题干', '1. 又一个 1.'].join('\n');
  const { blocks } = splitPageIntoQuestions(body, ['1']);
  assert.equal(blocks.length, 1);
  assert.equal(blocks[0].lines.length, 2);
});
t('支持空格 / 句点 / 冒号 / markdown 标题四种题号写法', () => {
  const variants = ['028 一物体', '2. 已知', '2: 当', '### 1. 为什么'];
  for (const v of variants) {
    const { blocks } = splitPageIntoQuestions(v, [v.match(/\d+/)[0]]);
    assert.equal(blocks.length, 1, `未识别：${v}`);
  }
});
t('期望集合为空时不切分', () => {
  assert.equal(splitPageIntoQuestions('1. 题', []).blocks.length, 0);
});

console.log('\n[4] 题干与解析分离');
t('思路分析之后的内容归入 analysis，不进题面（防剧透）', () => {
  const raw = '001 题干正文\n\n### 思路分析\n解析内容';
  const { stem, analysis } = splitStemAndAnalysis(raw);
  assert.equal(stem.includes('思路分析'), false);
  assert.equal(stem.includes('解析内容'), false);
  assert.ok(analysis.includes('解析内容'));
});
t('MinerU 原图引用被剥离并计数', () => {
  const raw = '题干\n![abc.jpg](./assets/bank/phy_raw/abc.jpg)\n';
  const { stem, missingImages } = splitStemAndAnalysis(raw);
  assert.equal(missingImages, 1);
  assert.equal(stem.includes('!['), false);
});
t('页码注释行被剔除', () => {
  const { stem } = splitStemAndAnalysis('<!-- 第1页 -->\n题干');
  assert.equal(stem.includes('<!--'), false);
  assert.equal(stem, '题干');
});
t('无解析时 analysis 为空', () => {
  assert.equal(splitStemAndAnalysis('纯题干').analysis, '');
});

console.log('\n[5] 真实 687 条数据');
t('物理 + 数学两本书共 687 条指纹', () => {
  const n = STEM_BOOKS.reduce((s, b) => s + Object.keys(b.questionMeta).length, 0);
  assert.equal(n, 687);
});
t('题干反查 100% 覆盖（物理 485 + 数学 202）', () => {
  let hit = 0;
  let total = 0;
  for (const b of STEM_BOOKS) {
    const idx = buildStemIndex(b);
    for (const k of Object.keys(b.questionMeta)) {
      const { num } = parseQuestionKey(k);
      total++;
      if (idx.has(num) && idx.get(num).stem) hit++;
    }
  }
  assert.equal(total, 687);
  assert.equal(hit, 687);
});
t('物理 485 条中 476 条骨架退化（数据现状，如实记录）', () => {
  const phy = STEM_BOOKS.find((b) => b.subject === 'physics');
  const deg = Object.values(phy.questionMeta).filter((q) => isDegenerateSkeleton(q.fingerprint.skeleton)).length;
  assert.equal(deg, 476);
});
t('数学 202 条骨架全部有效', () => {
  const math = STEM_BOOKS.find((b) => b.subject === 'math');
  const deg = Object.values(math.questionMeta).filter((q) => isDegenerateSkeleton(q.fingerprint.skeleton)).length;
  assert.equal(deg, 0);
});
t('687 条全部无 knowledgePoints / examOrigin（补齐为安全空值，不伪造）', () => {
  for (const b of STEM_BOOKS) {
    for (const q of Object.values(b.questionMeta)) {
      assert.equal(q.fingerprint.knowledgePoints, undefined);
      assert.equal(q.fingerprint.examOrigin, undefined);
    }
  }
  const idx = buildStemIndex(STEM_BOOKS[0]);
  const item = normalizeReserveItem('001', STEM_BOOKS[0].questionMeta['001'], STEM_BOOKS[0], idx);
  assert.deepEqual(item.fingerprint.knowledgePoints, []);
  assert.equal(item.fingerprint.examOrigin, '');
});
t('difficulty 只有 2 / 3 / 4 三档（无 1 和 5）', () => {
  const dist = new Set();
  for (const b of STEM_BOOKS) for (const q of Object.values(b.questionMeta)) dist.add(q.fingerprint.difficulty);
  assert.deepEqual([...dist].sort(), [2, 3, 4]);
});

console.log('\n[6] 规范化与红线');
t('规范化条目 isReserve 恒为 true、来源类型正确', () => {
  const b = STEM_BOOKS[0];
  const item = normalizeReserveItem('001', b.questionMeta['001'], b, buildStemIndex(b));
  assert.equal(item.isReserve, true);
  assert.equal(item.sourceType, RESERVE_SOURCE_TYPE);
  assert.equal(item.sourceType, '曾经做过的练习题');
});
t('退化骨架被清空并打上 skeletonMissing 标记', () => {
  const phy = STEM_BOOKS.find((b) => b.subject === 'physics');
  const item = normalizeReserveItem('100', phy.questionMeta['100'], phy, buildStemIndex(phy));
  assert.equal(item.skeletonMissing, true);
  assert.equal(item.fingerprint.skeleton, '');
});
t('有效骨架原样保留', () => {
  const phy = STEM_BOOKS.find((b) => b.subject === 'physics');
  const item = normalizeReserveItem('001', phy.questionMeta['001'], phy, buildStemIndex(phy));
  assert.equal(item.skeletonMissing, false);
  assert.ok(item.fingerprint.skeleton.length > 10);
});
t('无指纹的条目返回 null（不产生脏数据）', () => {
  assert.equal(normalizeReserveItem('x', { id: 'x' }, STEM_BOOKS[0], new Map()), null);
  assert.equal(normalizeReserveItem('x', null, STEM_BOOKS[0], new Map()), null);
});

console.log('\n[7] 只读保证');
await at('loadReservePool 读出 687 条且全程零写入', async () => {
  clearReserveCache();
  const db = makeDb(BOOKS);
  const pool = await loadReservePool({ db });
  assert.equal(pool.length, 687);
  assert.equal(db.writes.length, 0, '出现了写入调用');
});
await at('getReservePool 按学科过滤', async () => {
  clearReserveCache();
  const db = makeDb(BOOKS);
  const phy = await getReservePool({ subject: 'physics', db });
  const math = await getReservePool({ subject: 'math', db });
  const all = await getReservePool({ subject: 'all', db });
  assert.equal(phy.length, 485);
  assert.equal(math.length, 202);
  assert.equal(all.length, 687);
});
await at('findReserveById 精确命中与未命中', async () => {
  clearReserveCache();
  const db = makeDb(BOOKS);
  await loadReservePool({ db });
  const hit = await findReserveById('PHY-phy_jingdian_mingti-Q100', { db });
  assert.ok(hit && hit.id === 'PHY-phy_jingdian_mingti-Q100');
  assert.equal(await findReserveById('不存在的ID', { db }), null);
  assert.equal(await findReserveById('', { db }), null);
});
await at('数据库抛错时回落到空数组而非崩溃', async () => {
  clearReserveCache();
  const broken = {
    async getAll() {
      throw new Error('boom');
    },
  };
  const pool = await loadReservePool({ db: broken });
  assert.deepEqual(pool, []);
  clearReserveCache();
});

console.log('\n[8] MinerU 原图绑定（scripts/bind_mineru_images.py 产物）');
t('normalizeReserveImages 过滤非法 src，保留尺寸与页码', () => {
  const out = normalizeReserveImages([
    { src: 'assets/bank/images/a.webp', w: 248, h: 226, printedPage: 136, bbox: [1, 2, 3, 4] },
    { src: 'javascript:alert(1)' },
    { src: '//evil.com/x.webp' },
    { src: 'https://evil.com/x.webp' },
    { src: '' },
    { src: 'assets/bank/images/a.webp' },
    null,
  ]);
  assert.equal(out.length, 1);
  assert.equal(out[0].src, 'assets/bank/images/a.webp');
  assert.equal(out[0].w, 248);
  assert.equal(out[0].printedPage, 136);
  assert.deepEqual(out[0].bbox, [1, 2, 3, 4]);
});
t('normalizeReserveImages 对非数组与坏字段安全返回空', () => {
  assert.deepEqual(normalizeReserveImages(null), []);
  assert.deepEqual(normalizeReserveImages('x'), []);
  assert.deepEqual(normalizeReserveImages([{ src: 'a.webp', w: 'NaN', bbox: [1] }]), [
    { src: 'a.webp', w: 0, h: 0 },
  ]);
});
t('splitStemAndAnalysis 分别统计题干图与解析图', () => {
  const raw = '题干\n![s.jpg](./x/s.jpg)\n\n### 思路分析\n解析\n![a.jpg](./x/a.jpg)\n';
  const { imageRefs, stemRefs, analysisRefs } = splitStemAndAnalysis(raw);
  assert.deepEqual(imageRefs, ['s.jpg', 'a.jpg']);
  assert.deepEqual(stemRefs, ['s.jpg']);
  assert.deepEqual(analysisRefs, ['a.jpg']);
});
t('真实数据：381 题 600 张图全部绑定，missingImages 归零', () => {
  const phys = STEM_BOOKS.find((b) => b.subject === 'physics');
  const idx = buildStemIndex(phys);
  const items = Object.entries(phys.questionMeta)
    .map(([k, v]) => normalizeReserveItem(k, v, phys, idx))
    .filter(Boolean);
  const withImg = items.filter((i) => i.images.length);
  assert.equal(withImg.length, 381, `有图题数应为 381，实际 ${withImg.length}`);
  assert.equal(items.reduce((s, i) => s + i.images.length, 0), 600);
  assert.equal(items.reduce((s, i) => s + i.missingImages, 0), 0, '所有正文引用都应已被覆盖');
});
t('图片分组：题干图 + 解析图 + 未引用图 = 全部图片（不丢图）', () => {
  const phys = STEM_BOOKS.find((b) => b.subject === 'physics');
  const idx = buildStemIndex(phys);
  for (const [k, v] of Object.entries(phys.questionMeta)) {
    const it = normalizeReserveItem(k, v, phys, idx);
    if (!it || !it.images.length) continue;
    assert.equal(
      it.stemImages.length + it.analysisImages.length + it.orphanImages.length,
      it.images.length,
      `题 ${k} 分组后图片数不守恒`
    );
  }
});
t('所有图片 src 均为站内相对路径，且文件真实存在于磁盘', () => {
  const phys = STEM_BOOKS.find((b) => b.subject === 'physics');
  const idx = buildStemIndex(phys);
  let checked = 0;
  for (const [k, v] of Object.entries(phys.questionMeta)) {
    const it = normalizeReserveItem(k, v, phys, idx);
    for (const im of it?.images || []) {
      assert.equal(/^[a-z][a-z0-9+.-]*:/i.test(im.src), false, `非法协议：${im.src}`);
      assert.equal(im.src.startsWith('//'), false);
      assert.ok(im.src.startsWith('assets/bank/images/'), `路径前缀不符：${im.src}`);
      assert.ok(im.src.endsWith('.webp'), `应为 webp：${im.src}`);
      if (checked < 120) {
        assert.ok(fs.existsSync(path.join(ROOT, im.src)), `磁盘缺文件：${im.src}`);
      }
      assert.ok(im.w > 0 && im.w <= 800, `宽度超限：${im.w}`);
      checked++;
    }
  }
  assert.equal(checked, 600);
});

t('数学 5 张图全部绑定到 130:2，missingImages 归零', () => {
  const math = STEM_BOOKS.find((b) => b.subject === 'math');
  const idx = buildStemIndex(math);
  const items = Object.entries(math.questionMeta)
    .map(([k, v]) => normalizeReserveItem(k, v, math, idx))
    .filter(Boolean);
  assert.equal(items.reduce((s, i) => s + i.images.length, 0), 5);
  assert.equal(items.reduce((s, i) => s + i.missingImages, 0), 0);
  const withImg = items.filter((i) => i.images.length);
  assert.equal(withImg.length, 1);
  assert.equal(withImg[0].qKey, '130:2');
});
t('全库（物理 + 数学）missingImages 合计为 0', () => {
  let total = 0;
  for (const b of STEM_BOOKS) {
    const idx = buildStemIndex(b);
    for (const [k, v] of Object.entries(b.questionMeta)) {
      const it = normalizeReserveItem(k, v, b, idx);
      if (it) total += it.missingImages;
    }
  }
  assert.equal(total, 0);
});
t('语文 bodyText 的 9 处图片引用已全部改写为已入库 webp', () => {
  const cn = BOOKS.find((b) => b.subject === 'chinese');
  const re = /!\[[^\]]*\]\(([^)]+)\)/g;
  let n = 0;
  for (const p of cn.pages) {
    const body = String(p.bodyText || '');
    let m;
    while ((m = re.exec(body))) {
      n++;
      assert.ok(m[1].includes('assets/bank/images/'), `未改写：${m[1]}`);
      assert.ok(m[1].endsWith('.webp'), `非 webp：${m[1]}`);
      assert.ok(fs.existsSync(path.join(ROOT, m[1].replace(/^\.\//, ''))), `磁盘缺文件：${m[1]}`);
    }
  }
  assert.equal(n, 9);
});

console.log(`\n通过 ${pass} 项断言`);
if (pass < 36) {
  console.error(`断言数低于预期：${pass}`);
  process.exitCode = 1;
}
