import { Controller, Get, ServiceUnavailableException } from '@nestjs/common';
import { PrismaService } from '../prisma.service';
import { Public } from '../common/decorators/public.decorator';

@Controller('health')
export class HealthController {
    constructor(private readonly prisma: PrismaService) { }

    @Get()
    @Public()
    async check() {
        try {
            await this.prisma.$queryRaw`SELECT 1`;
            return {
                status: 'ok',
                timestamp: new Date().toISOString(),
                uptime: process.uptime(),
                database: 'ok',
            };
        } catch (error) {
            // 503 para que Railway reinicie / avise cuando la base no responde.
            throw new ServiceUnavailableException({ status: 'error', database: 'unreachable' });
        }
    }
}
