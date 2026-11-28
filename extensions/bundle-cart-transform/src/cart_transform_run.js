// @ts-check

/**
 * @typedef {import("../generated/api").CartTransformRunInput} CartTransformRunInput
 * @typedef {import("../generated/api").CartTransformRunResult} CartTransformRunResult
 * @typedef {import("../generated/api").Operation} Operation
 */

/**
 * Config guardada por la app en el metafield `bundles_app.config` del producto bundle:
 * {
 *   "version": 1,
 *   "finalPrice": "99.00",
 *   "components": [
 *     { "variantId": "gid://shopify/ProductVariant/1", "quantity": 1, "unitPrice": "49.50" }
 *   ]
 * }
 * `unitPrice` es el precio (en la moneda de la tienda) ya repartido para que
 * la suma de los componentes = precio final del bundle.
 */

/**
 * Cuando el cliente agrega el producto "bundle" al carrito, esta función lo
 * expande en sus productos componentes (para inventario y fulfillment) y les
 * fija el precio repartido, de modo que el total sea el precio final del bundle.
 *
 * @param {CartTransformRunInput} input
 * @returns {CartTransformRunResult}
 */
export function cartTransformRun(input) {
  const rate = Number(input.presentmentCurrencyRate) || 1;

  /** @type {Operation[]} */
  const operations = [];

  for (const line of input.cart.lines) {
    const merchandise = line.merchandise;
    if (merchandise.__typename !== "ProductVariant") continue;

    const config = /** @type {any} */ (merchandise.product?.bundleConfig?.jsonValue);
    if (!config || !Array.isArray(config.components) || config.components.length === 0) {
      continue;
    }

    const expandedCartItems = config.components
      .filter((c) => c && c.variantId && Number(c.quantity) > 0)
      .map((c) => {
        /** @type {any} */
        const item = {
          merchandiseId: c.variantId,
          quantity: Math.min(Math.floor(Number(c.quantity)), 2000),
        };
        if (c.unitPrice !== undefined && c.unitPrice !== null) {
          const amount = Math.max(0, Number(c.unitPrice) * rate);
          item.price = {
            adjustment: { fixedPricePerUnit: { amount: amount.toFixed(2) } },
          };
        }
        return item;
      });

    if (expandedCartItems.length === 0) continue;

    operations.push({
      lineExpand: {
        cartLineId: line.id,
        expandedCartItems,
      },
    });
  }

  return { operations };
}
