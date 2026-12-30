import { useEffect, useMemo, useState } from "react";
import type {
  ActionFunctionArgs,
  HeadersFunction,
  LoaderFunctionArgs,
} from "react-router";
import {
  redirect,
  useFetcher,
  useLoaderData,
  useLocation,
  useNavigate,
} from "react-router";
import { useAppBridge } from "@shopify/app-bridge-react";
import { boundary } from "@shopify/shopify-app-react-router/server";
import { authenticate } from "../shopify.server";
import {
  deleteBundle,
  getBundle,
  saveBundle,
  type BundleItem,
  type SaveBundleInput,
} from "../bundles.server";
import {
  MAX_CHOICE_ITEMS,
  MAX_COMBINATIONS,
  choiceCount,
  referencePrice,
} from "../bundles.shared";

const toGid = (id: string) => `gid://shopify/Product/${id}`;

export const loader = async ({ request, params }: LoaderFunctionArgs) => {
  const { admin } = await authenticate.admin(request);
  if (params.id === "new") {
    // Duplicar: un bundle nuevo con todo copiado de otro.
    const from = new URL(request.url).searchParams.get("from");
    if (from && /^\d+$/.test(from)) {
      const source = await getBundle(admin, toGid(from));
      if (source) {
        return {
          bundle: {
            ...source,
            id: null as string | null,
            title: `${source.title} (copia)`,
            media: [] as { id: string; url: string }[],
          },
          copiedImage: source.image,
        };
      }
    }
    return {
      copiedImage: null as string | null,
      bundle: {
        id: null as string | null,
        title: "",
        descriptionHtml: "",
        status: "ACTIVE",
        available: true,
        finalPrice: "",
        image: null as string | null,
        media: [] as { id: string; url: string }[],
        items: [] as BundleItem[],
      },
    };
  }
  const bundle = await getBundle(admin, toGid(params.id!));
  if (!bundle) throw new Response("Bundle no encontrado", { status: 404 });
  return {
    bundle: { ...bundle, id: bundle.id as string | null },
    copiedImage: null as string | null,
  };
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
    const image = form.get("image");
    const { productId, warning } = await saveBundle(
      admin,
      { ...payload, id: params.id === "new" ? undefined : toGid(params.id!) },
      image instanceof File ? image : null,
    );
    if (params.id === "new") {
      const query = new URLSearchParams({ created: "1" });
      if (warning) query.set("warning", warning);
      return redirect(`/app/bundles/${productId.split("/").pop()}?${query}`);
    }
    return { ok: true as const, error: null, warning };
  } catch (error) {
    return {
      ok: false as const,
      error: (error as Error).message,
      warning: null,
    };
  }
};

type PickerImage = { originalSrc?: string; url?: string } | null | undefined;
type PickerVariant = {
  id: string;
  title: string;
  price: string;
  compareAtPrice?: string | null;
  image?: PickerImage;
};
type PickerProduct = {
  id: string;
  title: string;
  images?: PickerImage[];
  options?: { name: string }[];
  variants: PickerVariant[];
};

const imgUrl = (img: PickerImage) => img?.originalSrc ?? img?.url ?? null;

const money = (n: number) =>
  n.toLocaleString(undefined, {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });

const isDefaultTitle = (t: string) => !t || t === "Default Title";

export default function BundleRoute() {
  // Clave por URL: al ir de un bundle a su copia el formulario se reinicia.
  const location = useLocation();
  return <BundleEditor key={location.pathname + location.search} />;
}

