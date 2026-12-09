import { Controller, Get, Post, Query, UseGuards, Request } from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import { YouTubeService } from './youtube.service';
import { OptionalJwtAuthGuard } from '../auth/optional-jwt-auth.guard';
import { Public } from '../common/decorators/public.decorator';
import { Roles } from '../common/decorators/roles.decorator';
import { YouTubeIdPipe } from '../common/pipes/youtube-id.pipe';
import { UserRole } from '@prisma/client';

@Controller('youtube')
export class YouTubeController {
    constructor(private youtubeService: YouTubeService) { }

    // Publico (los clientes buscan su cancion), con limite propio: cada busqueda puede llamar a servicios externos.
    @Get('search')
    @Public()
    @Throttle({ default: { limit: 60, ttl: 60000 } })
    @UseGuards(OptionalJwtAuthGuard)
    async search(@Query('q') query: unknown, @Request() req) {
        const user = req.user;
        const isUnrestricted = user && (user.role === 'WORKER' || user.role === 'OWNER');
        // ?q=a&q=b llega como arreglo: solo se acepta un texto, de largo razonable.
        const text = typeof query === 'string' ? query.trim().slice(0, 100) : '';
        return this.youtubeService.search(text, isUnrestricted);
    }

    // Solo personal: consulta hasta ~20 nodos externos por llamada.
    @Get('verify')
    @Roles(UserRole.OWNER, UserRole.WORKER)
    async verify(@Query('id', YouTubeIdPipe) videoId: string) {
        return this.youtubeService.verifyVideo(videoId);
    }

    @Post('refresh-nodes')
    @Roles(UserRole.OWNER, UserRole.WORKER)
    async refreshNodes() {
        return this.youtubeService.refreshNodesFromPublicLists();
    }
}
