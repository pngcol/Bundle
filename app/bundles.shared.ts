// Constantes compartidas entre servidor y navegador.

/** Máximo de productos con opción a elegir (Shopify permite 3 opciones). */
export const MAX_CHOICE_ITEMS = 3;
/** Máximo de combinaciones (variantes del bundle) que maneja la app. */
export const MAX_COMBINATIONS = 250;

/** Cuántas opciones genera un producto con opción a elegir. */
export function choiceCount(
  variants: number,
  quantity: number,
  perUnit: boolean | undefined,
) {
  if (!perUnit || quantity < 2) return variants;
  // Combinaciones con repetición: C(variantes + cantidad - 1, cantidad).
  let result = 1;
  for (let k = 1; k <= quantity; k++) {
    result = (result * (variants + k - 1)) / k;
  }
  return Math.round(result);
}

/**
 * Nombre de una mezcla, p. ej. "Chocolate x2 + Vainilla + Fresa".
 * El bloque del tema arma este mismo texto: no cambiar el formato.
 */
export function mixName(names: string[], counts: number[]) {
  return names
    .map((name, i) =>
      counts[i] > 0 ? (counts[i] > 1 ? `${name} x${counts[i]}` : name) : "",
    )
    .filter(Boolean)
    .join(" + ");
}

/**
 * Precio "real" de un producto para el valor por separado del bundle:
 * el más alto entre el precio de venta y el precio tachado (comparación).
 */
export function referencePrice(v: {
  price: number;
  compareAtPrice?: number | null;
}) {
  return Math.max(v.price, v.compareAtPrice ?? 0);
}
