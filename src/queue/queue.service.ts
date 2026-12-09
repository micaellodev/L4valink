import { BadRequestException, ConflictException, Injectable, Logger, NotFoundException } from '@nestjs/common';
import { PrismaService } from '../prisma.service';
import { QueueStatus } from '@prisma/client';

import { EventsGateway } from '../gateway/events.gateway';

const MAX_PENDING_PER_TABLE = 5;

@Injectable()
export class QueueService {
    private readonly logger = new Logger(QueueService.name);

    constructor(
        private prisma: PrismaService,
        private eventsGateway: EventsGateway
    ) { }

    // Con varias mesas pidiendo a la vez, Postgres cancela una transaccion Serializable (P2034): se reintenta.
    private async serializable<T>(fn: (tx: any) => Promise<T>): Promise<T> {
        for (let attempt = 1; ; attempt++) {
            try {
                return await this.prisma.$transaction(fn, { isolationLevel: 'Serializable' });
            } catch (e: any) {
                if (e?.code !== 'P2034' || attempt >= 3) throw e;
            }
        }
    }

    // Id inexistente (P2025): 404 en vez de un 500 sin explicacion.
    private async orNotFound<T>(op: Promise<T>): Promise<T> {
        try {
            return await op;
        } catch (e: any) {
            if (e?.code === 'P2025') throw new NotFoundException('Cancion no encontrada');
            throw e;
        }
    }

    // Timer y autoplay viven en la tabla Settings: sobreviven a reinicios y a varias replicas.
    private async getSettings() {
        return (await this.prisma.settings.findFirst()) ?? this.prisma.settings.create({ data: {} });
    }

    async getTimerEnabled() {
        return (await this.getSettings()).timerEnabled;
    }

    async setTimerEnabled(enabled: boolean) {
        const s = await this.getSettings();
        await this.prisma.settings.update({ where: { id: s.id }, data: { timerEnabled: enabled } });
        return enabled;
    }

    async getAutoplayEnabled() {
        return (await this.getSettings()).autoplayEnabled;
    }

    async setAutoplayEnabled(enabled: boolean) {
        const s = await this.getSettings();
        await this.prisma.settings.update({ where: { id: s.id }, data: { autoplayEnabled: enabled } });
        return enabled;
    }

    async requestSong(data: {
        youtubeId: string;
        title: string;
        channelTitle: string;
        duration: string;
        requestedByTable: number;
        requestedBy?: string;
        comments?: string;
    }) {
        await this.prisma.assertOpen();
        return this.serializable(async (tx) => {
            // Anti-spam: una cancion no se repite mientras siga en la cola, y cada mesa tiene un maximo de pendientes.
            const active = { in: ['PENDING', 'APPROVED', 'PLAYING'] as QueueStatus[] };
            if (await tx.queueItem.count({ where: { youtubeId: data.youtubeId, status: active } })) {
                throw new ConflictException('Esa cancion ya esta en la cola');
            }
            if (data.requestedByTable > 0 && (await tx.queueItem.count({ where: { requestedByTable: data.requestedByTable, status: 'PENDING' } })) >= MAX_PENDING_PER_TABLE) {
                throw new BadRequestException(`Tu mesa ya tiene ${MAX_PENDING_PER_TABLE} canciones esperando aprobacion`);
            }

            const maxOrder = await tx.queueItem.findFirst({
                where: { status: 'PENDING' },
                orderBy: { order: 'desc' },
                select: { order: true },
            });

            const nextOrder = (maxOrder?.order ?? 0) + 1;

            return tx.queueItem.create({
                data: {
                    ...data,
                    status: 'PENDING',
                    order: nextOrder,
                },
            });
        });
    }

