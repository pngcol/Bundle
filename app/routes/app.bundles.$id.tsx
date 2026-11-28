import { useEffect, useMemo, useState } from "react";
import type {
  ActionFunctionArgs,
  HeadersFunction,
  LoaderFunctionArgs,
} from "react-router";
import { redirect, useFetcher, useLoaderData, useNavigate } from "react-router";
import { useAppBridge } from "@shopify/app-bridge-react";
import { boundary } from "@shopify/shopify-app-react-router/server";
import { authenticate } from "../shopify.server";
import {
  deleteBundle,
  getBundle,
  saveBundle,
  type BundleComponentView,
  type SaveBundleInput,
} from "../bundles.server";

const toGid = (id: string) => `gid://shopify/Product/${id}`;

export const loader = async ({ request, params }: LoaderFunctionArgs) => {
  const { admin } = await authenticate.admin(request);
  if (params.id === "new") {
    return {
      bundle: {
        id: null as string | null,
        title: "",
        descriptionHtml: "",
        status: "ACTIVE",
        finalPrice: "",
        components: [] as BundleComponentView[],
      },
    };
  }
  const bundle = await getBundle(admin, toGid(params.id!));
  if (!bundle) throw new Response("Bundle no encontrado", { status: 404 });
  return { bundle: { ...bundle, id: bundle.id as string | null } };
};

export const action = async ({ request, params }: ActionFunctionArgs) => {
  const { admin } = await authenticate.admin(request);
  const form = await request.formData();
  const intent = form.get("intent");

  try {
    if (intent === "delete") {
      await deleteBundle(admin, toGid(params.id!));
      return redirect("/app");
    }

    const payload = JSON.parse(String(form.get("payload"))) as SaveBundleInput;
    const id = await saveBundle(admin, {
      ...payload,
      id: params.id === "new" ? undefined : toGid(params.id!),
    });
    if (params.id === "new") {
      return redirect(`/app/bundles/${id.split("/").pop()}?created=1`);
    }
    return { ok: true as const, error: null };
  } catch (error) {
    return { ok: false as const, error: (error as Error).message };
  }
};

type PickerVariant = {
  id: string;
  title: string;
  price: string;
  image?: { originalSrc?: string; url?: string } | null;
};
type PickerProduct = {
  id: string;
  title: string;
  images?: { originalSrc?: string; url?: string }[];
  variants: PickerVariant[];
};

const money = (n: number) =>
  n.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 });

