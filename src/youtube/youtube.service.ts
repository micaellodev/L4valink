import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import YouTube from 'youtube-sr';

// Los nodos salen de paginas externas: solo https hacia hosts publicos (nada de IPs ni redes privadas) y con tope.
const MAX_NODES = 20;
function isPublicHttpsUrl(raw: string): boolean {
    try {
        const u = new URL(raw);
        const h = u.hostname;
        if (u.protocol !== 'https:' || !h.includes('.') || h === 'localhost' || h.endsWith('.local') || h.endsWith('.internal')) return false;
        return !/^[\d.]+$/.test(h) && !h.includes(':');
    } catch {
        return false;
    }
}

const KARAOKE_WORDS = ['karaoke', 'instrumental', 'pista', 'letra', 'lyrics', 'off vocal', 'backing track'];
const isKaraokeTitle = (title?: string) => {
    const t = (title ?? '').toLowerCase();
    return KARAOKE_WORDS.some((w) => t.includes(w));
};

interface InvidiousVideo {
    type: string;
    videoId: string;
    title: string;
    author: string;
    lengthSeconds: number;
    videoThumbnails?: { url: string }[];
}

interface InvidiousRelatedVideo {
    videoId: string;
    title: string;
    author: string;
    lengthSeconds: number;
    videoThumbnails?: { url: string }[];
}

interface NodeHealth {
    url: string;
    latency: number;
    healthy: boolean;
}

@Injectable()
export class YouTubeService {
    private readonly logger = new Logger(YouTubeService.name);
    private INVIDIOUS_NODES: string[];
    private PIPED_NODES: string[];
    private readonly YOUTUBE_API_KEY: string | undefined;
    private readonly CACHE_TTL_MS = 5 * 60 * 1000;
    private readonly MAX_CACHE_ENTRIES = 500;
    private readonly SEARCH_VARIANTS = ['karaoke', 'instrumental', 'lyrics', 'pista', 'off vocal'];

    private searchCache = new Map<string, { results: any[]; timestamp: number }>();
    private healthyInvidiousNodes: NodeHealth[] = [];
    private healthyPipedNodes: NodeHealth[] = [];
    private lastHealthCheck = 0;
    private healthCheckPromise: Promise<void> | null = null;

    constructor(private configService: ConfigService) {
        const defaultInvidious = [
            'https://inv.zoomerville.com',
            'https://inv.nadeko.net',
            'https://invidious.nerdvpn.de',
            'https://invidious.f5.si',
            'https://yt.chocolatemoo53.com',
            'https://invidious.tiekoetter.com',
        ];
        const defaultPiped = [
            'https://pipedapi.kavin.rocks',
            'https://pipedapi.adminforge.de',
            'https://api.piped.yt',
            'https://pipedapi.leptons.xyz',
            'https://pipedapi.nosebs.ru',
            'https://pipedapi-libre.kavin.rocks',
            'https://piped-api.privacy.com.de',
            'https://pipedapi.drgns.space',
            'https://pipedapi.owo.si',
            'https://pipedapi.ducks.party',
            'https://piped-api.codespace.cz',
            'https://pipedapi.reallyaweso.me',
            'https://api.piped.private.coffee',
            'https://pipedapi.darkness.services',
            'https://pipedapi.orangenet.cc',
        ];

        this.INVIDIOUS_NODES = this.parseNodeList(
            this.configService.get<string>('INVIDIOUS_NODES'),
            defaultInvidious
        );
        this.PIPED_NODES = this.parseNodeList(
            this.configService.get<string>('PIPED_NODES'),
            defaultPiped
        );
        this.YOUTUBE_API_KEY = this.configService.get<string>('YOUTUBE_API_KEY')?.trim();
        if (this.YOUTUBE_API_KEY) {
            this.logger.log('[YouTube Data API v3] API key configurada, disponible como fallback.');
        }
    }

    private parseNodeList(value: string | undefined, fallback: string[]): string[] {
        if (!value || !value.trim()) return fallback;
        return value
            .split(',')
            .map((n) => n.trim())
            .filter((n) => n.startsWith('http'));
    }

    async onModuleInit() {
        // Precalentamos los nodos en background sin bloquear el arranque
        this.checkNodes().catch(() => {});
    }

