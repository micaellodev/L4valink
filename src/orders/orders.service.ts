import { BadRequestException, Injectable, Logger } from '@nestjs/common';
import { PrismaService } from '../prisma.service';
import { calculateOrderPrice, buildMenuPriceMap, PromotionRule } from './pricing.utils';
import { limaDayStart, limaDayEnd } from './date-range';
import { PrinterService } from '../services/printer.service';
import { CreateOrderDto } from './dto/create-order.dto';

// Tope de filas por consulta: sin esto un reporte sin fechas lee todo el historial.
const MAX_ROWS = 5000;
const MAX_UNITS_PER_ORDER = 30;
const DUPLICATE_WINDOW_MS = 20_000;

@Injectable()
export class OrdersService {
    private readonly logger = new Logger(OrdersService.name);

    constructor(
        private prisma: PrismaService,
        private printerService: PrinterService
    ) { }

    // Sesiones de mesa abiertas dentro del rango (dias en hora de Lima). undefined = sin filtro, null = rango sin mesas.
    private async sessionsCondition(startDate?: string, endDate?: string, tableNumber?: number) {
        if (!startDate && !endDate) return undefined;
        const openedAt: { gte?: Date; lte?: Date } = {};
        if (startDate) openedAt.gte = limaDayStart(startDate);
        if (endDate) openedAt.lte = limaDayEnd(endDate);

        const tableLogs = await this.prisma.tableLog.findMany({
            where: { openedAt, ...(tableNumber ? { tableNumber } : {}) },
            select: { tableNumber: true, openedAt: true, closedAt: true },
        });
        if (tableLogs.length === 0) return null;

        return {
            OR: tableLogs.map((log) => ({
                tableNumber: log.tableNumber,
                createdAt: { gte: log.openedAt, lte: log.closedAt || new Date() },
            })),
        };
    }

    async getSalesLog(filter: { startDate?: string; endDate?: string; tableNumber?: number; sellerName?: string }) {
        const sessions = await this.sessionsCondition(filter.startDate, filter.endDate, filter.tableNumber);
        if (sessions === null) return [];

        const andConditions: any[] = [{ status: { in: ['COMPLETED', 'CLOSED'] } }];

        if (sessions) andConditions.push(sessions);
        else if (filter.tableNumber) andConditions.push({ tableNumber: filter.tableNumber });

        if (filter.sellerName) {
            andConditions.push({
                OR: [
                    { userName: { contains: filter.sellerName, mode: 'insensitive' } },
                    { workerName: { contains: filter.sellerName, mode: 'insensitive' } },
                ],
            });
        }

        return this.prisma.order.findMany({
            where: { AND: andConditions },
            orderBy: { createdAt: 'desc' },
            // El tope solo aplica al historial completo; con fechas se devuelve todo para que el total de ventas sea exacto.
            ...(sessions ? {} : { take: MAX_ROWS }),
        });
    }

    async getTopBeverages(startDate?: string, endDate?: string) {
        const sessions = await this.sessionsCondition(startDate, endDate);
        if (sessions === null) return [];

        const orders = await this.prisma.order.findMany({
            where: { status: { in: ['COMPLETED', 'CLOSED'] }, ...(sessions ? { AND: [sessions] } : {}) },
            select: { items: true },
        });

        const itemCounts = new Map<string, number>();
        for (const order of orders) {
            if (!Array.isArray(order.items)) continue;
            for (const item of order.items as any[]) {
                const name = String(item.name ?? '').trim();
                if (!name) continue;
                itemCounts.set(name, (itemCounts.get(name) || 0) + (item.quantity || 0));
            }
        }

        return Array.from(itemCounts.entries())
            .map(([name, count]) => ({ name, count }))
            .sort((a, b) => b.count - a.count)
            .slice(0, 5);
    }

