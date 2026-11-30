import { Controller, Get } from '@nestjs/common'
import type { HealthDto } from '@english-vocabulary/shared'
import { Public } from '../auth/auth.decorators'

@Public()
@Controller('health')
export class HealthController {
  @Get()
  check(): HealthDto {
    return {
      status: 'ok',
      timestamp: new Date().toISOString(),
    }
  }
}
