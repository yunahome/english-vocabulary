import { Module } from '@nestjs/common'
import { AudioController } from './audio.controller'

/** 音频只读模块：暴露 /api/audio/:filename，供小程序播放单词发音 */
@Module({
  controllers: [AudioController],
})
export class AudioModule {}
