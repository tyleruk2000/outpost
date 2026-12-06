/**
 * Works out from one road network's file where its roads are and whether they reach
 * Northern Ireland, away from the server's thread (service.ts, `recordReach`). A network's
 * file is tens to hundreds of megabytes of arrays: reading it here keeps the server answering.
 */
import { parentPort, workerData } from "node:worker_threads";
import { reachesNorthernIreland } from "./countries.ts";
import { readNetworkFile } from "./network-file.ts";
import { reachCellsOf } from "./reach-cells.ts";

const { file } = workerData as { file: string };
try {
  const data = await readNetworkFile(file);
  parentPort?.postMessage({ ok: true, northernIreland: reachesNorthernIreland(data.nodeLat, data.nodeLon), reach: reachCellsOf(data) });
} catch (error) {
  parentPort?.postMessage({ ok: false, message: error instanceof Error ? error.message : String(error) });
}
