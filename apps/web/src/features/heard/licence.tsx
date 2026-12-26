/**
 * The licence line on the screens of Heard on the radio: the one every radio screen has
 * (`LicenceLine`, from packages/shared/src/radio-licence.ts), for what is heard. APRS is
 * amateur radio received (`listen`); aircraft and ships are what the law limits listening
 * to and passing on (`listen-restricted`), and so is the whole of what this screen hears.
 * The statements each line rests on are on the Help page "What needs a radio licence".
 */
import type { HeardSourceId, RadioUse } from "@outpost/shared";
import { LicenceLine } from "@/features/radio/licence";

const USE: Record<HeardSourceId | "all", RadioUse> = {
  all: "listen-restricted",
  aprs: "listen",
  adsb: "listen-restricted",
  ais: "listen-restricted",
  mesh: "licence-free",
};

/**
 * Whether a source's line says something the page's does not. Aircraft and ships' would repeat
 * it word for word, so their tabs leave it to the page's (owner's review, 26 Dec 2026); APRS's differs.
 */
export const hasOwnLine = (source: HeardSourceId): boolean => USE[source] !== USE.all;

/** The licence line for what is heard: all of it, or one source. */
export function HeardLicenceLine({ source = "all", className }: { source?: HeardSourceId | "all"; className?: string }) {
  return <LicenceLine use={USE[source]} className={className} />;
}
