/**
 * Deployment configuration.
 *
 * Everything here comes from environment variables and is fixed for the lifetime of the
 * process. Behaviour that people change from the Settings screen lives in the database
 * (see modules/settings) so that it survives container rebuilds.
 */
import path from "node:path";
import { z } from "zod";
import { appRoot, defaultCatalogDir, defaultWebDir, isBundled } from "./core/paths.ts";

const bool = (fallback: boolean) =>
  z
    .string()
    .optional()
    .transform((value) => {
      if (value === undefined || value === "") return fallback;
      return ["1", "true", "yes", "on"].includes(value.toLowerCase());
    });

const list = z
  .string()
  .optional()
  .transform((value) =>
    (value ?? "")
      .split(",")
      .map((item) => item.trim())
      .filter(Boolean),
  );

/**
 * The configuration people set: every variable here is supported, and each has a line in the
 * table in docs/deployment.md (test/config-table.test.ts fails for one that has none).
 */
export const settingsSchema = z.object({
  NODE_ENV: z.enum(["development", "production", "test"]).default("development"),
  OUTPOST_HOST: z.string().default("127.0.0.1"),
  OUTPOST_PORT: z.coerce.number().int().min(1).max(65535).default(8080),
  // 0 asks the system for any free port, which is what tests do.
  OUTPOST_HTTPS_PORT: z.coerce.number().int().min(0).max(65535).default(8443),
  OUTPOST_DATA_DIR: z.string().default("./data"),
  OUTPOST_STORAGE_ROOTS: list,
  OUTPOST_STORAGE_PROBE_TIMEOUT_MS: z.coerce.number().int().min(100).max(120_000).default(5_000),
  OUTPOST_LAN_ACCESS: bool(false),
  OUTPOST_IN_CONTAINER: bool(false),
  OUTPOST_PUBLISHED_ADDRESS: z.string().optional(),
  OUTPOST_ALLOWED_HOSTS: list,
  OUTPOST_KIWIX_URL: z.string().optional(),
  OUTPOST_KIWIX_BIN: z.string().optional(),
  OUTPOST_KIWIX_LIBRARY_PATH: z.string().optional(),
  // Streets for routes (the optional Valhalla service): its address, and the folder it shares with Outpost (docs/development/street-routes.md).
  OUTPOST_VALHALLA_URL: z.string().default("http://valhalla:8002"),
  OUTPOST_VALHALLA_DIR: z.string().optional(),
  OUTPOST_CATALOG_DIR: z.string().optional(),
  OUTPOST_WEB_DIR: z.string().optional(),
  OUTPOST_MAX_UPLOAD_MB: z.coerce.number().int().min(1).default(2048),
  OUTPOST_ALLOW_PRIVATE_DOWNLOADS: bool(false),
  OUTPOST_SOLAR_TABLE_URL: z.string().url().default("https://services.swpc.noaa.gov/json/solar-cycle/predicted-solar-cycle.json"),
  OUTPOST_ALLOW_REMOTE_ERASE: bool(false),
  OUTPOST_ALLOW_REMOTE_SETTINGS: bool(false),
  // Forgets the household PIN as Outpost starts, for a household that has forgotten it (docs/security.md).
  OUTPOST_FORGET_PIN: bool(false),
  OUTPOST_OWN_ADDRESS_IS_LOCAL: bool(true),
  // The device: Outpost's figures for Prometheus at /metrics, and setting the server's clock from another device (docs/device.md).
  OUTPOST_METRICS: bool(false),
  OUTPOST_ALLOW_REMOTE_CLOCK: bool(false),
  /** Where "Check for a newer version" looks for latest.json and its signature. */
  OUTPOST_UPDATE_URL: z.string().url().default("https://github.com/tyleruk2000/outpost/releases/latest/download"),
  /** A minisign public key to check releases with, in place of the one built in (see modules/update/release-key.ts). */
  OUTPOST_RELEASE_KEY: z.string().optional(),
  OUTPOST_ALLOW_REMOTE_MODEL_SERVER: bool(false),
  OUTPOST_OLLAMA_ADDRESSES: list,
  OUTPOST_DOWNLOAD_HOSTS: list,
  OUTPOST_PORTABLE: bool(false),
  // Something starts Outpost again when it exits (Docker's restart policy, a portable drive's launcher), so it may exit to apply a restore.
  OUTPOST_SUPERVISED: bool(false),
  // Open the browser at Outpost once it is ready: set by a portable drive's launchers.
  OUTPOST_OPEN_BROWSER: bool(false),
  OUTPOST_APP_DIR: z.string().optional(),
  OUTPOST_NODE_DIST_URL: z.string().optional(),
  OUTPOST_KIWIX_DIST_URL: z.string().optional(),
  // Devices on this network: where the IEEE's registry of hardware-address prefixes is fetched from, for a mirror (docs/tools-qr-and-network.md).
  OUTPOST_IEEE_OUI_URL: z.string().url().optional(),
  // Devices on this network: only the computer Outpost runs on may start a scan (docs/security.md). Off by default.
  OUTPOST_NETWORK_SCAN_LOCAL_ONLY: bool(false),
  // Set in a container run with host networking, which then sees the computer's own network.
  OUTPOST_HOST_NETWORK: z.string().optional(),
  OUTPOST_LOG_LEVEL: z.enum(["fatal", "error", "warn", "info", "debug", "trace", "silent"]).optional(),
  // For the test suites: obey the stand-ins below. Without it every one of them is ignored, and named once in the log.
  OUTPOST_ALLOW_TEST_STAND_INS: bool(false),
});

