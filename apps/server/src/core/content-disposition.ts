/**
 * `Content-Disposition` with the file name in both forms: a plain ASCII fallback for
 * old clients and the RFC 5987 `filename*` that carries any Unicode name exactly.
 * Every download route uses this one, so a name with accents, quotes or a line break
 * can neither be lost nor end the header early.
 */
export function contentDisposition(kind: "inline" | "attachment", fileName: string): string {
  const fallback = fileName.replace(/[^\x20-\x7e]/g, "_").replace(/["\\]/g, "_");
  // encodeURIComponent leaves a few characters that the header syntax (RFC 5987) does not allow bare.
  const encoded = encodeURIComponent(fileName).replace(/['()*]/g, (char) => `%${char.charCodeAt(0).toString(16).toUpperCase()}`);
  return `${kind}; filename="${fallback}"; filename*=UTF-8''${encoded}`;
}
