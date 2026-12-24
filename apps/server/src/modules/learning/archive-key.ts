import type { CollectionRow } from "../collections/service.ts";

/** An archive's name without its date: `khanacademy_en_all_2023-03` is `khanacademy_en_all`. */
export function archiveKey(row: Pick<CollectionRow, "meta">): string | null {
  const kiwix = (row.meta.kiwix ?? {}) as { name?: unknown };
  if (typeof kiwix.name === "string" && kiwix.name.trim()) return kiwix.name.trim().slice(0, 200);
  const bookName = row.meta.zim?.bookName;
  if (typeof bookName !== "string" || !bookName) return null;
  return bookName.replace(/_\d{4}-\d{2}(-\d{2})?$/, "").slice(0, 200);
}
