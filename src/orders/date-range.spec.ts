import { limaDayStart, limaDayEnd } from './date-range';

describe('date-range (hora de Lima)', () => {
    it('el dia empieza a las 05:00 UTC y termina a las 04:59 UTC del dia siguiente', () => {
        expect(limaDayStart('2026-12-08').toISOString()).toBe('2026-12-08T05:00:00.000Z');
        expect(limaDayEnd('2026-12-08').toISOString()).toBe('2026-12-09T04:59:59.999Z');
    });

    it('una mesa abierta a las 21:00 de Lima cae dentro de ese dia', () => {
        const openedAt = new Date('2026-12-09T02:00:00.000Z'); // 21:00 Lima del 8
        expect(openedAt >= limaDayStart('2026-12-08') && openedAt <= limaDayEnd('2026-12-08')).toBe(true);
    });

    it('rechaza fechas invalidas', () => {
        expect(() => limaDayStart('hola')).toThrow();
        expect(() => limaDayEnd('2026-13-45')).toThrow();
    });
});
