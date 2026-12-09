import { Logger, Module } from '@nestjs/common';
import { ConfigModule, ConfigService } from '@nestjs/config';
import { JwtModule } from '@nestjs/jwt';
import { PassportModule } from '@nestjs/passport';
import { AuthService } from './auth.service';
import { AuthController } from './auth.controller';
import { JwtStrategy } from './jwt.strategy';
import { WsJwtGuard } from './ws-jwt.guard';

@Module({
    imports: [
        PassportModule,
        ConfigModule,
        JwtModule.registerAsync({
            imports: [ConfigModule],
            useFactory: (configService: ConfigService) => {
                const secret = configService.getOrThrow<string>('JWT_SECRET');
                if (secret.length < 32 || /change-me/i.test(secret)) {
                    new Logger('Auth').warn('JWT_SECRET es corto o de ejemplo: usa una clave aleatoria de 32+ caracteres (cualquiera que la conozca puede fabricar tokens de dueno).');
                }
                return { secret, signOptions: { expiresIn: '24h' } };
            },
            inject: [ConfigService],
        }),
    ],
    controllers: [AuthController],
    providers: [AuthService, JwtStrategy, WsJwtGuard],
    exports: [AuthService, JwtModule, WsJwtGuard],
})
export class AuthModule { }
