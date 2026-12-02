export const readerAliasPattern = /^[A-Za-z0-9._-]{3,128}$/;

export function personalAlias(first: string, last: string, company: string, city: string): string {
  const parts = [first, last, company, city].map(part => part.trim()
    .replace(/ä/g, "ae").replace(/Ä/g, "Ae").replace(/ö/g, "oe").replace(/Ö/g, "Oe")
    .replace(/ü/g, "ue").replace(/Ü/g, "Ue").replace(/ß/g, "ss").replace(/ẞ/g, "SS")
    .normalize("NFKD").replace(/\p{M}/gu, "").replace(/[^A-Za-z0-9]+/g, "-")
    .slice(0, 29).replace(/^-+|-+$/g, ""));
  return parts.every(Boolean) ? parts.join(".") : "";
}
