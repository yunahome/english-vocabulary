import { Injectable } from '@nestjs/common'
import { PrismaService } from '../prisma.service'
import type {
  StageDto,
  WordSenseDto,
  WordWithSensesDto,
} from '@english-vocabulary/shared'

@Injectable()
export class CatalogService {
  constructor(private readonly prisma: PrismaService) {}

  /** 课程树：仅 Stage（学习阶段） */
  async getStages(): Promise<StageDto[]> {
    const stages = await this.prisma.stage.findMany({
      where: { isActive: true },
      orderBy: { sortOrder: 'asc' },
    })

    return stages.map((stage) => ({
      id: stage.id,
      name: stage.name,
      code: stage.code,
      sortOrder: stage.sortOrder,
      description: stage.description,
      isActive: stage.isActive,
    }))
  }

  /** 某个阶段的必学词义 */
  async getStageWords(stageId: string): Promise<WordSenseDto[]> {
    const links = await this.prisma.stageWord.findMany({
      where: { stageId, isRequired: true },
      orderBy: { sortOrder: 'asc' },
      include: { wordSense: true },
    })
    return links.map((link) => this.toSenseDto(link.wordSense))
  }

  /** 单词列表（带词义），供复习/查询使用 */
  async getWords(): Promise<WordWithSensesDto[]> {
    const words = await this.prisma.word.findMany({
      orderBy: { createdAt: 'desc' },
      include: { senses: { orderBy: { sortOrder: 'asc' } } },
    })
    return words.map((word) => ({
      id: word.id,
      word: word.word,
      phonetic: word.phonetic,
      imageUrl: word.imageUrl,
      pronunciationUrl: word.pronunciationUrl,
      senses: word.senses.map((sense) => this.toSenseDto(sense)),
    }))
  }

  private toSenseDto(sense: {
    id: string
    wordId: string
    partOfSpeech: string
    definition: string
    englishDefinition: string | null
    example: string | null
    exampleTranslation: string | null
    mnemonic: string | null
    usageNotes: string | null
    sourceText: string | null
    sortOrder: number
  }): WordSenseDto {
    return {
      id: sense.id,
      wordId: sense.wordId,
      partOfSpeech: sense.partOfSpeech,
      definition: sense.definition,
      englishDefinition: sense.englishDefinition,
      example: sense.example,
      exampleTranslation: sense.exampleTranslation,
      mnemonic: sense.mnemonic,
      usageNotes: sense.usageNotes,
      sourceText: sense.sourceText,
      sortOrder: sense.sortOrder,
    }
  }
}
