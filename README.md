# Bundles: app de Shopify para crear bundles

Agrupa varios productos en un solo producto “bundle”, muestra en la tienda cada producto incluido con su imagen y ponle un **precio final**.

## Qué hace

| Parte | Dónde | Función |
|---|---|---|
| Panel admin | `app/routes/app._index.tsx`, `app/routes/app.bundles.$id.tsx` | Lista, crea, edita y elimina bundles. Seleccionas los productos y variantes con el selector de Shopify, eliges la cantidad de cada uno y defines el precio final. Se muestran el valor por separado y el ahorro. |
| Lógica | `app/bundles.server.ts` | Crea el producto bundle (con el precio final como precio y la suma de los productos como “precio de comparación”), guarda los metafields, lo publica en la Tienda online y activa el Cart Transform. |
| Función Cart Transform | `extensions/bundle-cart-transform` | Cuando el cliente agrega el bundle al carrito, lo **expande** en sus productos (así el inventario se descuenta de cada producto) y reparte el precio final entre ellos para que el total sea exactamente el precio del bundle. |
| Bloque de tema | `extensions/bundle-theme` | Bloque **“Bundle: productos incluidos”** para la página de producto: grilla con imagen, nombre, variante, cantidad y precio de cada producto, más un resumen con el valor por separado, el precio del bundle y el ahorro. |

### Datos guardados en el producto bundle
- `bundles_app.components` (`list.variant_reference`): variantes incluidas (las usa el tema para mostrar imágenes).
- `bundles_app.config` (`json`): cantidades y precio repartido por unidad (lo usa la función):
  ```json
  { "version": 1, "finalPrice": "80.00", "originalTotal": "90.00",
    "components": [{ "variantId": "gid://shopify/ProductVariant/1", "quantity": 1, "unitPrice": "53.34" }] }
  ```
- El producto lleva la etiqueta `app-bundle` y no controla inventario propio.

## Requisitos
- Node.js 22.12 o superior
- [Shopify CLI](https://shopify.dev/docs/apps/tools/cli)
- Una cuenta de Shopify Partners y una tienda de desarrollo

## Puesta en marcha
```bash
npm install
```
```bash
shopify app dev
```
Antes de compilar la función, genera su esquema GraphQL (no se guarda en el repo):
```bash
cd extensions/bundle-cart-transform && npm run schema && cd ../..
```

La primera vez, la CLI te pide iniciar sesión y vincular o crear la app en tu cuenta de Partners (llena `client_id` en `shopify.app.toml`). Pulsa `P` para abrir la app e instalarla en tu tienda de desarrollo.

Al abrir la app por primera vez se crean las definiciones de metafields y se activa la función de precios. Si ves el aviso “Falta activar la función de precios”, espera a que la CLI termine de subir la extensión y recarga.

### Mostrar los productos en la tienda
1. Tienda online → Temas → Personalizar.
2. Abre una plantilla de producto. Lo ideal es crear una plantilla “bundle” y asignarla a tus bundles.
3. Agregar bloque → Apps → **Bundle: productos incluidos**.

## Publicar en producción
```bash
shopify app deploy
```
Aloja el servidor (`npm run build` + `npm run start`, o el `Dockerfile`) y configura `SHOPIFY_APP_URL`, `SHOPIFY_API_KEY`, `SHOPIFY_API_SECRET` y `SCOPES`. Por defecto usa SQLite con Prisma para las sesiones; en producción cámbialo a Postgres o MySQL.

## Notas y límites
- El precio final se reparte entre los productos de forma proporcional a su precio y se ajusta en centavos para que la suma sea exacta. Si cambias el precio de un producto componente, vuelve a guardar el bundle para recalcularlo.
- En tiendas con varias monedas, el precio repartido se convierte con la tasa de la moneda del cliente.
- Las operaciones `lineExpand` de Cart Transform funcionan en todos los planes. Una tienda solo puede tener activos unos pocos Cart Transforms (normalmente uno), así que puede chocar con otra app de bundles.
- La descripción se edita como texto plano. Para un formato más rico, edítala desde el producto en el admin de Shopify.
- Scopes: `read/write_products`, `read/write_cart_transforms`, `read/write_publications`.

## Pruebas de la función
```bash
cd extensions/bundle-cart-transform && npm test
```
Los casos están en `tests/fixtures/`.
