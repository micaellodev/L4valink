import { Injectable, CanActivate, ExecutionContext, UnauthorizedException } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { ConfigService } from '@nestjs/config';
import { Socket } from 'socket.io';
import { PrismaService } from '../prisma.service';

@Injectable()
export class WsJwtGuard implements CanActivate {
    constructor(
        private readonly jwtService: JwtService,
        private readonly configService: ConfigService,
        private readonly prisma: PrismaService,
    ) {}

    async canActivate(context: ExecutionContext): Promise<boolean> {
        const client = context.switchToWs().getClient<Socket>();
        const token = this.extractToken(client);

        if (!token) {
            throw new UnauthorizedException('No token provided');
        }

        try {
            const payload = await this.jwtService.verifyAsync(token, {
                secret: this.configService.getOrThrow<string>('JWT_SECRET'),
            });
            // Igual que en HTTP: un usuario borrado pierde el acceso aunque su token no haya vencido.
            const user = await this.prisma.user.findUnique({ where: { id: payload.sub }, select: { id: true, username: true, role: true } });
            if (!user) throw new Error('user not found');
            client.data.user = { ...payload, role: user.role };
            return true;
        } catch {
            throw new UnauthorizedException('Invalid token');
        }
    }

    private extractToken(client: Socket): string | undefined {
        const authHeader = client.handshake.headers.authorization;
        if (authHeader && authHeader.startsWith('Bearer ')) {
            return authHeader.substring(7);
        }
        const queryToken = client.handshake.auth?.token;
        if (typeof queryToken === 'string' && queryToken.startsWith('Bearer ')) {
            return queryToken.substring(7);
        }
        return queryToken as string | undefined;
    }
}
