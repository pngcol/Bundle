/* eslint-disable @typescript-eslint/no-explicit-any */
import type { AdminApiContext } from "@shopify/shopify-app-react-router/server";

export const BUNDLE_TAG = "app-bundle";
export const METAFIELD_NAMESPACE = "bundles_app";

export type BundleComponentInput = {
  variantId: string;
  quantity: number;
  /** Precio unitario actual del componente (moneda de la tienda). */
  price: number;
};

export type BundleConfigComponent = {
  variantId: string;
  quantity: number;
  /** Precio unitario repartido que cobra el Cart Transform. */
  unitPrice: string;
};

export type BundleConfig = {
  version: 1;
  finalPrice: string;
  originalTotal: string;
  components: BundleConfigComponent[];
};

type Admin = AdminApiContext;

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

function assertNoUserErrors(
  errors: { field?: string[]; message: string }[] | undefined,
) {
  if (errors && errors.length) {
    throw new Error(errors.map((e) => e.message).join("; "));
  }
}

/**
 * Reparte el precio final entre los componentes de forma proporcional a su
 * precio original, trabajando en centavos para que la suma sea exacta.
 */
export function allocatePrices(
  components: BundleComponentInput[],
  finalPrice: number,
): BundleConfigComponent[] {
  const finalCents = Math.round(finalPrice * 100);
  const originalCents = components.reduce(
    (sum, c) => sum + Math.round(c.price * 100) * c.quantity,
    0,
  );

  const unitCents = components.map((c) => {
    if (originalCents === 0) {
      // Sin precio original: repartir en partes iguales por unidad.
      const totalUnits = components.reduce((s, x) => s + x.quantity, 0);
      return Math.floor(finalCents / totalUnits);
    }
    const share = (Math.round(c.price * 100) / originalCents) * finalCents;
    return Math.floor(share);
  });

  // Distribuir los centavos sobrantes por redondeo.
  const allocated = unitCents.reduce(
    (s, u, i) => s + u * components[i].quantity,
    0,
  );
  let remainder = finalCents - allocated;

  // Primero en componentes con cantidad 1 (permite ajuste exacto)...
  const order = components
    .map((c, i) => ({ i, q: c.quantity }))
    .sort((a, b) => a.q - b.q);
  for (const { i, q } of order) {
    if (remainder <= 0) break;
    const add = Math.floor(remainder / q);
    if (add > 0) {
      unitCents[i] += add;
      remainder -= add * q;
    }
  }

  return components.map((c, i) => ({
    variantId: c.variantId,
    quantity: c.quantity,
    unitPrice: (unitCents[i] / 100).toFixed(2),
  }));
}

/**
 * Crea las definiciones de metafields y activa el Cart Transform de la app.
 * Es idempotente: se puede llamar en cada carga de la app.
 */
export async function ensureSetup(admin: Admin) {
  const definitions = [
    {
      name: "Productos del bundle",
      namespace: METAFIELD_NAMESPACE,
      key: "components",
      type: "list.variant_reference",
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
      cartTransforms(first: 10) { nodes { id functionId } }
      shopifyFunctions(first: 25) { nodes { id apiType title } }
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

  const fn = existing.shopifyFunctions.nodes.find(
    (f: { apiType: string }) => f.apiType === "cart_transform",
  );
  let cartTransformActive = false;
  let cartTransformError: string | null = null;
  if (fn) {
    cartTransformActive = existing.cartTransforms.nodes.some(
      (t: { functionId: string }) => t.functionId === fn.id,
    );
    if (!cartTransformActive) {
      let data: any;
      try {
        data = await gql(
          admin,
          `#graphql
        mutation ActivateCartTransform($functionId: String!) {
          cartTransformCreate(functionId: $functionId, blockOnFailure: false) {
            cartTransform { id }
            userErrors { field message }
          }
        }`,
          { functionId: fn.id },
        );
      } catch (error) {
        cartTransformError = (error as Error).message;
        data = { cartTransformCreate: { userErrors: [] } };
      }
      const errors = data.cartTransformCreate.userErrors;
      if (errors.length) {
        console.warn("No se pudo activar el cart transform", errors);
        cartTransformError = errors
          .map((e: { field?: string[]; message: string }) => e.message)
          .join("; ");
      } else if (!cartTransformError) {
        cartTransformActive = true;
      }
    }
  }

  return {
    cartTransformActive,
    cartTransformError,
    functionDeployed: Boolean(fn),
  };
}

export type BundleListItem = {
  id: string;
  title: string;
  status: string;
  image: string | null;
  price: string;
  compareAtPrice: string | null;
  componentsCount: number;
};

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
    image: p.featuredMedia?.preview?.image?.url ?? null,
    price: p.variants.nodes[0]?.price ?? "0",
    compareAtPrice: p.variants.nodes[0]?.compareAtPrice ?? null,
    componentsCount: p.config?.jsonValue?.components?.length ?? 0,
  }));
}

export type BundleComponentView = {
  variantId: string;
  productId: string;
  productTitle: string;
  variantTitle: string;
  image: string | null;
  price: number;
  quantity: number;
};

