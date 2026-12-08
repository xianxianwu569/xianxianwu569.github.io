"""
零依赖纯 Python 无损 PDF 页码切分器（兼容传统 xref 与 PDF 1.5+ XRef 流 / ObjStm 压缩对象流）
用法：
  python 01_split_pdf.py --input book.pdf --start 1 --end 20 --output pilot.pdf
  python 01_split_pdf.py --info book.pdf
"""
import argparse
import re
import zlib
from pathlib import Path


def _unpredict_png(data: bytes, columns: int) -> bytes:
    row_len = columns + 1
    out = bytearray()
    prev = bytearray(columns)
    for i in range(0, len(data), row_len):
        row = data[i:i + row_len]
        if len(row) < row_len:
            break
        filt = row[0]
        cur = bytearray(row[1:])
        if filt == 0:  # None
            pass
        elif filt == 1:  # Sub
            for j in range(1, columns):
                cur[j] = (cur[j] + cur[j - 1]) & 0xFF
        elif filt == 2:  # Up
            for j in range(columns):
                cur[j] = (cur[j] + prev[j]) & 0xFF
        elif filt == 3:  # Average
            for j in range(columns):
                left = cur[j - 1] if j > 0 else 0
                cur[j] = (cur[j] + ((left + prev[j]) >> 1)) & 0xFF
        elif filt == 4:  # Paeth
            for j in range(columns):
                a = cur[j - 1] if j > 0 else 0
                b = prev[j]
                c = prev[j - 1] if j > 0 else 0
                p = a + b - c
                pa, pb, pc = abs(p - a), abs(p - b), abs(p - c)
                pr = a if (pa <= pb and pa <= pc) else (b if pb <= pc else c)
                cur[j] = (cur[j] + pr) & 0xFF
        out.extend(cur)
        prev = cur
    return bytes(out)


def _find_dict_end(buf: bytes, start: int) -> int:
    """找到与 start 处 '<<' 配对的 '>>' 结束位置（含 '>>' 之后）"""
    depth = 0
    i = start
    n = len(buf)
    in_str = 0
    while i < n - 1:
        b = buf[i]
        if in_str > 0:
            if b == 0x5C:  # backslash
                i += 2
                continue
            elif b == 0x28:
                in_str += 1
            elif b == 0x29:
                in_str -= 1
            i += 1
            continue
        if b == 0x28:  # '('
            in_str = 1
            i += 1
            continue
        if buf[i:i + 2] == b'<<':
            depth += 1
            i += 2
            continue
        if buf[i:i + 2] == b'>>':
            depth -= 1
            i += 2
            if depth == 0:
                return i
            continue
        i += 1
    return -1


