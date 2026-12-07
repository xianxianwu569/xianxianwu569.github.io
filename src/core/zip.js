/**
 * 零依赖纯前端 ZIP 解压器（支持 STORE=0 与 DEFLATE=8 via DecompressionStream('deflate-raw')）
 * 专供 MinerU 导出的 .zip 压缩包前端解压读取 content_list.json 与 middle.json。
 */

const EOCD_SIG = 0x06054b50;
const CD_SIG = 0x02014b50;
const LFH_SIG = 0x04034b50;

function readUint16(view, off) {
  return view.getUint16(off, true);
}
function readUint32(view, off) {
  return view.getUint32(off, true);
}

async function inflateRaw(bytes) {
  if (typeof DecompressionStream === 'undefined') {
    throw new Error('当前浏览器不支持 DecompressionStream，请升级浏览器或改用原生 PDF / Markdown 通道');
  }
  const ds = new DecompressionStream('deflate-raw');
  const writer = ds.writable.getWriter();
  writer.write(bytes);
  writer.close();
  const ab = await new Response(ds.readable).arrayBuffer();
  return new Uint8Array(ab);
}

/**
 * 解析 ZIP 文件并返回条目索引：[{ name, method, compressedSize, uncompressedSize, localHeaderOffset }]
 */
export async function listZipEntries(fileOrBuffer) {
  const ab = fileOrBuffer instanceof ArrayBuffer ? fileOrBuffer : await fileOrBuffer.arrayBuffer();
  const bytes = new Uint8Array(ab);
  const view = new DataView(ab);

  // 从文件末尾反向查找 EOCD 签名
  const minOffset = Math.max(0, bytes.length - 65557);
  let eocdOffset = -1;
  for (let i = bytes.length - 22; i >= minOffset; i--) {
    if (readUint32(view, i) === EOCD_SIG) {
      eocdOffset = i;
      break;
    }
  }
  if (eocdOffset === -1) {
    throw new Error('无效的 ZIP 文件（未找到中央目录结束标记）');
  }

  const totalEntries = readUint16(view, eocdOffset + 10);
  const cdOffset = readUint32(view, eocdOffset + 16);
  const decoder = new TextDecoder('utf-8');

  const entries = [];
  let ptr = cdOffset;
  for (let i = 0; i < totalEntries && ptr + 46 <= bytes.length; i++) {
    if (readUint32(view, ptr) !== CD_SIG) break;
    const method = readUint16(view, ptr + 10);
    const compressedSize = readUint32(view, ptr + 20);
    const uncompressedSize = readUint32(view, ptr + 24);
    const nameLen = readUint16(view, ptr + 28);
    const extraLen = readUint16(view, ptr + 30);
    const commentLen = readUint16(view, ptr + 32);
    const localHeaderOffset = readUint32(view, ptr + 42);
    const name = decoder.decode(bytes.subarray(ptr + 46, ptr + 46 + nameLen));
    entries.push({ name, method, compressedSize, uncompressedSize, localHeaderOffset });
    ptr += 46 + nameLen + extraLen + commentLen;
  }

  return { bytes, view, entries };
}

/**
 * 解压单个 ZIP 条目为 Uint8Array
 */
export async function extractZipEntryBytes(zipCtx, entry) {
  const { bytes, view } = zipCtx;
  const off = entry.localHeaderOffset;
  if (readUint32(view, off) !== LFH_SIG) {
    throw new Error(`ZIP 条目损坏：${entry.name}`);
  }
  const nameLen = readUint16(view, off + 26);
  const extraLen = readUint16(view, off + 28);
  const dataStart = off + 30 + nameLen + extraLen;
  const slice = bytes.subarray(dataStart, dataStart + entry.compressedSize);

  if (entry.method === 0) return slice;
  if (entry.method === 8) return inflateRaw(slice);
  throw new Error(`不支持的 ZIP 压缩方式 (${entry.method})：${entry.name}`);
}

export async function extractZipEntryText(zipCtx, entry) {
  const raw = await extractZipEntryBytes(zipCtx, entry);
  return new TextDecoder('utf-8').decode(raw);
}
