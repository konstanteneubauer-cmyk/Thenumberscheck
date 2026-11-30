/**
 * Download Lovable-managed images for the self-hosted GitHub Pages build.
 * The original app and its asset pointers are left unchanged.
 */
import { readdir, readFile, mkdir, writeFile, copyFile } from "node:fs/promises";
import path from "node:path";

const root = process.cwd();
const assetDirectory = path.join(root, "src", "assets");
const publicDirectory = path.join(root, "public");
const sources = [
  "https://thenumberscheck.lovable.app",
  "https://screenshot-studio-duo.lovable.app",
];

for (const filename of (await readdir(assetDirectory)).filter(f => f.endsWith(".asset.json"))) {
  const descriptor = JSON.parse(await readFile(path.join(assetDirectory, filename), "utf8"));
  if (!descriptor.url?.startsWith("/__l5e/")) continue;
  const destination = path.join(publicDirectory, descriptor.url.replace(/^\//, ""));
  await mkdir(path.dirname(destination), { recursive: true });

  let downloaded = false;
  for (const host of sources) {
    try {
      const response = await fetch(host + descriptor.url, { signal: AbortSignal.timeout(15000) });
      if (!response.ok) continue;
      const mime = response.headers.get("content-type") ?? "";
      if (!mime.startsWith("image/")) continue;
      const bytes = Buffer.from(await response.arrayBuffer());
      if (bytes.length < 100) continue;
      await writeFile(destination, bytes);
      console.log("Downloaded branded asset:", filename, "from", host);
      downloaded = true;
      break;
    } catch (error) {
      console.warn("Asset source unavailable:", host, String(error));
    }
  }

  if (!downloaded) {
    // Preserve a working image instead of displaying a broken-image symbol.
    // Replace this fallback with the original asset before using the demo commercially.
    await copyFile(path.join(publicDirectory, "favicon.png"), destination);
    console.warn("Using favicon fallback for", filename);
  }
}
