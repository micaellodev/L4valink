import { ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { PrismaService } from '../prisma.service';
import { EventsGateway } from '../gateway/events.gateway';
import { User, UserRole } from '@prisma/client';
import * as bcrypt from 'bcryptjs';

// Nunca devolver el hash de la contraseña.
const PUBLIC_USER = { id: true, username: true, role: true, createdAt: true, updatedAt: true } as const;

@Injectable()
export class UsersService {
    constructor(private prisma: PrismaService, private gateway: EventsGateway) { }

    async createWorker(username: string, password: string): Promise<Omit<User, 'password'>> {
        const hashedPassword = await bcrypt.hash(password, 10);
        return this.prisma.user.create({
            data: {
                username,
                password: hashedPassword,
                role: UserRole.WORKER,
            },
            select: PUBLIC_USER,
        });
    }

    async findAllWorkers(): Promise<Omit<User, 'password'>[]> {
        return this.prisma.user.findMany({
            where: {
                role: UserRole.WORKER,
            },
            select: PUBLIC_USER,
        });
    }

    async deleteUser(id: string): Promise<Omit<User, 'password'>> {
        const user = await this.prisma.user.findUnique({ where: { id } });
        if (!user) throw new NotFoundException('Usuario no encontrado');
        if (user.role === UserRole.OWNER) throw new ForbiddenException('No se puede borrar a un dueño');
        const deleted = await this.prisma.user.delete({
            where: { id },
            select: PUBLIC_USER,
        });
        // Cierra sus sockets abiertos: sin esto seguiria recibiendo los pedidos en vivo hasta desconectarse.
        this.gateway.kickUser(id);
        return deleted;
    }
}
