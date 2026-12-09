import { ForbiddenException } from '@nestjs/common';
import { UsersService } from './users.service';

const build = (user: unknown) => {
    const prisma = {
        user: {
            create: jest.fn().mockResolvedValue({ id: 'u1', username: 'ana', role: 'WORKER' }),
            findUnique: jest.fn().mockResolvedValue(user),
            delete: jest.fn().mockResolvedValue({ id: 'u1', username: 'ana', role: 'WORKER' }),
        },
    };
    const gateway = { kickUser: jest.fn() };
    return { prisma, gateway, service: new UsersService(prisma as any, gateway as any) };
};

describe('UsersService', () => {
    it('crear un trabajador no pide ni devuelve el hash', async () => {
        const { prisma, service } = build(null);
        const res = await service.createWorker('ana', 'clave-larga-1');
        expect(prisma.user.create.mock.calls[0][0].select).toEqual(expect.objectContaining({ id: true, username: true }));
        expect(prisma.user.create.mock.calls[0][0].select.password).toBeUndefined();
        expect(res).not.toHaveProperty('password');
    });

    it('borrar un usuario cierra sus sockets', async () => {
        const { gateway, service } = build({ id: 'u1', role: 'WORKER' });
        await service.deleteUser('u1');
        expect(gateway.kickUser).toHaveBeenCalledWith('u1');
    });

    it('no deja borrar a un dueno', async () => {
        const { gateway, service } = build({ id: 'o1', role: 'OWNER' });
        await expect(service.deleteUser('o1')).rejects.toBeInstanceOf(ForbiddenException);
        expect(gateway.kickUser).not.toHaveBeenCalled();
    });
});