/**
 * Stand-ins for the test suites, kept apart from the configuration above. Each points a request
 * that would leave this computer at a local server or a file of the tests' own, so that no test
 * reaches the internet or probes a real network. Nobody running Outpost sets one: they are
 * listed, marked as such, under "Stand-ins for the test suites" in docs/deployment.md.
 *
 * An Outpost in use ignores every one of them. They are obeyed only by a start that also sets
 * OUTPOST_ALLOW_TEST_STAND_INS, as the suites do (test/helpers.ts for the server's tests,
 * e2e/playwright.config.ts for the packaged app, which runs in production mode against them). One
 * set without it changes nothing, and is named, without its value, in the log as Outpost starts
 * (`ignoredStandInsNotice`).
 */
export const standInSchema = z.object({
  // For tests: lists of files to fetch in place of the built-in ones, for the HF engines (docs/development/storage-and-https.md).
  OUTPOST_P533_MAPS_MANIFEST: z.string().optional(),
  OUTPOST_P533_BUILD_MANIFEST: z.string().optional(),
  OUTPOST_VOACAP_DATA_MANIFEST: z.string().optional(),
  // Satellite imagery's publishers, replaced by a local stand-in in tests (docs/maps.md).
  OUTPOST_IMAGERY_STAC_URL: z.string().url().optional(),
  OUTPOST_IMAGERY_SENTINEL_HOST: z.string().optional(),
  OUTPOST_IMAGERY_WORLD_URL: z.string().url().optional(),
  OUTPOST_IMAGERY_WORLD_BYTES: z.coerce.number().int().positive().optional(),
  OUTPOST_IMAGERY_LINZ_BASE: z.string().url().optional(),
  OUTPOST_IMAGERY_NAIP_SEARCH_URL: z.string().url().optional(),
  OUTPOST_IMAGERY_NAIP_TOKEN_URL: z.string().url().optional(),
  OUTPOST_IMAGERY_NAIP_HOST: z.string().optional(),
  // Devices on this network: a file describing a made-up machine and its network, used in place of this one (docs/development/tools.md).
  OUTPOST_NETWORK_STAND_IN: z.string().optional(),
  // For tests: one local server that stands in for every weather publisher (modules/weather/sources.ts).
  OUTPOST_WEATHER_STAND_IN: z.string().url().optional(),
  // For tests: one local server in place of CelesTrak and SatNOGS DB (modules/satellites), at /celestrak/... and /satnogs/...
  OUTPOST_SATELLITES_STAND_IN: z.string().url().optional(),
  // For tests: a local server in place of the Environment Agency's flood zones service (modules/layers/adapters/flood-zones.ts).
  OUTPOST_FLOOD_ZONES_URL: z.string().url().optional(),
  OUTPOST_FSA_URL: z.string().url().optional(),
  // For tests: a local server in place of download.geofabrik.de, serving its index and extracts (core/geo/geofabrik-regions.ts).
  OUTPOST_GEOFABRIK_URL: z.string().url().optional(),
  // For tests: a local server in place of GeoNames' dumps at download.geonames.org/export/dump/ (modules/maps/places.ts).
  OUTPOST_GEONAMES_URL: z.string().url().optional(),
  // For tests: a local folder in place of OurAirports' data repository, holding airports.csv and airport-frequencies.csv.
  OUTPOST_OURAIRPORTS_URL: z.string().url().optional(),
  // For tests: a local server in place of Ordnance Survey's Downloads API (modules/maps/os-names/source.ts).
  OUTPOST_OS_DOWNLOADS_URL: z.string().url().optional(),
});

