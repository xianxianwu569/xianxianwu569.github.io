/**
 * PDF.js 封装（APP_SPEC §4.2.1）：按需懒加载，本地 vendor 优先，仅在需要时才下载 1.4MB 脚本。
 */
const PDF_SRC = 'vendor/pdfjs/pdf.min.js';
const WORKER_SRC = 'vendor/pdfjs/pdf.worker.min.js';

let loadPromise = null;

export function loadPdfJs() {
  if (window.pdfjsLib) {
    window.pdfjsLib.GlobalWorkerOptions.workerSrc = WORKER_SRC;
    return Promise.resolve(window.pdfjsLib);
  }
  if (loadPromise) return loadPromise;
  loadPromise = new Promise((resolve, reject) => {
    const s = document.createElement('script');
    s.src = PDF_SRC;
    s.onload = () => {
      if (!window.pdfjsLib) {
        reject(new Error('PDF.js 加载后未找到全局对象'));
        return;
      }
      window.pdfjsLib.GlobalWorkerOptions.workerSrc = WORKER_SRC;
      resolve(window.pdfjsLib);
    };
    s.onerror = () => {
      loadPromise = null;
      reject(new Error('PDF.js 脚本加载失败，请确认通过本地 HTTP 服务访问'));
    };
    document.head.appendChild(s);
  });
  return loadPromise;
}

export async function openPdf(file) {
  const lib = await loadPdfJs();
  const data = new Uint8Array(await file.arrayBuffer());
  const task = lib.getDocument({ data });
  return task.promise;
}

/**
 * 渲染单页到新 Canvas
 */
export async function renderPdfPage(pdfDoc, pageNo, scale) {
  const page = await pdfDoc.getPage(pageNo);
  const viewport = page.getViewport({ scale });
  const canvas = document.createElement('canvas');
  canvas.width = Math.ceil(viewport.width);
  canvas.height = Math.ceil(viewport.height);
  const ctx = canvas.getContext('2d');
  ctx.fillStyle = '#FFFFFF';
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  await page.render({ canvasContext: ctx, viewport }).promise;
  return canvas;
}

/**
 * 提取 PDF 全部文本（知识库导入 .pdf 笔记），按页以空行分隔
 */
export async function extractPdfText(file) {
  const doc = await openPdf(file);
  const pages = [];
  for (let i = 1; i <= doc.numPages; i++) {
    const page = await doc.getPage(i);
    const content = await page.getTextContent();
    // 按纵坐标换行重建行
    const lines = [];
    let lastY = null;
    let buf = '';
    for (const item of content.items) {
      const y = item.transform ? Math.round(item.transform[5]) : 0;
      if (lastY !== null && Math.abs(y - lastY) > 3) {
        if (buf.trim()) lines.push(buf.trim());
        buf = '';
      }
      buf += item.str;
      lastY = y;
    }
    if (buf.trim()) lines.push(buf.trim());
    pages.push(lines.join('\n'));
  }
  doc.destroy?.();
  return pages.join('\n\n');
}

/**
 * 抽检 PDF 前 N 页（默认 3 页）字符密度，自动判定是否为原生文字层 PDF
 */
export async function inspectPdfDensity(pdfDoc, sampleCount = 3) {
  const totalPages = pdfDoc.numPages || 0;
  const picks = [];
  if (totalPages > 0) {
    const step = Math.max(1, Math.floor(totalPages / Math.max(1, sampleCount)));
    for (let p = 1; p <= totalPages && picks.length < sampleCount; p += step) {
      picks.push(p);
    }
  }
  let totalChars = 0;
  for (const pNo of picks) {
    const page = await pdfDoc.getPage(pNo);
    const content = await page.getTextContent();
    const chars = content.items.reduce((acc, it) => acc + String(it.str || '').replace(/\s+/g, '').length, 0);
    totalChars += chars;
  }
  const avgChars = picks.length ? Math.round(totalChars / picks.length) : 0;
  return {
    totalPages,
    sampledPages: picks,
    avgChars,
    isNativeText: avgChars >= 80,
  };
}

/**
 * 提取指定页码范围的带坐标文本行，并将底部 12% 区域分离为页脚候选区（用于识别真实印刷页码）
 */
export async function extractPdfPagesWithLayout(pdfDoc, startPage = 1, endPage = 2) {
  const s = Math.max(1, Math.min(startPage, pdfDoc.numPages));
  const e = Math.max(s, Math.min(endPage, pdfDoc.numPages));
  const out = [];

  for (let pNo = s; pNo <= e; pNo++) {
    const page = await pdfDoc.getPage(pNo);
    const vp = page.getViewport({ scale: 1 });
    const pageHeight = vp.height || 842;
    const footerThreshold = pageHeight * 0.12; // PDF 坐标系原点在左下角，y <= 12% 即底部页脚区
    const headerThreshold = pageHeight * 0.92; // 顶部 8% 页眉区

    const content = await page.getTextContent();
    const rawItems = content.items
      .filter((it) => String(it.str || '').trim().length > 0)
      .map((it) => ({
        str: String(it.str),
        x: it.transform ? it.transform[4] : 0,
        y: it.transform ? it.transform[5] : 0,
      }))
      .sort((a, b) => (Math.abs(b.y - a.y) > 4 ? b.y - a.y : a.x - b.x));

    const lines = [];
    for (const it of rawItems) {
      const last = lines[lines.length - 1];
      if (last && Math.abs(last.y - it.y) <= 4) {
        last.text += (last.text.endsWith(' ') || it.str.startsWith(' ') ? '' : ' ') + it.str;
      } else {
        lines.push({ text: it.str.trim(), x: it.x, y: it.y });
      }
    }

    const bodyLines = [];
    const footerLines = [];
    for (const ln of lines) {
      const clean = ln.text.replace(/\s+/g, ' ').trim();
      if (!clean) continue;
      if (ln.y <= footerThreshold) {
        footerLines.push(clean);
      } else if (ln.y < headerThreshold) {
        bodyLines.push(clean);
      }
    }

    out.push({
      pdfPage: pNo,
      pageWidth: vp.width,
      pageHeight,
      bodyLines,
      footerLines,
      rawText: bodyLines.join('\n'),
    });
  }
  return out;
}
