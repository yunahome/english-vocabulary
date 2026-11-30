#!/usr/bin/env python3
"""
批量上传单词发音音频到腾讯云 COS。

前置准备：
    pip install cos-python-sdk-v5

凭证配置（二选一，推荐环境变量，避免写进文件）：
    1) 环境变量：
       export COS_SECRET_ID='你的SecretId'
       export COS_SECRET_KEY='你的SecretKey'
       export COS_BUCKET='your-bucket-1250000000'
       export COS_REGION='ap-guangzhou'
    2) 命令行参数：--secret-id / --secret-key / --bucket / --region

用法：
    python3 scripts/upload-audio-to-cos.py                      # 全量上传（默认并发 5）
    python3 scripts/upload-audio-to-cos.py --limit 10           # 先传 10 个试水
    python3 scripts/upload-audio-to-cos.py --dry-run            # 只预演不上传
    python3 scripts/upload-audio-to-cos.py --force              # 强制覆盖已存在的对象
    python3 scripts/upload-audio-to-cos.py --prefix audio       # COS 上的目录前缀（默认 audio）

设计说明：
    - 文件名与本地一致（sit.mp3 -> audio/sit.mp3），与数据库 pronunciationUrl 的 /audio/xxx.mp3 对齐
    - 断点续传：默认 head_object 检查远端是否已存在且大小一致，跳过；--force 覆盖
    - 并发上传，失败重试 3 次（指数退避）
    - 上传完成后打印前端 VITE_AUDIO_BASE_URL 应填的值
    - Content-Type 设为 audio/mpeg，保证小程序能正确解码

安全提示：
    - 存储桶权限选「公有读私有写」（公开可听，仅你能写）
    - 不要把 SecretId/SecretKey 写进代码或提交到 Git
"""

import argparse
import asyncio
import os
import random
import sys
import time
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
AUDIO_DIR = ROOT / "data/audio"
MANIFEST = AUDIO_DIR / "manifest.json"


def load_config(args: argparse.Namespace) -> dict:
    """从命令行参数或环境变量读取 COS 配置。"""
    config = {
        "secret_id": args.secret_id or os.getenv("COS_SECRET_ID", ""),
        "secret_key": args.secret_key or os.getenv("COS_SECRET_KEY", ""),
        "bucket": args.bucket or os.getenv("COS_BUCKET", ""),
        "region": args.region or os.getenv("COS_REGION", ""),
        "prefix": args.prefix.strip("/"),
    }
    missing = [k for k in ("secret_id", "secret_key", "bucket", "region") if not config[k]]
    if missing and not args.dry_run:
        print(f"✗ 缺少 COS 配置: {', '.join(missing)}", file=sys.stderr)
        print("  用环境变量 COS_SECRET_ID / COS_SECRET_KEY / COS_BUCKET / COS_REGION，或命令行参数提供", file=sys.stderr)
        sys.exit(2)
    return config


def get_file_list(limit: int = 0) -> list[Path]:
    """从 manifest 读取要上传的 mp3 列表，保证只传词表对应的 1079 个文件。"""
    if not MANIFEST.exists():
        print(f"✗ 缺少 {MANIFEST}，请先运行 python3 scripts/gen-audio.py", file=sys.stderr)
        sys.exit(2)
    import json
    manifest = json.loads(MANIFEST.read_text(encoding="utf-8"))
    names = list(manifest["files"].values())
    if limit:
        names = names[:limit]
    paths = [AUDIO_DIR / name for name in names]
    missing = [p.name for p in paths if not p.exists()]
    if missing:
        print(f"✗ manifest 中有 {len(missing)} 个文件缺失: {missing[:5]}", file=sys.stderr)
        sys.exit(2)
    return paths


def make_client(config: dict):
    """创建 COS 客户端。延迟 import，让 --dry-run 无需安装 SDK。"""
    try:
        from qcloud_cos import CosConfig, CosS3Client
    except ImportError:
        print("✗ 缺少依赖，请先运行: pip install cos-python-sdk-v5", file=sys.stderr)
        sys.exit(2)

    scheme = 'https'
    cos_config = CosConfig(
        Region=config["region"],
        SecretId=config["secret_id"],
        SecretKey=config["secret_key"],
        Scheme=scheme,
    )
    return CosS3Client(cos_config)


def object_key(config: dict, filename: str) -> str:
    return f"{config['prefix']}/{filename}" if config["prefix"] else filename


