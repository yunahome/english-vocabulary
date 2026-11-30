#!/usr/bin/env python3
"""
验收生成的音频文件。

检查：
1. manifest 里记录的文件都存在且非空
2. MP3 头合法（MPEG ADTS 帧同步）
3. 时长在合理区间（0.3s ~ 15s）
4. 输出总结与异常清单

用法：python3 scripts/verify-audio.py
"""

import json
import struct
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
AUDIO_DIR = ROOT / "data/audio"
MANIFEST = AUDIO_DIR / "manifest.json"

MIN_DURATION = 0.3
MAX_DURATION = 15.0


def mp3_duration(path: Path) -> float | None:
    """粗略估算 MP3 时长：用文件末尾的 ID3/Xing 或按比特率推算。"""
    data = path.read_bytes()
    if len(data) < 3 or not (data[0] == 0xFF and (data[1] & 0xE0) == 0xE0):
        return None
    # 从头部解析采样率与比特率（MPEG2 Layer3 常见）
    version_bits = (data[1] >> 3) & 0x03
    bitrate_index = (data[2] >> 4) & 0x0F
    sample_rate_index = (data[2] >> 2) & 0x03
    if version_bits == 0 or bitrate_index == 0 or bitrate_index == 15 or sample_rate_index == 3:
        return None
    # MPEG2/2.5 Layer III 比特率表（kbps）
    bitrates = [0, 8, 16, 24, 32, 40, 48, 56, 64, 80, 96, 112, 128, 144, 160, 0]
    sample_rates = {0: 44100, 1: 48000, 2: 32000}
    # MPEG2/2.5 用一半采样率
    sr = sample_rates.get(sample_rate_index)
    if sr is None:
        return None
    if version_bits != 3:  # 非 MPEG1
        sr //= 2
        br = bitrates[bitrate_index] // 2
    else:
        br = bitrates[bitrate_index]
    if br <= 0:
        return None
    return (len(data) * 8) / (br * 1000)


def main() -> int:
    if not MANIFEST.exists():
        print(f"✗ 缺少 {MANIFEST}", file=sys.stderr)
        return 1

    manifest = json.loads(MANIFEST.read_text(encoding="utf-8"))
    files: dict[str, str] = manifest["files"]
    print(f"manifest 记录 {len(files)} / {manifest['total']} 个音频")

    problems: list[str] = []
    durations: list[float] = []
    total_size = 0

    for word, filename in files.items():
        path = AUDIO_DIR / filename
        if not path.exists():
            problems.append(f"{word}: 文件缺失 {filename}")
            continue
        size = path.stat().st_size
        total_size += size
        if size < 2048:
            problems.append(f"{word}: 文件过小 {size}B")
            continue
        duration = mp3_duration(path)
        if duration is None:
            problems.append(f"{word}: MP3 头非法")
            continue
        if not (MIN_DURATION <= duration <= MAX_DURATION):
            problems.append(f"{word}: 时长异常 {duration:.2f}s")
            continue
        durations.append(duration)

    # 检查目录里有没有 manifest 未记录的多余 mp3
    extra = [p.name for p in AUDIO_DIR.glob("*.mp3") if p.name not in set(files.values())]
    if extra:
        problems.append(f"多余文件 {len(extra)} 个: {extra[:5]}")

    print(f"有效 {len(durations)} 个，总大小 {total_size / 1024 / 1024:.1f} MB")
    if durations:
        print(f"时长范围 {min(durations):.2f}s ~ {max(durations):.2f}s，平均 {sum(durations)/len(durations):.2f}s")

    if problems:
        print(f"\n✗ 发现 {len(problems)} 个问题：")
        for p in problems[:30]:
            print(f"  - {p}")
        return 2

    print("\n✓ 全部通过")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
