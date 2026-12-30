/* eslint-disable @typescript-eslint/no-explicit-any */
import type { AdminApiContext } from "@shopify/shopify-app-react-router/server";

export const BUNDLE_TAG = "app-bundle";
export const METAFIELD_NAMESPACE = "bundles_app";
/**
 * Producto oculto, sin stock, que se agrega como componente a los bundles
 * marcados como "no disponibles": así Shopify los da por agotados.
 */
export const CONTROL_TAG = "app-bundle-control";

import {
  MAX_CHOICE_ITEMS,
  MAX_COMBINATIONS,
  choiceCount,
  mixName,
  referencePrice,
} from "./bundles.shared";

type Admin = AdminApiContext;

export type ItemVariant = {
  variantId: string;
  title: string;
  price: number;
  /** Precio tachado del producto (si tiene). */
  compareAtPrice?: number | null;
  image: string | null;
};

/**
 * Un producto dentro del bundle. Si tiene una sola variante es fijo; si tiene
 * varias, el cliente elige cuál (por ejemplo el sabor) en la tienda.
 */
export type BundleItem = {
  productId: string;
  productTitle: string;
  image: string | null;
  quantity: number;
  /** Nombre de la opción que ve el cliente, p. ej. "Sabor". */
  optionName: string;
  /** Con cantidad > 1: el cliente elige la variante de cada unidad. */
  perUnit?: boolean;
  variants: ItemVariant[];
};

export type BundleConfig = {
  version: 2;
  finalPrice: string;
  /** false: el bundle se muestra agotado aunque haya stock de sus productos. */
  available?: boolean;
  originalTotal: string;
  items: {
    productId: string;
    /** Posición del producto en el metafield `products` (sin repetidos). */
    productIndex?: number;
    quantity: number;
    optionName: string | null;
    perUnit?: boolean;
    /** Nombres de cada variante tal como aparecen en la opción del bundle. */
    values?: string[];
    variantIds: string[];
  }[];
};

function chunk<T>(list: T[], size: number): T[][] {
  const out: T[][] = [];
  for (let i = 0; i < list.length; i += size) out.push(list.slice(i, i + size));
  return out;
}

