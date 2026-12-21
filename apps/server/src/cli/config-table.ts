/**
 * The table of environment variables in docs/deployment.md, written from the schema the
 * server reads them with (src/config.ts).
 *
 *   node apps/server/src/cli/config-table.ts            check the guide against the schema
 *   node apps/server/src/cli/config-table.ts --write    rewrite the two tables in the guide
 *
 * The names, and which are stand-ins for the tests, come from the schema; the words are in
 * VARIABLES below. A variable added to the schema without a line here, a line here for a
 * variable that is gone, or a guide that differs from what this writes, fails the check
 * (and test/config-table.test.ts), so the guide cannot fall behind the code.
 * Exits with 1 when anything is wrong, so it can gate a pull request.
 */
import fs from "node:fs";
import path from "node:path";
import { envSchema, settingsSchema, standInSchema } from "../config.ts";

export interface Variable {
  /** The default as the guide shows it, in Markdown. Empty where there is none. */
  default: string;
  /** What it does, in Markdown, on one line. */
  meaning: string;
}

/** Every variable the server reads, in the order the guide lists them. */
export const VARIABLES: Record<string, Variable> = {
  NODE_ENV: {
    default: "`development`",
    meaning:
      "`development`, `production` or `test`. The image and the packaged app's instructions set `production` ([the packaged app](#the-packaged-app)); `test` also quietens the log.",
  },
  OUTPOST_HOST: {
    default: "`127.0.0.1`",
    meaning:
      "The address the server listens on ([From source](#from-source)); in Docker `0.0.0.0`. Any address other devices can reach also needs `OUTPOST_LAN_ACCESS=true`, or the server stops at start, saying why.",
  },
  OUTPOST_PORT: { default: "`8080`", meaning: "Port; with Compose, the host's." },
  OUTPOST_HTTPS_PORT: {
    default: "`8443`",
    meaning:
      "Port of the HTTPS listener, which opens only once HTTPS is turned on in Settings ([HTTPS on your network](#https-on-your-network)).",
  },
  OUTPOST_DATA_DIR: {
    default: "`./data`",
    meaning:
      "The database, attachments and other state Outpost owns ([From source](#from-source)); in Docker `/data`. Started with `pnpm start`, the default is `apps/server/data`.",
  },
  OUTPOST_STORAGE_ROOTS: {
    default: "`<data directory>/library` and where drives appear",
    meaning:
      "Folders content may be kept in, comma separated ([From source](#from-source)); in Docker `/storage`. Storage locations can only be made inside one of them.",
  },
  OUTPOST_STORAGE_PROBE_TIMEOUT_MS: {
    default: "`5000`",
    meaning: "How long a location may take to answer its check before it is marked not answering.",
  },
  OUTPOST_LAN_ACCESS: {
    default: "`false`",
    meaning: "Share Outpost with everyone on your network ([LAN access](#letting-other-devices-use-it-lan-access)).",
  },
  OUTPOST_IN_CONTAINER: { default: "`false`", meaning: "Tells the server it is in a container. The image sets `true`." },
  OUTPOST_PUBLISHED_ADDRESS: {
    default: "",
    meaning:
      "In a container, the host address the port is published on; non-loopback needs LAN access. `compose.yaml` sets it from `OUTPOST_BIND`.",
  },
  OUTPOST_ALLOWED_HOSTS: {
    default: "",
    meaning: "Extra names the server answers to, comma separated ([LAN access](#letting-other-devices-use-it-lan-access)).",
  },
  OUTPOST_KIWIX_URL: {
    default: "",
    meaning:
      "The address of a kiwix-serve you run yourself ([reference collections](#reference-collections-without-docker)). `compose.yaml` sets it.",
  },
  OUTPOST_KIWIX_BIN: {
    default: "",
    meaning: "Path to a kiwix-serve program for Outpost to start itself ([reference collections](#reference-collections-without-docker)).",
  },
  OUTPOST_KIWIX_LIBRARY_PATH: {
    default: "`<data directory>/kiwix/library.xml`",
    meaning: "The library file kiwix-serve reads. The image sets `/kiwix/library.xml`.",
  },
  OUTPOST_VALHALLA_URL: {
    default: "`http://valhalla:8002`",
    meaning:
      "The streets service's address, which must be this computer or its own network ([street routes](#street-routes)). `compose.yaml` sets it. With no `status.json` in the folder below, walking and cycling are not offered and nothing is asked of the service.",
  },
  OUTPOST_VALHALLA_DIR: {
    default: "`<data directory>/valhalla`",
    meaning: "The folder the streets service shares with Outpost ([street routes](#street-routes)). `compose.yaml` sets it.",
  },
  OUTPOST_CATALOG_DIR: { default: "the shipped `catalog`", meaning: "Folder with `manifests/` and `map-regions.json`." },
  OUTPOST_WEB_DIR: { default: "the shipped web app", meaning: "Folder the web app is served from." },
  OUTPOST_MAX_UPLOAD_MB: {
    default: "`2048`",
    meaning:
      "The largest upload, in megabytes of 1,000,000 bytes; a proxy in front must allow as much ([reverse proxy](#behind-a-reverse-proxy)).",
  },
  OUTPOST_ALLOW_PRIVATE_DOWNLOADS: {
    default: "`false`",
    meaning: "Let downloads reach private addresses, for a mirror at home. Link-local addresses are refused even so.",
  },
  OUTPOST_SOLAR_TABLE_URL: {
    default: "`https://services.swpc.noaa.gov/json/solar-cycle/predicted-solar-cycle.json`",
    meaning:
      "Where a newer solar cycle table is fetched from, when a person asks ([hf-propagation.md](hf-propagation.md#where-the-sunspot-number-comes-from)).",
  },
  OUTPOST_ALLOW_REMOTE_ERASE: {
    default: "`false`",
    meaning:
      "Let any device erase everything, restore or delete backups, keep fewer, set the backup passphrase (over `https`), install updates, and replace the HTTPS authority ([security.md](security.md#erasing-everything)).",
  },
  OUTPOST_ALLOW_REMOTE_SETTINGS: {
    default: "`false`",
    meaning:
      "Let any device change Settings → Mesh radio, whether other programs may use Outpost's tools, and a model or embedding server address on this computer other than the usual ones ([ai.md](ai.md#which-addresses-are-contacted)).",
  },
  OUTPOST_FORGET_PIN: {
    default: "`false`",
    meaning: "Forget the household PIN as Outpost starts. See [security.md](security.md#the-household-pin).",
  },
  OUTPOST_OWN_ADDRESS_IS_LOCAL: {
    default: "`true`",
    meaning:
      "Whether a connection from one of this computer's own network addresses counts as this computer. Set `false` where something on this computer forwards connections without a forwarding header ([reverse proxy](#behind-a-reverse-proxy)).",
  },
  OUTPOST_METRICS: {
    default: "`false`",
    meaning: "Answer Prometheus at `/metrics`. See [device.md](device.md#the-servers-clock).",
  },
  OUTPOST_ALLOW_REMOTE_CLOCK: {
    default: "`false`",
    meaning: "Let any device set the server's clock. See [device.md](device.md#the-servers-clock).",
  },
  OUTPOST_UPDATE_URL: {
    default: "`https://github.com/tyleruk2000/outpost/releases/latest/download`",
    meaning:
      "Where **Check for a newer version** looks for `latest.json` and its signature ([development/releases.md](development/releases.md)).",
  },
  OUTPOST_RELEASE_KEY: {
    default: "the key built in",
    meaning:
      "A minisign public key to check releases with, for someone who builds their own ([development/releases.md](development/releases.md)).",
  },
  OUTPOST_ALLOW_REMOTE_MODEL_SERVER: {
    default: "`false`",
    meaning: "Let answers be written by a model server on the internet. See [ai.md](ai.md).",
  },
  OUTPOST_OLLAMA_ADDRESSES: {
    default: "Ollama's two defaults",
    meaning:
      "Where **Look for Ollama on this computer** looks, comma separated. These addresses may also be set as the model or embedding server from any device ([ai.md](ai.md#which-addresses-are-contacted)). The test suites set it so that they never reach a real Ollama.",
  },
  OUTPOST_DOWNLOAD_HOSTS: { default: "", meaning: "Extra hosts catalogue downloads may use." },
  OUTPOST_PORTABLE: {
    default: "`false`",
    meaning: "Running from a portable drive: set by the drive's launchers ([portable.md](portable.md)).",
  },
  OUTPOST_SUPERVISED: {
    default: "`false`; `true` in Docker",
    meaning:
      "Outpost may exit after a restore for its supervisor to restart it. With plain `docker run`, add `--restart unless-stopped` or set it `false`.",
  },
  OUTPOST_OPEN_BROWSER: {
    default: "`false`",
    meaning: "Open the browser at Outpost once it is ready: set by a portable drive's launchers.",
  },
  OUTPOST_APP_DIR: { default: "the running app", meaning: "Packaged app copied onto portable drives." },
  OUTPOST_NODE_DIST_URL: {
    default: "nodejs.org",
    meaning: "A mirror to fetch Node for portable drives from ([portable.md](portable.md)).",
  },
  OUTPOST_KIWIX_DIST_URL: {
    default: "download.kiwix.org",
    meaning: "A mirror to fetch kiwix-serve for portable drives from ([portable.md](portable.md)).",
  },
  OUTPOST_IEEE_OUI_URL: {
    default: "the IEEE's address",
    meaning: "Where the registry of hardware makers is fetched from, for a mirror ([tools-qr-and-network.md](tools-qr-and-network.md)).",
  },
  OUTPOST_NETWORK_SCAN_LOCAL_ONLY: {
    default: "`false`",
    meaning: "Only the computer Outpost runs on may start a scan of the network. See [security.md](security.md#the-household-pin).",
  },
  OUTPOST_HOST_NETWORK: {
    default: "off",
    meaning: "In a container with host networking, offer a scan of the network ([tools-qr-and-network.md](tools-qr-and-network.md)).",
  },
  OUTPOST_LOG_LEVEL: {
    default: "`info`",
    meaning: "`fatal`, `error`, `warn`, `info`, `debug`, `trace` or `silent`. On a portable drive the default is `warn`.",
  },
  OUTPOST_ALLOW_TEST_STAND_INS: {
    default: "`false`",
    meaning:
      "For Outpost's own test suites: obey the [stand-ins below](#stand-ins-for-the-test-suites). Leave it unset: without it every stand-in is ignored, and one that is set is named in the log as Outpost starts.",
  },

  // Stand-ins for the test suites (standInSchema).
  OUTPOST_P533_MAPS_MANIFEST: {
    default: "",
    meaning:
      "JSON of map files for the second HF model (shape of `maps` in `modules/propagation/p533/manifest.json`), in place of the ITU's.",
  },
  OUTPOST_P533_BUILD_MANIFEST: {
    default: "",
    meaning: "JSON replacing what **Build the P.533 engine** fetches (`BuildManifest` in `modules/propagation/p533/build.ts`).",
  },
  OUTPOST_VOACAP_DATA_MANIFEST: {
    default: "",
    meaning: "JSON in the shape of `engines/voacap/coefficients.json`, for the end-to-end suite's file server.",
  },
  OUTPOST_IMAGERY_STAC_URL: { default: "", meaning: "Satellite imagery: the search address, in place of the publisher's catalogue." },
  OUTPOST_IMAGERY_SENTINEL_HOST: { default: "", meaning: "Satellite imagery: the host Sentinel-2 pictures may be fetched from." },
  OUTPOST_IMAGERY_WORLD_URL: {
    default: "",
    meaning: "Satellite imagery: one small picture of the world, offered in place of NASA's.",
  },
  OUTPOST_IMAGERY_WORLD_BYTES: { default: "", meaning: "Satellite imagery: the size of that picture, in bytes." },
  OUTPOST_IMAGERY_LINZ_BASE: { default: "", meaning: "Aerial photographs: the address in place of New Zealand's (LINZ)." },
  OUTPOST_IMAGERY_NAIP_SEARCH_URL: {
    default: "",
    meaning: "Aerial photographs: the search address in place of the United States' (NAIP).",
  },
  OUTPOST_IMAGERY_NAIP_TOKEN_URL: { default: "", meaning: "Aerial photographs: where a token for NAIP's files is asked for." },
  OUTPOST_IMAGERY_NAIP_HOST: { default: "", meaning: "Aerial photographs: the host NAIP's files may be fetched from." },
  OUTPOST_NETWORK_STAND_IN: {
    default: "",
    meaning:
      "A file describing a made-up machine and its network, used in place of this one by **Devices on this network**. Nothing is sent.",
  },
  OUTPOST_WEATHER_STAND_IN: { default: "", meaning: "One local server answering for every weather publisher, at `/<source id>/<path>`." },
  OUTPOST_SATELLITES_STAND_IN: {
    default: "",
    meaning: "One local server in place of CelesTrak and SatNOGS DB, at `/celestrak/<path>` and `/satnogs/<path>`.",
  },
  OUTPOST_FLOOD_ZONES_URL: { default: "", meaning: "A local server in place of the Environment Agency's flood zones service." },
  OUTPOST_FSA_URL: { default: "", meaning: "A local server in place of the Food Standards Agency's API." },
  OUTPOST_GEOFABRIK_URL: { default: "", meaning: "A local server in place of download.geofabrik.de, serving its index and extracts." },
  OUTPOST_GEONAMES_URL: { default: "", meaning: "A local server in place of GeoNames' dumps." },
  OUTPOST_OURAIRPORTS_URL: {
    default: "",
    meaning: "A local folder in place of OurAirports' data repository, holding `airports.csv` and `airport-frequencies.csv`.",
  },
  OUTPOST_OS_DOWNLOADS_URL: { default: "", meaning: "A local server in place of Ordnance Survey's Downloads API." },
};

