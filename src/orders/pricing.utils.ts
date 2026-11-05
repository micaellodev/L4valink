import { BadRequestException } from '@nestjs/common';

// Los precios salen de la base de datos (menu y promociones); aqui no hay precios fijos.

/**
 * Calculates the total price for an order.
 *
 * Logic:
 *  - Items matching a promotion title → use the promotion's fixed price
 *    (e.g. "2 Cócteles por S/ 35 (...)" → S/ 35)
 *  - Items with a known menu price (passed via menuPriceMap) → quantity × price
 *  - Unknown items → BadRequestException
 */
export function calculateOrderPrice(
    items: Array<{ name: string; quantity: number }>,
    menuPriceMap?: Record<string, number>,
    promotionPriceMap?: Record<string, number>,
): number {
    let total = 0;

    for (const item of items) {
        const name = item.name.trim();
        const qty = item.quantity || 0;

        // 1. Promotion: exact title or "title (detalle)"
        const promoTitle = promotionPriceMap
            ? Object.keys(promotionPriceMap).find((t) => name === t || name.startsWith(t + ' ('))
            : undefined;
        if (promoTitle !== undefined) {
            total += promotionPriceMap![promoTitle] * qty;
            continue;
        }

        // 2. Menu price (exact name or base name without variant suffix)
        const baseName = name.split(' -')[0].trim();
        const menuPrice = menuPriceMap?.[name] ?? menuPriceMap?.[baseName];
        if (menuPrice !== undefined) {
            total += menuPrice * qty;
            continue;
        }

        // Public endpoint: an unknown name would be charged 0, so refuse it.
        throw new BadRequestException(`Producto no disponible: ${name}`);
    }

    return total;
}