async function gql<T = any>(
  admin: Admin,
  query: string,
  variables?: Record<string, unknown>,
): Promise<T> {
  const response = await admin.graphql(query, { variables });
  const json: any = await response.json();
  if (json.errors?.length) {
    throw new Error(json.errors.map((e: any) => e.message).join("; "));
  }
  return json.data as T;
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/**
 * Shopify bloquea el producto mientras procesa los componentes del bundle
 * ("This product is currently being modified"). Esperar y reintentar.
 */
async function retryWhileLocked<T>(fn: () => Promise<T>): Promise<T> {
  for (let attempt = 0; ; attempt++) {
    try {
      return await fn();
    } catch (error) {
      const locked = /being modified|try again later/i.test(
        (error as Error).message,
      );
      if (!locked || attempt >= 60) throw error;
      await sleep(Math.min(1000 + attempt * 500, 4000));
    }
  }
}

function assertNoUserErrors(
  errors: { field?: string[]; message: string }[] | undefined,
) {
  if (errors && errors.length) {
    throw new Error(errors.map((e) => e.message).join("; "));
  }
}

/**
 * Crea las definiciones de metafields que usa el bloque del tema.
 * Es idempotente: se puede llamar en cada carga de la app.
 */
export async function ensureSetup(admin: Admin) {
  const definitions = [
    {
      name: "Productos del bundle",
      namespace: METAFIELD_NAMESPACE,
      key: "products",
      type: "list.product_reference",
      ownerType: "PRODUCT",
      access: { storefront: "PUBLIC_READ" },
    },
    {
      name: "Bundle: configuración",
      namespace: METAFIELD_NAMESPACE,
      key: "config",
      type: "json",
      ownerType: "PRODUCT",
      access: { storefront: "PUBLIC_READ" },
    },
  ];

  const existing = await gql(
    admin,
    `#graphql
    query BundleDefinitions {
      metafieldDefinitions(first: 10, ownerType: PRODUCT, namespace: "${METAFIELD_NAMESPACE}") {
        nodes { key }
      }
    }`,
  );

  const existingKeys = new Set(
    existing.metafieldDefinitions.nodes.map((n: { key: string }) => n.key),
  );
  for (const definition of definitions) {
    if (existingKeys.has(definition.key)) continue;
    try {
      await gql(
        admin,
        `#graphql
        mutation CreateBundleDefinition($definition: MetafieldDefinitionInput!) {
          metafieldDefinitionCreate(definition: $definition) {
            userErrors { field message code }
          }
        }`,
        { definition },
      );
    } catch (error) {
      console.warn("No se pudo crear la definición de metafield", error);
    }
  }
}

export type BundleListItem = {
  id: string;
  title: string;
  status: string;
  available: boolean;
  image: string | null;
  price: string;
  compareAtPrice: string | null;
  componentsCount: number;
};

function configItems(config: any): BundleConfig["items"] {
  if (!config) return [];
  if (Array.isArray(config.items)) return config.items;
  // Versión 1: una entrada por variante fija.
  if (Array.isArray(config.components)) {
    return config.components.map((c: any) => ({
      productId: "",
      quantity: c.quantity,
      optionName: null,
      variantIds: [c.variantId],
    }));
  }
  return [];
}

export async function listBundles(admin: Admin): Promise<BundleListItem[]> {
  const data = await gql(
    admin,
    `#graphql
    query ListBundles($query: String!) {
      products(first: 100, query: $query, sortKey: UPDATED_AT, reverse: true) {
        nodes {
          id
          title
          status
          featuredMedia { preview { image { url } } }
          variants(first: 1) { nodes { price compareAtPrice } }
          config: metafield(namespace: "${METAFIELD_NAMESPACE}", key: "config") { jsonValue }
        }
      }
    }`,
    { query: `tag:${BUNDLE_TAG}` },
  );

  return data.products.nodes.map((p: any) => ({
    id: p.id,
    title: p.title,
    status: p.status,
    available: p.config?.jsonValue?.available !== false,
    image: p.featuredMedia?.preview?.image?.url ?? null,
    price: p.variants.nodes[0]?.price ?? "0",
    compareAtPrice: p.variants.nodes[0]?.compareAtPrice ?? null,
    componentsCount: configItems(p.config?.jsonValue).length,
  }));
}

export type BundleView = {
  id: string;
  title: string;
  descriptionHtml: string;
  status: string;
  /** Disponible para la venta (si no, sale agotado). */
  available: boolean;
  finalPrice: string;
  image: string | null;
  /** Imágenes que ya tiene el producto bundle (para elegir la portada). */
  media: { id: string; url: string }[];
  items: BundleItem[];
};

export async function getBundle(
  admin: Admin,
  id: string,
): Promise<BundleView | null> {
  const data = await gql(
    admin,
    `#graphql
    query GetBundle($id: ID!) {
      product(id: $id) {
        id
        title
        descriptionHtml
        status
        featuredMedia { preview { image { url } } }
        media(first: 50) { nodes { id mediaContentType preview { image { url } } } }
        variants(first: 1) { nodes { id price } }
        config: metafield(namespace: "${METAFIELD_NAMESPACE}", key: "config") { jsonValue }
      }
    }`,
    { id },
  );
  const product = data.product;
  if (!product) return null;

  const stored = configItems(product.config?.jsonValue);
  // Desde la versión 2 un mismo producto puede repetirse en el bundle.
  const isV1 = product.config?.jsonValue?.version !== 2;
  const allVariantIds = stored.flatMap((i) => i.variantIds);
  const byId = new Map<string, any>();

  if (allVariantIds.length) {
    const nodes = await gql(
      admin,
      `#graphql
      query BundleComponents($ids: [ID!]!) {
        nodes(ids: $ids) {
          ... on ProductVariant {
            id
            title
            price
            compareAtPrice
            image { url }
            product {
              id
              title
              featuredMedia { preview { image { url } } }
            }
          }
        }
      }`,
      { ids: allVariantIds },
    );
    for (const v of nodes.nodes) if (v?.id) byId.set(v.id, v);
  }

  const items: BundleItem[] = [];
  for (const s of stored) {
    const variants = s.variantIds.map((vid) => byId.get(vid)).filter(Boolean);
    if (!variants.length) continue;
    const p = variants[0].product;
    // Bundles antiguos guardaban cada sabor como un producto aparte:
    // se agrupan en un solo producto con opción a elegir.
    const same = isV1 ? items.find((i) => i.productId === p.id) : undefined;
    if (same) {
      for (const v of variants) {
        if (same.variants.some((x) => x.variantId === v.id)) continue;
        same.variants.push({
          variantId: v.id,
          title: v.title,
          price: Number(v.price),
          compareAtPrice: v.compareAtPrice ? Number(v.compareAtPrice) : null,
          image: v.image?.url ?? same.image,
        });
      }
      continue;
    }
    const productImage = p.featuredMedia?.preview?.image?.url ?? null;
    items.push({
      productId: p.id,
      productTitle: p.title,
      image: productImage,
      quantity: s.quantity,
      optionName: s.optionName ?? "Opción",
      perUnit: Boolean(s.perUnit),
      variants: variants.map((v: any) => ({
        variantId: v.id,
        title: v.title,
        price: Number(v.price),
        compareAtPrice: v.compareAtPrice ? Number(v.compareAtPrice) : null,
        image: v.image?.url ?? productImage,
      })),
    });
  }

  return {
    id: product.id,
    title: product.title,
    descriptionHtml: product.descriptionHtml ?? "",
    status: product.status,
    available: product.config?.jsonValue?.available !== false,
    finalPrice: product.variants.nodes[0]?.price ?? "0",
    image: product.featuredMedia?.preview?.image?.url ?? null,
    media: (product.media?.nodes ?? [])
      .filter(
        (m: any) => m.mediaContentType === "IMAGE" && m.preview?.image?.url,
      )
      .map((m: any) => ({ id: m.id, url: m.preview.image.url })),
    items,
  };
}

export type SaveBundleInput = {
  id?: string;
  title: string;
  descriptionHtml: string;
  status: "ACTIVE" | "DRAFT";
  /** false: el bundle queda agotado (se le agrega el producto de control). */
  available?: boolean;
  finalPrice: number;
  items: BundleItem[];
  useComponentImages: boolean;
  /**
   * Portada elegida entre imágenes ya existentes: una del propio producto
   * (mediaId) o una de los productos del bundle (url, se agrega).
   */
  cover?: { mediaId?: string; url?: string } | null;
};

type Combination = {
  optionValues: { optionName: string; name: string }[];
  components: { id: string; quantity: number }[];
  originalTotal: number;
};

/** Arma todas las combinaciones de variantes elegibles del bundle. */
export function buildCombinations(items: BundleItem[]) {
  const choiceItems = items.filter((i) => i.variants.length > 1);
  if (choiceItems.length > MAX_CHOICE_ITEMS) {
    throw new Error(
      `Máximo ${MAX_CHOICE_ITEMS} productos con opción a elegir (Shopify permite 3 opciones por producto).`,
    );
  }

  // Nombres de opción únicos: si se repiten, se agrega el nombre del producto.
  const baseName = (item: BundleItem) =>
    (item.optionName || "Opción").trim().slice(0, 200);
  const counts = new Map<string, number>();
  for (const item of choiceItems) {
    const k = baseName(item).toLowerCase();
    counts.set(k, (counts.get(k) ?? 0) + 1);
  }
  // Si el mismo producto se repite: "Sabor 1 (Whey)", "Sabor 2 (Whey)".
  const sameProduct = new Map<string, number>();
  for (const item of choiceItems) {
    const k = `${baseName(item).toLowerCase()}|${item.productTitle}`;
    sameProduct.set(k, (sameProduct.get(k) ?? 0) + 1);
  }
  const seenSame = new Map<string, number>();
  const optionNames = new Map<BundleItem, string>();
  for (const item of choiceItems) {
    const name = baseName(item);
    let label = name;
    if (counts.get(name.toLowerCase())! > 1) {
      const k = `${name.toLowerCase()}|${item.productTitle}`;
      if (sameProduct.get(k)! > 1) {
        const n = (seenSame.get(k) ?? 0) + 1;
        seenSame.set(k, n);
        label = `${name} ${n} (${item.productTitle})`;
      } else {
        label = `${name} (${item.productTitle})`;
      }
    }
    optionNames.set(item, label.slice(0, 255));
  }

  // Valores únicos dentro de cada opción.
  const valueNames = new Map<string, string>();
  for (const item of choiceItems) {
    const seen = new Set<string>();
    for (const v of item.variants) {
      let name = v.title || "Variante";
      let n = 2;
      while (seen.has(name.toLowerCase())) name = `${v.title} ${n++}`;
      seen.add(name.toLowerCase());
      valueNames.set(v.variantId, name);
    }
  }

  const isPerUnit = (item: BundleItem) =>
    Boolean(item.perUnit) && item.quantity > 1;
  const total = choiceItems.reduce(
    (n, i) => n * choiceCount(i.variants.length, i.quantity, i.perUnit),
    1,
  );
  if (total > MAX_COMBINATIONS) {
    throw new Error(
      `Demasiadas combinaciones (${total}). El máximo es ${MAX_COMBINATIONS}: elige menos variantes.`,
    );
  }

  // Opciones de cada producto elegible: una variante, o una mezcla por unidad.
  type Choice = { name: string; counts: number[] };
  const choicesOf = new Map<BundleItem, Choice[]>();
  for (const item of choiceItems) {
    const n = item.variants.length;
    const names = item.variants.map((v) => valueNames.get(v.variantId)!);
    const list: Choice[] = [];
    if (isPerUnit(item)) {
      // Mezclas de `quantity` unidades (el orden no importa).
      const walk = (from: number, left: number, counts: number[]) => {
        if (left === 0) {
          list.push({ name: mixName(names, counts), counts: [...counts] });
          return;
        }
        for (let i = from; i < n; i++) {
          counts[i]++;
          walk(i, left - 1, counts);
          counts[i]--;
        }
      };
      walk(0, item.quantity, new Array(n).fill(0));
    } else {
      for (let i = 0; i < n; i++) {
        const counts = new Array(n).fill(0);
        counts[i] = item.quantity;
        list.push({ name: names[i], counts });
      }
    }
    for (const c of list) {
      if (c.name.length > 255) {
        throw new Error(
          `Los nombres de las variantes de ${item.productTitle} son demasiado largos para elegir por unidad.`,
        );
      }
    }
    choicesOf.set(item, list);
  }

  let combos: { picks: Map<BundleItem, Choice> }[] = [{ picks: new Map() }];
  for (const item of choiceItems) {
    const next: typeof combos = [];
    for (const c of combos) {
      for (const choice of choicesOf.get(item)!) {
        const picks = new Map(c.picks);
        picks.set(item, choice);
        next.push({ picks });
      }
    }
    combos = next;
  }

  const combinations: Combination[] = combos.map(({ picks }) => {
    const quantities = new Map<string, number>();
    let originalTotal = 0;
    const add = (v: ItemVariant, qty: number) => {
      if (qty <= 0) return;
      quantities.set(v.variantId, (quantities.get(v.variantId) ?? 0) + qty);
      originalTotal += referencePrice(v) * qty;
    };
    for (const item of items) {
      const pick = picks.get(item);
      if (pick) item.variants.forEach((v, i) => add(v, pick.counts[i]));
      else add(item.variants[0], item.quantity);
    }
    return {
      optionValues: choiceItems.length
        ? choiceItems.map((item) => ({
            optionName: optionNames.get(item)!,
            name: picks.get(item)!.name,
          }))
        : [{ optionName: "Title", name: "Default Title" }],
      components: Array.from(quantities, ([id, quantity]) => ({
        id,
        quantity,
      })),
      originalTotal,
    };
  });

  const productOptions = choiceItems.length
    ? choiceItems.map((item) => ({
        name: optionNames.get(item)!,
        values: choicesOf.get(item)!.map((c) => ({ name: c.name })),
      }))
    : [{ name: "Title", values: [{ name: "Default Title" }] }];

  return { productOptions, combinations, valueNames };
}

/** Clave para casar una variante creada con su combinación. */
function comboKey(pairs: { option: string; value: string }[]) {
  return pairs.map((p) => `${p.option}=${p.value}`).join("|");
}

const RELATIONSHIP_MUTATION = `#graphql
  mutation SetBundleComponents($input: [ProductVariantRelationshipUpdateInput!]!) {
    productVariantRelationshipBulkUpdate(input: $input) {
      parentProductVariants { id }
      userErrors { code field message }
    }
  }`;

/**
 * Variante del producto de control: sin stock y con inventario rastreado,
 * oculta en la tienda. Se crea la primera vez que hace falta.
 */
async function ensureControlVariant(admin: Admin): Promise<string> {
  const found = await gql(
    admin,
    `#graphql
    query ControlProduct($query: String!) {
      products(first: 1, query: $query) { nodes { variants(first: 1) { nodes { id } } } }
    }`,
    { query: `tag:${CONTROL_TAG}` },
  );
  const existing = found.products.nodes[0]?.variants.nodes[0]?.id;
  if (existing) return existing;

  const created = await gql(
    admin,
    `#graphql
    mutation CreateControlProduct($input: ProductSetInput!) {
      productSet(input: $input, synchronous: true) {
        product { variants(first: 1) { nodes { id } } }
        userErrors { field message code }
      }
    }`,
    {
      input: {
        title: "Easy Bundle · Control de disponibilidad (no editar)",
        descriptionHtml:
          "<p>Lo usa la app Easy Bundle para marcar bundles como no disponibles. " +
          "No le agregues inventario, no lo publiques y no lo borres.</p>",
        status: "ACTIVE",
        tags: [CONTROL_TAG],
        productOptions: [
          { name: "Title", values: [{ name: "Default Title" }] },
        ],
        variants: [
          {
            optionValues: [{ optionName: "Title", name: "Default Title" }],
            price: "0.00",
            taxable: false,
            inventoryPolicy: "DENY",
            inventoryItem: { tracked: true, requiresShipping: false },
          },
        ],
      },
    },
  );
  assertNoUserErrors(created.productSet.userErrors);
  return created.productSet.product.variants.nodes[0].id;
}

export async function saveBundle(
  admin: Admin,
  input: SaveBundleInput,
  imageFile?: File | null,
) {
  if (!input.title.trim()) throw new Error("El bundle necesita un título.");
  if (input.items.length < 1)
    throw new Error("Agrega al menos un producto al bundle.");
  if (!(input.finalPrice >= 0))
    throw new Error("El precio final no es válido.");

  // Precios actuales desde Shopify (no los que traía el editor).
  input = { ...input, items: await withCurrentPrices(admin, input.items) };

  const { productOptions, combinations, valueNames } = buildCombinations(
    input.items,
  );
  const finalPrice = input.finalPrice.toFixed(2);
  const minOriginal = Math.min(...combinations.map((c) => c.originalTotal));
  const compareAt = (c: Combination) =>
    c.originalTotal > input.finalPrice ? c.originalTotal.toFixed(2) : null;

  // El metafield de productos no lleva repetidos; cada ítem apunta a su índice.
  const productIds = Array.from(new Set(input.items.map((i) => i.productId)));

  const available = input.available !== false;
  const controlVariantId = available ? null : await ensureControlVariant(admin);

  const config: BundleConfig = {
    version: 2,
    finalPrice,
    available,
    originalTotal: minOriginal.toFixed(2),
    items: input.items.map((i) => ({
      productId: i.productId,
      productIndex: productIds.indexOf(i.productId),
      quantity: i.quantity,
      optionName: i.variants.length > 1 ? i.optionName : null,
      perUnit: i.variants.length > 1 && i.quantity > 1 && Boolean(i.perUnit),
      values:
        i.variants.length > 1
          ? i.variants.map((v) => valueNames.get(v.variantId)!)
          : undefined,
      variantIds: i.variants.map((v) => v.variantId),
    })),
  };

  const metafields = [
    {
      namespace: METAFIELD_NAMESPACE,
      key: "products",
      type: "list.product_reference",
      value: JSON.stringify(productIds),
    },
    {
      namespace: METAFIELD_NAMESPACE,
      key: "config",
      type: "json",
      value: JSON.stringify(config),
    },
  ];

  const isNew = !input.id;

  // Si el bundle ya existe, quitar sus componentes antes de cambiar variantes.
  if (!isNew) {
    const current = await gql(
      admin,
      `#graphql
      query BundleVariants($id: ID!) {
        product(id: $id) { variants(first: 250) { nodes { id requiresComponents } } }
      }`,
      { id: input.id },
    );
    const withComponents = (current.product?.variants.nodes ?? []).filter(
      (v: any) => v.requiresComponents,
    );
    for (const batch of chunk(withComponents, 25)) {
      await retryWhileLocked(async () => {
        const removed = await gql(admin, RELATIONSHIP_MUTATION, {
          input: batch.map((v: any) => ({
            parentProductVariantId: v.id,
            removeAllProductVariantRelationships: true,
          })),
        });
        assertNoUserErrors(
          removed.productVariantRelationshipBulkUpdate.userErrors,
        );
      });
    }
  }

  const data = await retryWhileLocked(async () => {
    const result = await gql(
      admin,
      `#graphql
    mutation SetBundle($input: ProductSetInput!, $identifier: ProductSetIdentifiers) {
      productSet(input: $input, identifier: $identifier, synchronous: true) {
        product {
          id
          variants(first: 250) {
            nodes { id selectedOptions { name value } }
          }
        }
        userErrors { field message code }
      }
    }`,
      {
        identifier: input.id ? { id: input.id } : undefined,
        input: {
          title: input.title,
          descriptionHtml: input.descriptionHtml,
          status: input.status,
          tags: [BUNDLE_TAG],
          productType: "Bundle",
          productOptions,
          variants: combinations.map((c) => ({
            optionValues: c.optionValues,
            price: finalPrice,
            compareAtPrice: compareAt(c),
          })),
          metafields,
        },
      },
    );
    assertNoUserErrors(result.productSet.userErrors);
    return result;
  });
  const productId = data.productSet.product.id as string;
  const createdVariants: any[] = data.productSet.product.variants.nodes;

  const comboByKey = new Map(
    combinations.map((c) => [
      comboKey(
        c.optionValues.map((o) => ({ option: o.optionName, value: o.name })),
      ),
      c,
    ]),
  );
  const comboFor = (v: any) => {
    const combo = comboByKey.get(
      comboKey(
        v.selectedOptions.map((o: any) => ({ option: o.name, value: o.value })),
      ),
    );
    if (!combo) throw new Error("No se pudo mapear una variante del bundle.");
    return combo;
  };
  // No disponible: cada variante lleva además el producto de control (sin stock).
  const componentsFor = (v: any) =>
    controlVariantId
      ? [...comboFor(v).components, { id: controlVariantId, quantity: 1 }]
      : comboFor(v).components;

  // Bundle nativo: cada variante del bundle queda compuesta por sus productos,
  // con precio FIJO (si no, Shopify usa la suma de los productos).
  // Por lotes: con muchas variantes (p. ej. 70 mezclas) un solo llamado
  // puede dejar variantes sin componentes o sin precio.
  for (const batch of chunk(createdVariants, 25)) {
    await retryWhileLocked(async () => {
      const created = await gql(admin, RELATIONSHIP_MUTATION, {
        input: batch.map((v) => ({
          parentProductVariantId: v.id,
          productVariantRelationshipsToCreate: componentsFor(v),
          priceInput: { calculation: "FIXED", price: finalPrice },
        })),
      });
      assertNoUserErrors(
        created.productVariantRelationshipBulkUpdate.userErrors,
      );
    });
  }

  // Reafirmar precio final y precio de comparación, y comprobar que quedó
  // bien en TODAS las variantes (si no, reintentar).
  let pending = createdVariants;
  for (let attempt = 0; attempt < 4 && pending.length; attempt++) {
    if (attempt > 0) await sleep(1500);
    for (const batch of chunk(pending, 100)) {
      await retryWhileLocked(async () => {
        const priceUpdate = await gql(
          admin,
          `#graphql
        mutation UpdateBundlePrices($productId: ID!, $variants: [ProductVariantsBulkInput!]!) {
          productVariantsBulkUpdate(productId: $productId, variants: $variants) {
            userErrors { field message }
          }
        }`,
          {
            productId,
            variants: batch.map((v) => ({
              id: v.id,
              price: finalPrice,
              compareAtPrice: compareAt(comboFor(v)),
            })),
          },
        );
        assertNoUserErrors(priceUpdate.productVariantsBulkUpdate.userErrors);
      });
    }
    const check = await gql(
      admin,
      `#graphql
      query CheckBundlePrices($id: ID!) {
        product(id: $id) {
          variants(first: 250) { nodes { id price requiresComponents } }
        }
      }`,
      { id: productId },
    );
    const wrong = new Set(
      check.product.variants.nodes
        .filter(
          (v: any) =>
            Number(v.price) !== Number(finalPrice) || !v.requiresComponents,
        )
        .map((v: any) => v.id),
    );
    // Variantes sin componentes: volver a crearlos.
    const noComponents = check.product.variants.nodes
      .filter((v: any) => !v.requiresComponents)
      .map((v: any) => createdVariants.find((c) => c.id === v.id))
      .filter(Boolean);
    for (const batch of chunk(noComponents, 25)) {
      await retryWhileLocked(async () => {
        const fixed = await gql(admin, RELATIONSHIP_MUTATION, {
          input: batch.map((v: any) => ({
            parentProductVariantId: v.id,
            productVariantRelationshipsToCreate: componentsFor(v),
            priceInput: { calculation: "FIXED", price: finalPrice },
          })),
        });
        assertNoUserErrors(
          fixed.productVariantRelationshipBulkUpdate.userErrors,
        );
      });
    }
    pending = createdVariants.filter((v) => wrong.has(v.id));
  }
  if (pending.length) {
    throw new Error(
      `${pending.length} variantes del bundle no quedaron con el precio final. Vuelve a guardar el bundle.`,
    );
  }

  // Imágenes: la subida por el usuario va primero.
  const hasUpload = Boolean(imageFile && imageFile.size > 0);
  const coverUrl = !hasUpload ? (input.cover?.url ?? null) : null;
  const coverMediaId =
    !hasUpload && !isNew ? (input.cover?.mediaId ?? null) : null;
  const media: { originalSource: string; mediaContentType: "IMAGE" }[] = [];
  const urls = new Set<string>();
  if (coverUrl) urls.add(coverUrl); // la portada elegida va primero
  if (isNew && input.useComponentImages) {
    for (const item of input.items) if (item.image) urls.add(item.image);
  }
  for (const url of urls)
    media.push({ originalSource: url, mediaContentType: "IMAGE" });
  let warning: string | null = null;
  try {
    if (hasUpload) {
      media.unshift({
        originalSource: await uploadImage(admin, imageFile!),
        mediaContentType: "IMAGE",
      });
    }
    if (media.length) {
      await addMedia(
        admin,
        productId,
        media,
        !isNew && (hasUpload || Boolean(coverUrl)),
      );
    }
    if (coverMediaId) await moveMediaToFront(admin, productId, coverMediaId);
  } catch (error) {
    // El bundle ya está guardado: un fallo con las imágenes no lo invalida.
    console.warn("No se pudieron agregar las imágenes", error);
    warning = `El bundle se guardó, pero no se pudieron agregar las imágenes: ${(error as Error).message}`;
  }

  // Publicar en cada guardado (es idempotente) para que se pueda comprar.
  const publishWarning = await publishToOnlineStore(admin, productId);
  if (publishWarning)
    warning = warning ? `${warning} ${publishWarning}` : publishWarning;

  return { productId, warning };
}

/** Actualiza precio y precio tachado de cada variante con los de Shopify. */
async function withCurrentPrices(
  admin: Admin,
  items: BundleItem[],
): Promise<BundleItem[]> {
  const ids = Array.from(
    new Set(items.flatMap((i) => i.variants.map((v) => v.variantId))),
  );
  const prices = new Map<
    string,
    { price: number; compareAtPrice: number | null }
  >();
  for (const batch of chunk(ids, 250)) {
    const data = await gql(
      admin,
      `#graphql
      query BundleComponentPrices($ids: [ID!]!) {
        nodes(ids: $ids) { ... on ProductVariant { id price compareAtPrice } }
      }`,
      { ids: batch },
    );
    for (const n of data.nodes) {
      if (!n?.id) continue;
      prices.set(n.id, {
        price: Number(n.price),
        compareAtPrice: n.compareAtPrice ? Number(n.compareAtPrice) : null,
      });
    }
  }
  return items.map((item) => ({
    ...item,
    variants: item.variants.map((v) => ({ ...v, ...prices.get(v.variantId) })),
  }));
}

/** Sube un archivo a Shopify (staged upload) y devuelve su URL de recurso. */
async function uploadImage(admin: Admin, file: File) {
  const data = await gql(
    admin,
    `#graphql
    mutation StagedUpload($input: [StagedUploadInput!]!) {
      stagedUploadsCreate(input: $input) {
        stagedTargets { url resourceUrl parameters { name value } }
        userErrors { field message }
      }
    }`,
    {
      input: [
        {
          filename: file.name || "bundle.jpg",
          mimeType: file.type || "image/jpeg",
          httpMethod: "POST",
          resource: "IMAGE",
          fileSize: String(file.size),
        },
      ],
    },
  );
  assertNoUserErrors(data.stagedUploadsCreate.userErrors);
  const target = data.stagedUploadsCreate.stagedTargets[0];

  const form = new FormData();
  for (const p of target.parameters) form.append(p.name, p.value);
  form.append("file", file);
  const res = await fetch(target.url, { method: "POST", body: form });
  if (!res.ok) {
    throw new Error(`No se pudo subir la imagen (HTTP ${res.status}).`);
  }
  return target.resourceUrl as string;
}

async function addMedia(
  admin: Admin,
  productId: string,
  media: { originalSource: string; mediaContentType: "IMAGE" }[],
  moveUploadToFront: boolean,
) {
  const data = await retryWhileLocked(async () => {
    const result = await gql(
      admin,
      `#graphql
    mutation AddBundleMedia($product: ProductUpdateInput!, $media: [CreateMediaInput!]) {
      productUpdate(product: $product, media: $media) {
        product { media(first: 250) { nodes { id } } }
        userErrors { field message }
      }
    }`,
      { product: { id: productId }, media },
    );
    assertNoUserErrors(result.productUpdate.userErrors);
    return result;
  });

  if (moveUploadToFront) {
    const nodes = data.productUpdate.product.media.nodes;
    const uploaded = nodes[nodes.length - media.length];
    if (uploaded) await moveMediaToFront(admin, productId, uploaded.id);
  }
}

/** Pone una imagen del producto como portada (primera posición). */
async function moveMediaToFront(
  admin: Admin,
  productId: string,
  mediaId: string,
) {
  await retryWhileLocked(async () => {
    const result = await gql(
      admin,
      `#graphql
      mutation ReorderBundleMedia($id: ID!, $moves: [MoveInput!]!) {
        productReorderMedia(id: $id, moves: $moves) {
          userErrors { field message }
        }
      }`,
      { id: productId, moves: [{ id: mediaId, newPosition: "0" }] },
    );
    assertNoUserErrors(result.productReorderMedia.userErrors);
  });
}

/**
 * Publica el bundle en el canal Tienda online. Devuelve un aviso si no se pudo.
 * (Sin publicar, la tienda responde "Cannot find variant" al agregar al carrito.)
 */
async function publishToOnlineStore(
  admin: Admin,
  productId: string,
): Promise<string | null> {
  try {
    const data = await gql(
      admin,
      `#graphql
      query Publications {
        publications(first: 50) { nodes { id catalog { title } } }
      }`,
    );
    const onlineStore = data.publications.nodes.find(
      (p: { catalog?: { title?: string } | null }) =>
        /online store|tienda online/i.test(p.catalog?.title ?? ""),
    );
    if (!onlineStore) {
      return "No se encontró el canal Tienda online. Publícalo manualmente desde el producto (Publicación → Tienda online).";
    }
    const result = await gql(
      admin,
      `#graphql
      mutation Publish($id: ID!, $input: [PublicationInput!]!) {
        publishablePublish(id: $id, input: $input) { userErrors { field message } }
      }`,
      { id: productId, input: [{ publicationId: onlineStore.id }] },
    );
    const errors = result.publishablePublish.userErrors;
    if (errors.length) {
      return `No se pudo publicar en la Tienda online: ${errors.map((e: { message: string }) => e.message).join("; ")}`;
    }
    return null;
  } catch (error) {
    console.warn("No se pudo publicar el bundle en la tienda online", error);
    return `No se pudo publicar en la Tienda online: ${(error as Error).message}`;
  }
}

export async function deleteBundle(admin: Admin, id: string) {
  const data = await gql(
    admin,
    `#graphql
    mutation DeleteBundle($input: ProductDeleteInput!) {
      productDelete(input: $input) { deletedProductId userErrors { field message } }
    }`,
    { input: { id } },
  );
  assertNoUserErrors(data.productDelete.userErrors);
}
