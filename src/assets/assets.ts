import library from "./library.json";

export type AssetCategory = "data" | "warehouse" | "bi" | "cloud" | "software" | "diagram";
export type AssetKind = "brand" | "line" | "badge";

export interface AssetDef {
  id: string;
  name: string;
  category: AssetCategory;
  kind: AssetKind;
  keywords: string;
  svg: string;
}

export const ASSETS = library as AssetDef[];
export const ASSETS_BY_ID = new Map(ASSETS.map((a) => [a.id, a]));

export const ASSET_CATEGORIES: { id: AssetCategory | "all"; label: string }[] = [
  { id: "all", label: "All" },
  { id: "data", label: "Data" },
  { id: "warehouse", label: "Warehouse" },
  { id: "cloud", label: "Cloud" },
  { id: "bi", label: "BI & Ops" },
  { id: "software", label: "Software" },
  { id: "diagram", label: "Diagram" },
];

export function assetWrapper(asset: AssetDef, color: string, size = 512): string {
  const fill = asset.kind === "brand" ? color : "none";
  const stroke = asset.kind === "line" ? color : "none";
  return (
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" width="${size}" height="${size}" ` +
    `color="${color}" fill="${fill}" stroke="${stroke}" stroke-width="1.75" ` +
    `stroke-linecap="round" stroke-linejoin="round">${asset.svg.replaceAll(
      "currentColor",
      color,
    )}</svg>`
  );
}

const images = new Map<string, HTMLImageElement | null>();
const loading = new Set<string>();
const callbacks = new Map<string, Set<() => void>>();

/**
 * SVG images load asynchronously once per asset/color pair. The engine passes
 * an invalidation callback and redraws when the icon is ready.
 */
export function getAssetImage(
  assetId: string,
  color: string,
  onReady: () => void,
): HTMLImageElement | null {
  const asset = ASSETS_BY_ID.get(assetId);
  if (!asset) return null;
  const key = `${assetId}|${color}`;
  if (images.has(key)) return images.get(key) ?? null;

  let set = callbacks.get(key);
  if (!set) {
    set = new Set();
    callbacks.set(key, set);
  }
  set.add(onReady);

  if (!loading.has(key)) {
    loading.add(key);
    const img = new Image();
    img.decoding = "async";
    img.onload = () => {
      images.set(key, img);
      loading.delete(key);
      const cbs = callbacks.get(key);
      callbacks.delete(key);
      cbs?.forEach((cb) => cb());
    };
    img.onerror = () => {
      images.set(key, null);
      loading.delete(key);
    };
    img.src = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(
      assetWrapper(asset, color),
    )}`;
  }
  return null;
}

export function searchAssets(query: string, category: AssetCategory | "all"): AssetDef[] {
  const q = query.trim().toLowerCase();
  return ASSETS.filter((a) => {
    if (category !== "all" && a.category !== category) return false;
    if (!q) return true;
    return (
      a.name.toLowerCase().includes(q) ||
      a.keywords.includes(q) ||
      a.id.includes(q)
    );
  });
}