export default function BundleEditor() {
  const { bundle } = useLoaderData<typeof loader>();
  const fetcher = useFetcher<typeof action>();
  const shopify = useAppBridge();
  const navigate = useNavigate();
  const isNew = !bundle.id;

  const [title, setTitle] = useState(bundle.title);
  const [description, setDescription] = useState(
    bundle.descriptionHtml.replace(/<[^>]+>/g, ""),
  );
  const [status, setStatus] = useState(bundle.status === "DRAFT" ? "DRAFT" : "ACTIVE");
  const [finalPrice, setFinalPrice] = useState(bundle.finalPrice);
  const [components, setComponents] = useState<BundleComponentView[]>(bundle.components);
  const [useComponentImages, setUseComponentImages] = useState(true);

  const saving = fetcher.state !== "idle" && fetcher.formData?.get("intent") === "save";
  const deleting = fetcher.state !== "idle" && fetcher.formData?.get("intent") === "delete";

  useEffect(() => {
    if (new URLSearchParams(window.location.search).get("created")) {
      shopify.toast.show("Bundle creado");
    }
  }, [shopify]);

  useEffect(() => {
    if (fetcher.state !== "idle" || !fetcher.data) return;
    if (fetcher.data.ok) shopify.toast.show("Bundle guardado");
    else if (fetcher.data.error) shopify.toast.show(fetcher.data.error, { isError: true });
  }, [fetcher.state, fetcher.data, shopify]);

  const originalTotal = useMemo(
    () => components.reduce((s, c) => s + c.price * c.quantity, 0),
    [components],
  );
  const priceNumber = Number(finalPrice);
  const savings = originalTotal - (Number.isFinite(priceNumber) ? priceNumber : 0);
  const savingsPct = originalTotal > 0 ? Math.round((savings / originalTotal) * 100) : 0;

  async function pickProducts() {
    const selected = (await shopify.resourcePicker({
      type: "product",
      multiple: true,
      action: "select",
      filter: { variants: true, draft: false, archived: false },
      selectionIds: groupSelection(components),
    })) as unknown as PickerProduct[] | undefined;
    if (!selected) return;

    const next: BundleComponentView[] = [];
    for (const product of selected) {
      const productImage = product.images?.[0]?.originalSrc ?? product.images?.[0]?.url ?? null;
      for (const variant of product.variants) {
        const existing = components.find((c) => c.variantId === variant.id);
        next.push({
          variantId: variant.id,
          productId: product.id,
          productTitle: product.title,
          variantTitle: variant.title,
          image: variant.image?.originalSrc ?? variant.image?.url ?? productImage,
          price: Number(variant.price),
          quantity: existing?.quantity ?? 1,
        });
      }
    }
    setComponents(next);
  }

  function updateQuantity(variantId: string, value: string) {
    const q = Math.max(1, Math.floor(Number(value) || 1));
    setComponents((cs) => cs.map((c) => (c.variantId === variantId ? { ...c, quantity: q } : c)));
  }

  function removeComponent(variantId: string) {
    setComponents((cs) => cs.filter((c) => c.variantId !== variantId));
  }

  function save() {
    const payload: SaveBundleInput = {
      title,
      descriptionHtml: description
        ? description
            .split(/\n{2,}/)
            .map((p) => `<p>${escapeHtml(p).replace(/\n/g, "<br>")}</p>`)
            .join("")
        : "",
      status: status as "ACTIVE" | "DRAFT",
      finalPrice: Number(finalPrice),
      useComponentImages,
      components: components.map((c) => ({
        variantId: c.variantId,
        quantity: c.quantity,
        price: c.price,
        image: c.image,
      })),
    };
    fetcher.submit(
      { intent: "save", payload: JSON.stringify(payload) },
      { method: "POST" },
    );
  }

  function remove() {
    if (!confirm("¿Eliminar este bundle? El producto bundle se borrará de tu tienda.")) return;
    fetcher.submit({ intent: "delete" }, { method: "POST" });
  }

  const canSave =
    title.trim().length > 0 && components.length > 0 && finalPrice !== "" && priceNumber >= 0;

  return (
    <s-page heading={isNew ? "Nuevo bundle" : title || "Bundle"}>
      <s-link slot="breadcrumb-actions" href="/app">
        Bundles
      </s-link>
      <s-button
        slot="primary-action"
        variant="primary"
        onClick={save}
        disabled={!canSave || undefined}
        {...(saving ? { loading: true } : {})}
      >
        Guardar
      </s-button>
      {!isNew && (
        <s-button
          slot="secondary-actions"
          tone="critical"
          onClick={remove}
          {...(deleting ? { loading: true } : {})}
        >
          Eliminar
        </s-button>
      )}

      {fetcher.data && !fetcher.data.ok && fetcher.data.error && (
        <s-banner tone="critical" heading="No se pudo guardar">
          <s-paragraph>{fetcher.data.error}</s-paragraph>
        </s-banner>
      )}

      <s-section heading="Información">
        <s-stack gap="base">
          <s-text-field
            label="Nombre del bundle"
            placeholder="Ej. Kit de inicio"
            value={title}
            onInput={(e) => setTitle(e.currentTarget.value)}
          />
          <s-text-area
            label="Descripción"
            rows={4}
            value={description}
            onInput={(e) => setDescription(e.currentTarget.value)}
          />
        </s-stack>
      </s-section>

      <s-section heading="Productos del bundle">
        <s-stack gap="base">
          {components.length === 0 ? (
            <s-paragraph color="subdued">
              Selecciona los productos que formarán parte del bundle.
            </s-paragraph>
          ) : (
            <s-stack gap="small">
              {components.map((c) => (
                <s-box
                  key={c.variantId}
                  padding="small"
                  borderWidth="base"
                  borderRadius="base"
                >
                  <s-grid gridTemplateColumns="64px 1fr 110px auto" gap="base" alignItems="center">
                    <s-thumbnail src={c.image ?? undefined} alt={c.productTitle} size="base" />
                    <s-stack gap="small-500">
                      <s-text type="strong">{c.productTitle}</s-text>
                      {c.variantTitle && c.variantTitle !== "Default Title" && (
                        <s-text color="subdued">{c.variantTitle}</s-text>
                      )}
                      <s-text color="subdued">
                        {money(c.price)} c/u · Subtotal {money(c.price * c.quantity)}
                      </s-text>
                    </s-stack>
                    <s-number-field
                      label="Cantidad"
                      labelAccessibilityVisibility="exclusive"
                      min={1}
                      step={1}
                      value={String(c.quantity)}
                      onInput={(e) =>
                        updateQuantity(c.variantId, e.currentTarget.value)
                      }
                    />
                    <s-button
                      variant="tertiary"
                      icon="delete"
                      accessibilityLabel={`Quitar ${c.productTitle}`}
                      onClick={() => removeComponent(c.variantId)}
                    />
                  </s-grid>
                </s-box>
              ))}
            </s-stack>
          )}
          <s-stack direction="inline" gap="base">
            <s-button onClick={pickProducts} icon="plus">
              {components.length ? "Agregar / cambiar productos" : "Seleccionar productos"}
            </s-button>
          </s-stack>
        </s-stack>
      </s-section>

      <s-section heading="Precio">
        <s-stack gap="base">
          <s-money-field
            label="Precio final del bundle"
            value={finalPrice}
            min={0}
            onInput={(e) => setFinalPrice(e.currentTarget.value)}
            details="Este es el precio que pagará el cliente por todo el bundle."
          />
          <s-box padding="base" background="subdued" borderRadius="base">
            <s-stack gap="small-300">
              <s-stack direction="inline" justifyContent="space-between">
                <s-text>Valor de los productos por separado</s-text>
                <s-text>{money(originalTotal)}</s-text>
              </s-stack>
              <s-stack direction="inline" justifyContent="space-between">
                <s-text>Precio del bundle</s-text>
                <s-text type="strong">{finalPrice === "" ? "—" : money(priceNumber)}</s-text>
              </s-stack>
              {finalPrice !== "" && originalTotal > 0 && (
                <s-stack direction="inline" justifyContent="space-between">
                  <s-text>{savings >= 0 ? "Ahorro del cliente" : "Recargo"}</s-text>
                  <s-badge tone={savings >= 0 ? "success" : "warning"}>
                    {money(Math.abs(savings))} ({Math.abs(savingsPct)}%)
                  </s-badge>
                </s-stack>
              )}
            </s-stack>
          </s-box>
        </s-stack>
      </s-section>

      <s-section slot="aside" heading="Estado">
        <s-select
          label="Estado"
          value={status}
          onChange={(e) => setStatus(e.currentTarget.value)}
        >
          <s-option value="ACTIVE">Activo</s-option>
          <s-option value="DRAFT">Borrador</s-option>
        </s-select>
      </s-section>

      {isNew && (
        <s-section slot="aside" heading="Imágenes">
          <s-checkbox
            label="Usar las imágenes de los productos como imágenes del bundle"
            checked={useComponentImages || undefined}
            onChange={(e) => setUseComponentImages(e.currentTarget.checked)}
          />
        </s-section>
      )}

      {!isNew && (
        <s-section slot="aside" heading="Producto en Shopify">
          <s-stack gap="small">
            <s-paragraph>
              El bundle es un producto normal de tu tienda. Puedes editar imágenes, SEO y colecciones desde el admin.
            </s-paragraph>
            <s-button
              variant="secondary"
              onClick={() =>
                shopify.intents?.invoke?.("edit:shopify/Product", { value: bundle.id! })
              }
            >
              Abrir producto
            </s-button>
            <s-button variant="tertiary" onClick={() => navigate("/app")}>
              Volver a bundles
            </s-button>
          </s-stack>
        </s-section>
      )}
    </s-page>
  );
}

function groupSelection(components: BundleComponentView[]) {
  const map = new Map<string, string[]>();
  for (const c of components) {
    map.set(c.productId, [...(map.get(c.productId) ?? []), c.variantId]);
  }
  return Array.from(map, ([id, variantIds]) => ({
    id,
    variants: variantIds.map((v) => ({ id: v })),
  }));
}

function escapeHtml(s: string) {
  return s.replace(/[&<>"']/g, (ch) =>
    ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[ch]!,
  );
}

export const headers: HeadersFunction = (headersArgs) => boundary.headers(headersArgs);
