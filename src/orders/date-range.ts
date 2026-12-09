import { BadRequestException } from '@nestjs/common';

const DAY = /^\d{4}-\d{2}-\d{2}$/;
// Lima (America/Lima) es UTC-5 todo el año: no hay horario de verano.
const LIMA = '-05:00';

function parse(day: string, time: string): Date {
    if (!DAY.test(day)) throw new BadRequestException('Fecha invalida, usa AAAA-MM-DD');
    const d = new Date(`${day}T${time}${LIMA}`);
    if (Number.isNaN(d.getTime())) throw new BadRequestException('Fecha invalida, usa AAAA-MM-DD');
    return d;
}

export const limaDayStart = (day: string) => parse(day, '00:00:00.000');
export const limaDayEnd = (day: string) => parse(day, '23:59:59.999');