    /**
     * Health check realista: no solo verifica que responda, sino que pueda buscar videos.
     * Ordena los nodos por latencia y refresca cada vez que todos los nodos fallan.
     */
    private async checkNodes(): Promise<void> {
        if (this.healthCheckPromise) return this.healthCheckPromise;

        this.healthCheckPromise = (async () => {
            const now = Date.now();
            this.logger.log('[HealthCheck] Verificando nodos de rescate con búsqueda real...');

            const checkInvidiousNode = async (url: string): Promise<NodeHealth> => {
                const start = Date.now();
                try {
                    const res = await fetch(`${url}/api/v1/search?q=rick+astley+never&limit=1`, {
                        signal: AbortSignal.timeout(10000),
                    });
                    if (!res.ok) return { url, latency: Infinity, healthy: false };
                    const data = await res.json();
                    const hasResults = Array.isArray(data) && data.length > 0 && data[0].videoId;
                    return { url, latency: Date.now() - start, healthy: hasResults };
                } catch {
                    return { url, latency: Infinity, healthy: false };
                }
            };

            const checkPipedNode = async (url: string): Promise<NodeHealth> => {
                const start = Date.now();
                try {
                    const res = await fetch(`${url}/search?q=rick+astley+never&filter=videos&limit=1`, {
                        signal: AbortSignal.timeout(10000),
                    });
                    if (!res.ok) return { url, latency: Infinity, healthy: false };
                    const data = await res.json();
                    const hasResults = Array.isArray(data?.items) && data.items.length > 0;
                    return { url, latency: Date.now() - start, healthy: hasResults };
                } catch {
                    return { url, latency: Infinity, healthy: false };
                }
            };

            const [invidious, piped] = await Promise.all([
                Promise.all(this.INVIDIOUS_NODES.map((n) => checkInvidiousNode(n))),
                Promise.all(this.PIPED_NODES.map((n) => checkPipedNode(n))),
            ]);

            this.healthyInvidiousNodes = invidious
                .filter((n) => n.healthy)
                .sort((a, b) => a.latency - b.latency);
            this.healthyPipedNodes = piped
                .filter((n) => n.healthy)
                .sort((a, b) => a.latency - b.latency);

            this.lastHealthCheck = now;
            this.logger.log(
                `[HealthCheck] Invidious: ${this.healthyInvidiousNodes.length}/${this.INVIDIOUS_NODES.length} vivos. Piped: ${this.healthyPipedNodes.length}/${this.PIPED_NODES.length} vivos.`
            );
        })();

        try {
            await this.healthCheckPromise;
        } finally {
            this.healthCheckPromise = null;
        }
    }

    /**
     * Refresca la lista de nodos desde las listas oficiales públicas.
     * Devuelve las nuevas listas configuradas.
     */
    async refreshNodesFromPublicLists(): Promise<{ invidious: string[]; piped: string[] }> {
        this.logger.log('[RefreshNodes] Consultando listas oficiales...');

        const newInvidious: string[] = [];
        const newPiped: string[] = [];

        try {
            const invRes = await fetch('https://api.invidious.io/', { signal: AbortSignal.timeout(10000) });
            if (invRes.ok) {
                const html = await invRes.text();
                const matches = html.matchAll(/href="(https?:\/\/[^"]+)"/g);
                for (const match of matches) {
                    const url = match[1].replace(/\/$/, '');
                    if (isPublicHttpsUrl(url) && !url.includes('onion') && !url.includes('i2p') && !url.includes('ygg')) {
                        if (!newInvidious.includes(url) && newInvidious.length < MAX_NODES) newInvidious.push(url);
                    }
                }
            }
        } catch (e) {
            this.logger.warn('[RefreshNodes] No se pudo obtener lista Invidious:', e.message);
        }

