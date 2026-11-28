# Bundles: app de Shopify para crear bundles

Agrupa varios productos en un solo producto “bundle”, muestra en la tienda cada producto incluido con su imagen y ponle un **precio final**.

## Qué hace

| Parte | Dónde | Función |
|---|---|---|
| Panel admin | `app/routes/app._index.tsx`, `app/routes/app.bundles.$id.tsx` | Lista, crea, edita y elimina bundles. Seleccionas productos y variantes con el selector de Shopify, eliges la cantidad de cada uno, defines el precio final y subes una imagen propia para el bundle. Si eliges varias variantes de un producto (p. ej. sabores), el cliente escoge en la tienda: la app crea una variante del bundle por combinación (máx. 3 productos a elegir y 250 combinaciones). |
| Lógica | `app/bundles.server.ts` | Crea el producto bundle (con el precio final como precio y la suma de los productos como “precio de comparación”), lo convierte en un **bundle nativo de Shopify** (`productVariantRelationshipBulkUpdate`), guarda los metafields y lo publica en la Tienda online. |
| Bloque de tema | `extensions/bundle-theme` | Bloque **“Productos del bundle”** para la página de producto: grilla con imagen, nombre, variante, cantidad y precio de cada producto, más un resumen con el valor por separado, el precio del bundle y el ahorro. |

### Datos guardados en el producto bundle
- `bundles_app.products` (`list.product_reference`): productos incluidos (el tema los usa para mostrar imagen y nombre).
- `bundles_app.config` (`json`): por producto, cantidad, variantes permitidas y nombre de la opción; además precio final y valor por separado.
- El producto lleva la etiqueta `app-bundle`.

### Cómo se cobra
El bundle usa los **bundles nativos de Shopify** (variantes con componentes). Shopify cobra el precio del bundle, en el pedido lo divide en sus productos (con el precio repartido proporcionalmente) y descuenta el inventario de cada componente. La disponibilidad del bundle depende del stock de sus productos. Funciona en **todos los planes**, sin funciones ni Shopify Plus.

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
La primera vez, la CLI te pide iniciar sesión y vincular o crear la app en tu cuenta de Partners (llena `client_id` en `shopify.app.toml`). Pulsa `P` para abrir la app e instalarla en tu tienda de desarrollo.

Al abrir la app por primera vez se crean las definiciones de metafields.

### Mostrar los productos en la tienda
1. Tienda online → Temas → Personalizar.
2. Abre una plantilla de producto. Lo ideal es crear una plantilla “bundle” y asignarla a tus bundles.
3. Agregar bloque → Apps → **Productos del bundle**.

## Publicar en producción
```bash
shopify app deploy
```
Aloja el servidor (`npm run build` + `npm run start`, o el `Dockerfile`) y configura `SHOPIFY_APP_URL`, `SHOPIFY_API_KEY`, `SHOPIFY_API_SECRET` y `SCOPES`. Por defecto usa SQLite con Prisma para las sesiones; en producción cámbialo a Postgres o MySQL.

## Notas y límites
- Si cambias el precio de un producto componente, vuelve a guardar el bundle para actualizar el “valor por separado”.
- Un bundle no puede contener otro bundle, y Shopify limita la cantidad de componentes por bundle.
- La descripción se edita como texto plano. Para un formato más rico, edítala desde el producto en el admin de Shopify.
- Scopes: `read/write_products`, `read/write_publications`.
