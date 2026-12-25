/**
 * Dropping map files (GPX, KML, KMZ, GeoJSON) on the map: whether files are held over it, and handing them to the
 * import dialog, which names any that are not map files. The same import is a button in the Routes tab.
 */
import { type DragEvent, useState } from "react";
import { notify } from "@/lib/notify";
import { isMapFile } from "./lib/map-files";

export function useMapDrop({ onFiles }: { onFiles: (files: File[]) => void }) {
  const [dropping, setDropping] = useState(false);

  const hasFiles = (event: DragEvent) => [...event.dataTransfer.types].includes("Files");
  const onDrop = (event: DragEvent) => {
    if (!hasFiles(event)) return;
    event.preventDefault();
    setDropping(false);
    const files = [...event.dataTransfer.files];
    // The dialog names any that are not map files, and leaves them out (outpost-ocam).
    if (!files.some(isMapFile)) notify.error("Only GPX, KML, KMZ and GeoJSON files can be dropped on the map.");
    else onFiles(files);
  };

  return {
    /** Files are held over the map: it says what dropping them does. */
    dropping,
    onDragEnter: (event: DragEvent) => hasFiles(event) && setDropping(true),
    onDragOver: (event: DragEvent) => hasFiles(event) && event.preventDefault(),
    onDragLeave: (event: DragEvent) => !event.currentTarget.contains(event.relatedTarget as Node | null) && setDropping(false),
    onDrop,
    /**
     * For the whole screen, the panel beside the map too: a file dropped there would otherwise be opened by the browser
     * in place of Outpost (outpost-ocam). It is taken for the import, unless the map or something in the panel took it.
     */
    page: {
      onDragOver: (event: DragEvent) => hasFiles(event) && !event.isDefaultPrevented() && event.preventDefault(),
      onDrop: (event: DragEvent) => {
        if (!event.isDefaultPrevented()) onDrop(event);
      },
    },
  };
}
