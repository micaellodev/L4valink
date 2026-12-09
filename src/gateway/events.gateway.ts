import {
    WebSocketGateway,
    WebSocketServer,
    SubscribeMessage,
    OnGatewayConnection,
    OnGatewayDisconnect,
} from '@nestjs/websockets';
import { Logger, UseGuards } from '@nestjs/common';
import { Server, Socket } from 'socket.io';
import { JwtService } from '@nestjs/jwt';
import { ConfigService } from '@nestjs/config';
import { WsJwtGuard } from '../auth/ws-jwt.guard';

export const STAFF_ROOM = 'staff';

const allowedOrigins = (process.env.ALLOWED_ORIGINS ?? '').split(',').filter(Boolean);

@WebSocketGateway({
    cors: {
        origin: allowedOrigins,
        credentials: true,
    },
})
export class EventsGateway implements OnGatewayConnection, OnGatewayDisconnect {
    @WebSocketServer()
    server: Server;

    private readonly logger = new Logger(EventsGateway.name);

    constructor(
        private readonly jwtService: JwtService,
        private readonly configService: ConfigService,
    ) { }

    // Los clientes con token valido (admin, trabajadores, player) entran a la sala 'staff'.
    // Los datos sensibles (pedidos, nombres) se emiten solo a esa sala, no a los celulares de la carta.
    async handleConnection(client: Socket) {
        this.logger.log(`Client connected: ${client.id}`);
        const raw = client.handshake.auth?.token;
        if (typeof raw !== 'string' || !raw) return;
        try {
            const token = raw.startsWith('Bearer ') ? raw.substring(7) : raw;
            const payload = await this.jwtService.verifyAsync(token, { secret: this.configService.getOrThrow<string>('JWT_SECRET') });
            if (payload?.role === 'OWNER' || payload?.role === 'WORKER') {
                client.data.userId = payload.sub;
                client.join(STAFF_ROOM);
            }
        } catch {
            // token invalido: queda como cliente publico
        }
    }

    // Desconecta todos los sockets de un usuario (por ejemplo, al borrarlo).
    kickUser(userId: string) {
        for (const socket of this.server.sockets.sockets.values()) {
            if (socket.data.userId === userId) socket.disconnect(true);
        }
    }

    handleDisconnect(client: Socket) {
        this.logger.log(`Client disconnected: ${client.id}`);
    }

    // Emit events to all clients
    emitNewRequest(song: any) {
        this.server.to(STAFF_ROOM).emit('new_request', song);
    }

    // Solo el personal: el panel avisa que se quito una cancion que YouTube no deja reproducir. Los clientes no se enteran.
    emitSongRemoved(data: { title: string; tableNumber: number; reason: string }) {
        this.server.to(STAFF_ROOM).emit('song_removed', data);
    }

    emitQueueUpdated() {
        this.server.emit('queue_updated');
    }

    emitPlayNext(nextSong: any) {
        this.server.emit('play_next', nextSong);
    }

    emitPauseSong() {
        this.server.emit('pause_song');
    }

    emitResumeSong() {
        this.server.emit('resume_song');
    }

    // Listen for events from admin
    @SubscribeMessage('skip_song')
    @UseGuards(WsJwtGuard)
    handleSkipSong(client: Socket, data: any) {
        this.server.emit('skip_song', data);
    }

    @SubscribeMessage('pause_song')
    @UseGuards(WsJwtGuard)
    handlePauseSong(client: Socket, data: any) {
        this.server.emit('pause_song', data);
    }

    emitResetTable(tableNumber: number) {
        this.server.emit('reset_table', { tableNumber });
    }

    @SubscribeMessage('playback_progress')
    @UseGuards(WsJwtGuard)
    handlePlaybackProgress(client: Socket, data: any) {
        this.server.to(STAFF_ROOM).emit('playback_progress', data);
    }

    emitTablesUpdate() {
        this.server.emit('tables_updated');
    }

    emitTimerUpdate(enabled: boolean) {
        this.server.emit('timer_updated', { enabled });
    }
}