function BundleEditor() {
  const { bundle, copiedImage } = useLoaderData<typeof loader>();
  const fetcher = useFetcher<typeof action>();
  const shopify = useAppBridge();
  const navigate = useNavigate();
  const isNew = !bundle.id;

  const [title, setTitle] = useState(bundle.title);
  const [description, setDescription] = useState(
    bundle.descriptionHtml.replace(/<[^>]+>/g, ""),
  );
  const [status, setStatus] = useState(
    bundle.status === "DRAFT" ? "DRAFT" : "ACTIVE",
  );
  const [available, setAvailable] = useState(bundle.available !== false);
  const [finalPrice, setFinalPrice] = useState(bundle.finalPrice);
  const [items, setItems] = useState<BundleItem[]>(bundle.items);
  const [useComponentImages, setUseComponentImages] = useState(true);
  const [imageFile, setImageFile] = useState<File | null>(null);
  // Portada elegida entre imágenes ya subidas.
  const [cover, setCover] = useState<{
    mediaId?: string;
    url: string;
  } | null>(copiedImage ? { url: copiedImage } : null);

  const imagePreview = useMemo(
    () => (imageFile ? URL.createObjectURL(imageFile) : null),
    [imageFile],
  );
  useEffect(
    () => () => {
      if (imagePreview) URL.revokeObjectURL(imagePreview);
    },
    [imagePreview],
  );

  const saving =
    fetcher.state !== "idle" && fetcher.formData?.get("intent") === "save";
  const deleting =
    fetcher.state !== "idle" && fetcher.formData?.get("intent") === "delete";

  useEffect(() => {
    const query = new URLSearchParams(window.location.search);
    if (query.get("warning")) {
      shopify.toast.show(query.get("warning")!, { isError: true });
    } else if (query.get("created")) {
      shopify.toast.show("Bundle creado");
    }
  }, [shopify]);

  useEffect(() => {
    if (fetcher.state !== "idle" || !fetcher.data) return;
    if (fetcher.data.ok) {
      shopify.toast.show(fetcher.data.warning ?? "Bundle guardado", {
        isError: Boolean(fetcher.data.warning),
      });
      // eslint-disable-next-line react-hooks/set-state-in-effect -- limpiar el archivo ya subido
      setImageFile(null);
      setCover(null);
    } else if (fetcher.data.error) {
      shopify.toast.show(fetcher.data.error, { isError: true });
    }
  }, [fetcher.state, fetcher.data, shopify]);

  // Valor por separado: el más barato de cada producto elegible.
  const originalTotal = useMemo(
    () =>
      items.reduce(
        (s, i) => s + Math.min(...i.variants.map(referencePrice)) * i.quantity,
        0,
      ),
    [items],
  );
  const hasPriceRange = items.some(
    (i) => new Set(i.variants.map(referencePrice)).size > 1,
  );
  const choiceItemsCount = items.filter((i) => i.variants.length > 1).length;
  const combinations = items.reduce(
    (n, i) =>
      i.variants.length > 1
        ? n * choiceCount(i.variants.length, i.quantity, i.perUnit)
        : n,
    1,
  );
  const priceNumber = Number(finalPrice);
  const savings =
    originalTotal - (Number.isFinite(priceNumber) ? priceNumber : 0);
  const savingsPct =
    originalTotal > 0 ? Math.round((savings / originalTotal) * 100) : 0;

  async function pickProducts() {
    const selected = (await shopify.resourcePicker({
      type: "product",
      multiple: true,
      action: "select",
      filter: { variants: true, draft: false, archived: false },
      // Un producto repetido aparece una sola vez en el selector.
      selectionIds: Array.from(
        items
          .reduce((m, i) => {
            const ids = m.get(i.productId) ?? new Set<string>();
            for (const v of i.variants) ids.add(v.variantId);
            return m.set(i.productId, ids);
          }, new Map<string, Set<string>>())
          .entries(),
        ([id, ids]) => ({
          id,
          variants: Array.from(ids, (vid) => ({ id: vid })),
        }),
      ),
    })) as unknown as PickerProduct[] | undefined;
    if (!selected) return;

    const fromPicker = (product: PickerProduct, existing?: BundleItem) => {
      const productImage = imgUrl(product.images?.[0]);
      const options = (product.options ?? []).filter((o) => o.name !== "Title");
      return {
        productId: product.id,
        productTitle: product.title,
        image: productImage,
        quantity: existing?.quantity ?? 1,
        perUnit: existing?.perUnit ?? false,
        optionName:
          existing?.optionName ??
          (options.length === 1 ? options[0].name : product.title),
        variants: product.variants.map((v) => ({
          variantId: v.id,
          title: v.title,
          price: Number(v.price),
          compareAtPrice: v.compareAtPrice ? Number(v.compareAtPrice) : null,
          image: imgUrl(v.image) ?? productImage,
        })),
      };
    };
    const byId = new Map(selected.map((p) => [p.id, p]));
    // Se conservan el orden y los repetidos; los productos nuevos van al final.
    const kept = items
      .filter((i) => byId.has(i.productId))
      .map((i) => fromPicker(byId.get(i.productId)!, i));
    const added = selected
      .filter((p) => !items.some((i) => i.productId === p.id))
      .map((p) => fromPicker(p));
    setItems([...kept, ...added]);
  }

  const updateItem = (index: number, patch: Partial<BundleItem>) =>
    setItems((list) =>
      list.map((i, n) => (n === index ? { ...i, ...patch } : i)),
    );

  const duplicateItem = (index: number) =>
    setItems((list) => [
      ...list.slice(0, index + 1),
      { ...list[index], quantity: 1 },
      ...list.slice(index + 1),
    ]);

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
      available,
      finalPrice: Number(finalPrice),
      useComponentImages,
      items,
      cover: cover
        ? cover.mediaId
          ? { mediaId: cover.mediaId }
          : { url: cover.url }
        : null,
    };
    const form = new FormData();
    form.append("intent", "save");
    form.append("payload", JSON.stringify(payload));
    if (imageFile) form.append("image", imageFile);
    fetcher.submit(form, { method: "POST", encType: "multipart/form-data" });
  }

  function remove() {
    if (
      !confirm(
        "¿Eliminar este bundle? El producto bundle se borrará de tu tienda.",
      )
    )
      return;
    fetcher.submit({ intent: "delete" }, { method: "POST" });
  }

  const tooManyChoices = choiceItemsCount > MAX_CHOICE_ITEMS;
  const canSave =
    title.trim().length > 0 &&
    items.length > 0 &&
    finalPrice !== "" &&
    priceNumber >= 0 &&
    !tooManyChoices &&
    combinations <= MAX_COMBINATIONS;

  const currentImage = imagePreview ?? cover?.url ?? bundle.image;

  // Imágenes para elegir portada: las del bundle y las de sus productos.
  const componentImages = Array.from(
    new Set(items.map((i) => i.image).filter((u): u is string => Boolean(u))),
  );
  const isCover = (url: string, mediaId?: string) =>
    !imageFile &&
    (cover
      ? mediaId
        ? cover.mediaId === mediaId
        : !cover.mediaId && cover.url === url
      : Boolean(mediaId) && bundle.media[0]?.id === mediaId);
  const coverOption = (url: string, mediaId?: string) => (
    <s-clickable
      key={mediaId ?? url}
      onClick={() => {
        setImageFile(null);
        setCover({ mediaId, url });
      }}
      accessibilityLabel="Usar como portada"
      borderRadius="base"
      borderWidth={isCover(url, mediaId) ? "large" : "base"}
      borderColor={isCover(url, mediaId) ? "strong" : "subdued"}
      padding="small-500"
    >
      <s-image src={url} alt="" aspectRatio="1/1" objectFit="contain" />
    </s-clickable>
  );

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
          onClick={() =>
            navigate(`/app/bundles/new?from=${bundle.id!.split("/").pop()}`)
          }
        >
          Duplicar
        </s-button>
      )}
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
          <s-paragraph color="subdued">
            Si eliges varias variantes de un producto (por ejemplo varios
            sabores), el cliente podrá escoger cuál quiere en la tienda. Para
            incluir el mismo producto dos veces con elecciones distintas (p. ej.
            2 proteínas de sabores diferentes), usa el botón de duplicar.
          </s-paragraph>
          {items.length > 0 && (
            <s-stack gap="small">
              {items.map((item, index) => {
                const isChoice = item.variants.length > 1;
                const prices = item.variants.map(referencePrice);
                const minPrice = Math.min(...prices);
                return (
                  <s-box
                    key={`${item.productId}-${index}`}
                    padding="small"
                    borderWidth="base"
                    borderRadius="base"
                  >
                    <s-stack gap="small">
                      <s-grid
                        gridTemplateColumns="64px 1fr 110px auto auto"
                        gap="base"
                        alignItems="center"
                      >
                        <s-thumbnail
                          src={item.image ?? undefined}
                          alt={item.productTitle}
                          size="base"
                        />
                        <s-stack gap="small-500">
                          <s-text type="strong">{item.productTitle}</s-text>
                          {!isChoice &&
                            !isDefaultTitle(item.variants[0].title) && (
                              <s-text color="subdued">
                                {item.variants[0].title}
                              </s-text>
                            )}
                          <s-text color="subdued">
                            {new Set(prices).size > 1 ? "Desde " : ""}
                            {money(minPrice)} c/u
                          </s-text>
                        </s-stack>
                        <s-number-field
                          label="Cantidad"
                          labelAccessibilityVisibility="exclusive"
                          min={1}
                          step={1}
                          value={String(item.quantity)}
                          onInput={(e) =>
                            updateItem(index, {
                              quantity: Math.max(
                                1,
                                Math.floor(Number(e.currentTarget.value) || 1),
                              ),
                            })
                          }
                        />
                        <s-button
                          variant="tertiary"
                          icon="duplicate"
                          accessibilityLabel={`Agregar otro ${item.productTitle}`}
                          onClick={() => duplicateItem(index)}
                        />
                        <s-button
                          variant="tertiary"
                          icon="delete"
                          accessibilityLabel={`Quitar ${item.productTitle}`}
                          onClick={() =>
                            setItems((list) =>
                              list.filter((_, n) => n !== index),
                            )
                          }
                        />
                      </s-grid>
                      {isChoice && (
                        <s-box
                          padding="small"
                          background="subdued"
                          borderRadius="base"
                        >
                          <s-stack gap="small">
                            <s-text-field
                              label="El cliente elige (nombre de la opción)"
                              value={item.optionName}
                              placeholder="Ej. Sabor"
                              onInput={(e) =>
                                updateItem(index, {
                                  optionName: e.currentTarget.value,
                                })
                              }
                            />
                            {item.quantity > 1 && (
                              <s-checkbox
                                label={`El cliente elige cada una de las ${item.quantity} unidades por separado`}
                                details="Ej. 4 barras: 2 de chocolate, 1 de vainilla y 1 de fresa. En la tienda verá un selector por unidad."
                                checked={item.perUnit || undefined}
                                onChange={(e) =>
                                  updateItem(index, {
                                    perUnit: e.currentTarget.checked,
                                  })
                                }
                              />
                            )}
                            <s-stack direction="inline" gap="small-300">
                              {item.variants.map((v) => (
                                <s-badge key={v.variantId}>{v.title}</s-badge>
                              ))}
                            </s-stack>
                          </s-stack>
                        </s-box>
                      )}
                    </s-stack>
                  </s-box>
                );
              })}
            </s-stack>
          )}
          {tooManyChoices && (
            <s-banner tone="critical">
              Máximo {MAX_CHOICE_ITEMS} productos con opción a elegir. Deja una
              sola variante en los demás.
            </s-banner>
          )}
          {combinations > MAX_COMBINATIONS && (
            <s-banner tone="critical">
              Son {combinations} combinaciones y el máximo es {MAX_COMBINATIONS}
              . Quita algunas variantes (sabores) o desmarca la elección por
              unidad.
            </s-banner>
          )}
          {choiceItemsCount > 0 &&
            !tooManyChoices &&
            combinations <= MAX_COMBINATIONS && (
              <s-text color="subdued">
                Se crearán {combinations} combinaciones (variantes del bundle).
              </s-text>
            )}
          <s-stack direction="inline" gap="base">
            <s-button onClick={pickProducts} icon="plus">
              {items.length
                ? "Agregar / cambiar productos y variantes"
                : "Seleccionar productos"}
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
            details="Este es el precio que pagará el cliente por todo el bundle, sin importar las variantes que elija."
          />
          <s-box padding="base" background="subdued" borderRadius="base">
            <s-stack gap="small-300">
              <s-stack direction="inline" justifyContent="space-between">
                <s-text>
                  Valor de los productos por separado
                  {hasPriceRange ? " (desde)" : ""}
                </s-text>
                <s-text>{money(originalTotal)}</s-text>
              </s-stack>
              <s-stack direction="inline" justifyContent="space-between">
                <s-text>Precio del bundle</s-text>
                <s-text type="strong">
                  {finalPrice === "" ? "—" : money(priceNumber)}
                </s-text>
              </s-stack>
              {finalPrice !== "" && originalTotal > 0 && (
                <s-stack direction="inline" justifyContent="space-between">
                  <s-text>
                    {savings >= 0 ? "Ahorro del cliente" : "Recargo"}
                  </s-text>
                  <s-badge tone={savings >= 0 ? "success" : "warning"}>
                    {money(Math.abs(savings))} ({Math.abs(savingsPct)}%)
                  </s-badge>
                </s-stack>
              )}
            </s-stack>
          </s-box>
        </s-stack>
      </s-section>

      <s-section slot="aside" heading="Imagen del bundle">
        <s-stack gap="base">
          {currentImage && (
            <s-image
              src={currentImage}
              alt="Imagen del bundle"
              aspectRatio="1/1"
              objectFit="contain"
              borderRadius="base"
            />
          )}
          {(bundle.media.length > 0 || componentImages.length > 0) && (
            <s-stack gap="small-300">
              <s-text type="strong">Elegir una imagen ya subida</s-text>
              <s-grid gridTemplateColumns="repeat(4, 1fr)" gap="small-300">
                {bundle.media.map((m) => coverOption(m.url, m.id))}
                {componentImages.map((url) => coverOption(url))}
              </s-grid>
              {cover && (
                <s-text color="subdued">
                  {cover.mediaId
                    ? "Será la portada al guardar."
                    : "Se agregará al bundle como portada al guardar."}
                </s-text>
              )}
            </s-stack>
          )}
          <s-drop-zone
            label={currentImage ? "O subir una nueva" : "Subir imagen"}
            accept="image/*"
            onChange={(e) => {
              setCover(null);
              setImageFile(e.currentTarget.files[0] ?? null);
            }}
          />
          {imageFile && (
            <s-text color="subdued">
              {imageFile.name} · se subirá al guardar
            </s-text>
          )}
          {isNew && (
            <s-checkbox
              label="Agregar también las imágenes de los productos"
              checked={useComponentImages || undefined}
              onChange={(e) => setUseComponentImages(e.currentTarget.checked)}
            />
          )}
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
        <s-checkbox
          label="Disponible para la venta"
          details={
            available
              ? "Se puede comprar mientras haya stock de sus productos."
              : "Saldrá agotado en la tienda aunque haya stock de sus productos."
          }
          checked={available || undefined}
          onChange={(e) => setAvailable(e.currentTarget.checked)}
        />
      </s-section>

      {!isNew && (
        <s-section slot="aside" heading="Producto en Shopify">
          <s-stack gap="small">
            <s-paragraph>
              El bundle es un producto de tu tienda. Puedes editar más imágenes,
              SEO y colecciones desde el admin.
            </s-paragraph>
            <s-button
              variant="secondary"
              onClick={() =>
                shopify.intents?.invoke?.("edit:shopify/Product", {
                  value: bundle.id!,
                })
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

function escapeHtml(s: string) {
  return s.replace(
    /[&<>"']/g,
    (ch) =>
      ({
        "&": "&amp;",
        "<": "&lt;",
        ">": "&gt;",
        '"': "&quot;",
        "'": "&#39;",
      })[ch]!,
  );
}

export const headers: HeadersFunction = (headersArgs) =>
  boundary.headers(headersArgs);
