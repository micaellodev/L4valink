import {
    WebSocketGateway,
    WebSocketServer,
    SubscribeMessage,
    MessageBody,
} from '@nestjs/websockets';
import { UseGuards } from '@nestjs/common';
import { Server } from 'socket.io';
import { OrdersService } from './orders.service';
import { WsJwtGuard } from '../auth/ws-jwt.guard';
import { STAFF_ROOM } from '../gateway/events.gateway';

const allowedOrigins = (process.env.ALLOWED_ORIGINS ?? '').split(',').filter(Boolean);

@WebSocketGateway({
    cors: {
        origin: allowedOrigins,
        credentials: true,
    },
})
export class OrdersGateway {
    @WebSocketServer()
    server: Server;

    constructor(private readonly ordersService: OrdersService) { }

    @SubscribeMessage('order:get')
    @UseGuards(WsJwtGuard)
    async handleGetOrders() {
        return this.ordersService.getOrders();
    }

    @SubscribeMessage('order:complete')
    @UseGuards(WsJwtGuard)
    async handleCompleteOrder(@MessageBody() data: { id: string }) {
        await this.ordersService.completeOrder(data.id);
        this.server.to(STAFF_ROOM).emit('order:completed', { id: data.id });
    }

    @SubscribeMessage('order:getCompleted')
    @UseGuards(WsJwtGuard)
    async handleGetCompletedOrders() {
        return this.ordersService.getCompletedOrders();
    }

    @SubscribeMessage('order:delete')
    @UseGuards(WsJwtGuard)
    async handleDeleteOrder(@MessageBody() data: { id: string }) {
        await this.ordersService.deleteOrder(data.id);
        this.server.to(STAFF_ROOM).emit('order:deleted', { id: data.id });
    }

    @SubscribeMessage('order:getByTable')
    @UseGuards(WsJwtGuard)
    async handleGetOrdersByTable(@MessageBody() data: { tableNumber: number }) {
        return this.ordersService.getOrdersByTable(data.tableNumber);
    }
}
