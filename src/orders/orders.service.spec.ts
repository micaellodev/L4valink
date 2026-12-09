import { BadRequestException } from '@nestjs/common';
import { OrdersService } from './orders.service';

const dto = (items: Array<{ name: string; quantity: number }>) => ({ tableNumber: 2, userName: 'Ana', items });

const build = (repeated: unknown = null) => {
    const prisma = {
        assertOpen: jest.fn(),
        menuItem: { findMany: jest.fn().mockResolvedValue([{ name: 'Mojito', price: 22, variants: [] }]) },
        promotion: { findMany: jest.fn().mockResolvedValue([]) },
        order: {
            findFirst: jest.fn().mockResolvedValue(repeated),
            create: jest.fn().mockResolvedValue({ id: 'o1' }),
        },
        tableSession: { createMany: jest.fn().mockResolvedValue({ count: 0 }) },
        tableLog: { create: jest.fn() },
    };
    const printer = { printOrder: jest.fn().mockResolvedValue(undefined) };
    return { prisma, printer, service: new OrdersService(prisma as any, printer as any) };
};

describe('OrdersService.createOrder', () => {
    it('crea el pedido con el precio de la base', async () => {
        const { prisma, service } = build();
        const res = await service.createOrder(dto([{ name: 'Mojito', quantity: 2 }]) as any);
        expect(res.created).toBe(true);
        expect(prisma.order.create.mock.calls[0][0].data.totalPrice).toBe(44);
    });

    it('un reintento identico no crea otro pedido ni imprime otra vez', async () => {
        const { prisma, printer, service } = build({ id: 'o0' });
        const res = await service.createOrder(dto([{ name: 'Mojito', quantity: 1 }]) as any);
        expect(res).toEqual({ order: { id: 'o0' }, created: false });
        expect(prisma.order.create).not.toHaveBeenCalled();
        expect(printer.printOrder).not.toHaveBeenCalled();
    });

    it('rechaza mas de 30 unidades y productos que no existen', async () => {
        const { service } = build();
        await expect(service.createOrder(dto([{ name: 'Mojito', quantity: 20 }, { name: 'Mojito', quantity: 11 }]) as any)).rejects.toBeInstanceOf(BadRequestException);
        await expect(service.createOrder(dto([{ name: 'Chilcano', quantity: 1 }]) as any)).rejects.toBeInstanceOf(BadRequestException);
    });
});
