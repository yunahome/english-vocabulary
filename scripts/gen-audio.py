#!/usr/bin/env python3
"""
批量生成单词发音音频（edge-tts 方案）。

用法：
    python3 scripts/gen-audio.py                    # 全量生成（跳过已成功的）
    python3 scripts/gen-audio.py --limit 10         # 只生成前 10 个（冒烟测试）
    python3 scripts/gen-audio.py --force            # 强制重生成全部
    python3 scripts/gen-audio.py --voice en-US-GuyNeural   # 换音色

说明：
- 依赖 edge-tts >= 7.3.1（旧版在 2026-10 微软改令牌格式后会 403）
- 文件名用单词原文安全化（空格/撇号/点替换为 '-'），与词表 word 一一对应
- 断点续传：已存在且 >2KB 的文件默认跳过
- 并发控制在 5 以内，失败自动重试 3 次（指数退避）
- 产物：data/audio/*.mp3 + data/audio/manifest.json
"""

import argparse
import asyncio
import json
import random
import re
import sys
from pathlib import Path

import edge_tts

ROOT = Path(__file__).resolve().parent.parent
WORDLIST = ROOT / "data/integration/final-wordlist.json"
AUDIO_DIR = ROOT / "data/audio"
MANIFEST = AUDIO_DIR / "manifest.json"
FAILURES = AUDIO_DIR / "failures.json"

DEFAULT_VOICE = "en-US-AriaNeural"   # 美音女声；男声 en-US-GuyNeural；英音 en-GB-SoniaNeural
DEFAULT_RATE = "-10%"                # 单词发音稍慢更清晰
MIN_FILE_SIZE = 2048                 # 小于此视为失败（403 空文件等）
CONCURRENCY = 5
MAX_RETRY = 3
CHUNK_SECONDS = 30                   # 单请求超时保护（非严格超时，仅统计用）


def safe_filename(word: str) -> str:
    """把单词转成安全文件名：小写、非字母数字转 '-'、合并连续 '-'。"""
    name = word.strip().lower()
    name = re.sub(r"[^a-z0-9]+", "-", name)
    name = re.sub(r"-+", "-", name).strip("-")
    if not name:
        raise ValueError(f"无法生成安全文件名: {word!r}")
    return f"{name}.mp3"


async def generate_one(word: str, path: Path, voice: str, rate: str) -> bool:
    """生成单个音频，成功返回 True。带重试与指数退避。"""
    for attempt in range(1, MAX_RETRY + 1):
        try:
            communicate = edge_tts.Communicate(word, voice, rate=rate)
            await communicate.save(str(path))
            if path.stat().st_size >= MIN_FILE_SIZE:
                return True
            # 文件太小，视为失败，删除后重试
            path.unlink(missing_ok=True)
            raise RuntimeError(f"文件过小 ({path.stat().st_size if path.exists() else 0}B)")
        except Exception as exc:  # noqa: BLE001 — 网络/403/超时均需重试
            if path.exists() and path.stat().st_size < MIN_FILE_SIZE:
                path.unlink(missing_ok=True)
            if attempt == MAX_RETRY:
                print(f"  ✗ {word!r} 失败 {MAX_RETRY} 次: {exc}", flush=True)
                return False
            await asyncio.sleep(2 ** attempt + random.uniform(0, 1))
    return False


async def main() -> int:
    parser = argparse.ArgumentParser(description="批量生成单词发音音频")
    parser.add_argument("--limit", type=int, default=0, help="只生成前 N 个（0=全部）")
    parser.add_argument("--force", action="store_true", help="强制重生成（忽略已有文件）")
    parser.add_argument("--voice", default=DEFAULT_VOICE, help=f"音色，默认 {DEFAULT_VOICE}")
    parser.add_argument("--rate", default=DEFAULT_RATE, help=f"语速，默认 {DEFAULT_RATE}")
    args = parser.parse_args()

    words: list[str] = [item["word"] for item in json.loads(WORDLIST.read_text(encoding="utf-8"))]
    if args.limit:
        words = words[: args.limit]

    AUDIO_DIR.mkdir(parents=True, exist_ok=True)

    # 文件名冲突检查
    name_map: dict[str, str] = {}
    for word in words:
        name = safe_filename(word)
        if name in name_map and name_map[name] != word:
            print(f"✗ 文件名冲突: {word!r} 与 {name_map[name]!r} -> {name}", file=sys.stderr)
            return 1
        name_map[name] = word

    pending = [w for w in words if args.force or not (AUDIO_DIR / safe_filename(w)).exists()
               or (AUDIO_DIR / safe_filename(w)).stat().st_size < MIN_FILE_SIZE]
    skipped = len(words) - len(pending)
    print(f"待生成 {len(pending)} / 共 {len(words)}，跳过 {skipped}；音色={args.voice} 语速={args.rate}", flush=True)

    sem = asyncio.Semaphore(CONCURRENCY)
    stats = {"ok": 0, "fail": 0}
    failed: list[str] = []

    async def run(word: str) -> None:
        async with sem:
            ok = await generate_one(word, AUDIO_DIR / safe_filename(word), args.voice, args.rate)
            if ok:
                stats["ok"] += 1
            else:
                stats["fail"] += 1
                failed.append(word)
            done = stats["ok"] + stats["fail"]
            if done % 25 == 0 or done == len(pending):
                print(f"  进度 {done}/{len(pending)}  成功 {stats['ok']}  失败 {stats['fail']}", flush=True)

    await asyncio.gather(*(run(w) for w in pending))

    # 输出 manifest：word -> 文件名（供回填 URL 用）
    manifest = {
        "voice": args.voice,
        "rate": args.rate,
        "total": len(words),
        "generated": stats["ok"] + skipped,
        "files": {w: safe_filename(w) for w in words
                  if (AUDIO_DIR / safe_filename(w)).exists()
                  and (AUDIO_DIR / safe_filename(w)).stat().st_size >= MIN_FILE_SIZE},
    }
    MANIFEST.write_text(json.dumps(manifest, ensure_ascii=False, indent=2), encoding="utf-8")
    FAILURES.write_text(json.dumps(failed, ensure_ascii=False, indent=2), encoding="utf-8")

    print(f"\n完成：成功 {stats['ok']}，跳过 {skipped}，失败 {stats['fail']}")
    print(f"有效音频 {len(manifest['files'])}/{len(words)}")
    print(f"manifest: {MANIFEST}")
    if failed:
        print(f"失败清单: {FAILURES}")
        return 2
    return 0


if __name__ == "__main__":
    raise SystemExit(asyncio.run(main()))
