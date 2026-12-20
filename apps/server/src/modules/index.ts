/**
 * Feature modules, registered in order after the four `app.ts` registers itself
 * (settings, access, storage, system). A module is a function that adds its routes and
 * puts its service on `ctx.services`. While it registers, a module may use only the
 * services of earlier ones; handlers, jobs and callbacks run later, when all exist.
 */
import type { FastifyInstance } from "fastify";
import type { AppContext } from "../core/context.ts";
import { registerAnswers } from "./answers/index.ts";
import { registerAudiobooks } from "./audiobooks/index.ts";
import { registerBackup } from "./backup/index.ts";
import { registerBoard } from "./board/index.ts";
import { registerBooks } from "./books/index.ts";
import { registerCalibre } from "./calibre/index.ts";
import { registerCatalog } from "./catalog/index.ts";
import { registerChat } from "./chat/index.ts";
import { registerCollections } from "./collections/index.ts";
import { registerContacts } from "./contacts/index.ts";
import { registerDatabase } from "./database/index.ts";
import { registerDevice } from "./device/index.ts";
import { registerDocuments } from "./documents/index.ts";
import { registerDownloads } from "./downloads/index.ts";
import { registerEmergencyPlans } from "./emergency-plans/index.ts";
import { registerEncryption } from "./encryption/index.ts";
import { registerExportAll } from "./export-all/index.ts";
import { registerGames } from "./games/index.ts";
import { registerGarden } from "./garden/index.ts";
import { registerHeard } from "./heard/index.ts";
import { registerHighlights } from "./highlights/index.ts";
import { registerHouseholdPapers } from "./household-papers/index.ts";
import { registerHouseholds } from "./households/index.ts";
import { registerHttps } from "./https/index.ts";
import { registerImports } from "./imports/index.ts";
import { registerKiwix } from "./kiwix/index.ts";
import { registerLayers } from "./layers/index.ts";
import { registerLearning } from "./learning/index.ts";
import { registerLinks } from "./links/index.ts";
import { registerManage } from "./manage/index.ts";
import { registerMaps } from "./maps/index.ts";
import { registerMerge } from "./merge/index.ts";
import { registerMesh } from "./mesh/index.ts";
import { registerMorse } from "./morse/index.ts";
import { registerNetwork } from "./network/index.ts";
import { registerNotes } from "./notes/index.ts";
import { registerNuclear } from "./nuclear/index.ts";
import { registerPortable } from "./portable/index.ts";
import { registerPower } from "./power/index.ts";
import { registerPropagation } from "./propagation/index.ts";
import { registerReadiness } from "./readiness/index.ts";
import { registerRepeaters } from "./repeaters/index.ts";
import { registerRetrieval } from "./retrieval/index.ts";
import { registerRoads } from "./roads/index.ts";
import { registerSatellites } from "./satellites/index.ts";
import { registerSearch } from "./search/index.ts";
import { registerSemantic } from "./semantic/index.ts";
import { registerStreets } from "./streets/index.ts";
import { registerSupplies } from "./supplies/index.ts";
import { registerTides } from "./tides/index.ts";
import { registerTools } from "./tools/index.ts";
import { registerUpdate } from "./update/index.ts";
import { registerWeather } from "./weather/index.ts";
import { registerWebPages } from "./webpages/index.ts";

export type ModuleRegister = (app: FastifyInstance, ctx: AppContext) => Promise<void>;

export const modules: ModuleRegister[] = [
  // The device (status, clock, /metrics), first: its hooks time every request. It reads the other modules only when asked.
  registerDevice,
  registerSearch,
  registerSemantic,
  registerRetrieval,
  registerAnswers,
  registerDocuments,
  registerNotes,
  registerHighlights,
  registerChat,
  registerImports,
  registerCollections,
  registerBooks,
  registerKiwix,
  registerDownloads,
  registerLinks,
  registerWebPages,
  registerCatalog,
  registerMaps,
  // Households and people, after the map whose saved places are their homes and before every module that keeps things for a household, on a line of its own.
  registerHouseholds,
  registerRepeaters,
  registerEncryption,
  registerBackup,
  registerDatabase,
  registerPortable,
  registerMerge,
  registerManage,
  registerHttps,
  registerContacts,
  registerPropagation,
  registerPower,
  registerSupplies,
  registerNuclear,
  registerNetwork,
  registerLayers,
  registerWeather,
  registerEmergencyPlans,
  // The Morse trainer (Radio), on a line of its own so that other additions merge cleanly.
  registerMorse,
  // Games, on a line of its own so that other additions merge cleanly.
  registerGames,
  // Audiobooks (Library), after books, on a line of its own so that other additions merge cleanly.
  registerAudiobooks,
  // Messages: the household board, on a line of its own so that other additions merge cleanly.
  registerBoard,
  // Learning progress in reference archives (the reader), on a line of its own so that other additions merge cleanly.
  registerLearning,
  // The mesh radio link, after the board it is a transport of, on a line of its own.
  registerMesh,
  // The household's papers (medical sheets, keeping in touch, the binder), after the mesh link, on a line of their own.
  registerHouseholdPapers,
  // Readiness (the log of events, routine checks, the offline drill), after the papers, on a line of its own.
  registerReadiness,
  // Garden (Tools): the record of sowings and the last-frost date, on a line of its own.
  registerGarden,
  // Tide times (Tools): predictions from bundled harmonic constants, nothing kept, on a line of its own.
  registerTides,
  // Bringing in a Calibre library (Library), after documents, on a line of its own.
  registerCalibre,
  // Updating Outpost itself (Settings, Updates), after backups it makes first, on a line of its own.
  registerUpdate,
  // Taking everything out (Settings), after every module whose things it gathers, on a line of its own.
  registerExportAll,
  // Satellite tracking (Radio), on a line of its own so that other additions merge cleanly.
  registerSatellites,
  // Heard on the radio (APRS, aircraft, ships), after the mesh link whose positions it keeps for the range view, on a line of its own.
  registerHeard,
  // Road routes (Maps): main-roads networks and planned directions, on a line of its own.
  registerRoads,
  // Streets for routes (the optional Valhalla service), after the road routes it builds on, on a line of its own.
  registerStreets,
  // Tools a language model may call (Chat, and /mcp), last: they read from every module above.
  registerTools,
];
