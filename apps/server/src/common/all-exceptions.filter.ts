import {
  ArgumentsHost,
  Catch,
  ExceptionFilter,
  HttpException,
  HttpStatus,
  Logger,
} from '@nestjs/common'
import { Prisma } from '@prisma/client'
import type { ApiResponse } from '@english-vocabulary/shared'

@Catch()
export class AllExceptionsFilter implements ExceptionFilter {
  private readonly logger = new Logger(AllExceptionsFilter.name)

  catch(exception: unknown, host: ArgumentsHost): void {
    const response = host.switchToHttp().getResponse<{
      status: (code: number) => { json: (body: ApiResponse<null>) => void }
    }>()

    let status = HttpStatus.INTERNAL_SERVER_ERROR
    let message = '服务器内部错误'

    if (exception instanceof HttpException) {
      status = exception.getStatus()
      const payload = exception.getResponse()
      if (typeof payload === 'string') {
        message = payload
      } else {
        const messages = (payload as { message?: string | string[] }).message
        message = Array.isArray(messages)
          ? messages.join('; ')
          : messages ?? message
      }
    } else if (exception instanceof Prisma.PrismaClientKnownRequestError) {
      // 已知请求错误大多是 4xx 逻辑错误，不能一律当数据库连不上
      if (exception.code === 'P2002') {
        status = HttpStatus.CONFLICT
        message = '数据冲突：记录已存在'
      } else if (exception.code === 'P2034') {
        status = HttpStatus.CONFLICT
        message = '并发冲突，请重试'
      } else if (exception.code === 'P2025') {
        status = HttpStatus.NOT_FOUND
        message = '记录不存在'
      } else if (exception.code === 'P2003') {
        status = HttpStatus.BAD_REQUEST
        message = '关联数据不存在'
      } else {
        status = HttpStatus.BAD_REQUEST
        message = '数据处理失败'
      }
    } else if (exception instanceof Prisma.PrismaClientInitializationError) {
      status = HttpStatus.SERVICE_UNAVAILABLE
      message = '数据库连接失败，请确认 PostgreSQL 已启动且 DATABASE_URL 正确'
    } else if (exception instanceof Error) {
      message = exception.message
    }

    // 把原始异常（含堆栈）传给 Logger，便于生产排查。
    // HttpException/Prisma 异常的堆栈在已知错误里也能提供上下文。
    if (exception instanceof Error) {
      this.logger.error(exception)
    } else {
      this.logger.error(message)
    }
    response.status(status).json({ code: status, data: null, message })
  }
}
