import { Body, Controller, Get, Post, Query, UseGuards } from '@nestjs/common';
import { UserRole } from '@prisma/client';
import { OrdersService } from './orders.service';
import { OrdersGateway } from './orders.gateway';
import { JwtAuthGuard } from '../auth/jwt-auth.guard';
import { RolesGuard } from '../common/guards/roles.guard';
import { Roles } from '../common/decorators/roles.decorator';
import { Public } from '../common/decorators/public.decorator';
import { CreateOrderDto } from './dto/create-order.dto';
import { STAFF_ROOM } from '../gateway/events.gateway';
import { Throttle } from '@nestjs/throttler';

@Controller('orders')
@UseGuards(JwtAuthGuard, RolesGuard)
export class OrdersController {
    constructor(
        private readonly ordersService: OrdersService,
        private readonly ordersGateway: OrdersGateway,
    ) { }

    // Endpoint público para pedidos desde la carta (HTTP es más confiable
    // que WebSocket en redes móviles). Notifica al admin vía socket.
    @Post()
    @Public()
    @Throttle({ default: { limit: 20, ttl: 60000 } })
    async createOrder(@Body() data: CreateOrderDto) {
        const { order, created } = await this.ordersService.createOrder(data);
        if (created) {
            this.ordersGateway.server.to(STAFF_ROOM).emit('order:new', order);
            this.ordersGateway.server.emit('tables_updated');
        }
        return { success: true, order };
    }

    @Get('sales')
    @Roles(UserRole.OWNER, UserRole.WORKER)
    async getSalesLog(
        @Query('startDate') startDate?: string,
        @Query('endDate') endDate?: string,
        @Query('tableNumber') tableNumber?: string,
        @Query('sellerName') sellerName?: string,
    ) {
        return this.ordersService.getSalesLog({
            startDate,
            endDate,
            tableNumber: tableNumber ? parseInt(tableNumber, 10) || undefined : undefined,
            sellerName,
        });
    }

    @Get('stats/top-beverages')
    @Roles(UserRole.OWNER, UserRole.WORKER)
    async getTopBeverages(
        @Query('startDate') startDate?: string,
        @Query('endDate') endDate?: string,
    ) {
        return this.ordersService.getTopBeverages(startDate, endDate);
    }
}
