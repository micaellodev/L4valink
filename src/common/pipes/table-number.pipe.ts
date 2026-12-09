import { BadRequestException, PipeTransform } from '@nestjs/common';
import { MAX_TABLES } from '../constants';

// Convierte el parametro a numero de mesa y rechaza lo que no exista (abc, 0, 99999).
export class TableNumberPipe implements PipeTransform<string, number> {
    transform(value: string): number {
        const n = Number(value);
        if (!Number.isInteger(n) || n < 1 || n > MAX_TABLES) throw new BadRequestException('Mesa invalida');
        return n;
    }
}
