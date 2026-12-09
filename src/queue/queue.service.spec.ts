import { Test, TestingModule } from '@nestjs/testing';
import { QueueService } from './queue.service';
import { PrismaService } from '../prisma.service';
import { EventsGateway } from '../gateway/events.gateway';

describe('QueueService', () => {
    let service: QueueService;
    // any: el mock de PrismaClient es demasiado grande para tiparlo a mano
    let prisma: any;
    let eventsGateway: jest.Mocked<Partial<EventsGateway>>;

    beforeEach(async () => {
        const txMock = {
            queueItem: {
                findFirst: jest.fn(),
                create: jest.fn(),
                update: jest.fn(),
                count: jest.fn().mockResolvedValue(0),
            },
        };

        prisma = {
            $transaction: jest.fn(async (callback: any) => callback(txMock)),
            assertOpen: jest.fn().mockResolvedValue(undefined),
            queueItem: {
                update: jest.fn(),
                findMany: jest.fn(),
                findFirst: jest.fn(),
                findUnique: jest.fn(),
                delete: jest.fn(),
                create: jest.fn(),
            } as unknown as PrismaService['queueItem'],
            settings: {
                findFirst: jest.fn().mockResolvedValue({ id: 's1', timerEnabled: true, autoplayEnabled: false }),
                update: jest.fn(),
                create: jest.fn(),
            } as unknown as PrismaService['settings'],
        };

        eventsGateway = {
            server: { emit: jest.fn() } as unknown as EventsGateway['server'],
        };

        const module: TestingModule = await Test.createTestingModule({
            providers: [
                QueueService,
                { provide: PrismaService, useValue: prisma },
                { provide: EventsGateway, useValue: eventsGateway },
            ],
        }).compile();

        service = module.get<QueueService>(QueueService);

        // Attach tx mock so tests can assert against it
        (service as unknown as { txMock: typeof txMock }).txMock = txMock;
    });

    it('should be defined', () => {
        expect(service).toBeDefined();
    });

    describe('timer and autoplay settings', () => {
        it('reads and saves the timer in Settings', async () => {
            expect(await service.getTimerEnabled()).toBe(true);
            await service.setTimerEnabled(false);
            expect(prisma.settings.update).toHaveBeenCalledWith({ where: { id: 's1' }, data: { timerEnabled: false } });
        });

        it('reads and saves autoplay in Settings', async () => {
            expect(await service.getAutoplayEnabled()).toBe(false);
            await service.setAutoplayEnabled(true);
            expect(prisma.settings.update).toHaveBeenCalledWith({ where: { id: 's1' }, data: { autoplayEnabled: true } });
        });
    });

    describe('requestSong', () => {
        it('should create a pending queue item with next order', async () => {
            const txMock = (service as unknown as { txMock: { queueItem: { findFirst: jest.Mock; create: jest.Mock } } }).txMock;
            txMock.queueItem.findFirst.mockResolvedValue({ order: 5 });
            txMock.queueItem.create.mockResolvedValue({ id: 'song-1', order: 6 } as never);

            const result = await service.requestSong({
                youtubeId: 'abc123',
                title: 'Test Song',
                channelTitle: 'Test Channel',
                duration: '3:30',
                requestedByTable: 1,
                requestedBy: 'User',
            });

            expect(txMock.queueItem.create).toHaveBeenCalledWith({
                data: expect.objectContaining({
                    youtubeId: 'abc123',
                    status: 'PENDING',
                    order: 6,
                }),
            });
            expect(result).toEqual({ id: 'song-1', order: 6 });
        });

        const song = { youtubeId: 'abc123', title: 'T', channelTitle: 'C', duration: '3:30', requestedByTable: 1 };

        it('rechaza una cancion que ya esta en la cola', async () => {
            const txMock = (service as unknown as { txMock: { queueItem: { count: jest.Mock } } }).txMock;
            txMock.queueItem.count.mockResolvedValueOnce(1);
            await expect(service.requestSong(song)).rejects.toThrow('ya esta en la cola');
        });

        it('rechaza si la mesa ya tiene 5 pendientes', async () => {
            const txMock = (service as unknown as { txMock: { queueItem: { count: jest.Mock } } }).txMock;
            txMock.queueItem.count.mockResolvedValueOnce(0).mockResolvedValueOnce(5);
            await expect(service.requestSong(song)).rejects.toThrow('5 canciones');
        });
    });

    describe('approveSong', () => {
        it('should update status to APPROVED with next order', async () => {
            const txMock = (service as unknown as { txMock: { queueItem: { findFirst: jest.Mock; update: jest.Mock } } }).txMock;
            txMock.queueItem.findFirst.mockResolvedValue({ order: 2 });
            txMock.queueItem.update.mockResolvedValue({ id: 'song-1', status: 'APPROVED', order: 3 } as never);

            const result = await service.approveSong('song-1');

            expect(txMock.queueItem.update).toHaveBeenCalledWith({
                where: { id: 'song-1' },
                data: { status: 'APPROVED', order: 3 },
            });
            expect(result).toEqual({ id: 'song-1', status: 'APPROVED', order: 3 });
        });
    });

    describe('rejectSong', () => {
        it('should update status to REJECTED', async () => {
            (prisma.queueItem.update as jest.Mock).mockResolvedValue({ id: 'song-1', status: 'REJECTED' });

            const result = await service.rejectSong('song-1');

            expect(prisma.queueItem.update).toHaveBeenCalledWith({
                where: { id: 'song-1' },
                data: { status: 'REJECTED' },
            });
            expect(result).toEqual({ id: 'song-1', status: 'REJECTED' });
        });
    });
});
