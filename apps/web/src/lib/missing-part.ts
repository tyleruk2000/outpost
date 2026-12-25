/**
 * Whether `error` is a part of the app that could not be fetched, rather than a fault in it. Its own module, so that
 * the kept app's gate (features/kept/reach.tsx) and the screens' error boundary can both ask without importing each other.
 */
export function isMissingPart(error: unknown): boolean {
  const message = error instanceof Error ? `${error.name} ${error.message}` : String(error);
  return /dynamically imported module|Importing a module script failed|error loading dynamically imported|ChunkLoadError|Unable to preload CSS/i.test(
    message,
  );
}