/** Everything read from the environment: the configuration and the tests' stand-ins. */
export const envSchema = z.object({ ...settingsSchema.shape, ...standInSchema.shape });

export interface Config {
  env: "development" | "production" | "test";
  /**
   * The tests' stand-ins that were set without OUTPOST_ALLOW_TEST_STAND_INS, and so ignored: their
   * names only. Empty in use, and whenever stand-ins are allowed.
   */
  ignoredStandIns: string[];
  host: string;
  port: number;
  /** Port of the HTTPS listener, which only exists once a person turns HTTPS on in Settings. */
  httpsPort: number;
  /** Database, attachments, staging and other state Outpost owns. */
  dataDir: string;
  /**
   * Directories an administrator has made available for content. Storage locations can
   * only be created inside one of these. The browser never sees anything outside them.
   */
  storageRoots: string[];
  /** How long a storage location has to answer its check before it is taken to be not connected. */
  storageProbeTimeoutMs: number;
  lanAccess: boolean;
  allowedHosts: string[];
  kiwix: {
    /** Base URL of an externally managed kiwix-serve (the Compose sidecar). */
    url?: string;
    /** Path to a kiwix-serve binary that Outpost starts itself. */
    bin?: string;
    libraryPath: string;
  };
  /** Streets for routes: the Valhalla service and the folder it shares (request.json, status.json, current/). */
  valhalla: {
    url: string;
    dir: string;
  };
  /**
   * The addresses of services Outpost runs beside it that whoever starts Outpost named
   * (OUTPOST_KIWIX_URL, OUTPOST_VALHALLA_URL; Compose sets both). Not the streets service's
   * default, which names no service unless one was set up under it.
   */
  sideServices: string[];
  catalogDir: string;
  webDir: string;
  maxUploadBytes: number;
  /** Lets downloads reach private addresses, for a mirror on your own network. */
  allowPrivateDownloads: boolean;
  /** Where a newer solar cycle table for HF propagation is fetched from, when a person asks for one. */
  solarTableUrl: string;
  /** For testing only: a list of P.533 map files to use in place of the ITU's (docs/hf-propagation.md). */
  p533MapsManifest: string | null;
  /** For testing only: what "Build the P.533 engine" fetches and must give, in place of the built-in list. */
  p533BuildManifest: string | null;
  /** For testing: a list of VOACAP data files to use in place of engines/voacap/coefficients.json. */
  voacapDataManifest: string | null;
  extraDownloadHosts: string[];
  /**
   * Lets "erase everything" be started from any device that can reach Outpost. Without
   * it, only a request from this computer may erase the person's own things.
   */
  allowRemoteErase: boolean;
  /**
   * Lets the settings held to this computer (the mesh radio set-up, the switch for other
   * programs' tools) be changed from any device that can reach Outpost (core/setting-right.ts).
   */
  allowRemoteSettings: boolean;
  /** Forget the household PIN as Outpost starts (modules/access): for a household that has forgotten it. */
  forgetPin: boolean;
  /**
   * Whether a connection from one of this computer's own network addresses counts as
   * this computer (core/local.ts). On by default; turned off where something on this
   * computer forwards connections from elsewhere without a forwarding header.
   */
  ownAddressIsLocal: boolean;
  /** Answer Prometheus at /metrics, from this computer and the local network only (modules/device). Off by default. */
  metrics: boolean;
  /** Let any device that can reach Outpost set the server's clock, not only this computer (modules/device). */
  allowRemoteClock: boolean;
  /** Where the release page is: latest.json and latest.json.minisig are fetched from here. */
  updateUrl: string;
  /** A release key given at start-up, or null for the one built in. */
  releaseKey: string | null;
  /** Let answers be written by a model server on the internet, not only one on this computer or the local network. */
  allowRemoteModelServer: boolean;
  /**
   * Where "Look for Ollama on this computer" looks, after the address in Settings. Empty means the
   * two places Ollama listens by default. Set for an Ollama on another port; the end-to-end tests set
   * it so that they never ask a real Ollama on the machine they run on.
   */
  ollamaAddresses: string[];
  logLevel: string;
  /** Running from a portable drive: paths are relative to the drive, nothing is assumed about the host. */
  portable: boolean;
  /** Something starts Outpost again when it exits, so it may exit to apply a staged restore (modules/backup). */
  supervised: boolean;
  /** Open the browser at Outpost's address once it is ready, as a portable drive's launcher asks. */
  openBrowser: boolean;
  /** Packaged app directory to copy when writing a portable drive. */
  appBundleDir: string;
  /** Where Node runtimes for portable drives are fetched from. Defaults to nodejs.org; set for a mirror. */
  nodeDistUrl?: string;
  /** Where kiwix-serve for portable drives is fetched from. Defaults to download.kiwix.org. */
  kiwixDistUrl?: string;
  /** Devices on this network (modules/network). */
  network: {
    /** For tests only: a file describing a made-up machine and its network, used in place of this one. Nothing is sent. */
    standIn: string | null;
    /** Where the IEEE's registry of hardware-address prefixes is fetched from, when a person asks. */
    makersUrl: string;
    /** A container told that it shares the computer's own network (host networking). */
    hostNetwork: boolean;
    /** Only a request from the computer Outpost runs on may start a scan (the rule `assertBackupRight` uses, without its override). */
    scanLocalOnly: boolean;
  };
  /** For tests: a local server answering for every weather publisher, at /<source id>/<path>; unset in use. */
  weatherStandIn?: string;
  /** For tests: a local server answering for CelesTrak and SatNOGS DB, at /celestrak/<path> and /satnogs/<path>; unset in use. */
  satellitesStandIn?: string;
  /** For tests: the flood zones collection's address in place of the Environment Agency's; unset in use. */
  floodZonesUrl?: string;
  /** The Food Standards Agency's API, or a stand-in for it (tests). */
  fsaUrl?: string;
  /** For tests: download.geofabrik.de's address in place of Geofabrik's; unset in use. */
  geofabrikUrl?: string;
  /** For tests: GeoNames' dump folder in place of the real one; unset in use. */
  geonamesUrl?: string;
  /** For tests: the folder that stands in for OurAirports' data repository (it ends in a slash). */
  ourAirportsUrl?: string;
  /** For tests: Ordnance Survey's Downloads API address in place of api.os.uk's; unset in use. */
  osDownloadsUrl?: string;
  /** Stand-ins for satellite imagery's publishers, for tests; unset in use. */
  imagery?: {
    endpoints?: {
      stacSearchUrl?: string;
      sentinelHost?: string;
      nasaHost?: string;
      aerial?: { linzBase?: string; naipSearchUrl?: string; naipTokenUrl?: string; naipHost?: string };
    };
    worldEntries?: Array<{
      id: string;
      name: string;
      description: string;
      resolutionMeters: number;
      maxZoom: number;
      files: Array<{ url: string; bytes: number; bounds: [number, number, number, number] }>;
      bytesPerTile: number;
    }>;
  };
}

