import { useEffect, useState } from "react";
import type {
  ActionFunctionArgs,
  HeadersFunction,
  LoaderFunctionArgs,
} from "react-router";
import { useFetcher, useLoaderData, useNavigate } from "react-router";
import { useAppBridge } from "@shopify/app-bridge-react";
import { boundary } from "@shopify/shopify-app-react-router/server";
import { authenticate } from "../shopify.server";
import { deleteBundle, ensureSetup, listBundles } from "../bundles.server";

export const loader = async ({ request }: LoaderFunctionArgs) => {
  const { admin } = await authenticate.admin(request);
  const [, bundles] = await Promise.all([
    ensureSetup(admin),
    listBundles(admin),
  ]);
  return { bundles };
};

export const action = async ({ request }: ActionFunctionArgs) => {
  const { admin } = await authenticate.admin(request);
  const form = await request.formData();
  const ids = form.getAll("id").map(String);
  const errors: string[] = [];
  for (const id of ids) {
    try {
      await deleteBundle(admin, id);
    } catch (error) {
      errors.push((error as Error).message);
    }
  }
  return { deleted: ids.length - errors.length, errors };
};

const money = (value: string | null) =>
  value === null
    ? "—"
    : Number(value).toLocaleString(undefined, {
        minimumFractionDigits: 2,
        maximumFractionDigits: 2,
      });

