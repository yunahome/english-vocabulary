/**
 * 回填单词发音 URL。
 *
 * 前置：先运行 `python3 scripts/gen-audio.py` 生成 data/audio/*.mp3 与 manifest.json。
 * 本脚本做两件事：
 *   1. 更新 data/integration/final-wordlist.json 的 pronunciationUrl（保证重新导入不丢）
 *   2. 更新数据库 Word.pronunciationUrl（相对路径 /audio/xxx.mp3）
 *
 * 用法：
 *   node --env-file-if-exists=../../.env ./node_modules/tsx/dist/cli.mjs prisma/backfill-audio-urls.ts
 */
import { readFileSync, writeFileSync, existsSync } from 'node:fs'
import { resolve } from 'node:path'
import { PrismaClient } from '@prisma/client'

const prisma = new PrismaClient()

const ROOT = resolve(__dirname, '..', '..', '..')
const MANIFEST_PATH = resolve(ROOT, 'data/audio/manifest.json')
const WORDLIST_PATH = resolve(ROOT, 'data/integration/final-wordlist.json')

interface Manifest {
  voice: string
  rate: string
  total: number
  generated: number
  files: Record<string, string>
}

interface WordRow {
  word: string
  pronunciationUrl: string
  [key: string]: unknown
}

async function main(): Promise<void> {
  if (!existsSync(MANIFEST_PATH)) {
    throw new Error(`缺少 ${MANIFEST_PATH}，请先运行 python3 scripts/gen-audio.py`)
  }

  const manifest = JSON.parse(readFileSync(MANIFEST_PATH, 'utf-8')) as Manifest
  const files = manifest.files
  const count = Object.keys(files).length
  console.log(`manifest: ${count} 个有效音频，音色 ${manifest.voice}`)

  if (count === 0) throw new Error('manifest 中没有有效音频')

  // 1. 更新词表 JSON（重新导入时不会把 pronunciationUrl 清空）
  // 原文件用 1 空格缩进，这里用正则逐块替换，避免 JSON.stringify 重排导致整文件 diff
  const wordlistText = readFileSync(WORDLIST_PATH, 'utf-8')
  const rows = JSON.parse(wordlistText) as WordRow[]
  let jsonUpdated = 0
  let text = wordlistText
  for (const row of rows) {
    const filename = files[row.word]
    if (!filename) continue
    const url = `/audio/${filename}`
    if (row.pronunciationUrl === url) continue

    // 定位该词所在的 JSON 块，替换块内第一个空 pronunciationUrl
    const wordAnchor = `"word": ${JSON.stringify(row.word)}`
    const wordIdx = text.indexOf(wordAnchor)
    if (wordIdx < 0) continue
    const emptyIdx = text.indexOf('"pronunciationUrl": ""', wordIdx)
    if (emptyIdx < 0 || emptyIdx > wordIdx + 2000) continue

    const emptyToken = '"pronunciationUrl": ""'
    text = `${text.slice(0, emptyIdx)}"pronunciationUrl": ${JSON.stringify(url)}${text.slice(emptyIdx + emptyToken.length)}`
    jsonUpdated++
  }
  if (jsonUpdated > 0) writeFileSync(WORDLIST_PATH, text, 'utf-8')
  console.log(`词表 JSON 更新 ${jsonUpdated} 条`)

  // 2. 更新数据库（逐条 upsert 风格的 update，按 word 唯一键）
  let dbUpdated = 0
  let dbMissing = 0
  for (const [word, filename] of Object.entries(files)) {
    const result = await prisma.word.updateMany({
      where: { word },
      data: { pronunciationUrl: `/audio/${filename}` },
    })
    if (result.count > 0) dbUpdated++
    else {
      dbMissing++
      console.warn(`  数据库中未找到: ${word}`)
    }
  }
  console.log(`数据库更新 ${dbUpdated} 条，未找到 ${dbMissing} 条`)

  // 3. 校验：统计库中已回填数量
  const withAudio = await prisma.word.count({ where: { pronunciationUrl: { not: null } } })
  const total = await prisma.word.count()
  console.log(`校验：数据库 ${withAudio}/${total} 个单词已有发音 URL`)
}

main()
  .catch((err) => {
    console.error(err)
    process.exitCode = 1
  })
  .finally(() => prisma.$disconnect())
