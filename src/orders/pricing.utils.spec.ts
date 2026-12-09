import { calculateOrderPrice, buildMenuPriceMap } from './pricing.utils';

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

describe('buildMenuPriceMap', () => {
    it('la variante usa su precio propio, o el del producto si no tiene', () => {
        const map = buildMenuPriceMap([
            { name: 'Pizza', price: 30, variants: [{ name: 'Grande', price: 45 }, { name: 'Personal', price: null }] },
        ]);
        expect(map).toEqual({ Pizza: 30, 'Pizza - Grande': 45, 'Pizza - Personal': 30 });
        expect(calculateOrderPrice([{ name: 'Pizza - Grande', quantity: 2 }], map)).toBe(90);
    });

    it('un producto que no esta en el mapa (desactivado) se rechaza', () => {
        const map = buildMenuPriceMap([{ name: 'Mojito', price: 22 }]);
        expect(() => calculateOrderPrice([{ name: 'Chilcano', quantity: 1 }], map)).toThrow();
    });
});

describe('promociones con productos', () => {
    const priceMap = { 'Combo 2': 35 };
    const rules = { 'Combo 2': { quantity: 2, options: ['Mojito', 'Pisco Sour', 'Chilcano, Limon', 'Pilsen - Helada'] } };

    it('acepta las opciones que ofrece la promocion', () => {
        expect(calculateOrderPrice([{ name: 'Combo 2 (Mojito, Pisco Sour)', quantity: 1 }], {}, priceMap, rules)).toBe(35);
        expect(calculateOrderPrice([{ name: 'Combo 2 (Chilcano, Limon, Pilsen - Helada)', quantity: 2 }], {}, priceMap, rules)).toBe(70);
    });

    it('rechaza texto libre, opciones de menos o de mas y el titulo solo', () => {
        const buy = (name: string) => () => calculateOrderPrice([{ name, quantity: 1 }], {}, priceMap, rules);
        expect(buy('Combo 2 (Whisky de 200 soles, Mojito)')).toThrow();
        expect(buy('Combo 2 (Mojito)')).toThrow();
        expect(buy('Combo 2 (Mojito, Mojito, Mojito)')).toThrow();
        expect(buy('Combo 2')).toThrow();
    });
});
