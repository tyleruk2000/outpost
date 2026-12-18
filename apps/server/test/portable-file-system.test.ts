/**
 * Telling a FAT32 drive (no file of 4 GB or more) from the rest. Linux says through `statfs`.
 * macOS does not: with its FSKit drivers an exFAT and a FAT32 volume both answer type 24
 * (seen on macOS 15, 18 December 2026), so there the volume's type is read from what `mount`
 * lists. The listing below is that Mac's, with a share and a FUSE volume added.
 */
import fs from "node:fs";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { fatOrOther, fileSystemOf, macFileSystemOf, parseMacMounts } from "../src/modules/portable/file-system.ts";
import type { CommandRunner } from "../src/modules/storage/shares/commands.ts";
import { tempDir } from "./temp.ts";

const MOUNTS = `/dev/disk3s1s1 on / (apfs, sealed, local, read-only, journaled)
devfs on /dev (devfs, local, nobrowse)
/dev/disk3s6 on /System/Volumes/VM (apfs, local, noexec, journaled, noatime, nobrowse)
/dev/disk3s5 on /System/Volumes/Data (apfs, local, journaled, nobrowse, protect, root data)
map auto_home on /System/Volumes/Data/home (autofs, automounted, nobrowse)
/dev/disk6s1 on /Volumes/OUTPOST (exfat, local, nodev, nosuid, noowners, noatime, fskit, mounted by tyler)
/dev/disk7s1 on /Volumes/OLD STICK (msdos, local, nodev, nosuid, noowners, noatime, fskit, mounted by tyler)
/dev/disk8s2 on /Volumes/Time Machine (hfs, local, nodev, nosuid, journaled)
//tyler@nas.local/media on /Volumes/media (smbfs, nodev, nosuid, mounted by tyler)
ntfs-3g on /Volumes/Windows (macfuse, local, synchronous)
/dev/disk9s1 on /Volumes/Trip (2024) on tour (exfat, local, nodev, nosuid, noowners)
`;

describe("the file system of a drive", () => {
  afterEach(() => vi.restoreAllMocks());

  it("reads each volume's folder and type from what mount lists", () => {
    const mounts = parseMacMounts(MOUNTS);
    expect(mounts).toHaveLength(11);
    expect(mounts).toContainEqual({ mountPoint: "/", type: "apfs" });
    expect(mounts).toContainEqual({ mountPoint: "/Volumes/OLD STICK", type: "msdos" });
    expect(mounts).toContainEqual({ mountPoint: "/Volumes/media", type: "smbfs" });
    // A name with brackets and " on " in it.
    expect(mounts).toContainEqual({ mountPoint: "/Volumes/Trip (2024) on tour", type: "exfat" });
    expect(parseMacMounts("")).toEqual([]);
    expect(parseMacMounts("nonsense\n(apfs)\n/dev/disk1 on relative (apfs)\n")).toEqual([]);
  });

  it("takes the volume a folder is on to be the deepest one that holds it", () => {
    const mounts = parseMacMounts(MOUNTS);
    expect(macFileSystemOf(mounts, "/Volumes/OUTPOST/outpost")).toBe("exfat");
    expect(macFileSystemOf(mounts, "/Volumes/OUTPOST")).toBe("exfat");
    expect(macFileSystemOf(mounts, "/Volumes/OLD STICK/outpost/library")).toBe("msdos");
    expect(macFileSystemOf(mounts, "/System/Volumes/Data/Users/tyler/drive")).toBe("apfs");
    expect(macFileSystemOf(mounts, "/Users/tyler/drive")).toBe("apfs");
    // Beside a volume, not in it.
    expect(macFileSystemOf(mounts, "/Volumes/OUTPOST 2/outpost")).toBe("apfs");
    expect(macFileSystemOf([], "/Volumes/OUTPOST")).toBeNull();
  });

  it("says FAT of msdos, something else of the formats without its limit, and nothing of a share or a FUSE volume", () => {
    expect(fatOrOther("msdos")).toBe("fat");
    for (const type of ["exfat", "apfs", "hfs"]) expect(fatOrOther(type), type).toBe("other");
    // A share may be a FAT32 stick in a router; a FUSE volume may be anything.
    for (const type of ["smbfs", "nfs", "macfuse", "autofs", "webdav", ""]) expect(fatOrOther(type), type).toBeNull();
    expect(fatOrOther(null)).toBeNull();
  });

  const listing =
    (output: string, code = 0): CommandRunner =>
    async (file, args) => {
      expect(file).toBe("/sbin/mount");
      expect(args).toEqual([]);
      return { code, stdout: output, stderr: "", timedOut: false };
    };

  it("asks mount on a Mac, for the folder that exists when the one asked about does not yet", async () => {
    const drive = fs.realpathSync.native(tempDir("outpost-fs-"));
    const mounted = (type: string) => `/dev/disk3s1s1 on / (apfs, local)\n/dev/disk6s1 on ${drive} (${type}, local, fskit)\n`;
    const target = path.join(drive, "outpost", "not made yet");
    expect(await fileSystemOf(target, { platform: "darwin", run: listing(mounted("exfat")) })).toBe("other");
    expect(await fileSystemOf(target, { platform: "darwin", run: listing(mounted("msdos")) })).toBe("fat");
    expect(await fileSystemOf(target, { platform: "darwin", run: listing(mounted("smbfs")) })).toBeNull();
    // mount could not be run, or said nothing: it cannot be told.
    expect(await fileSystemOf(target, { platform: "darwin", run: listing("", 1) })).toBeNull();
    expect(await fileSystemOf(target, { platform: "darwin", run: listing("") })).toBeNull();
  });

  it("goes by statfs on Linux and runs nothing", async () => {
    const drive = tempDir("outpost-fs-");
    const never: CommandRunner = async () => {
      throw new Error("nothing is run on Linux");
    };
    expect(await fileSystemOf(drive, { platform: "linux", run: never })).toBeNull();
    const statfs = fs.promises.statfs;
    vi.spyOn(fs.promises, "statfs").mockImplementation((async (folder: fs.PathLike) => ({
      ...(await statfs(folder)),
      type: 0x4d44,
    })) as typeof fs.promises.statfs);
    expect(await fileSystemOf(drive, { platform: "linux", run: never })).toBe("fat");
  });
});