export default function BundlesIndex() {
  const { bundles } = useLoaderData<typeof loader>();
  const navigate = useNavigate();
  const fetcher = useFetcher<typeof action>();
  const shopify = useAppBridge();
  const [selected, setSelected] = useState<string[]>([]);
  const deleting = fetcher.state !== "idle";

  useEffect(() => {
    if (fetcher.state !== "idle" || !fetcher.data) return;
    if (fetcher.data.errors.length) {
      shopify.toast.show(fetcher.data.errors.join("; "), { isError: true });
    } else {
      shopify.toast.show(
        fetcher.data.deleted === 1
          ? "Bundle eliminado"
          : `${fetcher.data.deleted} bundles eliminados`,
      );
    }
  }, [fetcher.state, fetcher.data, shopify]);

  // Quitar de la selección los bundles que ya no existen.
  const visibleSelected = selected.filter((id) =>
    bundles.some((b) => b.id === id),
  );
  const allSelected =
    bundles.length > 0 && visibleSelected.length === bundles.length;

  const toggle = (id: string, checked: boolean) =>
    setSelected((list) =>
      checked ? [...new Set([...list, id])] : list.filter((x) => x !== id),
    );

  function removeSelected() {
    const count = visibleSelected.length;
    if (
      !confirm(
        count === 1
          ? "¿Eliminar el bundle seleccionado? El producto se borrará de tu tienda."
          : `¿Eliminar ${count} bundles? Los productos se borrarán de tu tienda.`,
      )
    )
      return;
    const form = new FormData();
    for (const id of visibleSelected) form.append("id", id);
    fetcher.submit(form, { method: "POST" });
    setSelected([]);
  }

  return (
    <s-page heading="Bundles">
      <s-button
        slot="primary-action"
        variant="primary"
        onClick={() => navigate("/app/bundles/new")}
      >
        Crear bundle
      </s-button>

      <s-section padding="none">
        {bundles.length === 0 ? (
          <s-box padding="large">
            <s-stack gap="base" alignItems="center">
              <s-heading>Aún no tienes bundles</s-heading>
              <s-paragraph>
                Agrupa varios productos en uno solo, muestra cada producto con
                su imagen y ponle un precio final.
              </s-paragraph>
              <s-button
                variant="primary"
                onClick={() => navigate("/app/bundles/new")}
              >
                Crear mi primer bundle
              </s-button>
            </s-stack>
          </s-box>
        ) : (
          <s-stack gap="none">
            {visibleSelected.length > 0 && (
              <s-box padding="small base">
                <s-stack
                  direction="inline"
                  gap="base"
                  alignItems="center"
                  justifyContent="space-between"
                >
                  <s-text>
                    {visibleSelected.length === 1
                      ? "1 seleccionado"
                      : `${visibleSelected.length} seleccionados`}
                  </s-text>
                  <s-button
                    tone="critical"
                    icon="delete"
                    onClick={removeSelected}
                    {...(deleting ? { loading: true } : {})}
                  >
                    Eliminar seleccionados
                  </s-button>
                </s-stack>
              </s-box>
            )}
            <s-table>
              <s-table-header-row>
                <s-table-header>
                  <s-checkbox
                    accessibilityLabel="Seleccionar todos"
                    checked={allSelected || undefined}
                    onChange={(e) =>
                      setSelected(
                        e.currentTarget.checked ? bundles.map((b) => b.id) : [],
                      )
                    }
                  />
                </s-table-header>
                <s-table-header listSlot="primary">Bundle</s-table-header>
                <s-table-header>Productos</s-table-header>
                <s-table-header format="currency">Precio final</s-table-header>
                <s-table-header format="currency">
                  Valor por separado
                </s-table-header>
                <s-table-header>Estado</s-table-header>
                <s-table-header>Acciones</s-table-header>
              </s-table-header-row>
              <s-table-body>
                {bundles.map((b) => (
                  <s-table-row key={b.id}>
                    <s-table-cell>
                      <s-checkbox
                        accessibilityLabel={`Seleccionar ${b.title}`}
                        checked={visibleSelected.includes(b.id) || undefined}
                        onChange={(e) => toggle(b.id, e.currentTarget.checked)}
                      />
                    </s-table-cell>
                    <s-table-cell>
                      <s-stack
                        direction="inline"
                        gap="small"
                        alignItems="center"
                      >
                        <s-thumbnail
                          src={b.image ?? undefined}
                          alt={b.title}
                          size="small"
                        />
                        <s-link href={`/app/bundles/${b.id.split("/").pop()}`}>
                          {b.title}
                        </s-link>
                      </s-stack>
                    </s-table-cell>
                    <s-table-cell>{b.componentsCount}</s-table-cell>
                    <s-table-cell>{money(b.price)}</s-table-cell>
                    <s-table-cell>{money(b.compareAtPrice)}</s-table-cell>
                    <s-table-cell>
                      <s-stack direction="inline" gap="small-200">
                        <s-badge
                          tone={b.status === "ACTIVE" ? "success" : "neutral"}
                        >
                          {b.status === "ACTIVE"
                            ? "Activo"
                            : b.status === "DRAFT"
                              ? "Borrador"
                              : "Archivado"}
                        </s-badge>
                        {!b.available && (
                          <s-badge tone="warning">No disponible</s-badge>
                        )}
                      </s-stack>
                    </s-table-cell>
                    <s-table-cell>
                      <s-link
                        href={`/app/bundles/new?from=${b.id.split("/").pop()}`}
                      >
                        Duplicar
                      </s-link>
                    </s-table-cell>
                  </s-table-row>
                ))}
              </s-table-body>
            </s-table>
          </s-stack>
        )}
      </s-section>

      <s-section slot="aside" heading="Cómo funciona">
        <s-ordered-list>
          <s-list-item>
            Crea un bundle y elige los productos que incluye. Si eliges varias
            variantes de un producto (p. ej. sabores), el cliente escoge cuál
            quiere.
          </s-list-item>
          <s-list-item>
            Define el precio final. La app crea un producto “bundle” con ese
            precio.
          </s-list-item>
          <s-list-item>
            En el editor de tema agrega el bloque{" "}
            <s-text type="strong">“Productos del bundle”</s-text> a la plantilla
            de producto para mostrar cada producto con su imagen.
          </s-list-item>
          <s-list-item>
            Shopify cobra el precio final y, en el pedido, divide el bundle en
            sus productos y descuenta el inventario de cada uno.
          </s-list-item>
        </s-ordered-list>
      </s-section>
    </s-page>
  );
}

export const headers: HeadersFunction = (headersArgs) =>
  boundary.headers(headersArgs);