const START = (name: string) =>
  `<!-- config-table:${name}:start (written by apps/server/src/cli/config-table.ts; run \`pnpm config:table\` to change it) -->`;
const END = (name: string) => `<!-- config-table:${name}:end -->`;

/** What is wrong between the schema and VARIABLES; empty when they agree. */
export function tableFaults(shape: Record<string, unknown> = envSchema.shape): string[] {
  const faults: string[] = [];
  const names = Object.keys(shape);
  for (const name of names) {
    if (!VARIABLES[name])
      faults.push(`${name} is read by the server (src/config.ts) and has no line in VARIABLES (src/cli/config-table.ts).`);
  }
  for (const name of Object.keys(VARIABLES)) {
    if (!names.includes(name)) faults.push(`${name} has a line in VARIABLES (src/cli/config-table.ts) and the server does not read it.`);
  }
  for (const name of Object.keys(settingsSchema.shape)) {
    if (name in standInSchema.shape) faults.push(`${name} is both a setting and a stand-in in src/config.ts.`);
  }
  // A default the schema itself gives must be the one the guide shows.
  for (const [name, field] of Object.entries(shape)) {
    const given = (field as { safeParse(value: unknown): { success: boolean; data?: unknown } }).safeParse(undefined);
    const value = given.success ? given.data : undefined;
    if (value === undefined || (Array.isArray(value) && value.length === 0)) continue;
    const shown = VARIABLES[name]?.default ?? "";
    if (!shown.includes(`\`${String(value)}\``)) faults.push(`${name} defaults to ${String(value)}, and the guide shows "${shown}".`);
  }
  return faults;
}

