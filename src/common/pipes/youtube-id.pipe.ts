import { BadRequestException, PipeTransform } from '@nestjs/common';

// Los ids de YouTube tienen 11 caracteres. Sin esto el valor se pega en URLs de nodos externos (../, ?, #...).
export class YouTubeIdPipe implements PipeTransform<unknown, string> {
    transform(value: unknown): string {
        if (typeof value !== 'string' || !/^[a-zA-Z0-9_-]{11}$/.test(value)) throw new BadRequestException('Id de video invalido');
        return value;
    }
}
