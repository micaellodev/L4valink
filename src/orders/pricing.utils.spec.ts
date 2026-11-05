import { calculateOrderPrice } from './pricing.utils';

const menu = { Mojito: 22, Pilsen: 9 };
const promos = { '2 Cocteles por S/ 35': 35 };

describe('calculateOrderPrice', () => {
    it('suma precio de menu por cantidad, tambien con variante', () => {
        expect(calculateOrderPrice([{ name: 'Mojito', quantity: 2 }, { name: 'Pilsen - Helada', quantity: 1 }], menu, promos)).toBe(53);
    });

    it('una promocion usa su precio fijo', () => {
        expect(calculateOrderPrice([{ name: '2 Cocteles por S/ 35 (Mojito, Mojito)', quantity: 1 }], menu, promos)).toBe(35);
    });

    it('un nombre que solo empieza igual que una promo no sale gratis', () => {
        expect(() => calculateOrderPrice([{ name: 'Mojito', quantity: 1 }, { name: '2 Cocteles por S/ 35 extra', quantity: 1 }], menu, promos)).toThrow();
    });

    it('rechaza productos desconocidos', () => {
        expect(() => calculateOrderPrice([{ name: 'Inventado', quantity: 1 }], menu, promos)).toThrow('Producto no disponible');
    });
});
