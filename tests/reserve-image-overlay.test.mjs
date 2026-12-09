/**
 * 老设备旧缓存遮盖新绑定原图 —— 回归测试
 *
 * 事故：`full_md_books.json` 的 `missingImages` 已归零，但老浏览器 IndexedDB 的
 * `bookPackages` 里存的是**绑图之前**的旧书目，`loadReservePool()` 只要读到带指纹的书
 * 就整本采用、跳过静态包，题卡永远显示「原题含 N 张 MinerU 原图，尚未绑定到本地」。
 *
 * 红线：静态包只读进内存，**绝不写回 `bookPackages`**；双端按 ID 并集合并未改。
 *
 * 运行：node tests/reserve-image-overlay.test.mjs
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { installIdbShim } from './helpers/idb-shim.mjs';

installIdbShim();

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const BOOKS = JSON.parse(fs.readFileSync(path.join(__dirname, '../assets/bank/full_md_books.json'), 'utf8'));
const PHY_BOOK = BOOKS.find((b) => b.subject === 'physics');

const { db } = await import('../src/core/db.js');
await db.init();

const {
  loadReservePool,
  clearReserveCache,
  fetchStaticBookPackages,
  applyStaticOverlay,
  STATIC_OVERLAY_FIELDS,
  RESERVE_STATIC_URLS,
} = await import('../src/core/reserve-bank.js');

let pass = 0;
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

/** 造一本「绑图之前」的旧书：抹掉全部 questionMeta[key].images */
function makeLegacyBook(book) {
  const clone = JSON.parse(JSON.stringify(book));
  for (const k of Object.keys(clone.questionMeta || {})) {
    delete clone.questionMeta[k].images;
  }
  return clone;
}

function stubFetch() {
  const real = globalThis.fetch;
  globalThis.fetch = async (url) => {
    if (RESERVE_STATIC_URLS.includes(String(url))) {
      return { ok: true, json: async () => JSON.parse(JSON.stringify(BOOKS)) };
    }
    throw new Error('unexpected url ' + url);
  };
  return () => { globalThis.fetch = real; };
}

const LEGACY = makeLegacyBook(PHY_BOOK);

console.log('\n[1] 纯函数：applyStaticOverlay');

await at('按「书目 id + 题号」覆盖图片与正文字段', async () => {
  const base = [
    { bookId: 'B1', qKey: '001', images: [], stemImages: [], analysisImages: [], orphanImages: [], missingImages: 3, stem: '旧题干', analysis: '', hasStem: true, printedPage: 1 },
    { bookId: 'B1', qKey: '002', images: [], missingImages: 1, stem: '旧', analysis: '', hasStem: true, printedPage: 2 },
  ];
  const fresh = [
    { bookId: 'B1', qKey: '001', images: [{ src: 'assets/bank/images/a.webp', w: 800, h: 600 }], stemImages: [{ src: 'assets/bank/images/a.webp' }], analysisImages: [], orphanImages: [], missingImages: 0, stem: '新题干', analysis: '新解析', hasStem: true, printedPage: 11 },
  ];
  applyStaticOverlay(base, fresh);
  assert.equal(base[0].missingImages, 0);
  assert.equal(base[0].images.length, 1);
  assert.equal(base[0].stem, '新题干');
  assert.equal(base[0].printedPage, 11);
  // 静态包里没有的题号保持原样
  assert.equal(base[1].missingImages, 1);
  assert.equal(base[1].stem, '旧');
});

await at('覆盖字段清单包含图片四件套与正文', async () => {
  for (const f of ['images', 'stemImages', 'analysisImages', 'missingImages', 'stem', 'analysis']) {
    assert.ok(STATIC_OVERLAY_FIELDS.includes(f), `缺少 ${f}`);
  }
});