function table(names: string[], withDefault: boolean): string {
  const rows = names.map((name) => {
    const variable = VARIABLES[name];
    return withDefault
      ? `| \`${name}\` | ${variable?.default ?? ""} | ${variable?.meaning ?? ""} |`
      : `| \`${name}\` | ${variable?.meaning ?? ""} |`;
  });
  const head = withDefault
    ? ["| Variable | Default | Meaning |", "| --- | --- | --- |"]
    : ["| Variable | Stands in for |", "| --- | --- |"];
  return [...head, ...rows].join("\n");
}

/** The two tables, by the name of the block each goes in. */
export function renderTables(): Record<"settings" | "stand-ins", string> {
  return {
    settings: table(Object.keys(settingsSchema.shape), true),
    "stand-ins": table(Object.keys(standInSchema.shape), false),
  };
}

/** The guide with both tables written into their blocks. Throws when a block is missing. */
export function writeInto(guide: string): string {
  let text = guide;
  for (const [name, body] of Object.entries(renderTables())) {
    const from = text.indexOf(START(name));
    const to = text.indexOf(END(name));
    if (from < 0 || to < from) throw new Error(`The guide has no block for the "${name}" table (${START(name)} ... ${END(name)}).`);
    text = `${text.slice(0, from + START(name).length)}\n${body}\n${text.slice(to)}`;
  }
  return text;
}

export const guidePath = path.resolve(import.meta.dirname, "../../../../docs/deployment.md");

if (import.meta.main) {
  const faults = tableFaults();
  for (const fault of faults) console.error(fault);
  if (faults.length > 0) process.exit(1);
  const guide = fs.readFileSync(guidePath, "utf8");
  const written = writeInto(guide);
  if (process.argv.includes("--write")) {
    if (written !== guide) fs.writeFileSync(guidePath, written);
    console.log(written === guide ? "docs/deployment.md already matches." : "docs/deployment.md rewritten.");
  } else if (written !== guide) {
    console.error("The tables of environment variables in docs/deployment.md differ from the schema. Run: pnpm config:table");
    process.exit(1);
  } else {
    console.log(`${Object.keys(envSchema.shape).length} environment variables: docs/deployment.md matches the schema.`);
  }
}
