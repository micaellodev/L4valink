import { ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { PrismaService } from '../prisma.service';
import { User, UserRole } from '@prisma/client';
import * as bcrypt from 'bcryptjs';

@Injectable()
export class UsersService {
    constructor(private prisma: PrismaService) { }

    async createWorker(username: string, password: string): Promise<User> {
        const hashedPassword = await bcrypt.hash(password, 10);
        return this.prisma.user.create({
            data: {
                username,
                password: hashedPassword,
                role: UserRole.WORKER,
            },
        });
    }

    async findAllWorkers(): Promise<Omit<User, 'password'>[]> {
        return this.prisma.user.findMany({
            where: {
                role: UserRole.WORKER,
            },
            select: {
                id: true,
                username: true,
                role: true,
                createdAt: true,
                updatedAt: true,
            },
        });
    }

    async deleteUser(id: string): Promise<User> {
        const user = await this.prisma.user.findUnique({ where: { id } });
        if (!user) throw new NotFoundException('Usuario no encontrado');
        if (user.role === UserRole.OWNER) throw new ForbiddenException('No se puede borrar a un dueño');
        return this.prisma.user.delete({
            where: { id },
        });
    }
}