await at('覆盖的是副本，不会把静态对象的数组引用带进来', async () => {
  const base = [{ bookId: 'B', qKey: '1', images: [], stemImages: [], analysisImages: [], orphanImages: [], missingImages: 1 }];
  const fresh = [{ bookId: 'B', qKey: '1', images: [{ src: 'x.webp' }], stemImages: [], analysisImages: [], orphanImages: [], missingImages: 0 }];
  applyStaticOverlay(base, fresh);
  base[0].images[0].src = 'mutated.webp';
  assert.equal(fresh[0].images[0].src, 'x.webp');
});

console.log('\n[2] 老设备：IndexedDB 存有绑图前的旧缓存');

await at('旧缓存存在时，静态包的图片与 missingImages:0 仍然生效', async () => {
  await db.put('bookPackages', LEGACY);
  clearReserveCache();
  const restore = stubFetch();
  try {
    const pool = await loadReservePool();
    const phy = pool.filter((x) => x.bookId === LEGACY.id);
    assert.equal(phy.length, 485, `物理条数异常：${phy.length}`);
    const withImgs = phy.filter((x) => x.images.length > 0);
    assert.ok(withImgs.length > 0, '覆盖后仍没有任何题带图');
    const stillMissing = phy.filter((x) => x.missingImages > 0);
    assert.equal(stillMissing.length, 0, `仍有 ${stillMissing.length} 题 missingImages>0，例如 ${stillMissing[0]?.qKey}`);
  } finally {
    restore();
  }
});

await at('覆盖后物理题图片总数与静态包一致', async () => {
  clearReserveCache();
  const restore = stubFetch();
  try {
    const pool = await loadReservePool();
    const fromDb = pool.filter((x) => x.bookId === LEGACY.id);
    const total = fromDb.reduce((a, x) => a + x.images.length, 0);
    const expected = Object.values(PHY_BOOK.questionMeta).reduce(
      (a, q) => a + (Array.isArray(q.images) ? new Set(q.images.map((i) => i.src)).size : 0),
      0
    );
    assert.equal(total, expected, `图片数 ${total} ≠ 静态包 ${expected}`);
    assert.ok(total >= 600, `物理图片数异常偏少：${total}`);
  } finally {
    restore();
  }
});

await at('绝不写回 bookPackages：库内旧记录依旧没有 images', async () => {
  clearReserveCache();
  const restore = stubFetch();
  try {
    await loadReservePool();
  } finally {
    restore();
  }
  const stored = await db.get('bookPackages', LEGACY.id);
  const withImages = Object.values(stored.questionMeta || {}).filter((q) => Array.isArray(q.images) && q.images.length);
  assert.equal(withImages.length, 0, `bookPackages 被写入了 ${withImages.length} 条 images`);
  assert.equal((await db.getAll('bookPackages')).length, 1, 'bookPackages 条数被改动');
});

await at('对照组：关闭静态兜底时旧缓存原样生效（证明是覆盖修复了问题）', async () => {
  clearReserveCache();
  const pool = await loadReservePool({ fetchStatic: false });
  const missing = pool.filter((x) => x.missingImages > 0).length;
  assert.ok(missing > 0, '关闭静态兜底后旧缓存不应有图');
});

await at('库内旧书之外，静态包里其余书目照常补进内存池', async () => {
  clearReserveCache();
  const restore = stubFetch();
  try {
    const pool = await loadReservePool();
    assert.equal(pool.filter((x) => x.subject === 'math').length, 202);
    assert.equal(pool.length, 687);
  } finally {
    restore();
  }
});

await at('静态包拉取失败时退回库内旧缓存，不抛错', async () => {
  clearReserveCache();
  const real = globalThis.fetch;
  globalThis.fetch = async () => { throw new Error('offline'); };
  try {
    const pool = await loadReservePool();
    assert.equal(pool.length, 485);
    assert.ok(pool.some((x) => x.missingImages > 0));
  } finally {
    globalThis.fetch = real;
  }
});

console.log(`\n通过 ${pass} 项断言`);
if (pass < 9) {
  console.error(`断言数低于预期：${pass}`);
  process.exitCode = 1;
}