    async addDirect(data: {
        youtubeId: string;
        title: string;
        channelTitle: string;
        duration: string;
        addedBy: string;
    }) {
        return this.serializable(async (tx) => {
            const maxOrder = await tx.queueItem.findFirst({
                where: { status: 'APPROVED' },
                orderBy: { order: 'desc' },
                select: { order: true },
            });

            const nextOrder = (maxOrder?.order ?? 0) + 1;

            return tx.queueItem.create({
                data: {
                    youtubeId: data.youtubeId,
                    title: data.title,
                    channelTitle: data.channelTitle,
                    duration: data.duration,
                    requestedByTable: 0, // Admin/System
                    requestedBy: data.addedBy,
                    status: 'APPROVED',
                    order: nextOrder,
                },
            });
        });
    }

    async approveSong(id: string) {
        return this.orNotFound(this.serializable(async (tx) => {
            const maxOrder = await tx.queueItem.findFirst({
                where: { status: 'APPROVED' },
                orderBy: { order: 'desc' },
                select: { order: true },
            });

            const nextOrder = (maxOrder?.order ?? 0) + 1;

            return tx.queueItem.update({
                where: { id },
                data: {
                    status: 'APPROVED',
                    order: nextOrder,
                },
            });
        }));
    }

    async rejectSong(id: string) {
        return this.orNotFound(this.prisma.queueItem.update({
            where: { id },
            data: { status: 'REJECTED' },
        }));
    }

    async deleteSong(id: string) {
        return this.orNotFound(this.prisma.queueItem.delete({
            where: { id },
        }));
    }

    async getQueue() {
        // We want: PLAYING (at the very top) -> APPROVED (in order) -> PENDING (in order)
        const products = await this.prisma.queueItem.findMany({
            where: {
                status: {
                    in: ['PENDING', 'APPROVED', 'PLAYING'],
                },
            },
        });

        // Custom sort to ensure PLAYING is always first, then APPROVED, then PENDING
        const statusPriority = {
            'PLAYING': 0,
            'APPROVED': 1,
            'PENDING': 2,
            'FINISHED': 3,
            'REJECTED': 4
        };

        const queue = products.sort((a, b) => {
            if (statusPriority[a.status] !== statusPriority[b.status]) {
                return statusPriority[a.status] - statusPriority[b.status];
            }
            return a.order - b.order;
        });

        return queue.map((item) => ({
            ...item,
            thumbnail: `https://img.youtube.com/vi/${item.youtubeId}/mqdefault.jpg`,
        }));
    }

    // CRITICAL: Auto-recovery endpoint for power loss
    async recover() {
        // First check if there's a song currently playing
        const playingSong = await this.prisma.queueItem.findFirst({
            where: { status: 'PLAYING' },
        });

        if (playingSong) {
            return playingSong;
        }

        // If no playing song, get the next approved song
        const nextSong = await this.prisma.queueItem.findFirst({
            where: { status: 'APPROVED' },
            orderBy: { order: 'asc' },
        });

        return nextSong || null;
    }

    async playSong(id: string) {
        // Si ya esta sonando (otro player abierto, doble clic) no se toca nada: evita saltar canciones.
        const current = await this.prisma.queueItem.findUnique({ where: { id } });
        if (!current) throw new NotFoundException('Cancion no encontrada');
        if (current.status === 'PLAYING') return current;

        // Mark any OTHER currently playing song as finished
        await this.prisma.queueItem.updateMany({
            where: {
                status: 'PLAYING',
                id: { not: id }
            },
            data: { status: 'FINISHED', playedAt: new Date() },
        });

        // Mark this song as playing
        return this.prisma.queueItem.update({
            where: { id },
            data: { status: 'PLAYING' },
        });
    }

    async completeSong(id: string) {
        // Mark current song as finished (only if it was actually playing to avoid accidental double-completes)
        await this.prisma.queueItem.updateMany({
            where: { id, status: 'PLAYING' },
            data: {
                status: 'FINISHED',
                playedAt: new Date(),
            },
        });

        // Get next approved song
        const nextSong = await this.prisma.queueItem.findFirst({
            where: { status: 'APPROVED' },
            orderBy: { order: 'asc' },
        });

        return { nextSong };
    }

