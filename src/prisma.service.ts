import { Injectable, OnModuleInit, OnModuleDestroy, ServiceUnavailableException } from '@nestjs/common';
import { PrismaClient } from '@prisma/client';

@Injectable()
export class PrismaService extends PrismaClient implements OnModuleInit, OnModuleDestroy {
    constructor() {
        super();
    }

    async onModuleInit() {
        await this.$connect();
    }

    // El scheduler abre y cierra el local; los clientes no pueden pedir con el local cerrado.
    async assertOpen() {
        const settings = await this.settings.findFirst({ select: { isSystemLocked: true } });
        if (settings?.isSystemLocked) throw new ServiceUnavailableException('El local está cerrado por ahora');
    }

    async onModuleDestroy() {
        await this.$disconnect();
    }
}
