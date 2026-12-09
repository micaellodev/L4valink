import { Controller, Get, Post, Patch, Delete, Body, Param, UseGuards, Request } from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import { TableNumberPipe } from '../common/pipes/table-number.pipe';
import { YouTubeIdPipe } from '../common/pipes/youtube-id.pipe';
import { UserRole } from '@prisma/client';
import { QueueService } from './queue.service';
import { EventsGateway } from '../gateway/events.gateway';
import { JwtAuthGuard } from '../auth/jwt-auth.guard';
import { RolesGuard } from '../common/guards/roles.guard';
import { Roles } from '../common/decorators/roles.decorator';
import { Public } from '../common/decorators/public.decorator';
import { YouTubeService } from '../youtube/youtube.service';
import { RequestSongDto } from './dto/request-song.dto';
import { AddDirectDto } from './dto/add-direct.dto';
import { ReorderQueueDto } from './dto/reorder-queue.dto';
import { JoinTableDto } from './dto/join-table.dto';
import { ToggleSettingDto } from './dto/toggle-setting.dto';

@Controller('queue')
@UseGuards(JwtAuthGuard, RolesGuard)
export class QueueController {
    constructor(
        private queueService: QueueService,
        private eventsGateway: EventsGateway,
        private youtubeService: YouTubeService,
    ) { }

    @Post('request')
    @Public()
    @Throttle({ default: { limit: 20, ttl: 60000 } })
    async requestSong(@Body() body: RequestSongDto) {
        const song = await this.queueService.requestSong(body);
        this.eventsGateway.emitNewRequest(song);
        void this.purgeIfUnplayable(song); // en segundo plano: no hace esperar al cliente
        return song;
    }

    // Revisa al entrar a la cola, no al sonar: una cancion que YouTube no deja reproducir se quita antes de que le toque.
    private async purgeIfUnplayable(song: { id: string; youtubeId: string; title: string; requestedByTable: number }) {
        try {
            if ((await this.youtubeService.checkPlayable(song.youtubeId)) !== 'unavailable') return;
            await this.queueService.deleteSong(song.id);
            this.eventsGateway.emitSongRemoved({ title: song.title, tableNumber: song.requestedByTable, reason: 'YouTube no permite reproducirla' });
        } catch { /* ya borrada o aprobada/reproducida a mano: nada que hacer */ }
    }

    @Post('add')
    @Roles(UserRole.OWNER, UserRole.WORKER)
    async addSongDirectly(@Body() body: AddDirectDto, @Request() req) {
        const song = await this.queueService.addDirect({
            ...body,
            addedBy: req.user.username || 'Admin'
        });
        this.eventsGateway.emitQueueUpdated();
        return song;
    }

    @Patch('approve/:id')
    @Roles(UserRole.OWNER, UserRole.WORKER)
    async approveSong(@Param('id') id: string) {
        const song = await this.queueService.approveSong(id);
        this.eventsGateway.emitQueueUpdated();
        return song;
    }

    @Patch('reject/:id')
    @Roles(UserRole.OWNER, UserRole.WORKER)
    async rejectSong(@Param('id') id: string) {
        const song = await this.queueService.rejectSong(id);
        this.eventsGateway.emitQueueUpdated();
        return song;
    }

    @Delete(':id')
    @Roles(UserRole.OWNER, UserRole.WORKER)
    async deleteSong(@Param('id') id: string) {
        const song = await this.queueService.deleteSong(id);
        this.eventsGateway.emitQueueUpdated();
        return song;
    }

    @Post('playback/pause')
    @Roles(UserRole.OWNER, UserRole.WORKER)
    async pausePlayback() {
        this.eventsGateway.emitPauseSong();
        return { success: true };
    }

    @Post('playback/resume')
    @Roles(UserRole.OWNER, UserRole.WORKER)
    async resumePlayback() {
        this.eventsGateway.emitResumeSong();
        return { success: true };
    }