/**
 * Places removable and network drives usually appear. Used only for the default when
 * OUTPOST_STORAGE_ROOTS is not set, which is the case for a person running Outpost
 * directly on their own computer. Containers and servers set the roots explicitly.
 */
function removableMediaRoots(): string[] {
  if (process.platform === "darwin") return ["/Volumes"];
  if (process.platform === "linux") {
    const user = process.env.USER ?? process.env.LOGNAME;
    return [user ? `/media/${user}` : "/media", user ? `/run/media/${user}` : "/run/media", "/mnt"];
  }
  return [];
}

/** The names of the tests' stand-ins, as the environment spells them. */
const STAND_IN_NAMES = Object.keys(standInSchema.shape);

/**
 * What the log says once, as Outpost starts, when stand-ins were set and not allowed; null when
 * there is nothing to say. It names the variables and never their values.
 */
export function ignoredStandInsNotice(config: Pick<Config, "ignoredStandIns">): string | null {
  if (config.ignoredStandIns.length === 0) return null;
  return `test stand-ins ignored, because OUTPOST_ALLOW_TEST_STAND_INS is not set: ${config.ignoredStandIns.join(", ")}. These are stand-ins for Outpost's test suites and change nothing in use (docs/deployment.md, "Stand-ins for the test suites").`;
}

