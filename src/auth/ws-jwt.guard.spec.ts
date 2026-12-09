import { UnauthorizedException } from '@nestjs/common';
import { WsJwtGuard } from './ws-jwt.guard';

const ctx = (token?: string) => ({
    switchToWs: () => ({ getClient: () => ({ handshake: { headers: {}, auth: { token } }, data: {} }) }),
}) as any;

const build = (dbUser: unknown) => {
    const jwt = { verifyAsync: jest.fn().mockResolvedValue({ sub: 'u1', role: 'WORKER' }) };
    const config = { getOrThrow: () => 'secret' };
    const prisma = { user: { findUnique: jest.fn().mockResolvedValue(dbUser) } };
    return new WsJwtGuard(jwt as any, config as any, prisma as any);
};

describe('WsJwtGuard', () => {
    it('deja pasar a un usuario que existe', async () => {
        await expect(build({ id: 'u1', role: 'WORKER' }).canActivate(ctx('Bearer t'))).resolves.toBe(true);
    });

    it('rechaza un token valido de un usuario borrado', async () => {
        await expect(build(null).canActivate(ctx('Bearer t'))).rejects.toBeInstanceOf(UnauthorizedException);
    });

    it('rechaza si no hay token', async () => {
        await expect(build({ id: 'u1', role: 'WORKER' }).canActivate(ctx())).rejects.toBeInstanceOf(UnauthorizedException);
    });
});