    @Post('table/:id/reset')
    @Roles(UserRole.OWNER, UserRole.WORKER)
    async resetTable(@Param('id', TableNumberPipe) tableNumber: number, @Request() req) {
        return this.queueService.resetTable(tableNumber, req.user.username);
    }

    @Get('stats')
    @Public()
    async getStats() {
        return this.queueService.getStats();
    }

    @Get('stats/tables')
    @Roles(UserRole.OWNER, UserRole.WORKER)
    async getTableLogs() {
        return this.queueService.getTableLogs();
    }

    @Get()
    @Public()
    async getQueue() {
        return this.queueService.getQueue();
    }

    @Get('recover')
    @Public()
    async recover() {
        return this.queueService.recover();
    }

    @Post('play/:id')
    @Roles(UserRole.OWNER, UserRole.WORKER)
    async playSong(@Param('id') id: string) {
        const song = await this.queueService.playSong(id);
        this.eventsGateway.emitQueueUpdated();
        return song;
    }

    @Post('next')
    @Roles(UserRole.OWNER, UserRole.WORKER)
    async completeSong(@Body() body: { currentId: string }) {
        const result = await this.queueService.completeSong(body.currentId);
        this.eventsGateway.emitPlayNext(result.nextSong);
        this.eventsGateway.emitQueueUpdated();
        return result;
    }

    @Patch('reorder')
    @Roles(UserRole.OWNER, UserRole.WORKER)
    async reorderQueue(@Body() body: ReorderQueueDto) {
        const result = await this.queueService.reorderQueue(body.items);
        this.eventsGateway.emitQueueUpdated();
        return result;
    }

    @Post('table/join')
    @Public()
    @Throttle({ default: { limit: 20, ttl: 60000 } })
    async joinTable(@Body() body: JoinTableDto) {
        return this.queueService.joinTable(body.tableNumber, body.userName);
    }

    @Get('table/:id/session')
    @Public()
    async getTableSession(@Param('id', TableNumberPipe) tableNumber: number) {
        const session = await this.queueService.getTableSession(tableNumber);
        return session || { userName: null };
    }

    @Get('tables')
    @Roles(UserRole.OWNER, UserRole.WORKER)
    async getTables() {
        return this.queueService.getActiveTables();
    }

    @Get('timer')
    @Public()
    async getTimerEnabled() {
        return { enabled: await this.queueService.getTimerEnabled() };
    }

    @Post('timer')
    @Roles(UserRole.OWNER, UserRole.WORKER)
    async setTimerEnabled(@Body() body: ToggleSettingDto) {
        const enabled = await this.queueService.setTimerEnabled(body.enabled);
        this.eventsGateway.emitTimerUpdate(enabled);
        return { enabled };
    }

    @Get('autoplay')
    @Public()
    async getAutoplayEnabled() {
        return { enabled: await this.queueService.getAutoplayEnabled() };
    }

    @Post('autoplay')
    @Roles(UserRole.OWNER, UserRole.WORKER)
    async setAutoplayEnabled(@Body() body: ToggleSettingDto) {
        const enabled = await this.queueService.setAutoplayEnabled(body.enabled);
        this.eventsGateway.emitQueueUpdated();
        return { enabled };
    }

    // Solo personal (lo usa el player): recorre nodos externos y puede tardar; publico seria una puerta para saturar el servidor.
    @Get('autoplay-next/:id')
    @Roles(UserRole.OWNER, UserRole.WORKER)
    async getAutoplayNext(@Param('id', YouTubeIdPipe) id: string) {
        return this.youtubeService.getAutoplayNext(id);
    }

    @Post('autoplay-add')
    @Roles(UserRole.OWNER, UserRole.WORKER)
    async addAutoplaySong(@Body() body: AddDirectDto) {
        const song = await this.queueService.addDirect({
            ...body,
            addedBy: 'Autoplay'
        });
        this.eventsGateway.emitQueueUpdated();
        return song;
    }
}