export function loadConfig(given: NodeJS.ProcessEnv = process.env): Config {
  // The stand-ins count only where they are allowed. Anywhere else they are taken out before
  // anything is read, so that one left in an environment by mistake cannot point Outpost at
  // another server, and one that is malformed cannot stop it starting.
  const standInsAllowed = settingsSchema.shape.OUTPOST_ALLOW_TEST_STAND_INS.parse(given.OUTPOST_ALLOW_TEST_STAND_INS);
  const ignoredStandIns = standInsAllowed ? [] : STAND_IN_NAMES.filter((name) => (given[name] ?? "") !== "");
  const env = standInsAllowed ? given : Object.fromEntries(Object.entries(given).filter(([name]) => !STAND_IN_NAMES.includes(name)));
  const parsed = envSchema.parse(env);
  const dataDir = path.resolve(parsed.OUTPOST_DATA_DIR);

  // Outpost has no accounts, so the only question is who can reach it. Nothing but this
  // computer can, unless sharing it on the network was chosen deliberately at start-up.
  // The Host check stops browsers being tricked, but any program on the network can
  // simply claim to be "localhost", so listening on a reachable address needs that choice.
  const isLoopback = (address: string) => ["127.0.0.1", "localhost", "::1", "[::1]"].includes(address.trim().toLowerCase());
  // Inside a container the server always listens on every interface; what matters is
  // the address the port was published on, which only the person starting it knows.
  const reachableFrom = parsed.OUTPOST_IN_CONTAINER ? (parsed.OUTPOST_PUBLISHED_ADDRESS ?? "") : parsed.OUTPOST_HOST;
  if (!isLoopback(reachableFrom) && !parsed.OUTPOST_LAN_ACCESS) {
    throw new Error(
      parsed.OUTPOST_IN_CONTAINER
        ? "Outpost does not know that its port is published only to this computer. Either publish it on 127.0.0.1 and set OUTPOST_PUBLISHED_ADDRESS=127.0.0.1 (the Compose file does both), or set OUTPOST_LAN_ACCESS=true to share it with everyone on your network."
        : `OUTPOST_HOST is ${parsed.OUTPOST_HOST}, which other devices can reach, but OUTPOST_LAN_ACCESS is not set. Set OUTPOST_LAN_ACCESS=true to share Outpost with everyone on your network, or use OUTPOST_HOST=127.0.0.1.`,
    );
  }

  const storageRoots =
    parsed.OUTPOST_STORAGE_ROOTS.length > 0
      ? parsed.OUTPOST_STORAGE_ROOTS.map((root) => path.resolve(root))
      : [path.join(dataDir, "library"), ...(parsed.OUTPOST_PORTABLE ? [] : removableMediaRoots())];

  return {
    env: parsed.NODE_ENV,
    ignoredStandIns,
    host: parsed.OUTPOST_HOST,
    port: parsed.OUTPOST_PORT,
    httpsPort: parsed.OUTPOST_HTTPS_PORT,
    dataDir,
    storageRoots,
    storageProbeTimeoutMs: parsed.OUTPOST_STORAGE_PROBE_TIMEOUT_MS,
    lanAccess: parsed.OUTPOST_LAN_ACCESS,
    allowedHosts: parsed.OUTPOST_ALLOWED_HOSTS.map((host) => host.toLowerCase()),
    kiwix: {
      url: parsed.OUTPOST_KIWIX_URL?.replace(/\/+$/, ""),
      bin: parsed.OUTPOST_KIWIX_BIN,
      libraryPath: parsed.OUTPOST_KIWIX_LIBRARY_PATH
        ? path.resolve(parsed.OUTPOST_KIWIX_LIBRARY_PATH)
        : path.join(dataDir, "kiwix", "library.xml"),
    },
    sideServices: [parsed.OUTPOST_KIWIX_URL, env.OUTPOST_VALHALLA_URL?.trim() ? parsed.OUTPOST_VALHALLA_URL : undefined].filter(
      (url): url is string => Boolean(url),
    ),
    valhalla: {
      url: parsed.OUTPOST_VALHALLA_URL.replace(/\/+$/, ""),
      dir: parsed.OUTPOST_VALHALLA_DIR ? path.resolve(parsed.OUTPOST_VALHALLA_DIR) : path.join(dataDir, "valhalla"),
    },
    catalogDir: parsed.OUTPOST_CATALOG_DIR ? path.resolve(parsed.OUTPOST_CATALOG_DIR) : defaultCatalogDir,
    webDir: parsed.OUTPOST_WEB_DIR ? path.resolve(parsed.OUTPOST_WEB_DIR) : defaultWebDir,
    maxUploadBytes: parsed.OUTPOST_MAX_UPLOAD_MB * 1024 * 1024,
    allowPrivateDownloads: parsed.OUTPOST_ALLOW_PRIVATE_DOWNLOADS,
    solarTableUrl: parsed.OUTPOST_SOLAR_TABLE_URL,
    p533MapsManifest: parsed.OUTPOST_P533_MAPS_MANIFEST ? path.resolve(parsed.OUTPOST_P533_MAPS_MANIFEST) : null,
    p533BuildManifest: parsed.OUTPOST_P533_BUILD_MANIFEST ? path.resolve(parsed.OUTPOST_P533_BUILD_MANIFEST) : null,
    voacapDataManifest: parsed.OUTPOST_VOACAP_DATA_MANIFEST ? path.resolve(parsed.OUTPOST_VOACAP_DATA_MANIFEST) : null,
    extraDownloadHosts: parsed.OUTPOST_DOWNLOAD_HOSTS.map((host) => host.toLowerCase()),
    allowRemoteErase: parsed.OUTPOST_ALLOW_REMOTE_ERASE,
    allowRemoteSettings: parsed.OUTPOST_ALLOW_REMOTE_SETTINGS,
    forgetPin: parsed.OUTPOST_FORGET_PIN,
    ownAddressIsLocal: parsed.OUTPOST_OWN_ADDRESS_IS_LOCAL,
    metrics: parsed.OUTPOST_METRICS,
    allowRemoteClock: parsed.OUTPOST_ALLOW_REMOTE_CLOCK,
    updateUrl: parsed.OUTPOST_UPDATE_URL.replace(/\/+$/, ""),
    releaseKey: parsed.OUTPOST_RELEASE_KEY ?? null,
    allowRemoteModelServer: parsed.OUTPOST_ALLOW_REMOTE_MODEL_SERVER,
    ollamaAddresses: parsed.OUTPOST_OLLAMA_ADDRESSES,
    // A portable drive runs in a window a person is looking at: keep it quiet.
    logLevel: parsed.OUTPOST_LOG_LEVEL ?? (parsed.NODE_ENV === "test" ? "silent" : parsed.OUTPOST_PORTABLE ? "warn" : "info"),
    portable: parsed.OUTPOST_PORTABLE,
    supervised: parsed.OUTPOST_SUPERVISED,
    openBrowser: parsed.OUTPOST_OPEN_BROWSER,
    appBundleDir: parsed.OUTPOST_APP_DIR ? path.resolve(parsed.OUTPOST_APP_DIR) : isBundled ? appRoot : path.join(appRoot, "dist/app"),
    nodeDistUrl: parsed.OUTPOST_NODE_DIST_URL,
    kiwixDistUrl: parsed.OUTPOST_KIWIX_DIST_URL,
    network: {
      standIn: parsed.OUTPOST_NETWORK_STAND_IN ? path.resolve(parsed.OUTPOST_NETWORK_STAND_IN) : null,
      makersUrl: parsed.OUTPOST_IEEE_OUI_URL ?? "https://standards-oui.ieee.org/oui/oui.csv",
      hostNetwork: ["1", "true", "yes", "on"].includes((parsed.OUTPOST_HOST_NETWORK ?? "").toLowerCase()),
      scanLocalOnly: parsed.OUTPOST_NETWORK_SCAN_LOCAL_ONLY,
    },
    imagery: imageryStandIns(parsed),
    weatherStandIn: parsed.OUTPOST_WEATHER_STAND_IN,
    satellitesStandIn: parsed.OUTPOST_SATELLITES_STAND_IN,
    floodZonesUrl: parsed.OUTPOST_FLOOD_ZONES_URL,
    fsaUrl: parsed.OUTPOST_FSA_URL,
    geofabrikUrl: parsed.OUTPOST_GEOFABRIK_URL,
    geonamesUrl: parsed.OUTPOST_GEONAMES_URL,
    ourAirportsUrl: parsed.OUTPOST_OURAIRPORTS_URL,
    osDownloadsUrl: parsed.OUTPOST_OS_DOWNLOADS_URL,
  };
}

