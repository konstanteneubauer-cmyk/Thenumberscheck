// Tesseract requests the fixed file name "eng.traineddata.gz".
// Keep Vite's cache-busting hash on its directory instead of the file.
export function meterOcrAssets(asset: { names: readonly string[] }) {
  return asset.names.includes("eng.traineddata.gz")
    ? "assets/ocr-[hash]/[name][extname]"
    : "assets/[name]-[hash][extname]";
}
