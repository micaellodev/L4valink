import { UnauthorizedException } from '@nestjs/common';
import { JwtStrategy } from './jwt.strategy';

const build = (dbUser: unknown) => {
    const prisma = { user: { findUnique: jest.fn().mockResolvedValue(dbUser) } };
    const config = { getOrThrow: () => 'secreto' };
    return new JwtStrategy(config as any, prisma as any);
};

describe('JwtStrategy', () => {
    it('usa el rol de la base, no el del token', async () => {
        const res = await build({ id: 'u1', username: 'ana', role: 'WORKER' }).validate({ sub: 'u1', username: 'ana', role: 'OWNER' });
        expect(res).toEqual({ userId: 'u1', username: 'ana', role: 'WORKER' });
    });

    it('rechaza el token de un usuario borrado', async () => {
        await expect(build(null).validate({ sub: 'u1', username: 'ana', role: 'WORKER' })).rejects.toBeInstanceOf(UnauthorizedException);
    });
});
