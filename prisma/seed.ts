import { PrismaClient } from '@prisma/client';
import * as bcrypt from 'bcryptjs';

const prisma = new PrismaClient();

async function main() {
    const username = process.env.SEED_OWNER_USERNAME;
    const plain = process.env.SEED_OWNER_PASSWORD;
    if (!username || !plain || plain.length < 10) {
        throw new Error('Define SEED_OWNER_USERNAME y SEED_OWNER_PASSWORD (minimo 10 caracteres) para crear el dueno.');
    }
    const user = await prisma.user.upsert({
        where: { username },
        update: {},
        create: { username, password: await bcrypt.hash(plain, 10), role: 'OWNER' },
    });
    console.log(`Dueno listo: ${user.username}`);
}

main()
    .catch((e) => { console.error(e); process.exitCode = 1; })
    .finally(() => prisma.$disconnect());