    async reorderQueue(items: { id: string; order: number }[]) {
        // updateMany: un id que ya no existe (cancion borrada) se ignora en vez de cancelar todo el reorden.
        await this.prisma.$transaction(
            items.map((item) =>
                this.prisma.queueItem.updateMany({
                    where: { id: item.id },
                    data: { order: item.order },
                }),
            ),
        );
        return { success: true };
    }
    async getStats() {
        const [totalRequests, pendingRequests, playedSongs] = await Promise.all([
            this.prisma.queueItem.count(),
            this.prisma.queueItem.count({ where: { status: 'PENDING' } }),
            this.prisma.queueItem.count({ where: { status: 'FINISHED' } }),
        ]);

        const topSongs = await this.prisma.queueItem.groupBy({
            by: ['title', 'youtubeId', 'channelTitle', 'duration'],
            _count: {
                youtubeId: true,
            },
            orderBy: {
                _count: {
                    youtubeId: 'desc',
                },
            },
            take: 10,
        });

        return {
            totalRequests,
            pendingRequests,
            playedSongs,
            topSongs: topSongs.map((s) => ({
                id: s.youtubeId, // Mapping youtubeId to id for frontend compatibility
                title: s.title,
                channelTitle: s.channelTitle,
                duration: s.duration,
                thumbnail: `https://img.youtube.com/vi/${s.youtubeId}/mqdefault.jpg`,
                count: s._count.youtubeId,
            })),
        };
    }

    // Table Session Management

    async joinTable(tableNumber: number, userName: string) {
        // skipDuplicates: dos celulares de la misma mesa a la vez no chocan; solo el primero abre sesion y log.
        const opened = await this.prisma.tableSession.createMany({
            data: [{ tableNumber, userName }],
            skipDuplicates: true,
        });

        if (opened.count > 0) {
            await this.prisma.tableLog.create({
                data: { tableNumber, customerName: userName, openedBy: 'Customer' },
            });
            this.eventsGateway.emitTablesUpdate();
        }

        return this.prisma.tableSession.findUniqueOrThrow({ where: { tableNumber } });
    }

    async getTableSession(tableNumber: number) {
        return this.prisma.tableSession.findUnique({
            where: { tableNumber },
        });
    }

    async getActiveTables() {
        return this.prisma.tableSession.findMany();
    }

    // Cierra la mesa en una sola transaccion: log, sesion y pedidos. O pasa todo o no pasa nada.
    async resetTable(tableNumber: number, closedByUsername?: string) {
        await this.prisma.$transaction([
            this.prisma.tableLog.updateMany({
                where: { tableNumber, closedAt: null },
                data: { closedAt: new Date(), closedBy: closedByUsername || 'System' },
            }),
            this.prisma.tableSession.deleteMany({ where: { tableNumber } }),
            // Sin esto el croquis sigue mostrando la mesa: se calcula con las canciones que dejo en la cola. La que suena termina sola.
            this.prisma.queueItem.deleteMany({ where: { requestedByTable: tableNumber, status: { in: ['PENDING', 'APPROVED'] } } }),
            this.prisma.order.updateMany({
                where: { tableNumber, status: { in: ['PENDING', 'COMPLETED'] } },
                data: { status: 'CLOSED' },
            }),
        ]);

        // Avisa a los celulares de esa mesa para limpiar su estado (nombre guardado)
        this.eventsGateway.emitResetTable(tableNumber);
        this.eventsGateway.emitTablesUpdate();
        this.eventsGateway.emitQueueUpdated();
        return { success: true };
    }

    async getTableLogs() {
        return this.prisma.tableLog.findMany({
            orderBy: {
                openedAt: 'desc',
            },
            take: 50, // Limit to last 50 entries
        });
    }
}
