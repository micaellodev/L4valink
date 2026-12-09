import { Controller, Get, NotFoundException, Param, ParseIntPipe, Redirect, ServiceUnavailableException } from '@nestjs/common';
import { Public } from '../common/decorators/public.decorator';
import { MAX_TABLES } from '../common/constants';

// Los QR impresos apuntan a ESTA ruta (la URL del backend). A donde llevan lo decide PUBLIC_MENU_URL:
// si la carta cambia de direccion se cambia la variable y los QR ya impresos siguen sirviendo.
@Controller('qr')
export class QrController {
    private get menuUrl() {
        const url = process.env.PUBLIC_MENU_URL;
        if (!url) throw new ServiceUnavailableException('PUBLIC_MENU_URL no esta configurada');
        return url.replace(/\/$/, '');
    }

    @Get()
    @Public()
    @Redirect(undefined, 302)
    general() {
        return { url: `${this.menuUrl}/carta` };
    }

    @Get('mesa/:n')
    @Public()
    @Redirect(undefined, 302)
    mesa(@Param('n', ParseIntPipe) n: number) {
        if (n < 1 || n > MAX_TABLES) throw new NotFoundException();
        return { url: `${this.menuUrl}/carta?mesa=${n}` };
    }
}
