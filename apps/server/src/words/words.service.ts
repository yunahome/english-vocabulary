import { Injectable } from '@nestjs/common'
import { PrismaService } from '../prisma.service'

@Injectable()
export class WordsService {
  constructor(private readonly prisma: PrismaService) {}

  findAll() {
    return this.prisma.word.findMany({
      orderBy: { createdAt: 'desc' },
    })
  }
}
