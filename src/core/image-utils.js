/**
 * 图片工具：Canvas 自动压缩（APP_SPEC §4.2.3）
 * 发送 API 与存入 IndexedDB 前，限制最长边 1600px，导出 image/jpeg（质量 0.85）。
 */
export const MAX_EDGE = 1600;
export const JPEG_QUALITY = 0.85;

export function loadImageFromBlob(blob) {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(blob);
    const img = new Image();
    img.onload = () => {
      resolve({ img, url });
    };
    img.onerror = () => {
      URL.revokeObjectURL(url);
      reject(new Error('图片无法解码，请换一张图片'));
    };
    img.src = url;
  });
}

function canvasToBlob(canvas, type = 'image/jpeg', quality = JPEG_QUALITY) {
  return new Promise((resolve, reject) => {
    canvas.toBlob(
      (b) => (b ? resolve(b) : reject(new Error('Canvas 导出失败'))),
      type,
      quality
    );
  });
}

/**
 * 压缩任意图片 Blob，返回 { blob, width, height, originalSize, size }
 */
export async function compressImage(blob, { maxEdge = MAX_EDGE, quality = JPEG_QUALITY } = {}) {
  const { img, url } = await loadImageFromBlob(blob);
  try {
    const nw = img.naturalWidth || img.width;
    const nh = img.naturalHeight || img.height;
    const ratio = Math.min(1, maxEdge / Math.max(nw, nh));
    const w = Math.max(1, Math.round(nw * ratio));
    const h = Math.max(1, Math.round(nh * ratio));
    const canvas = document.createElement('canvas');
    canvas.width = w;
    canvas.height = h;
    const ctx = canvas.getContext('2d');
    ctx.fillStyle = '#FFFFFF'; // PNG 透明底转白底，避免 JPEG 变黑
    ctx.fillRect(0, 0, w, h);
    ctx.drawImage(img, 0, 0, w, h);
    const out = await canvasToBlob(canvas, 'image/jpeg', quality);
    return { blob: out, width: w, height: h, originalSize: blob.size, size: out.size };
  } finally {
    URL.revokeObjectURL(url);
  }
}

/**
 * 将 Canvas 直接压缩为 JPEG（PDF 页渲染后使用）
 */
export async function compressCanvas(canvas, { maxEdge = MAX_EDGE, quality = JPEG_QUALITY } = {}) {
  const ratio = Math.min(1, maxEdge / Math.max(canvas.width, canvas.height));
  const w = Math.max(1, Math.round(canvas.width * ratio));
  const h = Math.max(1, Math.round(canvas.height * ratio));
  const target = document.createElement('canvas');
  target.width = w;
  target.height = h;
  const ctx = target.getContext('2d');
  ctx.fillStyle = '#FFFFFF';
  ctx.fillRect(0, 0, w, h);
  ctx.drawImage(canvas, 0, 0, w, h);
  const blob = await canvasToBlob(target, 'image/jpeg', quality);
  return { blob, width: w, height: h, originalSize: 0, size: blob.size };
}

/**
 * 从原图 Blob 中裁剪矩形区域（natural 像素坐标），输出压缩后的 JPEG
 */
export async function cropImage(blob, rect) {
  const { img, url } = await loadImageFromBlob(blob);
  try {
    const sx = Math.max(0, Math.round(rect.x));
    const sy = Math.max(0, Math.round(rect.y));
    const sw = Math.max(1, Math.min(Math.round(rect.w), img.naturalWidth - sx));
    const sh = Math.max(1, Math.min(Math.round(rect.h), img.naturalHeight - sy));
    const canvas = document.createElement('canvas');
    canvas.width = sw;
    canvas.height = sh;
    const ctx = canvas.getContext('2d');
    ctx.fillStyle = '#FFFFFF';
    ctx.fillRect(0, 0, sw, sh);
    ctx.drawImage(img, sx, sy, sw, sh, 0, 0, sw, sh);
    return compressCanvas(canvas);
  } finally {
    URL.revokeObjectURL(url);
  }
}

export function blobToDataURL(blob) {
  return new Promise((resolve, reject) => {
    const fr = new FileReader();
    fr.onload = () => resolve(fr.result);
    fr.onerror = () => reject(fr.error);
    fr.readAsDataURL(blob);
  });
}

export async function dataURLToBlob(dataUrl) {
  const res = await fetch(dataUrl);
  return res.blob();
}

export function readFileAsText(file) {
  return new Promise((resolve, reject) => {
    const fr = new FileReader();
    fr.onload = () => resolve(String(fr.result || ''));
    fr.onerror = () => reject(fr.error);
    fr.readAsText(file, 'utf-8');
  });
}

export function formatSize(bytes) {
  const n = Number(bytes) || 0;
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${Math.round(n / 1024)} KB`;
  return `${(n / 1024 / 1024).toFixed(1)} MB`;
}
