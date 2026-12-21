/**
 * Dropping map files (GPX, KML, KMZ, GeoJSON) on the map: whether files are held over it, and handing the ones that
 * can be read to the import dialog. The same import is a button in the Routes tab.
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
    const mapFiles = files.filter(isMapFile);
    if (mapFiles.length === 0) notify.error("Only GPX, KML, KMZ and GeoJSON files can be dropped on the map.");
    else onFiles(mapFiles);
  };

  return {
    /** Files are held over the map: it says what dropping them does. */
    dropping,
    onDragEnter: (event: DragEvent) => hasFiles(event) && setDropping(true),
    onDragOver: (event: DragEvent) => hasFiles(event) && event.preventDefault(),
    onDragLeave: (event: DragEvent) => !event.currentTarget.contains(event.relatedTarget as Node | null) && setDropping(false),
    onDrop,
  };
}
