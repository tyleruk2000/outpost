/**
 * Whether a drive is formatted as FAT32, which cannot hold a file of 4 GB or more.
 *
 * Linux says through `statfs`: FAT answers its own number. macOS does not: an exFAT and a
 * FAT32 volume both answer the same number there (24 with macOS 15's FSKit drivers, seen
 * 18 December 2026; the numbers are handed out as drivers load), and Node does not give the
 * name the system keeps beside it. So on a Mac the volume's type is read from what `mount`
 * lists, as the shares feature reads its SMB lines: started by its full path with no
 * arguments, never through a shell, with a time limit (`runCommand`). Nothing a person
 * typed reaches the program; the folder is only compared with what it prints.
 */
import fs from "node:fs";
import path from "node:path";
import { statfs } from "../../core/free-space.ts";
import { isInside } from "../../core/fs-safe.ts";
import { type CommandRunner, runCommand } from "../storage/shares/commands.ts";

/** "fat": FAT12/16/32. "other": seen to be a format without FAT's limit. null: it could not be told. */
export type DriveFileSystem = "fat" | "other" | null;

const MOUNT = "/sbin/mount";
/** MSDOS_SUPER_MAGIC: what Linux's vfat answers. */
const LINUX_FAT = 0x4d44;

export interface MacMount {
  mountPoint: string;
  /** As mount names it: apfs, hfs, exfat, msdos, smbfs, … */
  type: string;
}

/** Reads what `mount` prints on macOS, a line for each volume: `<device> on <folder> (<type>, <options>)`. */
export function parseMacMounts(output: string): MacMount[] {
  const mounts: MacMount[] = [];
  for (const line of output.split("\n")) {
    // The options are the last bracket; a volume's name may hold brackets, and " on ", of its own.
    const options = line.lastIndexOf(" (");
    const on = line.indexOf(" on /");
    if (options < 0 || on < 0 || on >= options || !line.endsWith(")")) continue;
    const type = line
      .slice(options + 2, -1)
      .split(",")[0]!
      .trim();
    if (type) mounts.push({ mountPoint: line.slice(on + 4, options), type });
  }
  return mounts;
}

/** The type of the volume a folder is on: that of the deepest listed volume holding it. `realFolder` with links followed. */
export function macFileSystemOf(mounts: readonly MacMount[], realFolder: string): string | null {
  let found: MacMount | undefined;
  for (const mount of mounts) {
    if (isInside(mount.mountPoint, realFolder) && (!found || mount.mountPoint.length > found.mountPoint.length)) found = mount;
  }
  return found?.type ?? null;
}

/**
 * What a volume's type says of the 4 GB limit. Only what is known is said: a share may be a
 * FAT32 stick in a router, and a FUSE volume may be anything, so of those nothing is said.
 */
export function fatOrOther(type: string | null): DriveFileSystem {
  if (type === "msdos") return "fat";
  if (type === "exfat" || type === "apfs" || type === "hfs") return "other";
  return null;
}

/** The file system of the drive a folder is on, or will be on once it is made. */
export async function fileSystemOf(
  folder: string,
  system: { platform: NodeJS.Platform; run: CommandRunner } = { platform: process.platform, run: runCommand },
): Promise<DriveFileSystem> {
  let probe = folder;
  while (!fs.existsSync(probe) && path.dirname(probe) !== probe) probe = path.dirname(probe);
  const stats = await statfs(probe).catch(() => undefined);
  // exFAT, NTFS and the rest have no such limit; a FUSE mount cannot be told and says nothing.
  if (stats?.type === LINUX_FAT) return "fat";
  if (system.platform !== "darwin") return null;
  const real = await fs.promises.realpath(probe).catch(() => undefined);
  if (!real) return null;
  const listed = await system.run(MOUNT, [], { timeoutMs: 5_000 }).catch(() => undefined);
  if (listed?.code !== 0) return null;
  return fatOrOther(macFileSystemOf(parseMacMounts(listed.stdout), real));
}

/** The seam tests stand in for: what a test machine's own disk is formatted as is not what a test is about. */
export const driveFileSystem = { of: fileSystemOf };