class PurePdfReader:
    def __init__(self, path: Path):
        self.path = Path(path)
        self.fp = open(self.path, 'rb')
        self.size = self.path.stat().st_size
        self.xref = {}       # obj_num -> ('n', offset) or ('c', objstm_num, idx)
        self.trailer = b''
        self.root_num = None
        self._objstm_cache = {}
        self._load_xref()

    def close(self):
        self.fp.close()

    def _read_at(self, offset: int, length: int) -> bytes:
        self.fp.seek(offset)
        return self.fp.read(length)

    def _read_raw_obj_at(self, offset: int) -> bytes:
        """读取从 offset 开始的完整 indirect object（直到 endobj）"""
        self.fp.seek(offset)
        # 先读一小段解析字典与可能的 /Length
        head = self.fp.read(4096)
        m_hdr = re.match(rb'\s*(\d+)\s+(\d+)\s+obj\b', head)
        if not m_hdr:
            raise ValueError(f"offset {offset} 处不是合法的 PDF obj: {head[:60]!r}")
        body_start = m_hdr.end()
        d_pos = head.find(b'<<', body_start)
        # 检查是否是流对象
        stream_kw = re.search(rb'\bstream\r?\n', head[body_start:])
        endobj_kw = re.search(rb'\bendobj\b', head[body_start:])
        if endobj_kw and (not stream_kw or endobj_kw.start() < stream_kw.start()):
            return head[body_start:body_start + endobj_kw.start()].strip()

        if stream_kw:
            # 可能有较大流，按 /Length 读取或分块搜 endstream
            dict_part = head[body_start:body_start + stream_kw.start()]
            s_rel = body_start + stream_kw.end()
            m_len = re.search(rb'/Length\s+(\d+)(?!\s+\d+\s+R)\b', dict_part)
            if m_len:
                slen = int(m_len.group(1))
                self.fp.seek(offset + s_rel)
                sdata = self.fp.read(slen)
                tail = self.fp.read(256)
                m_es = re.search(rb'endstream\s*endobj', tail)
                if m_es:
                    return (dict_part + head[body_start + stream_kw.start():s_rel] + sdata + b'\nendstream').strip()
            # 回退：分块搜索 endstream
            self.fp.seek(offset + body_start)
            chunks = []
            buf = b''
            while True:
                blk = self.fp.read(262144)
                if not blk:
                    break
                buf += blk
                m_e = re.search(rb'\bendobj\b', buf)
                if m_e:
                    return buf[:m_e.start()].strip()
            raise ValueError(f"offset {offset} 处未找到 endobj")
        else:
            # 非流对象但大于 4096 字节
            self.fp.seek(offset + body_start)
            buf = b''
            while True:
                blk = self.fp.read(65536)
                if not blk:
                    break
                buf += blk
                m_e = re.search(rb'\bendobj\b', buf)
                if m_e:
                    return buf[:m_e.start()].strip()
            raise ValueError(f"offset {offset} 处未找到 endobj")

    def _load_xref(self):
        tail_size = min(self.size, 8192)
        tail = self._read_at(self.size - tail_size, tail_size)
        m = list(re.finditer(rb'startxref\s+(\d+)', tail))
        if not m:
            raise ValueError("PDF 末尾未找到 startxref")
        xref_off = int(m[-1].group(1))
        visited = set()
        while xref_off is not None and xref_off not in visited:
            visited.add(xref_off)
            xref_off = self._parse_xref_at(xref_off)
        if not self.root_num:
            raise ValueError("未在 trailer/XRef 中找到 /Root")

    def _parse_xref_at(self, offset: int):
        chunk = self._read_at(offset, 1024)
        if chunk.lstrip().startswith(b'xref'):
            # 传统明文 xref 表
            self.fp.seek(offset)
            buf = b''
            while True:
                blk = self.fp.read(65536)
                if not blk:
                    break
                buf += blk
                if b'startxref' in buf:
                    break
            t_pos = buf.find(b'trailer')
            if t_pos == -1:
                raise ValueError("传统 xref 后未找到 trailer")
            xref_text = buf[:t_pos].decode('latin1', errors='ignore')
            lines = [ln.strip() for ln in xref_text.splitlines() if ln.strip()]
            idx = 1  # skip 'xref'
            while idx < len(lines):
                parts = lines[idx].split()
                if len(parts) == 2 and parts[0].isdigit() and parts[1].isdigit():
                    start_num, count = int(parts[0]), int(parts[1])
                    idx += 1
                    for k in range(count):
                        if idx >= len(lines):
                            break
                        ep = lines[idx].split()
                        if len(ep) >= 3 and ep[2] == 'n':
                            obj_num = start_num + k
                            if obj_num not in self.xref:
                                self.xref[obj_num] = ('n', int(ep[0]))
                        idx += 1
                else:
                    idx += 1
            d_start = buf.find(b'<<', t_pos)
            d_end = _find_dict_end(buf, d_start)
            tdict = buf[d_start:d_end]
            if not self.root_num:
                m_root = re.search(rb'/Root\s+(\d+)\s+\d+\s+R', tdict)
                if m_root:
                    self.root_num = int(m_root.group(1))
            m_prev = re.search(rb'/Prev\s+(\d+)', tdict)
            return int(m_prev.group(1)) if m_prev else None
        else:
            # PDF 1.5+ /Type/XRef 流
            raw = self._read_raw_obj_at(offset)
            d_start = raw.find(b'<<')
            d_end = _find_dict_end(raw, d_start)
            tdict = raw[d_start:d_end]
            if not self.root_num:
                m_root = re.search(rb'/Root\s+(\d+)\s+\d+\s+R', tdict)
                if m_root:
                    self.root_num = int(m_root.group(1))
            m_w = re.search(rb'/W\s*\[\s*(\d+)\s+(\d+)\s+(\d+)\s*\]', tdict)
            w = [int(m_w.group(1)), int(m_w.group(2)), int(m_w.group(3))]
            m_size = re.search(rb'/Size\s+(\d+)', tdict)
            size = int(m_size.group(1)) if m_size else 0
            m_idx = re.search(rb'/Index\s*\[([^\]]+)\]', tdict)
            if m_idx:
                nums = [int(x) for x in m_idx.group(1).split()]
                ranges = [(nums[i], nums[i + 1]) for i in range(0, len(nums), 2)]
            else:
                ranges = [(0, size)]
            m_st = re.search(rb'\bstream\r?\n', raw[d_end:])
            s_start = d_end + m_st.end()
            s_end = raw.rfind(b'endstream')
            sdata = raw[s_start:s_end]
            if sdata.endswith(b'\r\n'):
                sdata = sdata[:-2]
            elif sdata.endswith(b'\n') or sdata.endswith(b'\r'):
                sdata = sdata[:-1]
            if b'/FlateDecode' in tdict:
                sdata = zlib.decompress(sdata)
            m_pred = re.search(rb'/Predictor\s+(\d+)', tdict)
            if m_pred and int(m_pred.group(1)) >= 10:
                m_col = re.search(rb'/Columns\s+(\d+)', tdict)
                cols = int(m_col.group(1)) if m_col else sum(w)
                sdata = _unpredict_png(sdata, cols)

            stride = sum(w)
            pos = 0
            for start_num, count in ranges:
                for k in range(count):
                    if pos + stride > len(sdata):
                        break
                    rec = sdata[pos:pos + stride]
                    pos += stride
                    f1 = int.from_bytes(rec[0:w[0]], 'big') if w[0] else 1
                    f2 = int.from_bytes(rec[w[0]:w[0] + w[1]], 'big') if w[1] else 0
                    f3 = int.from_bytes(rec[w[0] + w[1]:stride], 'big') if w[2] else 0
                    obj_num = start_num + k
                    if obj_num not in self.xref:
                        if f1 == 1:
                            self.xref[obj_num] = ('n', f2)
                        elif f1 == 2:
                            self.xref[obj_num] = ('c', f2, f3)

            m_prev = re.search(rb'/Prev\s+(\d+)', tdict)
            return int(m_prev.group(1)) if m_prev else None

    def _load_objstm(self, stm_num: int):
        if stm_num in self._objstm_cache:
            return self._objstm_cache[stm_num]
        raw = self.get_obj(stm_num)
        d_start = raw.find(b'<<')
        d_end = _find_dict_end(raw, d_start)
        tdict = raw[d_start:d_end]
        n = int(re.search(rb'/N\s+(\d+)', tdict).group(1))
        first = int(re.search(rb'/First\s+(\d+)', tdict).group(1))
        m_st = re.search(rb'\bstream\r?\n', raw[d_end:])
        s_start = d_end + m_st.end()
        s_end = raw.rfind(b'endstream')
        sdata = raw[s_start:s_end]
        if sdata.endswith(b'\r\n'):
            sdata = sdata[:-2]
        elif sdata.endswith(b'\n') or sdata.endswith(b'\r'):
            sdata = sdata[:-1]
        if b'/FlateDecode' in tdict:
            sdata = zlib.decompress(sdata)
        header_nums = [int(x) for x in sdata[:first].split()]
        objs = {}
        for i in range(n):
            onum = header_nums[2 * i]
            off = first + header_nums[2 * i + 1]
            end = first + header_nums[2 * (i + 1) + 1] if i + 1 < n else len(sdata)
            objs[onum] = sdata[off:end].strip()
        self._objstm_cache[stm_num] = objs
        return objs

    def get_obj(self, obj_num: int) -> bytes:
        entry = self.xref.get(obj_num)
        if not entry:
            raise KeyError(f"找不到对象 {obj_num}")
        if entry[0] == 'n':
            return self._read_raw_obj_at(entry[1])
        else:
            objs = self._load_objstm(entry[1])
            return objs[obj_num]

    def get_pages(self):
        root = self.get_obj(self.root_num)
        pages_num = int(re.search(rb'/Pages\s+(\d+)\s+\d+\s+R', root).group(1))
        pages = []

        def walk(node_num: int, inherited: dict):
            raw = self.get_obj(node_num)
            d_start = raw.find(b'<<')
            d_end = _find_dict_end(raw, d_start)
            d = raw[d_start:d_end]
            cur_inh = dict(inherited)
            for key in (b'/MediaBox', b'/CropBox', b'/Rotate', b'/Resources'):
                val = self._extract_dict_entry(d, key)
                if val is not None:
                    cur_inh[key] = val
            if re.search(rb'/Type\s*/Pages\b', d):
                # 可能是间接引用的 /Kids 数组
                m_kids_ref = re.search(rb'/Kids\s+(\d+)\s+\d+\s+R', d)
                if m_kids_ref:
                    kids_raw = self.get_obj(int(m_kids_ref.group(1)))
                else:
                    m_kids = re.search(rb'/Kids\s*\[([^\]]*)\]', d, re.S)
                    kids_raw = m_kids.group(1) if m_kids else b''
                for km in re.finditer(rb'(\d+)\s+\d+\s+R', kids_raw):
                    walk(int(km.group(1)), cur_inh)
            else:
                pages.append((node_num, cur_inh))

        walk(pages_num, {})
        return pages

    def _extract_dict_entry(self, d: bytes, key: bytes):
        m = re.search(re.escape(key) + rb'(?![A-Za-z0-9_])', d)
        if not m:
            return None
        i = m.end()
        n = len(d)
        while i < n and d[i] in b' \t\r\n':
            i += 1
        if i >= n:
            return None
        if d[i:i + 2] == b'<<':
            end = _find_dict_end(d, i)
            return d[i:end]
        elif d[i:i + 1] == b'[':
            depth = 0
            j = i
            while j < n:
                if d[j] == 0x5B:
                    depth += 1
                elif d[j] == 0x5D:
                    depth -= 1
                    if depth == 0:
                        return d[i:j + 1]
                j += 1
            return None
        else:
            # 可能是 indirect ref (e.g. 12 0 R) 或数字
            m_ref = re.match(rb'(\d+\s+\d+\s+R|-?\d+(?:\.\d+)?)', d[i:])
            return m_ref.group(1) if m_ref else None

    def extract_range(self, start_page: int, end_page: int, out_path: Path):
        """1-based inclusive page range [start_page, end_page]"""
        all_pages = self.get_pages()
        total = len(all_pages)
        s = max(1, start_page)
        e = min(total, end_page)
        if s > e:
            raise ValueError(f"无效页码范围 {start_page}-{end_page}（总页数 {total}）")
        selected = all_pages[s - 1:e]

        # 收集所需对象，同时避免顺着 /Parent /P /StructParents 拖进无关页面
        needed = {}  # old_num -> raw bytes
        page_new_bodies = []

        def collect_refs(raw_bytes: bytes):
            # 只扫描流之前的字典或非流全文
            m_st = re.search(rb'\bstream\r?\n', raw_bytes)
            scan = raw_bytes[:m_st.start()] if m_st else raw_bytes
            # 剥除 /Parent x 0 R
            scan = re.sub(rb'/Parent\s+\d+\s+\d+\s+R', b'', scan)
            for m in re.finditer(rb'(\d+)\s+0\s+R\b', scan):
                ref_num = int(m.group(1))
                if ref_num not in needed:
                    try:
                        obj_raw = self.get_obj(ref_num)
                    except KeyError:
                        continue
                    needed[ref_num] = obj_raw
                    collect_refs(obj_raw)

        # 为每个选中页面准备清洗后的 Page 字典（补齐继承属性，替换 /Parent）
        page_old_nums = [p[0] for p in selected]
        for pnum, inh in selected:
            raw = self.get_obj(pnum)
            d_start = raw.find(b'<<')
            d_end = _find_dict_end(raw, d_start)
            d = raw[d_start:d_end]
            # 去掉 /Parent、/StructParents、/B、/Annots（保留主要内容与资源）
            d_clean = re.sub(rb'/Parent\s+\d+\s+\d+\s+R', b'', d)
            # 补全继承的 /MediaBox /Resources /CropBox /Rotate
            extra = bytearray()
            for key, val in inh.items():
                if not re.search(re.escape(key) + rb'(?![A-Za-z0-9_])', d_clean):
                    extra.extend(b' ' + key + b' ' + val)
            d_clean = d_clean[:-2] + bytes(extra) + b' /Parent 2 0 R>>'
            needed[pnum] = d_clean
            collect_refs(d_clean)

        # 分配新编号：1=Catalog, 2=Pages, 3..=收集到的对象
        old_to_new = {}
        ordered_old = list(needed.keys())
        for idx, onum in enumerate(ordered_old, start=3):
            old_to_new[onum] = idx

        def remap_refs(raw_bytes: bytes) -> bytes:
            m_st = re.search(rb'\bstream\r?\n', raw_bytes)
            if m_st:
                head = raw_bytes[:m_st.start()]
                tail = raw_bytes[m_st.start():]
            else:
                head = raw_bytes
                tail = b''

            def _sub(m):
                on = int(m.group(1))
                if on in old_to_new:
                    return f"{old_to_new[on]} 0 R".encode('ascii')
                return m.group(0)

            return re.sub(rb'(\d+)\s+0\s+R\b', _sub, head) + tail

        out_path = Path(out_path)
        out_path.parent.mkdir(parents=True, exist_ok=True)
        offsets = {}

        with open(out_path, 'wb') as out:
            out.write(b'%PDF-1.7\n%\xe2\xe3\xcf\xd3\n')

            # Obj 1: Catalog
            offsets[1] = out.tell()
            out.write(b'1 0 obj\n<</Type /Catalog /Pages 2 0 R>>\nendobj\n')

            # Obj 2: Pages
            kids_str = ' '.join(f'{old_to_new[pn]} 0 R' for pn in page_old_nums).encode('ascii')
            offsets[2] = out.tell()
            out.write(b'2 0 obj\n<</Type /Pages /Count ' + str(len(page_old_nums)).encode('ascii') + b' /Kids [' + kids_str + b']>>\nendobj\n')

            # Other objects
            for onum in ordered_old:
                nnum = old_to_new[onum]
                body = remap_refs(needed[onum])
                # 保证被切出的 Page 对象的 /Parent 严格指向 2 0 R（避免原编号 2 恰好也在映射表中）
                if onum in page_old_nums:
                    body = re.sub(rb'/Parent\s+\d+\s+0\s+R', b'/Parent 2 0 R', body)
                offsets[nnum] = out.tell()
                out.write(f'{nnum} 0 obj\n'.encode('ascii'))
                out.write(body)
                out.write(b'\nendobj\n')

            total_objs = len(ordered_old) + 3
            xref_start = out.tell()
            out.write(f'xref\n0 {total_objs}\n'.encode('ascii'))
            out.write(b'0000000000 65535 f \n')
            for i in range(1, total_objs):
                out.write(f'{offsets[i]:010d} 00000 n \n'.encode('ascii'))
            out.write(f'trailer\n<</Size {total_objs} /Root 1 0 R>>\nstartxref\n{xref_start}\n%%EOF\n'.encode('ascii'))

        return {
            "source": str(self.path),
            "total_source_pages": total,
            "start_page": s,
            "end_page": e,
            "extracted_pages": len(page_old_nums),
            "output": str(out_path),
            "output_size_mb": round(out_path.stat().st_size / (1024 * 1024), 2),
        }


def main():
    parser = argparse.ArgumentParser(description="零依赖无损 PDF 切分工具")
    parser.add_argument("--input", required=True, help="输入 PDF 路径")
    parser.add_argument("--info", action="store_true", help="仅查看精确页数")
    parser.add_argument("--start", type=int, default=1, help="起始 PDF 页码（1-based）")
    parser.add_argument("--end", type=int, default=20, help="结束 PDF 页码（含）")
    parser.add_argument("--output", default="", help="输出 PDF 路径")
    args = parser.parse_args()

    reader = PurePdfReader(Path(args.input))
    try:
        pages = reader.get_pages()
        if args.info:
            print(f"{Path(args.input).name}: exact_pages={len(pages)}, xref_objs={len(reader.xref)}")
            return
        if not args.output:
            raise ValueError("切分模式必须指定 --output")
        res = reader.extract_range(args.start, args.end, Path(args.output))
        print(res)
    finally:
        reader.close()


if __name__ == "__main__":
    main()
