import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module';
import { EventsGateway } from './events.gateway';

// Una sola instancia del gateway para toda la app. Si se declara en varios modulos Nest crea varias y cada
// mensaje del socket (skip_song, playback_progress...) se atiende y se reemite varias veces.
@Module({
    imports: [AuthModule],
    providers: [EventsGateway],
    exports: [EventsGateway],
})
export class GatewayModule { }
