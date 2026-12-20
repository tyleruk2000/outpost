/**
 * The GeoJSON shape every overlay hands to the map, and the empty one. It lives here, not
 * with the overlays, because features that draw on the map need it and the overlays
 * import those features: kept together, the two would import each other.
 */
export interface FeatureCollection {
  type: "FeatureCollection";
  features: Array<{
    type: "Feature";
    id?: number;
    properties: Record<string, string | number | boolean | null>;
    geometry: { type: string; coordinates: unknown };
  }>;
}

export const EMPTY: FeatureCollection = { type: "FeatureCollection", features: [] };