    async createOrder(data: CreateOrderDto) {
        await this.prisma.assertOpen();
        // Consultas de precios en paralelo para responder más rápido
        const [menuItems, promotions] = await Promise.all([
            this.prisma.menuItem.findMany({
                where: { isActive: true },
                select: { name: true, price: true, variants: { select: { name: true, price: true } } },
            }),
            this.prisma.promotion.findMany({
                where: { isActive: true },
                select: {
                    title: true,
                    price: true,
                    quantity: true,
                    items: { select: { menuItem: { select: { name: true, variants: { select: { name: true } } } } } },
                },
            }),
        ]);

        const menuPriceMap = buildMenuPriceMap(menuItems);

        const promotionPriceMap: Record<string, number> = {};
        const promotionRules: Record<string, PromotionRule> = {};
        for (const promo of promotions) {
            if (promo.price != null) {
                promotionPriceMap[promo.title] = promo.price;
                promotionRules[promo.title] = {
                    quantity: promo.quantity,
                    options: promo.items.flatMap(({ menuItem }) => [
                        menuItem.name,
                        ...menuItem.variants.map((v) => `${menuItem.name} - ${v.name}`),
                    ]),
                };
            }
        }

        const totalPrice = calculateOrderPrice(data.items, menuPriceMap, promotionPriceMap, promotionRules);

        if (data.items.reduce((n, i) => n + i.quantity, 0) > MAX_UNITS_PER_ORDER) {
            throw new BadRequestException(`Maximo ${MAX_UNITS_PER_ORDER} unidades por pedido`);
        }

        // Reintento o doble toque (el celular no recibio la respuesta): el mismo pedido de los ultimos segundos no se duplica.
        const repeated = await this.prisma.order.findFirst({
            where: {
                tableNumber: data.tableNumber,
                userName: data.userName ?? null,
                status: 'PENDING',
                createdAt: { gte: new Date(Date.now() - DUPLICATE_WINDOW_MS) },
                items: { equals: data.items as any },
            },
        });
        if (repeated) return { order: repeated, created: false };

        const order = await this.prisma.order.create({
            data: {
                tableNumber: data.tableNumber,
                userName: data.userName,
                workerName: data.workerName,
                items: data.items as any,
                totalPrice: totalPrice,
                status: 'PENDING',
            },
        });

        // Asegurar que exista la sesión de mesa (TableSession) y el registro (TableLog)
        try {
            const customerName = data.userName || `Mesa ${data.tableNumber}`;
            // skipDuplicates: si dos celulares de la misma mesa piden a la vez, solo uno abre la sesion.
            const opened = await this.prisma.tableSession.createMany({
                data: [{ tableNumber: data.tableNumber, userName: customerName }],
                skipDuplicates: true,
            });

            if (opened.count > 0) {
                await this.prisma.tableLog.create({
                    data: {
                        tableNumber: data.tableNumber,
                        customerName: customerName,
                        openedBy: 'Order',
                    },
                });
            }
        } catch (e) {
            this.logger.error('Error creating table session on order', e);
        }

        // Imprimir en segundo plano: NO bloquear la respuesta al cliente.
        // La impresora de red puede tardar segundos (o no responder).
        this.printerService.printOrder(order, data.items).catch((error) => {
            this.logger.error('Failed to print order', error);
        });

        return { order, created: true };
    }

    async getOrders() {
        return this.prisma.order.findMany({
            where: { status: 'PENDING' },
            orderBy: { createdAt: 'desc' },
        });
    }

    async getCompletedOrders() {
        return this.prisma.order.findMany({
            where: {
                status: {
                    in: ['COMPLETED', 'CLOSED']
                }
            },
            orderBy: { createdAt: 'desc' },
            take: MAX_ROWS,
        });
    }

    async completeOrder(id: string) {
        return this.prisma.order.update({
            where: { id },
            data: { status: 'COMPLETED' },
        });
    }

    async deleteOrder(id: string) {
        return this.prisma.order.delete({
            where: { id }
        });
    }

    async getOrdersByTable(tableNumber: number) {
        const orders = await this.prisma.order.findMany({
            where: {
                tableNumber: tableNumber,
                status: {
                    in: ['PENDING', 'COMPLETED']
                }
            },
            orderBy: { createdAt: 'desc' },
        });

        // Aggregate items across all orders
        const itemsMap = new Map<string, number>();
        let totalPrice = 0;

        for (const order of orders) {
            totalPrice += order.totalPrice || 0;

            if (Array.isArray(order.items)) {
                for (const item of order.items as any[]) {
                    const currentQty = itemsMap.get(item.name) || 0;
                    itemsMap.set(item.name, currentQty + item.quantity);
                }
            }
        }

        // Convert map to array
        const aggregatedItems = Array.from(itemsMap.entries()).map(([name, quantity]) => ({
            name,
            quantity
        }));

        return {
            tableNumber,
            orders,
            aggregatedItems,
            totalPrice,
            orderCount: orders.length
        };
    }
}