export type BundleView = {
  id: string;
  title: string;
  descriptionHtml: string;
  status: string;
  finalPrice: string;
  components: BundleComponentView[];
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
        variants(first: 1) { nodes { id price } }
        config: metafield(namespace: "${METAFIELD_NAMESPACE}", key: "config") { jsonValue }
      }
    }`,
    { id },
  );
  const product = data.product;
  if (!product) return null;

  const config: BundleConfig | undefined = product.config?.jsonValue;
  const componentConfigs = config?.components ?? [];
  let components: BundleComponentView[] = [];

  if (componentConfigs.length) {
    const nodes = await gql(
      admin,
      `#graphql
      query BundleComponents($ids: [ID!]!) {
        nodes(ids: $ids) {
          ... on ProductVariant {
            id
            title
            price
            image { url }
            product {
              id
              title
              featuredMedia { preview { image { url } } }
            }
          }
        }
      }`,
      { ids: componentConfigs.map((c) => c.variantId) },
    );
    components = componentConfigs
      .map((c, index) => {
        const v = nodes.nodes[index];
        if (!v) return null;
        return {
          variantId: v.id,
          productId: v.product.id,
          productTitle: v.product.title,
          variantTitle: v.title,
          image:
            v.image?.url ??
            v.product.featuredMedia?.preview?.image?.url ??
            null,
          price: Number(v.price),
          quantity: c.quantity,
        };
      })
      .filter(Boolean) as BundleComponentView[];
  }

  return {
    id: product.id,
    title: product.title,
    descriptionHtml: product.descriptionHtml ?? "",
    status: product.status,
    finalPrice: product.variants.nodes[0]?.price ?? "0",
    components,
  };
}

export type SaveBundleInput = {
  id?: string;
  title: string;
  descriptionHtml: string;
  status: "ACTIVE" | "DRAFT";
  finalPrice: number;
  components: (BundleComponentInput & { image?: string | null })[];
  useComponentImages: boolean;
};

export async function saveBundle(admin: Admin, input: SaveBundleInput) {
  if (!input.title.trim()) throw new Error("El bundle necesita un título.");
  if (input.components.length < 1)
    throw new Error("Agrega al menos un producto al bundle.");
  if (!(input.finalPrice >= 0))
    throw new Error("El precio final no es válido.");

  const originalTotal = input.components.reduce(
    (s, c) => s + c.price * c.quantity,
    0,
  );
  const config: BundleConfig = {
    version: 1,
    finalPrice: input.finalPrice.toFixed(2),
    originalTotal: originalTotal.toFixed(2),
    components: allocatePrices(input.components, input.finalPrice),
  };

  const metafields = [
    {
      namespace: METAFIELD_NAMESPACE,
      key: "components",
      type: "list.variant_reference",
      value: JSON.stringify(input.components.map((c) => c.variantId)),
    },
    {
      namespace: METAFIELD_NAMESPACE,
      key: "config",
      type: "json",
      value: JSON.stringify(config),
    },
  ];

  let productId = input.id;

  if (!productId) {
    const media = input.useComponentImages
      ? Array.from(
          new Set(input.components.map((c) => c.image).filter(Boolean)),
        ).map((url) => ({ originalSource: url, mediaContentType: "IMAGE" }))
      : [];

    const data = await gql(
      admin,
      `#graphql
      mutation CreateBundle($product: ProductCreateInput!, $media: [CreateMediaInput!]) {
        productCreate(product: $product, media: $media) {
          product { id variants(first: 1) { nodes { id } } }
          userErrors { field message }
        }
      }`,
      {
        product: {
          title: input.title,
          descriptionHtml: input.descriptionHtml,
          status: input.status,
          tags: [BUNDLE_TAG],
          productType: "Bundle",
          metafields,
        },
        media,
      },
    );
    assertNoUserErrors(data.productCreate.userErrors);
    productId = data.productCreate.product.id as string;
    await publishToOnlineStore(admin, productId);
  } else {
    const data = await gql(
      admin,
      `#graphql
      mutation UpdateBundle($product: ProductUpdateInput!) {
        productUpdate(product: $product) {
          product { id }
          userErrors { field message }
        }
      }`,
      {
        product: {
          id: productId,
          title: input.title,
          descriptionHtml: input.descriptionHtml,
          status: input.status,
          metafields,
        },
      },
    );
    assertNoUserErrors(data.productUpdate.userErrors);
  }

  // Precio del bundle = precio final; precio "antes" = suma de los productos.
  const variantData = await gql(
    admin,
    `#graphql
    query BundleVariant($id: ID!) {
      product(id: $id) { variants(first: 1) { nodes { id } } }
    }`,
    { id: productId },
  );
  const variantId = variantData.product.variants.nodes[0].id;

  const update = await gql(
    admin,
    `#graphql
    mutation UpdateBundleVariant($productId: ID!, $variants: [ProductVariantsBulkInput!]!) {
      productVariantsBulkUpdate(productId: $productId, variants: $variants) {
        userErrors { field message }
      }
    }`,
    {
      productId,
      variants: [
        {
          id: variantId,
          price: input.finalPrice.toFixed(2),
          compareAtPrice:
            originalTotal > input.finalPrice ? originalTotal.toFixed(2) : null,
          // El inventario real se descuenta de los productos componentes.
          inventoryItem: { tracked: false },
        },
      ],
    },
  );
  assertNoUserErrors(update.productVariantsBulkUpdate.userErrors);

  return productId;
}

async function publishToOnlineStore(admin: Admin, productId: string) {
  try {
    const data = await gql(
      admin,
      `#graphql
      query Publications { publications(first: 20) { nodes { id name } } }`,
    );
    const onlineStore = data.publications.nodes.find(
      (p: { name: string }) =>
        p.name === "Online Store" || p.name === "Tienda online",
    );
    if (!onlineStore) return;
    await gql(
      admin,
      `#graphql
      mutation Publish($id: ID!, $input: [PublicationInput!]!) {
        publishablePublish(id: $id, input: $input) { userErrors { field message } }
      }`,
      { id: productId, input: [{ publicationId: onlineStore.id }] },
    );
  } catch (error) {
    console.warn("No se pudo publicar el bundle en la tienda online", error);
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
