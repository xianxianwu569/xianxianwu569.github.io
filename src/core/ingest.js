/**
 * 题目入库：保存题目 JSON + 原图 Blob（IndexedDB）+ 文件元数据 + OCR 文本
 */
import { db } from './db.js';
import { uid } from './dom.js';

function buildFallbackOcr(data) {
  const p = data.problem || {};
  const lines = [];
  for (const s of p.sentences || []) lines.push(s.text);
  for (const q of p.subQuestions || []) lines.push(`${q.id}：${q.text}`);
  for (const o of p.options || []) lines.push(`${o.key}. ${o.text}`);
  return lines.join('\n');
}

/**
 * @param {object} data 已通过 normalizeProblem 的题目数据
 * @param {Array<{name:string, blob:Blob, size?:number}>} imageItems 原题图（已压缩）
 * @param {{source?:string}} opts
 */
export async function ingestProblem(data, imageItems = [], { source = '自传题目' } = {}) {
  data.meta.id = uid('prob'); // 永远生成新 id，防止 AI 返回固定 id 覆盖旧题
  data.meta.isDemo = false;
  data.meta.createdAt = Date.now();
  data.meta.source = source;

  const files = [];
  for (const it of imageItems) {
    const id = uid('img');
    await db.put('images', {
      id,
      problemId: data.meta.id,
      name: it.name || 'image.jpg',
      size: it.blob.size,
      type: it.blob.type || 'image/jpeg',
      blob: it.blob,
    });
    files.push({ id, name: it.name || 'image.jpg', size: it.blob.size, type: it.blob.type || 'image/jpeg' });
  }
  data.problem.originalImage = files[0]?.id || null;

  const ocrText = (data.problem.ocrText && String(data.problem.ocrText).trim()) || buildFallbackOcr(data);
  await db.saveProblem(data, { isDemo: false, files, ocrText });
  return data.meta.id;
}
