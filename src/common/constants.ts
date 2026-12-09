// El local tiene 6 mesas. Se puede cambiar con MAX_TABLES sin tocar codigo.
export const MAX_TABLES = Math.max(1, parseInt(process.env.MAX_TABLES ?? '6', 10) || 6);
