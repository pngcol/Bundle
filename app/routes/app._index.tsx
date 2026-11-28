import type { HeadersFunction, LoaderFunctionArgs } from "react-router";
import { useLoaderData, useNavigate } from "react-router";
import { boundary } from "@shopify/shopify-app-react-router/server";
import { authenticate } from "../shopify.server";
import { ensureSetup, listBundles } from "../bundles.server";

export const loader = async ({ request }: LoaderFunctionArgs) => {
  const { admin } = await authenticate.admin(request);
  const [setup, bundles] = await Promise.all([ensureSetup(admin), listBundles(admin)]);
  return { setup, bundles };
};

export default function BundlesIndex() {
  const { setup, bundles } = useLoaderData<typeof loader>();
  const navigate = useNavigate();

  return (
    <s-page heading="Bundles">
      <s-button slot="primary-action" variant="primary" onClick={() => navigate("/app/bundles/new")}>
        Crear bundle
      </s-button>

      {!setup.cartTransformActive && (
        <s-banner tone="warning" heading="Falta activar la función de precios">
          <s-paragraph>
            {setup.functionDeployed
              ? `No se pudo activar el Cart Transform${setup.cartTransformError ? `: ${setup.cartTransformError}` : ". Recarga la página o revisa los permisos de la app."}`
              : "Ejecuta `shopify app dev` o `shopify app deploy` para subir la función que aplica el precio final del bundle en el carrito."}
          </s-paragraph>
        </s-banner>
      )}

      <s-section padding="none">
        {bundles.length === 0 ? (
          <s-box padding="large">
            <s-stack gap="base" alignItems="center">
              <s-heading>Aún no tienes bundles</s-heading>
              <s-paragraph>
                Agrupa varios productos en uno solo, muestra cada producto con su imagen y
                ponle un precio final.
              </s-paragraph>
              <s-button variant="primary" onClick={() => navigate("/app/bundles/new")}>
                Crear mi primer bundle
              </s-button>
            </s-stack>
          </s-box>
        ) : (
          <s-table>
            <s-table-header-row>
              <s-table-header listSlot="primary">Bundle</s-table-header>
              <s-table-header>Productos</s-table-header>
              <s-table-header format="currency">Precio final</s-table-header>
              <s-table-header format="currency">Valor por separado</s-table-header>
              <s-table-header>Estado</s-table-header>
            </s-table-header-row>
            <s-table-body>
              {bundles.map((b) => (
                <s-table-row
                  key={b.id}
                  clickDelegate={`bundle-${b.id}`}
                >
                  <s-table-cell>
                    <s-stack direction="inline" gap="small" alignItems="center">
                      <s-thumbnail src={b.image ?? undefined} alt={b.title} size="small" />
                      <s-link
                        id={`bundle-${b.id}`}
                        href={`/app/bundles/${b.id.split("/").pop()}`}
                      >
                        {b.title}
                      </s-link>
                    </s-stack>
                  </s-table-cell>
                  <s-table-cell>{b.componentsCount}</s-table-cell>
                  <s-table-cell>{b.price}</s-table-cell>
                  <s-table-cell>{b.compareAtPrice ?? "—"}</s-table-cell>
                  <s-table-cell>
                    <s-badge tone={b.status === "ACTIVE" ? "success" : "neutral"}>
                      {b.status === "ACTIVE" ? "Activo" : b.status === "DRAFT" ? "Borrador" : "Archivado"}
                    </s-badge>
                  </s-table-cell>
                </s-table-row>
              ))}
            </s-table-body>
          </s-table>
        )}
      </s-section>

      <s-section slot="aside" heading="Cómo funciona">
        <s-ordered-list>
          <s-list-item>Crea un bundle y elige los productos que incluye.</s-list-item>
          <s-list-item>Define el precio final. La app crea un producto “bundle” con ese precio.</s-list-item>
          <s-list-item>
            En el editor de tema agrega el bloque <s-text type="strong">“Productos del bundle”</s-text> a la
            plantilla de producto para mostrar cada producto con su imagen.
          </s-list-item>
          <s-list-item>
            Al comprar, el carrito expande el bundle en sus productos (descuenta inventario de cada uno) y cobra el
            precio final.
          </s-list-item>
        </s-ordered-list>
      </s-section>
    </s-page>
  );
}

export const headers: HeadersFunction = (headersArgs) => boundary.headers(headersArgs);
