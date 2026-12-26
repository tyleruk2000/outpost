/** Where Outpost keeps its own copy of a file sent to it through the import form, under a storage location. */
export const UPLOADED_IMPORTS = "collections/reference/imports";

/**
 * Whether a set's file is Outpost's to delete: one it downloaded, or its copy of a file sent to it. A file the person
 * imported from a storage location is theirs and stays where it is. Shared by the reference layers and Offline maps.
 */
export function fileIsOutposts(row: { relPath: string }, meta: { origin: "download" | "import" }): boolean {
  return meta.origin === "download" || row.relPath.startsWith(`${UPLOADED_IMPORTS}/`);
}