        try {
            const pipedRes = await fetch(
                'https://raw.githubusercontent.com/TeamPiped/documentation/main/content/docs/public-instances/index.md',
                { signal: AbortSignal.timeout(10000) }
            );
            if (pipedRes.ok) {
                const text = await pipedRes.text();
                const matches = text.matchAll(/\|\s*([^|]+)\s*\|\s*(https:\/\/[^\s|]+)\s*\|/g);
                for (const match of matches) {
                    const url = match[2].replace(/\/$/, '');
                    if (isPublicHttpsUrl(url) && (url.startsWith('https://pipedapi') || url.startsWith('https://api.piped'))) {
                        if (!newPiped.includes(url) && newPiped.length < MAX_NODES) newPiped.push(url);
                    }
                }
            }
        } catch (e) {
            this.logger.warn('[RefreshNodes] No se pudo obtener lista Piped:', e.message);
        }

        // Si encontramos nodos nuevos, los reemplazamos; si no, conservamos los actuales
        if (newInvidious.length > 0) {
            this.INVIDIOUS_NODES = newInvidious;
        }
        if (newPiped.length > 0) {
            this.PIPED_NODES = newPiped;
        }

        // Revalidamos salud inmediatamente
        await this.checkNodes();

        return {
            invidious: this.INVIDIOUS_NODES,
            piped: this.PIPED_NODES,
        };
    }

    private async getInvidiousNodes(): Promise<string[]> {
        if (this.healthyInvidiousNodes.length > 0 && Date.now() - this.lastHealthCheck < 60000) {
            return this.healthyInvidiousNodes.map((n) => n.url);
        }
        // Si no hay nodos saludables o expiró, intentamos refrescar en background
        // pero no bloqueamos: devolvemos todos los nodos para que verify intente directamente.
        this.checkNodesWithTimeout(15000).catch(() => {});
        return this.healthyInvidiousNodes.length > 0
            ? this.healthyInvidiousNodes.map((n) => n.url)
            : this.INVIDIOUS_NODES;
    }

    private async getPipedNodes(): Promise<string[]> {
        if (this.healthyPipedNodes.length > 0 && Date.now() - this.lastHealthCheck < 60000) {
            return this.healthyPipedNodes.map((n) => n.url);
        }
        this.checkNodesWithTimeout(15000).catch(() => {});
        return this.healthyPipedNodes.length > 0
            ? this.healthyPipedNodes.map((n) => n.url)
            : this.PIPED_NODES;
    }

    private async checkNodesWithTimeout(ms: number): Promise<void> {
        return new Promise((resolve, reject) => {
            const timer = setTimeout(() => reject(new Error('Health check timeout')), ms);
            this.checkNodes()
                .then(() => {
                    clearTimeout(timer);
                    resolve();
                })
                .catch((err) => {
                    clearTimeout(timer);
                    reject(err);
                });
        });
    }

    private getCacheKey(query: string, isUnrestricted: boolean): string {
        return `${query}:${isUnrestricted ? '1' : '0'}`;
    }

    private getCached(query: string, isUnrestricted: boolean): any[] | null {
        const key = this.getCacheKey(query, isUnrestricted);
        const cached = this.searchCache.get(key);
        if (cached && Date.now() - cached.timestamp < this.CACHE_TTL_MS) {
            this.logger.log(`[Cache] Hit para: ${query}`);
            return cached.results;
        }
        return null;
    }

    private setCache(query: string, isUnrestricted: boolean, results: any[]): void {
        const key = this.getCacheKey(query, isUnrestricted);
        // Tope de memoria: /youtube/search es publico y cada texto distinto agregaria una entrada para siempre.
        if (this.searchCache.size >= this.MAX_CACHE_ENTRIES) {
            const now = Date.now();
            for (const [k, v] of this.searchCache) {
                if (now - v.timestamp >= this.CACHE_TTL_MS) this.searchCache.delete(k);
            }
            if (this.searchCache.size >= this.MAX_CACHE_ENTRIES) {
                this.searchCache.delete(this.searchCache.keys().next().value as string);
            }
        }
        this.searchCache.set(key, { results, timestamp: Date.now() });
    }

    async search(query: string, isUnrestricted: boolean = false) {
        if (!query?.trim()) return [];

        const cached = this.getCached(query, isUnrestricted);
        if (cached) return cached;

        const results = await this.doSearch(query, isUnrestricted);
        if (results.length > 0) {
            this.setCache(query, isUnrestricted, results);
        }
        return results;
    }

    private async doSearch(query: string, isUnrestricted: boolean): Promise<any[]> {
        const normalizedQuery = query.trim();
        let results = await this.searchWithPrimary(normalizedQuery, isUnrestricted);

        // null = fallaron youtube-sr y todos los nodos: unico caso en que se gasta la API oficial (100 unidades por busqueda, ~100/dia).
        if (results === null) return this.searchWithYouTubeDataApi(normalizedQuery, isUnrestricted);
        if (results.length > 0) return results;

        // Si no hay resultados, probamos variantes de búsqueda
        if (!isUnrestricted) {
            for (const variant of this.SEARCH_VARIANTS) {
                const variantQuery = `${normalizedQuery} ${variant}`;
                this.logger.log(`[Search] Intentando variante: ${variantQuery}`);
                results = await this.searchWithPrimary(variantQuery, true);
                if (results === null) return this.searchWithYouTubeDataApi(variantQuery, true);
                if (results.length > 0) return results;
            }
        }

        return [];
    }

    // Devuelve null si ningun metodo gratuito pudo buscar (distinto de [] = busqueda valida sin resultados).
    private async searchWithPrimary(query: string, isUnrestricted: boolean): Promise<any[] | null> {
        try {
            const searchQuery = isUnrestricted ? query : (query.toLowerCase().includes('karaoke') ? query : `${query} karaoke`);

            const videos = await YouTube.search(searchQuery, {
                limit: 20,
                type: 'video',
                safeSearch: !isUnrestricted
            });

            const filteredVideos = isUnrestricted ? videos : videos.filter(video => isKaraokeTitle(video.title));

            return filteredVideos.slice(0, 10).map(video => ({
                id: video.id,
                title: video.title,
                channelTitle: video.channel ? video.channel.name : '',
                duration: video.durationFormatted,
                thumbnail: video.thumbnail ? video.thumbnail.url : '',
            }));

        } catch (error) {
            // --- PLAN B: Si youtube-sr falla por el CAPTCHA, usamos Invidious ---
            this.logger.warn('youtube-sr fue bloqueado. Activando nodos de rescate (Invidious)...');

            return this.searchWithInvidious(query, isUnrestricted);
        }
    }

    private async searchWithInvidious(query: string, isUnrestricted: boolean): Promise<any[] | null> {
        const fallbackQuery = encodeURIComponent(query);
        const nodes = await this.getInvidiousNodes();

        for (const node of nodes) {
            try {
                const response = await this.fetchWithRetry(`${node}/api/v1/search?q=${fallbackQuery}`, 2);
                if (!response.ok) continue;

                const data = await response.json() as InvidiousVideo[];
                const fallbackVideos = data
                    .filter((item) => item.type === 'video' && (isUnrestricted || isKaraokeTitle(item.title)))
                    .slice(0, 10);

                if (fallbackVideos.length > 0) {
                    this.logger.log(`¡Rescate exitoso usando ${node}!`);
                    return fallbackVideos.map((video) => {
                        const mins = Math.floor(video.lengthSeconds / 60);
                        const secs = (video.lengthSeconds % 60).toString().padStart(2, '0');

                        return {
                            id: video.videoId,
                            title: video.title,
                            channelTitle: video.author,
                            duration: `${mins}:${secs}`,
                            thumbnail: `https://i.ytimg.com/vi/${video.videoId}/mqdefault.jpg`,
                        };
                    });
                }
            } catch (fallbackError) {
                continue;
            }
        }

        this.logger.error('youtube-sr y todos los nodos fallaron.');
        return null;
    }

    private async searchWithYouTubeDataApi(query: string, isUnrestricted: boolean): Promise<any[]> {
        if (!this.YOUTUBE_API_KEY) return [];

        try {
            const searchQuery = encodeURIComponent(query);
            const url = `https://www.googleapis.com/youtube/v3/search?part=snippet&type=video&maxResults=20&q=${searchQuery}${isUnrestricted ? '' : '&safeSearch=strict'}&key=${this.YOUTUBE_API_KEY}`;
            const res = await fetch(url, { signal: AbortSignal.timeout(10000) });
            if (!res.ok) {
                this.logger.warn(`[YouTube Data API] Error ${res.status}: ${await res.text()}`);
                return [];
            }

            const data = await res.json() as {
                items?: { id: { videoId: string }; snippet: { title: string; channelTitle: string; thumbnails: { medium?: { url: string }; default?: { url: string } } } }[];
            };

            if (!data.items || data.items.length === 0) return [];

            let filtered = data.items;
            if (!isUnrestricted) {
                filtered = data.items.filter((item) => isKaraokeTitle(item.snippet.title));
            }

            // Obtenemos duraciones con otra llamada
            const ids = filtered.map((item) => item.id.videoId).join(',');
            const detailsRes = await fetch(
                `https://www.googleapis.com/youtube/v3/videos?part=contentDetails&id=${ids}&key=${this.YOUTUBE_API_KEY}`,
                { signal: AbortSignal.timeout(10000) }
            );
            const detailsData = await detailsRes.json() as {
                items?: { id: string; contentDetails: { duration: string } }[];
            };
            const durationMap = new Map(detailsData.items?.map((d) => [d.id, d.contentDetails.duration]) ?? []);

            return filtered.slice(0, 10).map((item) => {
                const isoDuration = durationMap.get(item.id.videoId) || 'PT0S';
                const seconds = this.parseIsoDuration(isoDuration);
                const mins = Math.floor(seconds / 60);
                const secs = (seconds % 60).toString().padStart(2, '0');

                return {
                    id: item.id.videoId,
                    title: item.snippet.title,
                    channelTitle: item.snippet.channelTitle,
                    duration: `${mins}:${secs}`,
                    thumbnail: item.snippet.thumbnails.medium?.url || item.snippet.thumbnails.default?.url || `https://i.ytimg.com/vi/${item.id.videoId}/mqdefault.jpg`,
                };
            });
        } catch (error) {
            this.logger.error('[YouTube Data API] Error:', error.message);
            return [];
        }
    }

    private parseIsoDuration(duration: string): number {
        const match = duration.match(/PT(?:(\d+)H)?(?:(\d+)M)?(?:(\d+)S)?/);
        if (!match) return 0;
        const h = parseInt(match[1] || '0', 10);
        const m = parseInt(match[2] || '0', 10);
        const s = parseInt(match[3] || '0', 10);
        return h * 3600 + m * 60 + s;
    }

    private async fetchWithRetry(url: string, retries: number): Promise<Response> {
        let lastError: Error | null = null;
        for (let i = 0; i < retries; i++) {
            try {
                return await fetch(url, { signal: AbortSignal.timeout(5000) });
            } catch (err) {
                lastError = err as Error;
                await this.delay(500 * (i + 1));
            }
        }
        throw lastError || new Error(`Fetch failed: ${url}`);
    }

    private delay(ms: number): Promise<void> {
        return new Promise((resolve) => setTimeout(resolve, ms));
    }

    /**
     * Verifica si un video está disponible para reproducir antes de agregarlo a la cola.
     * Devuelve { available: true, title, duration } o { available: false, reason }.
     *
     * Estrategia:
     * 1. YouTube Data API v3 (si hay API key) — es el método más estable.
     * 2. Nodos Invidious marcados como saludables.
     * 3. Nodos Piped marcados como saludables.
     * 4. Todos los nodos Invidious configurados (intento desesperado).
     * 5. Todos los nodos Piped configurados (intento desesperado).
     * 6. Si YOUTUBE_VERIFY_STRICT=false o no hay API key, se permite dejar pasar el video.
     */
    // 'unavailable' solo si YouTube lo dice de forma definitiva: 404 = no existe o es privado, 401 = el dueno bloqueo reproducirlo fuera de YouTube.
    // 'unknown' (YouTube no respondio y la API/los nodos tampoco confirman) NO es motivo para borrar: el reproductor salta los que fallen.
    async checkPlayable(videoId: string): Promise<'ok' | 'unavailable' | 'unknown'> {
        let status: number | string = 'sin respuesta';
        try {
            const res = await fetch(
                `https://www.youtube.com/oembed?url=${encodeURIComponent(`https://www.youtube.com/watch?v=${videoId}`)}&format=json`,
                { signal: AbortSignal.timeout(5000) }
            );
            status = res.status;
            if (res.ok) return this.playableResult(videoId, status, 'ok');
            if (res.status === 401 || res.status === 404) return this.playableResult(videoId, status, 'unavailable');
        } catch (err) {
            status = `error: ${err.message}`;
        }
        // oEmbed no dio respuesta clara: API oficial (si hay clave) y nodos confirman que existe.
        const verify = await this.verifyVideo(videoId).catch(() => null);
        return this.playableResult(videoId, status, verify?.available ? 'ok' : 'unknown', verify?.method);
    }

    private playableResult<T extends 'ok' | 'unavailable' | 'unknown'>(videoId: string, oembed: number | string, result: T, via?: string): T {
        this.logger.log(`[Playable] ${videoId}: oEmbed=${oembed}${via ? `, via=${via}` : ''} -> ${result}`);
        return result;
    }

    async verifyVideo(videoId: string): Promise<{ available: boolean; title?: string; duration?: string; reason?: string; method?: string }> {
        this.logger.log(`[Verify] Verificando video ${videoId}...`);
        const strict = this.configService.get<string>('YOUTUBE_VERIFY_STRICT') !== 'false';

        // 1. YouTube Data API v3 (más estable)
        const apiResult = await this.verifyWithYouTubeApi(videoId);
        if (apiResult) return { ...apiResult, method: 'youtube-data-api' };

        // 2. Nodos Invidious saludables
        const healthyInvidious = await this.getInvidiousNodes();
        const invidiousResult = await this.verifyWithInvidiousNodes(videoId, healthyInvidious);
        if (invidiousResult) return { ...invidiousResult, method: 'invidious-healthy' };

        // 3. Nodos Piped saludables
        const healthyPiped = await this.getPipedNodes();
        const pipedResult = await this.verifyWithPipedNodes(videoId, healthyPiped);
        if (pipedResult) return { ...pipedResult, method: 'piped-healthy' };

        // 4. Todos los nodos Invidious (fallback total)
        this.logger.warn(`[Verify] No hay nodos saludables. Intentando todos los nodos Invidious...`);
        const allInvidiousResult = await this.verifyWithInvidiousNodes(videoId, this.INVIDIOUS_NODES);
        if (allInvidiousResult) return { ...allInvidiousResult, method: 'invidious-all' };

        // 5. Todos los nodos Piped (fallback total)
        this.logger.warn(`[Verify] Intentando todos los nodos Piped...`);
        const allPipedResult = await this.verifyWithPipedNodes(videoId, this.PIPED_NODES);
        if (allPipedResult) return { ...allPipedResult, method: 'piped-all' };

        // 6. Modo permisivo (por defecto si no hay API key)
        if (!strict) {
            this.logger.warn(`[Verify] Modo no estricto: permitiendo video ${videoId} sin verificación.`);
            return { available: true, method: 'permissive', reason: 'Verificación no estricta' };
        }

        return { available: false, reason: 'No se pudo verificar disponibilidad del video. Configura YOUTUBE_API_KEY o desactiva YOUTUBE_VERIFY_STRICT.' };
    }

    private async verifyWithInvidiousNodes(
        videoId: string,
        nodes: string[]
    ): Promise<{ available: boolean; title: string; duration: string } | null> {
        if (nodes.length === 0) return null;

        const results = await Promise.allSettled(
            nodes.map(async (node) => {
                try {
                    const res = await fetch(`${node}/api/v1/videos/${videoId}`, {
                        signal: AbortSignal.timeout(3000),
                    });
                    if (!res.ok) throw new Error(`HTTP ${res.status}`);

                    const data = await res.json() as InvidiousVideo;
                    if (!data.videoId) throw new Error('No videoId');

                    const mins = Math.floor(data.lengthSeconds / 60);
                    const secs = (data.lengthSeconds % 60).toString().padStart(2, '0');
                    this.logger.log(`[Verify] Invidious OK: ${node}`);
                    return {
                        available: true,
                        title: data.title,
                        duration: `${mins}:${secs}`,
                    };
                } catch (err) {
                    this.logger.debug(`[Verify] Invidious falló ${node}: ${err.message}`);
                    throw err;
                }
            })
        );

        for (const result of results) {
            if (result.status === 'fulfilled') return result.value;
        }
        return null;
    }

    private async verifyWithPipedNodes(
        videoId: string,
        nodes: string[]
    ): Promise<{ available: boolean; title: string; duration: string } | null> {
        if (nodes.length === 0) return null;

        const results = await Promise.allSettled(
            nodes.map(async (node) => {
                try {
                    const res = await fetch(`${node}/streams/${videoId}`, {
                        signal: AbortSignal.timeout(3000),
                    });
                    if (!res.ok) throw new Error(`HTTP ${res.status}`);

                    const data = await res.json() as { title?: string; duration?: number; videoId?: string };
                    if (!data.title) throw new Error('No title');

                    const duration = data.duration ?? 0;
                    const mins = Math.floor(duration / 60);
                    const secs = (duration % 60).toString().padStart(2, '0');
                    this.logger.log(`[Verify] Piped OK: ${node}`);
                    return {
                        available: true,
                        title: data.title,
                        duration: `${mins}:${secs}`,
                    };
                } catch (err) {
                    this.logger.debug(`[Verify] Piped falló ${node}: ${err.message}`);
                    throw err;
                }
            })
        );

        for (const result of results) {
            if (result.status === 'fulfilled') return result.value;
        }
        return null;
    }

    private async verifyWithYouTubeApi(videoId: string): Promise<{ available: boolean; title: string; duration: string } | null> {
        if (!this.YOUTUBE_API_KEY) return null;

        try {
            const res = await fetch(
                `https://www.googleapis.com/youtube/v3/videos?part=snippet,contentDetails&id=${videoId}&key=${this.YOUTUBE_API_KEY}`,
                { signal: AbortSignal.timeout(10000) }
            );
            if (!res.ok) return null;

            const data = await res.json() as {
                items?: { id: string; snippet: { title: string }; contentDetails: { duration: string } }[];
            };
            if (!data.items || data.items.length === 0) return null;

            const item = data.items[0];
            const seconds = this.parseIsoDuration(item.contentDetails.duration);
            const mins = Math.floor(seconds / 60);
            const secs = (seconds % 60).toString().padStart(2, '0');

            this.logger.log(`[Verify] YouTube Data API OK: ${videoId}`);
            return {
                available: true,
                title: item.snippet.title,
                duration: `${mins}:${secs}`,
            };
        } catch (err) {
            this.logger.debug(`[Verify] YouTube Data API falló: ${err.message}`);
            return null;
        }
    }

    async getAutoplayNext(videoId: string) {
        // Step 1: Try Invidious nodes for related videos (sorted by health/latency)
        const invidiousNodes = await this.getInvidiousNodes();
        for (const node of invidiousNodes) {
            try {
                const res = await this.fetchWithRetry(`${node}/api/v1/videos/${videoId}`, 2);
                if (!res.ok) continue;

                const data = await res.json() as { relatedVideos?: InvidiousRelatedVideo[]; title?: string };
                if (data.relatedVideos && data.relatedVideos.length > 0) {
                    const filtered = data.relatedVideos.filter((v) =>
                        v.title.toLowerCase().includes('karaoke') ||
                        v.title.toLowerCase().includes('instrumental')
                    );
                    const list = filtered.length > 0 ? filtered : data.relatedVideos;
                    const next = list[0];

                    const mins = Math.floor(next.lengthSeconds / 60);
                    const secs = (next.lengthSeconds % 60).toString().padStart(2, '0');

                    this.logger.log(`[Autoplay] Found related via Invidious (${node}): ${next.title}`);
                    return {
                        id: next.videoId,
                        title: next.title,
                        channelTitle: next.author || 'YouTube',
                        duration: `${mins}:${secs}`,
                        thumbnail: `https://i.ytimg.com/vi/${next.videoId}/mqdefault.jpg`,
                    };
                }

                if (data.title) {
                    return this.autoplaySearchFallback(data.title);
                }
            } catch {
                continue;
            }
        }

        // Step 2: Try Piped nodes for related videos
        const pipedNodes = await this.getPipedNodes();
        for (const node of pipedNodes) {
            try {
                const res = await this.fetchWithRetry(`${node}/streams/${videoId}`, 2);
                if (!res.ok) continue;

                const data = await res.json() as { relatedStreams?: { url: string; title: string; uploaderName: string; duration: number }[]; title?: string };
                if (data.relatedStreams && data.relatedStreams.length > 0) {
                    const filtered = data.relatedStreams.filter((v) =>
                        v.title.toLowerCase().includes('karaoke') ||
                        v.title.toLowerCase().includes('instrumental')
                    );
                    const list = filtered.length > 0 ? filtered : data.relatedStreams;
                    const next = list[0];

                    const match = next.url.match(/watch\?v=([^&]+)/);
                    const nextVideoId = match ? match[1] : null;
                    if (!nextVideoId) continue;

                    const mins = Math.floor(next.duration / 60);
                    const secs = (next.duration % 60).toString().padStart(2, '0');

                    this.logger.log(`[Autoplay] Found related via Piped (${node}): ${next.title}`);
                    return {
                        id: nextVideoId,
                        title: next.title,
                        channelTitle: next.uploaderName || 'YouTube',
                        duration: `${mins}:${secs}`,
                        thumbnail: `https://i.ytimg.com/vi/${nextVideoId}/mqdefault.jpg`,
                    };
                }

                if (data.title) {
                    return this.autoplaySearchFallback(data.title);
                }
            } catch {
                continue;
            }
        }

        // Step 3: Fallback - get video title and search karaoke
        this.logger.warn(`[Autoplay] All API nodes failed for ${videoId}, trying search fallback...`);
        return this.autoplaySearchFallbackById(videoId);
    }

    private async autoplaySearchFallback(videoTitle: string) {
        try {
            const cleanTitle = videoTitle
                .replace(/\(.*?karaoke.*?\)/gi, '')
                .replace(/\[.*?karaoke.*?\]/gi, '')
                .replace(/karaoke/gi, '')
                .replace(/instrumental/gi, '')
                .replace(/pista/gi, '')
                .replace(/letra/gi, '')
                .trim();

            if (!cleanTitle) return null;

            const searchQuery = `${cleanTitle} karaoke`;
            this.logger.log(`[Autoplay] Searching fallback: "${searchQuery}"`);

            const results = await YouTube.search(searchQuery, {
                limit: 10,
                type: 'video',
                safeSearch: false,
            });

            if (results.length === 0) return null;

            const pick = results[Math.floor(Math.random() * Math.min(5, results.length))];

            this.logger.log(`[Autoplay] Found via search fallback: ${pick.title}`);
            return {
                id: pick.id,
                title: pick.title,
                channelTitle: pick.channel ? pick.channel.name : 'YouTube',
                duration: pick.durationFormatted,
                thumbnail: pick.thumbnail ? pick.thumbnail.url : `https://i.ytimg.com/vi/${pick.id}/mqdefault.jpg`,
            };
        } catch (error) {
            this.logger.error(`[Autoplay] Search fallback failed: ${error.message}`);
            return null;
        }
    }

    private async autoplaySearchFallbackById(videoId: string) {
        const invidiousNodes = await this.getInvidiousNodes();
        for (const node of invidiousNodes) {
            try {
                const res = await this.fetchWithRetry(`${node}/api/v1/videos/${videoId}?fields=title`, 2);
                if (!res.ok) continue;

                const data = await res.json() as { title?: string };
                if (data.title) {
                    return this.autoplaySearchFallback(data.title);
                }
            } catch {
                continue;
            }
        }

        const pipedNodes = await this.getPipedNodes();
        for (const node of pipedNodes) {
            try {
                const res = await this.fetchWithRetry(`${node}/streams/${videoId}`, 2);
                if (!res.ok) continue;

                const data = await res.json() as { title?: string };
                if (data.title) {
                    return this.autoplaySearchFallback(data.title);
                }
            } catch {
                continue;
            }
        }

        try {
            const video = await YouTube.getVideo(videoId);
            if (video && video.title) {
                return this.autoplaySearchFallback(video.title);
            }
        } catch {
            // youtube-sr might be blocked
        }

        this.logger.warn(`[Autoplay] All fallbacks failed for ${videoId}.`);
        return null;
    }
}
