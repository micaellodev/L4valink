import { BadRequestException } from '@nestjs/common';

// Los precios salen de la base de datos (menu y promociones); aqui no hay precios fijos.

/**
 * Arma el mapa nombre -> precio del menu activo. Las variantes se guardan como "Producto - Variante"
 * con su precio propio (o el del producto si la variante no tiene).
 */
export function buildMenuPriceMap(
    items: Array<{ name: string; price: number; variants?: Array<{ name: string; price: number | null }> }>,
): Record<string, number> {
    const map: Record<string, number> = {};
    for (const item of items) {
        map[item.name] = item.price;
        for (const v of item.variants ?? []) {
            map[`${item.name} - ${v.name}`] = v.price ?? item.price;
        }
    }
    return map;
}

/**
 * Calculates the total price for an order.
 *
 * Logic:
 *  - Items matching a promotion title → use the promotion's fixed price
 *    (e.g. "2 Cócteles por S/ 35 (...)" → S/ 35)
 *  - Items with a known menu price (passed via menuPriceMap) → quantity × price
 *  - Unknown items → BadRequestException
 */
export interface PromotionRule {
    quantity: number; // cuantas opciones elige el cliente
    options: string[]; // nombres permitidos: "Producto" o "Producto - Variante"
}

// ¿El detalle "A, B" se puede armar con exactamente `left` opciones permitidas? (los nombres pueden llevar comas)
function canSplit(rest: string, left: number, options: string[]): boolean {
    if (left === 0) return rest === '';
    return options.some((opt) =>
        left === 1 ? rest === opt : rest.startsWith(opt + ', ') && canSplit(rest.slice(opt.length + 2), left - 1, options),
    );
}

export function calculateOrderPrice(
    items: Array<{ name: string; quantity: number }>,
    menuPriceMap?: Record<string, number>,
    promotionPriceMap?: Record<string, number>,
    promotionRules?: Record<string, PromotionRule>,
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
            // Promocion con productos: el detalle debe ser exactamente las opciones que ofrece (sin texto libre).
            const rule = promotionRules?.[promoTitle];
            if (rule && rule.options.length > 0) {
                const detail = name.startsWith(promoTitle + ' (') && name.endsWith(')') ? name.slice(promoTitle.length + 2, -1) : null;
                if (detail === null || !canSplit(detail, rule.quantity, rule.options)) {
                    throw new BadRequestException(`Elecciones invalidas para la promocion: ${promoTitle}`);
                }
            }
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
