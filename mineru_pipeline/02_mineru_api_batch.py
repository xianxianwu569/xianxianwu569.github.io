"""
MinerU 官方云端 API v4 批量解析脚本
支持：
1. 读取环境变量 MINERU_API_KEY 或命令行 --token
2. /api/v4/file-urls/batch 批量申请预签名上传链接（支持 enable_formula / enable_table / is_ocr）
3. PUT 上传本地切分好的 PDF 文件（注意 PUT 不带 Authorization）
4. 轮询 /api/v4/extract-results/batch/{batch_id} 直到全部完成
5. 自动下载 full_zip_url 并解压到 mineru_raw/<data_id>/
"""
import argparse
import json
import os
import sys
import time
import zipfile
from pathlib import Path
import requests

BASE_URL = "https://mineru.net/api/v4"


def run_batch(token: str, manifest_path: Path, out_dir: Path, model_version: str = "vlm", poll_interval: int = 8):
    manifest = json.loads(manifest_path.read_text(encoding="utf-8"))
    items = manifest.get("files", [])
    if not items:
        raise ValueError("manifest 中没有待处理文件")

    headers = {
        "Authorization": f"Bearer {token.strip()}",
        "Content-Type": "application/json",
    }

    files_payload = []
    for it in items:
        pdf_path = Path(it["path"])
        if not pdf_path.exists():
            raise FileNotFoundError(f"找不到待上传文件: {pdf_path}")
        size_mb = pdf_path.stat().st_size / (1024 * 1024)
        if size_mb > 199.5:
            raise ValueError(f"文件 {pdf_path.name} 体积 {size_mb:.1f} MB 超过 MinerU API 200MB 限制，请先切分！")
        files_payload.append({
            "name": pdf_path.name,
            "data_id": it["data_id"],
            "is_ocr": True,
            "enable_formula": it.get("enable_formula", True),
            "enable_table": it.get("enable_table", True),
        })

    print(f"[1/4] 申请 MinerU API v4 批量上传链接（共 {len(files_payload)} 个文件，model={model_version}）...")
    resp = requests.post(
        f"{BASE_URL}/file-urls/batch",
        headers=headers,
        json={"files": files_payload, "model_version": model_version},
        timeout=60,
    )
    resp.raise_for_status()
    res_data = resp.json()
    if res_data.get("code") != 0:
        raise RuntimeError(f"申请上传链接失败: {json.dumps(res_data, ensure_ascii=False)}")

    batch_id = res_data["data"]["batch_id"]
    file_urls = res_data["data"]["file_urls"]
    print(f"      Batch ID: {batch_id}")

    out_dir.mkdir(parents=True, exist_ok=True)
    state_file = out_dir / f"batch_{batch_id}.json"

    print("[2/4] 正在 PUT 上传切分后的 PDF 到预签名地址...")
    for idx, it in enumerate(items):
        pdf_path = Path(it["path"])
        upload_url = file_urls[idx]
        size_mb = pdf_path.stat().st_size / (1024 * 1024)
        print(f"      -> [{idx+1}/{len(items)}] 上传 {pdf_path.name} ({size_mb:.2f} MB) ...")
        with open(pdf_path, "rb") as f:
            put_res = requests.put(upload_url, data=f, timeout=600)
        if put_res.status_code not in (200, 201):
            raise RuntimeError(f"上传失败 {pdf_path.name}: HTTP {put_res.status_code} {put_res.text[:300]}")
    print("      全部上传完成，MinerU 后端已自动触发解析。")

    print(f"[3/4] 轮询解析状态（每 {poll_interval} 秒检查一次）...")
    poll_url = f"{BASE_URL}/extract-results/batch/{batch_id}"
    final_results = None
    while True:
        time.sleep(poll_interval)
        poll_res = requests.get(poll_url, headers=headers, timeout=60)
        poll_res.raise_for_status()
        poll_data = poll_res.json()
        if poll_data.get("code") != 0:
            print(f"      轮询返回异常: {poll_data}")
            continue
        extract_results = poll_data.get("data", {}).get("extract_result", [])
        state_file.write_text(json.dumps(poll_data, ensure_ascii=False, indent=2), encoding="utf-8")

        summary = []
        all_done = True
        for r in extract_results:
            st = r.get("state", "unknown")
            prog = r.get("extract_progress") or {}
            extracted = prog.get("extracted_pages")
            total = prog.get("total_pages")
            p_str = f" ({extracted}/{total}p)" if extracted is not None and total else ""
            summary.append(f"{r.get('data_id')}:{st}{p_str}")
            if st not in ("done", "failed", "error"):
                all_done = False
        print("      状态:", " | ".join(summary))
        if all_done and extract_results:
            final_results = extract_results
            break

    print("[4/4] 下载并解压 MinerU 解析结果 ZIP ...")
    downloaded = []
    for r in final_results:
        did = r.get("data_id") or Path(r.get("file_name", "unknown")).stem
        st = r.get("state")
        if st != "done":
            print(f"      [失败] {did}: state={st}, err={r.get('err_msg')}")
            downloaded.append({"data_id": did, "state": st, "err_msg": r.get("err_msg")})
            continue
        zip_url = r.get("full_zip_url")
        zip_path = out_dir / f"{did}.zip"
        extract_dir = out_dir / did
        print(f"      -> 下载 {did}.zip ...")
        with requests.get(zip_url, stream=True, timeout=600) as zr:
            zr.raise_for_status()
            with open(zip_path, "wb") as zf:
                for chunk in zr.iter_content(chunk_size=1024 * 1024):
                    if chunk:
                        zf.write(chunk)
        extract_dir.mkdir(parents=True, exist_ok=True)
        with zipfile.ZipFile(zip_path, "r") as z:
            z.extractall(extract_dir)
        print(f"      [成功] 已解压至: {extract_dir}")
        downloaded.append({
            "data_id": did,
            "state": "done",
            "zip_path": str(zip_path),
            "extract_dir": str(extract_dir),
        })

    summary_path = out_dir / f"summary_{batch_id}.json"
    summary_path.write_text(json.dumps({"batch_id": batch_id, "results": downloaded}, ensure_ascii=False, indent=2), encoding="utf-8")
    print(f"完成！汇总信息已写入: {summary_path}")


def main():
    parser = argparse.ArgumentParser(description="MinerU API v4 批量解析与下载")
    parser.add_argument("--manifest", required=True, help="切分清单 JSON 路径")
    parser.add_argument("--out-dir", default=r"D:\physics-studio-app\mineru_raw", help="输出目录")
    parser.add_argument("--token", default="", help="MinerU API Token（也可通过环境变量 MINERU_API_KEY 传入）")
    parser.add_argument("--model", default="vlm", choices=["vlm", "pipeline"], help="MinerU 解析模型")
    parser.add_argument("--poll-interval", type=int, default=8, help="轮询间隔（秒）")
    args = parser.parse_args()

    token = args.token or os.environ.get("MINERU_API_KEY") or os.environ.get("MINERU_TOKEN") or ""
    if not token:
        print("错误：请通过 --token 或环境变量 MINERU_API_KEY 提供 MinerU API Token。", file=sys.stderr)
        sys.exit(2)

    run_batch(token, Path(args.manifest), Path(args.out_dir), model_version=args.model, poll_interval=args.poll_interval)


if __name__ == "__main__":
    main()
