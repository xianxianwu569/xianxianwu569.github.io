#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
bind_mineru_images.py —— 把 MinerU 导出的原图批量绑定到 full_md_books.json

【严格约束】
- 纯本地执行：只用本地文件系统 + 正则 / 题号匹配 + Pillow 图像处理。
- 严禁调用任何大模型、视觉 API 或网络请求 —— 零积分消耗。
- 不向 problems / reviews / cards 写入任何记录（储备题红线）。

【数据流】
  MinerU 原图 (3 本物理书 images/)      ─┐
  index.json 权威映射 (题号→图名+bbox)  ─┼→ 压缩 webp → assets/bank/images/
  full_md_books.json pages[].bodyText   ─┘        ↓
                                       回写 questionMeta[key].images

【字段契约】写入的 images 字段必须与前端渲染完全一致：
  src/core/reserve-bank.js   → normalizeReserveItem() 读取 qMeta.images
  src/core/past-papers.js    → reserveItemToPaperView() 透传 images
  src/views/library/similar-card.js → 卡片按 images 渲染 <img>

用法：
  python scripts/bind_mineru_images.py --dry-run     # 只对账，不写盘
  python scripts/bind_mineru_images.py               # 实际压缩 + 回写
"""

from __future__ import annotations

import argparse
import json
import os
import re
import shutil
import sys
from collections import defaultdict
from pathlib import Path

try:
    from PIL import Image
except ImportError:
    print("缺少 Pillow，请先执行：pip install Pillow", file=sys.stderr)
    sys.exit(2)

# --------------------------------------------------------------------------
# 常量
# --------------------------------------------------------------------------

ROOT = Path(__file__).resolve().parent.parent
BANK_JSON = ROOT / "assets" / "bank" / "full_md_books.json"
OUT_DIR = ROOT / "assets" / "bank" / "images"

# MinerU 导出根目录（三科的 images/ 都在其下）
MINERU_ROOT = Path(r"C:\Users\z\.gemini\antigravity\scratch\mineru-question-bank")
MINERU_BOOKS = ["phy_book1", "phy_book2", "phy_book3", "math_daoshu", "cn_part1", "cn_part2"]

# 额外图库目录（语文 full_books 产物里也有一份 images/，作为兜底）
EXTRA_IMAGE_DIRS = [
    MINERU_ROOT / "output" / "full_books" / "01_语文_2026陈焕文135习题册" / "images",
]

# 学科 → 权威 index.json（有则用其「题 id → 图名 + bbox」映射）
MINERU_INDEX = {
    "physics": MINERU_ROOT / "output" / "full_books" / "03_物理_高中物理经典名题精解精析" / "index.json",
    "math": MINERU_ROOT / "output" / "full_books" / "02_数学_数心引力导数" / "index.json",
}

# 前端渲染读取的相对路径前缀（站点根为仓库根，见 md-books.js 的 ./assets/bank/...）
WEB_PREFIX = "assets/bank/images"

MAX_WIDTH = 800
WEBP_QUALITY = 82

IMAGE_REF_RE = re.compile(r"!\[[^\]]*\]\(([^)]+)\)")

# 与 reserve-bank.js 的 ANALYSIS_HEAD_RE 保持一致：解析部分单独统计图片
ANALYSIS_HEAD_RE = re.compile(r"(?:^|\n)\s*#{0,6}\s*(思路分析|满分解答|精要点评|【解析】|解析[:：])")


# --------------------------------------------------------------------------
# 工具
# --------------------------------------------------------------------------

def human(n: int) -> str:
    if n >= 1024 * 1024:
        return f"{n / 1024 / 1024:.2f} MB"
    if n >= 1024:
        return f"{n / 1024:.1f} KB"
    return f"{n} B"


def build_image_index() -> dict[str, Path]:
    """扫描三科所有 images/，建立「图名 → 绝对路径」索引。"""
    index: dict[str, Path] = {}
    dup: list[str] = []
    dirs = [MINERU_ROOT / "mineru_raw" / b / "images" for b in MINERU_BOOKS] + list(EXTRA_IMAGE_DIRS)
    for d in dirs:
        if not d.is_dir():
            print(f"  ⚠️  缺失目录：{d}")
            continue
        for f in os.listdir(d):
            p = d / f
            if not p.is_file():
                continue
            if f in index:
                dup.append(f)
            index[f] = p
    if dup:
        print(f"  ⚠️  跨目录重名图 {len(dup)} 张（保留首次命中）")
    return index


def load_authoritative_map(subject: str) -> dict[str, list[dict]]:
    """
    读取该学科 index.json 的权威「题 id → images」映射。
    物理 index.json 里 Q104 / Q476 各出现 2 次（跨页拆分），需按 id 聚合去重。
    返回 by_id（题 id → 图记录列表）。
    """
    path = MINERU_INDEX.get(subject)
    if path is None:
        return {}
    if not path.is_file():
        print(f"  ⚠️  {subject} index.json 不存在：{path}（退化为纯 bodyText 推断）")
        return {}
    raw = json.loads(path.read_text(encoding="utf-8"))
    by_id: dict[str, list[dict]] = defaultdict(list)
    seen: set[tuple[str, str]] = set()
    for it in raw:
        qid = it.get("id") or ""
        for im in it.get("images") or []:
            fname = im.get("file")
            if not fname:
                continue
            key = (qid, fname)
            if key in seen:      # 同一题同一图不重复计
                continue
            seen.add(key)
            rec = {
                "file": fname,
                "printedPage": im.get("printed_page"),
                "bbox": im.get("bbox"),
                "caption": im.get("caption") or "",
            }
            by_id[qid].append(rec)
    return dict(by_id)


def split_stem_analysis(raw: str) -> tuple[str, str]:
    """与 reserve-bank.js 的 splitStemAndAnalysis() 同构：切出题干与解析。"""
    m = ANALYSIS_HEAD_RE.search(raw)
    if m:
        return raw[: m.start()], raw[m.start():].strip()
    return raw, ""


def scan_bodytext(book: dict) -> dict[str, list[str]]:
    """
    扫 pages[].bodyText，按「题号行首切块」推断每题引用的图名。
    切块规则与 reserve-bank.js 的 buildStemIndex() 一致：
      行首 `N.` / `N、` / `N．` / `N ` 且 N 属于本页 questions[] → 新题开始。
    返回 题号(字符串) → [图名, ...]（按出现顺序去重）。
    """
    out: dict[str, list[str]] = defaultdict(list)
    num_re = re.compile(r"^\s*#{0,6}\s*(\d{1,3})\s*(?:[.、．:：]\s*|\s+)\S")
    for page in book.get("pages") or []:
        expected = {str(q).strip() for q in (page.get("questions") or [])}
        if not expected:
            continue
        body = page.get("bodyText") or ""
        seen_nums: set[str] = set()
        cur: str | None = None
        for line in body.split("\n"):
            m = num_re.match(line)
            num = m.group(1) if m else None
            if num and num in expected and num not in seen_nums:
                seen_nums.add(num)
                cur = num
            if cur is None:
                continue
            for im in IMAGE_REF_RE.finditer(line):
                fname = os.path.basename(im.group(1).strip())
                if fname and fname not in out[cur]:
                    out[cur].append(fname)
    return dict(out)


def scan_page_images(book: dict) -> dict[int, list[str]]:
    """
    按页收集正文引用的图名（不区分题号）。
    用于无 questionMeta 的书（如语文），或作为题号推断的兜底。
    返回 印刷页 → [图名, ...]（按出现顺序去重）。
    """
    out: dict[int, list[str]] = defaultdict(list)
    for page in book.get("pages") or []:
        body = page.get("bodyText") or ""
        for im in IMAGE_REF_RE.finditer(body):
            fname = os.path.basename(im.group(1).strip())
            if fname and fname not in out[page.get("printedPage")]:
                out[page.get("printedPage")].append(fname)
    return dict(out)


def compress(src: Path, dst: Path, stats: dict) -> tuple[int, int]:
    """压缩为 webp，最大宽度 MAX_WIDTH。返回 (原始字节, 输出字节)。"""
    src_size = src.stat().st_size
    with Image.open(src) as im:
        im.load()
        if im.mode in ("RGBA", "LA", "P"):
            im = im.convert("RGBA")
        elif im.mode != "RGB":
            im = im.convert("RGB")
        w, h = im.size
        if w > MAX_WIDTH:
            nh = max(1, round(h * MAX_WIDTH / w))
            im = im.resize((MAX_WIDTH, nh), Image.LANCZOS)
            stats["resized"] += 1
        im.save(dst, "WEBP", quality=WEBP_QUALITY, method=6)
    return src_size, dst.stat().st_size


# --------------------------------------------------------------------------
# 主流程
# --------------------------------------------------------------------------

def main() -> int:
    ap = argparse.ArgumentParser(description="把 MinerU 原图绑定到 full_md_books.json（纯本地）")
    ap.add_argument("--dry-run", action="store_true", help="只对账，不压缩、不写盘")
    ap.add_argument("--backup", action="store_true", help="回写前备份 full_md_books.json")
    ap.add_argument("--keep-existing", action="store_true", help="跳过已存在的 webp（增量）")
    args = ap.parse_args()

    print("=" * 78)
    print("MinerU 原图批量绑定（纯本地 · 零大模型调用）")
    print("=" * 78)

    if not BANK_JSON.is_file():
        print(f"❌ 找不到 {BANK_JSON}", file=sys.stderr)
        return 2

    print(f"\n[1] 读取 {BANK_JSON.relative_to(ROOT)}")
    books = json.loads(BANK_JSON.read_text(encoding="utf-8"))
    for b in books:
        print(f"    {b.get('subject'):8s} 《{b.get('bookName')}》  "
              f"pages={len(b.get('pages') or [])}  questionMeta={len(b.get('questionMeta') or {})}")

    print("\n[2] 建立 MinerU 图库索引")
    img_index = build_image_index()
    print(f"    可用原图 {len(img_index)} 张（{len(MINERU_BOOKS)} 个 raw 目录 + {len(EXTRA_IMAGE_DIRS)} 个额外目录）")
    if not img_index:
        print("❌ 图库为空，终止", file=sys.stderr)
        return 2

    # ---- 逐学科制定绑定计划 ----
    # plan[subject] = { "keys": {题号key: [图记录]}, "pages": {印刷页: [图名]} }
    plans: dict[str, dict] = {}
    need_files: dict[str, Path] = {}
    unmatched_files: list[str] = []
    src_tag: dict[str, str] = {}

    for book in books:
        subject = book.get("subject")
        qmeta = book.get("questionMeta") or {}
        pages = book.get("pages") or []
        if not pages:
            continue

        print(f"\n[3] {subject} —— 制定绑定计划")
        by_id = load_authoritative_map(subject)
        page_map = scan_page_images(book)
        page_total = sum(len(v) for v in page_map.values())

        if qmeta:
            # 有 questionMeta：index.json 权威映射 + bodyText 题号推断，两者合并
            body_map = scan_bodytext(book)
            print(f"    index.json：{len(by_id)} 个题 id，{sum(len(v) for v in by_id.values())} 条图记录")
            print(f"    bodyText：{len(body_map)} 题含图，{sum(len(v) for v in body_map.values())} 条题号归属引用"
                  f"（按页合计 {page_total} 条）")
            keys: dict[str, list[dict]] = {}
            for key, q in qmeta.items():
                qid = q.get("id") or ""
                recs: list[dict] = []
                seen: set[str] = set()
                for r in by_id.get(qid, []):
                    if r["file"] not in seen:
                        seen.add(r["file"])
                        recs.append(dict(r, _src="index"))
                for fname in body_map.get(str(key), []):
                    if fname not in seen:
                        seen.add(fname)
                        recs.append({"file": fname, "printedPage": None, "bbox": None,
                                     "caption": "", "_src": "body"})
                if recs:
                    keys[key] = recs
            plans[subject] = {"keys": keys, "pages": {}, "book": book}
        else:
            # 无 questionMeta（如语文）：只按页收集，无法挂到题号
            print(f"    ⚠️  questionMeta 为 0 条 —— 无法挂到题号，改为仅压缩入库 + 回写 bodyText 路径")
            print(f"    bodyText：{len(page_map)} 页含图，{page_total} 条引用")
            plans[subject] = {"keys": {}, "pages": page_map, "book": book}

        # 汇总需要压缩的图
        for recs in plans[subject]["keys"].values():
            for r in recs:
                f = r["file"]
                src_tag[f] = "both" if src_tag.get(f) in ("index", "both") and r["_src"] == "body" \
                    else (src_tag.get(f) or r["_src"])
                if f not in img_index:
                    unmatched_files.append(f)
                else:
                    need_files[f] = img_index[f]
        for names in plans[subject]["pages"].values():
            for f in names:
                src_tag.setdefault(f, "page")
                if f not in img_index:
                    unmatched_files.append(f)
                else:
                    need_files[f] = img_index[f]

    unique_files = sorted(need_files)
    print(f"\n[4] 绑定计划汇总")
    print(f"    需绑定图片 {len(unique_files)} 张（去重后）")
    for subject, pl in plans.items():
        n_key = len(pl["keys"])
        n_keyimg = sum(len(v) for v in pl["keys"].values())
        n_page = sum(len(v) for v in pl["pages"].values())
        total_q = len(pl["book"].get("questionMeta") or {})
        if total_q:
            print(f"    {subject:8s} 挂题号 {n_key}/{total_q} 题 · {n_keyimg} 条图片记录")
        else:
            print(f"    {subject:8s} 按页 {len(pl['pages'])} 页 · {n_page} 条图片引用（无 questionMeta）")
    print(f"    来源标记：" + ", ".join(
        f"{k}={sum(1 for v in src_tag.values() if v == k)}"
        for k in ("index", "body", "both", "page")
    ))
    if unmatched_files:
        print(f"    ⚠️  图库缺失 {len(set(unmatched_files))} 张：{sorted(set(unmatched_files))[:5]}")

    if args.dry_run:
        print("\n[--dry-run] 未压缩、未写盘。")
        return 0

    # ---- 压缩入库 ----
    print(f"\n[5] 压缩入库 → {OUT_DIR.relative_to(ROOT)}/")
    OUT_DIR.mkdir(parents=True, exist_ok=True)
    stats = {"resized": 0}
    done: dict[str, dict] = {}        # 图名 → {path, w, h, bytes}
    raw_bytes = 0
    out_bytes = 0
    skipped = 0
    failed: list[tuple[str, str]] = []

    for i, fname in enumerate(unique_files, 1):
        src = need_files[fname]
        stem = Path(fname).stem
        dst = OUT_DIR / f"{stem}.webp"
        if args.keep_existing and dst.is_file():
            with Image.open(dst) as im:
                w, h = im.size
            done[fname] = {"path": f"{WEB_PREFIX}/{dst.name}", "w": w, "h": h,
                           "bytes": dst.stat().st_size}
            out_bytes += dst.stat().st_size
            raw_bytes += src.stat().st_size
            skipped += 1
            continue
        try:
            a, b = compress(src, dst, stats)
            raw_bytes += a
            out_bytes += b
            with Image.open(dst) as im:
                w, h = im.size
            done[fname] = {"path": f"{WEB_PREFIX}/{dst.name}", "w": w, "h": h, "bytes": b}
        except Exception as e:                     # noqa: BLE001
            failed.append((fname, str(e)))
        if i % 100 == 0 or i == len(unique_files):
            print(f"    进度 {i}/{len(unique_files)}")

    print(f"    成功 {len(done)} 张" + (f"（其中复用已有 {skipped}）" if skipped else ""))
    print(f"    超过 {MAX_WIDTH}px 被缩放 {stats['resized']} 张")
    if raw_bytes:
        print(f"    体积 {human(raw_bytes)} → {human(out_bytes)}"
              f"（节省 {100 - out_bytes / raw_bytes * 100:.1f}%）")
    if failed:
        print(f"    ❌ 压缩失败 {len(failed)} 张：")
        for f, e in failed[:10]:
            print(f"       {f[:24]}…  {e}")

    # ---- 回写 JSON ----
    print(f"\n[6] 回写 full_md_books.json")
    if args.backup:
        bak = BANK_JSON.with_suffix(".json.bak")
        shutil.copy2(BANK_JSON, bak)
        print(f"    已备份 → {bak.relative_to(ROOT)}")

    report: dict[str, dict] = {}
    for subject, pl in plans.items():
        book = pl["book"]
        qmeta = book.get("questionMeta") or {}
        bound_q = 0
        bound_img = 0
        for key, recs in pl["keys"].items():
            imgs = []
            for r in recs:
                info = done.get(r["file"])
                if not info:
                    continue
                item = {"src": info["path"], "w": info["w"], "h": info["h"]}
                if r.get("printedPage") is not None:
                    item["printedPage"] = r["printedPage"]
                if r.get("bbox"):
                    item["bbox"] = r["bbox"]
                imgs.append(item)
            if imgs:
                qmeta[key]["images"] = imgs
                bound_q += 1
                bound_img += len(imgs)

        # 无 questionMeta 的书：把 bodyText 里的失效引用改写为已入库的 webp 路径
        rewritten = 0
        if pl["pages"]:
            name_to_webp = {
                f: done[f]["path"] for names in pl["pages"].values() for f in names if f in done
            }

            def repl(m: re.Match) -> str:
                base = os.path.basename(m.group(1).strip())
                new = name_to_webp.get(base)
                if not new:
                    return m.group(0)
                nonlocal_rewritten[0] += 1
                return f"![{base}](./{new})"

            nonlocal_rewritten = [0]
            for page in book.get("pages") or []:
                body = page.get("bodyText")
                if not body:
                    continue
                new_body = IMAGE_REF_RE.sub(repl, body)
                if new_body != body:
                    page["bodyText"] = new_body
            rewritten = nonlocal_rewritten[0]

        report[subject] = {"bound_q": bound_q, "bound_img": bound_img,
                           "rewritten": rewritten, "total_q": len(qmeta)}

    BANK_JSON.write_text(
        json.dumps(books, ensure_ascii=False, separators=(",", ":")),
        encoding="utf-8",
    )
    for subject, r in report.items():
        if r["total_q"]:
            print(f"    {subject:8s} 写入 {r['bound_q']} 题 / {r['bound_img']} 条图片记录")
        else:
            print(f"    {subject:8s} 改写 bodyText 图片引用 {r['rewritten']} 处")

    # ---- 校验 ----
    print(f"\n[7] 校验 full_md_books.json 格式")
    try:
        re_books = json.loads(BANK_JSON.read_text(encoding="utf-8"))
        assert len(re_books) == len(books), "书目数被改动"
        for b in re_books:
            qm = b.get("questionMeta") or {}
            orig = next(x for x in books if x.get("id") == b.get("id")).get("questionMeta") or {}
            assert len(qm) == len(orig), f"{b.get('subject')} questionMeta 条数被改动"
            n_img = sum(len(v.get("images") or []) for v in qm.values())
            print(f"    ✅ {b.get('subject'):8s} questionMeta {len(qm)} 条 · images 记录 {n_img} 条")
        print(f"    ✅ 写入磁盘图片 {len(done)} 张（磁盘实际 {len(os.listdir(OUT_DIR))} 个文件）")
    except Exception as e:                          # noqa: BLE001
        print(f"    ❌ 校验失败：{e}", file=sys.stderr)
        return 1

    # ---- 对账报告 ----
    print("\n" + "=" * 78)
    print("对账报告")
    print("=" * 78)
    for subject, r in report.items():
        if r["total_q"]:
            print(f"{subject:8s} 绑定题目 {r['bound_q']} / {r['total_q']}  ·  图片记录 {r['bound_img']} 条")
        else:
            print(f"{subject:8s} 无 questionMeta  ·  改写 bodyText 引用 {r['rewritten']} 处")
    print(f"\n成功压缩入库：{len(done)} / {len(unique_files)} 张")
    print(f"入库体积：    {human(out_bytes)}（原始 {human(raw_bytes)}）")
    print(f"输出目录：    {OUT_DIR}")

    for subject, pl in plans.items():
        qmeta = pl["book"].get("questionMeta") or {}
        if not qmeta:
            continue
        no_img = sorted((k for k in qmeta if not qmeta[k].get("images")), key=lambda x: (len(x), x))
        print(f"\n{subject} 无图题目：{len(no_img)} 题（题号清单）")
        if no_img:
            line = []
            for k in no_img:
                line.append(k)
                if len(line) == 20:
                    print("  " + "  ".join(line))
                    line = []
            if line:
                print("  " + "  ".join(line))

    if unmatched_files:
        uf = sorted(set(unmatched_files))
        print(f"\n⚠️  图库中找不到的原图：{len(uf)} 张")
        for f in uf[:20]:
            print(f"  {f}")
        if len(uf) > 20:
            print(f"  … 另有 {len(uf) - 20} 张")
    else:
        print("\n✅ 所有计划图片均在 MinerU 图库中命中，零缺失")

    if failed:
        print(f"\n❌ 压缩失败：{len(failed)} 张（详见上方输出）")
        return 1

    print("\n完成。")
    return 0


if __name__ == "__main__":
    sys.exit(main())