def remote_exists(client, config: dict, path: Path) -> bool:
    """检查远端对象是否存在且大小一致（断点续传判断）。"""
    try:
        resp = client.head_object(Bucket=config["bucket"], Key=object_key(config, path.name))
        return resp.get("ContentLength") == path.stat().st_size
    except Exception:
        return False


def upload_one(client, config: dict, path: Path, force: bool) -> tuple[bool, str]:
    """上传单个文件，成功返回 (True, '')，失败返回 (False, 错误信息)。"""
    key = object_key(config, path.name)
    if not force and remote_exists(client, config, path):
        return True, "skipped"

    last_error = ""
    for attempt in range(1, 4):
        try:
            with path.open("rb") as fp:
                client.put_object(
                    Bucket=config["bucket"],
                    Body=fp,
                    Key=key,
                    ContentType="audio/mpeg",
                )
            return True, ""
        except Exception as exc:  # noqa: BLE001 — 网络/限流/权限均需重试
            last_error = str(exc)
            if attempt < 3:
                time.sleep(2 ** attempt + random.uniform(0, 1))
    return False, last_error


async def main() -> int:
    parser = argparse.ArgumentParser(description="批量上传单词音频到腾讯云 COS")
    parser.add_argument("--secret-id", default="", help="COS SecretId（或用环境变量）")
    parser.add_argument("--secret-key", default="", help="COS SecretKey（或用环境变量）")
    parser.add_argument("--bucket", default="", help="存储桶名，如 your-bucket-1250000000")
    parser.add_argument("--region", default="", help="地域，如 ap-guangzhou")
    parser.add_argument("--prefix", default="audio", help="COS 目录前缀，默认 audio")
    parser.add_argument("--limit", type=int, default=0, help="只上传前 N 个（试水用）")
    parser.add_argument("--concurrency", type=int, default=5, help="并发数，默认 5")
    parser.add_argument("--force", action="store_true", help="强制覆盖已存在的对象")
    parser.add_argument("--dry-run", action="store_true", help="只预演，不实际上传")
    args = parser.parse_args()

    config = load_config(args)
    files = get_file_list(args.limit)
    total_size = sum(p.stat().st_size for p in files) / 1024 / 1024

    print(f"待上传 {len(files)} 个文件，共 {total_size:.1f} MB")
    print(f"目标: cos://{config['bucket'] or '<bucket>'}/{config['prefix']}/")

    if args.dry_run:
        print("\n[dry-run] 前 5 个对象的 Key：")
        for p in files[:5]:
            print(f"  {object_key(config, p.name)}  <-  {p.name} ({p.stat().st_size}B)")
        print("\n[dry-run] 未实际上传。")
        return 0

    client = make_client(config)

    sem = asyncio.Semaphore(args.concurrency)
    stats = {"ok": 0, "skipped": 0, "fail": 0}
    failures: list[tuple[str, str]] = []
    lock = asyncio.Lock()

    async def run(path: Path) -> None:
        async with sem:
            ok, msg = await asyncio.to_thread(upload_one, client, config, path, args.force)
            async with lock:
                if msg == "skipped":
                    stats["skipped"] += 1
                elif ok:
                    stats["ok"] += 1
                else:
                    stats["fail"] += 1
                    failures.append((path.name, msg))
                done = stats["ok"] + stats["skipped"] + stats["fail"]
                if done % 50 == 0 or done == len(files):
                    print(f"  进度 {done}/{len(files)}  上传 {stats['ok']}  跳过 {stats['skipped']}  失败 {stats['fail']}", flush=True)

    await asyncio.gather(*(run(p) for p in files))

    base_url = f"https://{config['bucket']}.cos.{config['region']}.myqcloud.com"
    print(f"\n完成：上传 {stats['ok']}，跳过 {stats['skipped']}，失败 {stats['fail']}")
    print(f"\n前端 .env 需配置：")
    print(f"  VITE_AUDIO_BASE_URL={base_url}")
    print(f"小程序后台 downloadFile 合法域名需加入：{base_url}")

    if failures:
        print(f"\n✗ 失败清单（前 10 个）：")
        for name, err in failures[:10]:
            print(f"  - {name}: {err[:120]}")
        return 2
    return 0


if __name__ == "__main__":
    raise SystemExit(asyncio.run(main()))
