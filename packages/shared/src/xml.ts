/**
 * Text made safe to put inside an XML element or a quoted attribute: the five characters
 * XML reserves become entities, and the characters XML 1.0 cannot hold at all are
 * dropped. The one rule, for GPX and KML files, CardDAV answers and drawn SVG alike.
 */
export function escapeXml(value: string): string {
  return (
    value
      // biome-ignore lint/suspicious/noControlCharactersInRegex: removing control characters is the point
      .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\ufffe\uffff]/g, "")
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;")
      .replace(/'/g, "&apos;")
  );
}
