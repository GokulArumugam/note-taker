import type { AssetDef } from "./assets";

export function AssetGlyph({
  asset,
  size = 22,
  strokeWidth = 1.7,
}: {
  asset: AssetDef;
  size?: number;
  strokeWidth?: number;
}) {
  return (
    <svg
      viewBox="0 0 24 24"
      width={size}
      height={size}
      fill={asset.kind === "brand" ? "currentColor" : "none"}
      stroke={asset.kind === "line" ? "currentColor" : "none"}
      strokeWidth={strokeWidth}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      dangerouslySetInnerHTML={{ __html: asset.svg }}
    />
  );
}
