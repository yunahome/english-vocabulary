import {
  Controller,
  Get,
  Headers,
  HttpException,
  HttpStatus,
  Param,
  Res,
} from '@nestjs/common'
import { createReadStream, existsSync, statSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import type { Writable } from 'node:stream'
import { Public } from '../auth/auth.decorators'

/**
 * 最小 Response 接口：只声明本 Controller 用到的方法，
 * 避免 import express 类型（pnpm 严格隔离下 express 未直接暴露）。
 */
interface AudioResponse extends Writable {
  setHeader(name: string, value: string | number): void
  status(code: number): this
}

/** 从当前目录逐级向上查找 data/audio，兼容任意启动目录 */
function findAudioDir(): string {
  const candidates = [
    resolve(process.cwd(), 'data', 'audio'),
    resolve(__dirname, '..', '..', '..', '..', 'data', 'audio'),
  ]
  let dir = process.cwd()
  for (let i = 0; i < 5; i++) {
    candidates.push(join(dir, 'data', 'audio'))
    const parent = dirname(dir)
    if (parent === dir) break
    dir = parent
  }
  return candidates.find((p) => existsSync(p)) ?? candidates[0]
}

/**
 * 单词发音音频只读接口。
 *
 * 数据库 pronunciationUrl 存 API 相对路径 `/audio/xxx.mp3`；
 * 本 Controller 挂全局前缀后实际路由是 `/api/audio/xxx.mp3`。
 * 前端拼完整的 VITE_API_BASE_URL（含 /api）得到可播放 URL。
 * 生产切 COS 时只需改前端 VITE_AUDIO_BASE_URL，不用动数据库。
 */
@Public()
@Controller('audio')
export class AudioController {
  @Get(':filename')
  getAudio(
    @Param('filename') filename: string,
    @Headers('range') range: string | undefined,
    @Res() res: AudioResponse,
  ): void {
    // 安全校验：只允许小写字母、数字、连字符 + .mp3，杜绝路径穿越
    if (!/^[a-z0-9-]+\.mp3$/.test(filename)) {
      throw new HttpException('Not found', HttpStatus.NOT_FOUND)
    }

    const filePath = join(findAudioDir(), filename)
    if (!existsSync(filePath)) {
      throw new HttpException('Not found', HttpStatus.NOT_FOUND)
    }

    const stat = statSync(filePath)
    res.setHeader('Content-Type', 'audio/mpeg')
    res.setHeader('Accept-Ranges', 'bytes')
    res.setHeader('Cache-Control', 'public, max-age=86400')

    // 支持 Range 请求（拖动播放进度）
    const match = typeof range === 'string' ? /^bytes=(\d+)-(\d*)$/.exec(range) : null
    if (match) {
      const start = Number(match[1])
      const end = match[2] ? Number(match[2]) : stat.size - 1
      if (Number.isInteger(start) && Number.isInteger(end) && start >= 0 && end >= start && end < stat.size) {
        res.status(HttpStatus.PARTIAL_CONTENT)
        res.setHeader('Content-Range', `bytes ${start}-${end}/${stat.size}`)
        res.setHeader('Content-Length', end - start + 1)
        createReadStream(filePath, { start, end }).pipe(res)
        return
      }
    }

    res.setHeader('Content-Length', stat.size)
    createReadStream(filePath).pipe(res)
  }
}