/** The test stand-ins for satellite imagery's publishers, when any is set. */
function imageryStandIns(parsed: {
  OUTPOST_IMAGERY_STAC_URL?: string;
  OUTPOST_IMAGERY_SENTINEL_HOST?: string;
  OUTPOST_IMAGERY_WORLD_URL?: string;
  OUTPOST_IMAGERY_WORLD_BYTES?: number;
  OUTPOST_IMAGERY_LINZ_BASE?: string;
  OUTPOST_IMAGERY_NAIP_SEARCH_URL?: string;
  OUTPOST_IMAGERY_NAIP_TOKEN_URL?: string;
  OUTPOST_IMAGERY_NAIP_HOST?: string;
}): Config["imagery"] {
  const world = parsed.OUTPOST_IMAGERY_WORLD_URL;
  const aerial = {
    linzBase: parsed.OUTPOST_IMAGERY_LINZ_BASE?.replace(/\/$/, ""),
    naipSearchUrl: parsed.OUTPOST_IMAGERY_NAIP_SEARCH_URL,
    naipTokenUrl: parsed.OUTPOST_IMAGERY_NAIP_TOKEN_URL,
    naipHost: parsed.OUTPOST_IMAGERY_NAIP_HOST?.toLowerCase(),
  };
  const anyAerial = Object.values(aerial).some(Boolean);
  if (!parsed.OUTPOST_IMAGERY_STAC_URL && !parsed.OUTPOST_IMAGERY_SENTINEL_HOST && !world && !anyAerial) return undefined;
  return {
    endpoints: {
      ...(anyAerial ? { aerial } : {}),
      stacSearchUrl: parsed.OUTPOST_IMAGERY_STAC_URL,
      sentinelHost: parsed.OUTPOST_IMAGERY_SENTINEL_HOST?.toLowerCase(),
      nasaHost: world ? new URL(world).hostname.toLowerCase() : undefined,
    },
    worldEntries: world
      ? [
          {
            id: "blue-marble-2km",
            name: "The world, 2 km a pixel",
            description: "A small stand-in for NASA's picture, for tests.",
            resolutionMeters: 2000,
            maxZoom: 2,
            files: [{ url: world, bytes: parsed.OUTPOST_IMAGERY_WORLD_BYTES ?? 0, bounds: [-180, -90, 180, 90] }],
            bytesPerTile: 3000,
          },
        ]
      : undefined,
  };
}
