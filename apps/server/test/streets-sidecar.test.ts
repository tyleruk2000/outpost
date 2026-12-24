/**
 * The streets sidecar's script (docker/valhalla/outpost-valhalla.sh): a build runs at low
 * processor and disk priority where `nice` and `ionice` are there and allowed, and still
 * runs where they are not. Run with stand-ins for the two on an otherwise empty PATH;
 * nothing of Valhalla is needed.
 */
import { execFileSync, spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { expect, it } from "vitest";
import { programGate } from "./gates.ts";
import { tempDir } from "./temp.ts";

const SCRIPT = path.resolve(import.meta.dirname, "../../../docker/valhalla/outpost-valhalla.sh");
const BASH = ["/bin/bash", "/usr/bin/bash"].find((file) => fs.existsSync(file));
const bash = programGate("bash", BASH !== undefined);
/** Whether this system's stat and df take GNU's options, as the container's do (Linux); not on macOS. */
const REAL_DF = ["/bin/df", "/usr/bin/df"].find((file) => fs.existsSync(file)) ?? "df";
const GNU_STAT_AND_DF =
  spawnSync("stat", ["-c", "%s", SCRIPT]).status === 0 && spawnSync("df", ["-B1", "--output=avail", path.dirname(SCRIPT)]).status === 0;

/** The kernel's memory figures as the script reads them, with plenty free: the same on Linux and on macOS (no /proc). */
function meminfo(): string {
  const file = path.join(tempDir("outpost-sidecar-meminfo-"), "meminfo");
  fs.writeFileSync(file, "MemTotal:       16384000 kB\nMemFree:         8192000 kB\nMemAvailable:   12288000 kB\n");
  return file;
}

/** A folder for PATH with the tools given: each a stand-in that runs what follows its options, or refuses. */
function tools(spec: Record<string, "works" | "refuses">): string {
  const dir = tempDir("outpost-sidecar-path-");
  for (const [name, how] of Object.entries(spec)) {
    const body =
      how === "works"
        ? // Skip the options ("-n 19", "-c 3") and run the command.
          '#!/bin/bash\nwhile [ "$#" -gt 0 ]; do case "$1" in -*) shift 2 ;; *) break ;; esac; done\n"$@"\n'
        : `#!/bin/bash\necho "${name}: ioprio_set failed: Operation not permitted" >&2\nexit 1\n`;
    fs.writeFileSync(path.join(dir, name), body, { mode: 0o755 });
  }
  return dir;
}

const priority = (pathDir: string) =>
  execFileSync(BASH!, [SCRIPT, "priority"], { env: { PATH: pathDir, VALHALLA_HOME: tempDir("outpost-sidecar-home-") } })
    .toString()
    .trim();

bash.describe("the streets sidecar's build priority", () => {
  it("builds at the lowest processor and idle disk priority where both tools work", () => {
    expect(priority(tools({ nice: "works", ionice: "works" }))).toBe("nice -n 19 ionice -c 3");
  });

  it("leaves out a tool that is not there or not allowed, and builds at normal priority with neither", () => {
    expect(priority(tools({ nice: "works", ionice: "refuses" }))).toBe("nice -n 19");
    expect(priority(tools({ nice: "works" }))).toBe("nice -n 19");
    expect(priority(tools({ ionice: "works" }))).toBe("ionice -c 3");
    expect(priority(tools({}))).toBe("");
  });

  it("launches each step of a build through them", () => {
    // Stand-ins that write down how they were called, then run what follows their options; a step that does the same.
    const dir = tempDir("outpost-sidecar-launch-");
    const log = path.join(dir, "launched.log");
    const recording =
      '#!/bin/bash\necho "$(basename "$0") $*" >> "$LAUNCH_LOG"\nwhile [ "$#" -gt 0 ]; do case "$1" in -*) shift 2 ;; *) break ;; esac; done\n"$@"\n';
    for (const name of ["nice", "ionice"]) fs.writeFileSync(path.join(dir, name), recording, { mode: 0o755 });
    fs.writeFileSync(path.join(dir, "step"), '#!/bin/bash\necho "step $*" >> "$LAUNCH_LOG"\n', { mode: 0o755 });
    // The 5 s wait between looks at the step, made short.
    fs.writeFileSync(path.join(dir, "sleep"), "#!/bin/bash\nexec /bin/sleep 0.1\n", { mode: 0o755 });
    const work = tempDir("outpost-sidecar-work-");
    execFileSync(BASH!, ["-c", `source "$1"; low_priority; run_stage "$2" tiles "Building" step --threads 2`, "-", SCRIPT, work], {
      env: {
        PATH: `${dir}:${process.env.PATH}`,
        LAUNCH_LOG: log,
        VALHALLA_HOME: tempDir("outpost-sidecar-home-"),
        VALHALLA_MEMINFO: meminfo(),
      },
    });
    const launched = fs.readFileSync(log, "utf8").trim().split("\n");
    // The probes (`nice -n 19 true`, `ionice -c 3 true`), then the step under both.
    expect(launched.slice(-3)).toEqual(["nice -n 19 ionice -c 3 step --threads 2", "ionice -c 3 step --threads 2", "step --threads 2"]);
  });

  it("does not look for them on a health check", () => {
    const dir = tempDir("outpost-sidecar-health-");
    const log = path.join(dir, "launched.log");
    for (const name of ["nice", "ionice"])
      fs.writeFileSync(path.join(dir, name), '#!/bin/bash\necho "$(basename "$0")" >> "$LAUNCH_LOG"\n', { mode: 0o755 });
    execFileSync(BASH!, [SCRIPT, "health"], {
      env: { PATH: `${dir}:${process.env.PATH}`, LAUNCH_LOG: log, VALHALLA_HOME: tempDir("outpost-sidecar-home-") },
    });
    expect(fs.existsSync(log)).toBe(false);
  });
});

/**
 * The service's side of the shared folder, with stand-ins for Valhalla's tools: each step
 * succeeds at once, and the packing step writes a small tiles.tar. Python, tar and the
 * rest are the real ones.
 */
bash.describe("the streets sidecar taking a request", () => {
  function standIns(): string {
    const dir = tempDir("outpost-sidecar-tools-");
    const put = (name: string, body: string) => fs.writeFileSync(path.join(dir, name), `#!/bin/bash\n${body}\n`, { mode: 0o755 });
    // Writes a configuration; for serving the new streets (after the swap), a cancel arrives then, if asked.
    put(
      "valhalla_build_config",
      // Every configuration asked for is written down, one option to a "|", to see where heights were read from.
      // It names the boundaries database as Valhalla's does (mjolnir.admin), for the stand-ins below to find.
      '(IFS="|"; echo "$*") >> "$VALHALLA_HOME/config.log"\n' +
        'case "$2" in */current/tiles) if [ -n "$CANCEL_AT_SERVE" ]; then printf %s "$CANCEL_AT_SERVE" > "$VALHALLA_HOME/cancel"; fi ;; esac\n' +
        'admin=""; while [ "$#" -gt 0 ]; do if [ "$1" = --mjolnir-admin ]; then admin="$2"; fi; shift; done\n' +
        'printf \'{"mjolnir": {"admin": "%s"}}\\n\' "$admin"',
    );
    // The boundaries database: where Valhalla is told to keep it, read from the configuration.
    put("admin_of", 'python3 -c \'import json, sys; print(json.load(open(sys.argv[1]))["mjolnir"]["admin"])\' "$1"');
    // Reads the boundaries and saves them as Valhalla does: saving fails (SQLite on an SMB share) under NO_SQLITE_UNDER.
    // Its log, when asked, as Valhalla's was on 22 Dec 2026: harmless warnings, then the error, then nothing more.
    put(
      "valhalla_build_admins",
      'admin=$(admin_of "$2")\necho "$admin" >> "$VALHALLA_HOME/admins.log"\n' +
        'echo "2026/12/22 14:01:00.000 [INFO] Parsing files: $3"\n' +
        'if [ -n "$NO_SQLITE_UNDER" ]; then case "$admin" in "$NO_SQLITE_UNDER"/*)\n' +
        '  for i in $(seq 1 28); do echo "2026/12/22 14:02:13.$i [WARN] sqlite3_step() error: NOT NULL constraint failed: admin_access.admin_id.  Ignore if not using a planet extract or check if there was a problem with the extract."; done\n' +
        '  echo "2026/12/22 14:02:26.411 [ERROR] failed to save database to $admin"; exit 1 ;; esac; fi\n' +
        'echo boundaries > "$admin"',
    );
    // Builds: reads the boundaries saved; fails, when asked, after Valhalla's harmless warnings.
    put(
      "valhalla_build_tiles",
      'admin=$(admin_of "$2")\n[ -r "$admin" ] || { echo "[ERROR] no boundaries at $admin"; exit 1; }\n' +
        'if [ -n "$TILES_FAIL" ]; then echo "2026/12/22 15:00:00.000 [WARN] Duplicate relation"; echo "terminate called after throwing an instance of \'std::runtime_error\'"; echo "  what():  $TILES_FAIL"; echo "2026/12/22 15:00:01.000 [INFO] cleaning up"; exit 134; fi\nexit 0',
    );
    // Making the streets' own work folder finds the disk full, when asked.
    put(
      "mkdir",
      'for last; do :; done\nif [ -n "$MKDIR_FULL" ] && [ "$last" = "$VALHALLA_HOME/work" ]; then echo "mkdir: cannot create directory: No space left on device" >&2; exit 1; fi\nexec /bin/mkdir "$@"',
    );
    put("osmium", "exit 0");
    // Packs: a real tar, so the import check passes; then, if asked, a cancel arrives as it ends.
    put(
      "valhalla_build_extract",
      'dir=$(dirname "$2"); mkdir -p "$dir/x"; echo tile > "$dir/x/t"; tar -cf "$dir/tiles.tar" -C "$dir/x" t; rm -rf "$dir/x"\n' +
        'if [ -n "$CANCEL_AS_PACKED" ]; then printf %s "$CANCEL_AS_PACKED" > "$VALHALLA_HOME/cancel"; fi\nexit 0',
    );
    put("valhalla_service", 'echo "serving $1" >> "$VALHALLA_HOME/service.log"\nexec /bin/sleep 30 >/dev/null 2>&1');
    // The copy back to the streets' volume finds it full, when asked.
    put(
      "cp",
      'for last; do :; done\nif [ -n "$CP_FULL" ] && [ "$last" = "$VALHALLA_HOME/work/" ]; then echo partial > "$VALHALLA_HOME/work/tiles.tar"; echo "cp: error writing \'$VALHALLA_HOME/work/tiles.tar\': No space left on device" >&2; exit 1; fi\nexec /bin/cp "$@"',
    );
    put("sleep", "exec /bin/sleep 0.05");
    // The script runs in a Linux container with GNU's stat and df. Where those are not GNU's (macOS),
    // stand-ins answer the two questions it asks them in GNU's words: a file's size, and the space free (plenty).
    if (!GNU_STAT_AND_DF)
      put("stat", 'if [ "$1" = -c ] && [ "$2" = %s ]; then wc -c < "$3" | tr -d " "; exit 0; fi\nexec /usr/bin/stat "$@"');
    const plenty = GNU_STAT_AND_DF ? `exec ${REAL_DF} "$@"` : "echo Avail; echo 1000000000000";
    // A disk nearly full, when asked: in a folder under DF_SMALL_UNDER, 1 MB is free.
    put(
      "df",
      'for last; do :; done\nif [ -n "$DF_SMALL_UNDER" ]; then case "$last" in "$DF_SMALL_UNDER"|"$DF_SMALL_UNDER"/*) echo Avail; echo 1000000; exit 0 ;; esac; fi\n' +
        `if [ "$1" = -B1 ] && [ "$2" = --output=avail ]; then ${plenty}; exit 0; fi\nexec ${REAL_DF} "$@"`,
    );
    return dir;
  }

  /** A home with streets in use (current/ with a tileset named "In use"), and a small country file. */
  function home() {
    const dir = tempDir("outpost-sidecar-home-");
    fs.mkdirSync(path.join(dir, "current"));
    fs.writeFileSync(path.join(dir, "current", "tiles.tar"), "in use");
    fs.writeFileSync(path.join(dir, "current", "tileset.json"), JSON.stringify({ name: "In use" }));
    const pbf = path.join(dir, "kent.osm.pbf");
    fs.writeFileSync(pbf, "pbf");
    return { dir, pbf };
  }

  function run(homeDir: string, script: string, env: Record<string, string> = {}) {
    return execFileSync(BASH!, ["-c", `source "$1"; ${script}`, "-", SCRIPT], {
      env: {
        PATH: `${standIns()}:${process.env.PATH}`,
        VALHALLA_HOME: homeDir,
        VALHALLA_MIN_AVAILABLE_MB: "1",
        VALHALLA_MEMINFO: meminfo(),
        ...env,
      },
      stdio: ["ignore", "pipe", "pipe"],
    }).toString();
  }
  const statusOf = (dir: string) => JSON.parse(fs.readFileSync(path.join(dir, "status.json"), "utf8"));
  const ask = (dir: string, request: unknown) => fs.writeFileSync(path.join(dir, "request.json"), JSON.stringify(request));
  const inUse = (dir: string) => JSON.parse(fs.readFileSync(path.join(dir, "current", "tileset.json"), "utf8")).name;

  it("builds and swaps the new streets in, saying it beats", () => {
    const { dir, pbf } = home();
    ask(dir, { id: "job1", name: "Kent", extracts: [pbf], regions: [] });
    run(dir, "handle_request; stop_service");
    expect(statusOf(dir)).toMatchObject({ state: "ready", id: "job1", heartbeatS: 30 });
    expect(inUse(dir)).toBe("Kent");
  });

  it("reads a name with a line break in it as a name, never as the remove field or a path", () => {
    const { dir, pbf } = home();
    ask(dir, { id: "job2", name: "Kent\nyes\n/etc\nyes", extracts: [pbf] });
    run(dir, "handle_request; stop_service");
    const status = statusOf(dir);
    expect(status.state).toBe("ready");
    expect(inUse(dir)).toBe("Kent yes /etc yes");
    // Not the boolean true: not a removal.
    ask(dir, { id: "job3", remove: "yes", name: "x", extracts: [pbf] });
    run(dir, "handle_request; stop_service");
    expect(fs.existsSync(path.join(dir, "current", "tiles.tar"))).toBe(true);
  });

  it("refuses a request with a control character in a path or a bad id, keeping the streets in use", () => {
    const { dir, pbf } = home();
    ask(dir, { id: "job4", name: "Kent", extracts: [`${pbf}\n${pbf}`] });
    run(dir, "handle_request");
    // Said for that request, by its id, and as a request not read (stage "request"), not as a build that failed.
    expect(statusOf(dir)).toMatchObject({ state: "failed", id: "job4", stage: "request", message: "The request could not be read." });
    ask(dir, { id: "job 5\n", remove: true });
    run(dir, "handle_request");
    expect(statusOf(dir)).toMatchObject({ state: "failed", id: null, stage: "request", message: "The request could not be read." });
    expect(inUse(dir)).toBe("In use");
  });

  it("does not stop when the request is taken back just before it is read", () => {
    const { dir } = home();
    expect(run(dir, "handle_request; echo still-here")).toContain("still-here");
  });

  it("stops on a cancel for this build left before it was taken, and ignores one left for another", () => {
    const { dir, pbf } = home();
    fs.writeFileSync(path.join(dir, "cancel"), "old-build");
    ask(dir, { id: "job6", name: "Kent", extracts: [pbf] });
    run(dir, "handle_request; stop_service");
    expect(statusOf(dir)).toMatchObject({ state: "ready", id: "job6" });
    fs.writeFileSync(path.join(dir, "cancel"), "job7");
    ask(dir, { id: "job7", name: "Sussex", extracts: [pbf] });
    run(dir, "handle_request; stop_service");
    expect(statusOf(dir)).toMatchObject({ state: "failed", id: "job7", message: "Stopped." });
    expect(inUse(dir)).toBe("Kent");
  });

  it("does not swap the new streets in when cancelled as the build ends", () => {
    const { dir, pbf } = home();
    ask(dir, { id: "job8", name: "Kent", extracts: [pbf] });
    run(dir, "handle_request; stop_service", { CANCEL_AS_PACKED: "job8" });
    expect(statusOf(dir)).toMatchObject({ state: "failed", id: "job8", message: "Stopped." });
    expect(inUse(dir)).toBe("In use");
    expect(fs.existsSync(path.join(dir, "work"))).toBe(false);
  });

  it("says the disk is full when the copy back fails, cleans up both work folders and keeps running", () => {
    const { dir, pbf } = home();
    const work = path.join(tempDir("outpost-sidecar-usb-"), "outpost-streets-work");
    ask(dir, { id: "job9", name: "Kent", extracts: [pbf], work });
    const out = run(dir, "handle_request; echo still-here; stop_service", { CP_FULL: "1" });
    expect(out).toContain("still-here");
    const status = statusOf(dir);
    expect(status).toMatchObject({ state: "failed", id: "job9" });
    expect(status.message).toMatch(/ran out of space/);
    expect(fs.existsSync(path.join(dir, "work"))).toBe(false);
    expect(fs.existsSync(path.join(work, "build"))).toBe(false);
    expect(inUse(dir)).toBe("In use");
  });

  it("says the disk is full when the streets' own work folder cannot be made, and keeps running", () => {
    const { dir, pbf } = home();
    const work = path.join(tempDir("outpost-sidecar-usb-"), "outpost-streets-work");
    ask(dir, { id: "job12", name: "Kent", extracts: [pbf], work });
    const out = run(dir, "handle_request; echo still-here; stop_service", { MKDIR_FULL: "1" });
    expect(out).toContain("still-here");
    expect(statusOf(dir)).toMatchObject({ state: "failed", id: "job12" });
    expect(statusOf(dir).message).toMatch(/ran out of space/);
    expect(fs.existsSync(path.join(work, "build"))).toBe(false);
    expect(inUse(dir)).toBe("In use");
  });

  /** The value of one option in each configuration written, in order. */
  const configured = (dir: string, option: string) =>
    fs
      .readFileSync(path.join(dir, "config.log"), "utf8")
      .trim()
      .split("\n")
      .map((line) => {
        const options = line.split("|");
        return options[options.indexOf(option) + 1];
      });
  /** Every file called admins.sqlite under these folders. */
  const boundariesIn = (...dirs: string[]) =>
    dirs.flatMap((each) =>
      fs.existsSync(each)
        ? (fs.readdirSync(each, { recursive: true }) as string[]).filter((f) => path.basename(f) === "admins.sqlite")
        : [],
    );

  it("keeps the boundaries database on the streets' own volume when it works on another disk, and leaves none behind", () => {
    const { dir, pbf } = home();
    const share = tempDir("outpost-sidecar-nas-");
    const work = path.join(share, "outpost-streets-work");
    // Something of the person's in the folder: never the build's to remove.
    fs.mkdirSync(work);
    fs.writeFileSync(path.join(work, "notes.txt"), "mine");
    ask(dir, { id: "nas1", name: "Kent", extracts: [pbf], work });
    // On the share, as on an SMB share on 22 Dec 2026, SQLite cannot be saved.
    run(dir, "handle_request; stop_service", { NO_SQLITE_UNDER: share });
    expect(statusOf(dir)).toMatchObject({ state: "ready", id: "nas1" });
    expect(inUse(dir)).toBe("Kent");
    // Saved in the streets' own work folder; the large files (the tiles) on the share.
    expect(fs.readFileSync(path.join(dir, "admins.log"), "utf8").trim()).toBe(path.join(dir, "work", "admins.sqlite"));
    expect(configured(dir, "--mjolnir-tile-dir")[0]).toBe(path.join(work, "build", "tiles"));
    expect(configured(dir, "--mjolnir-timezone")[0]?.startsWith(path.join(dir, "work"))).toBe(true);
    expect(boundariesIn(dir, share)).toEqual([]);
    expect(fs.existsSync(path.join(dir, "work"))).toBe(false);
    expect(fs.existsSync(path.join(work, "build"))).toBe(false);
    // Only what the build made goes: the folder itself stays, with what was in it.
    expect(fs.readdirSync(work)).toEqual(["notes.txt"]);
  });

  it("removes the boundaries database from the streets' own volume when a build on another disk fails", () => {
    const { dir, pbf } = home();
    const share = tempDir("outpost-sidecar-nas-");
    const work = path.join(share, "outpost-streets-work");
    ask(dir, { id: "nas2", name: "Kent", extracts: [pbf], work });
    run(dir, "handle_request; stop_service", { NO_SQLITE_UNDER: share, TILES_FAIL: "Could not open the extract" });
    expect(statusOf(dir)).toMatchObject({ state: "failed", id: "nas2" });
    expect(statusOf(dir).message).toMatch(/^Valhalla stopped at "tiles": Could not open the extract\./);
    expect(inUse(dir)).toBe("In use");
    expect(boundariesIn(dir, share)).toEqual([]);
    expect(fs.existsSync(path.join(dir, "work"))).toBe(false);
    expect(fs.existsSync(path.join(work, "build"))).toBe(false);
  });

  it("asks for room for the boundaries database on the streets' own volume when it works on another disk", () => {
    const { dir, pbf } = home();
    const work = path.join(tempDir("outpost-sidecar-nas-"), "outpost-streets-work");
    ask(dir, { id: "nas3", name: "Kent", extracts: [pbf], work });
    run(dir, "handle_request; stop_service", { DF_SMALL_UNDER: dir });
    expect(statusOf(dir)).toMatchObject({ state: "failed", id: "nas3" });
    expect(statusOf(dir).message).toMatch(/^Not enough free space on the streets' own disk \(the valhalla-tiles volume\)/);
    expect(fs.existsSync(path.join(dir, "admins.log"))).toBe(false);
    expect(fs.existsSync(path.join(dir, "work"))).toBe(false);
    expect(fs.existsSync(path.join(work, "build"))).toBe(false);
    expect(inUse(dir)).toBe("In use");
  });

  /** The kernel's list of mounts as the script reads it: the folder given mounted from a NAS, as `type`. */
  function mountinfo(mountPoint: string, type: string): string {
    const file = path.join(tempDir("outpost-sidecar-mountinfo-"), "mountinfo");
    // A mount point with a space is written as the kernel writes it (\040).
    const escaped = mountPoint.replace(/ /g, "\\040");
    fs.writeFileSync(
      file,
      [
        "22 1 179:2 / / rw,noatime shared:1 - ext4 /dev/mmcblk0p2 rw",
        `40 22 0:44 / ${escaped} rw,relatime shared:20 - autofs systemd-1 rw,fd=50`,
        `41 40 0:45 / ${escaped} rw,relatime shared:21 - ${type} //nas.local/docs rw,vers=3.0,cache=strict`,
        "",
      ].join("\n"),
    );
    return file;
  }

  it("refuses at once to work on a network share, before anything is built there, and keeps the streets in use", () => {
    for (const type of ["cifs", "smb3", "nfs", "nfs4"]) {
      const { dir, pbf } = home();
      const share = path.join(tempDir("outpost-sidecar-nas-"), "docs share");
      const work = path.join(share, "outpost-streets-work");
      fs.mkdirSync(work, { recursive: true });
      fs.writeFileSync(path.join(work, "notes.txt"), "mine");
      // Heights made for it beforehand (Outpost makes them before it asks): removed, as for any build that ends.
      fs.mkdirSync(path.join(work, "elevation"));
      fs.writeFileSync(path.join(work, "elevation", "heights.json"), "{}");
      ask(dir, { id: `net-${type}`, name: "Kent", extracts: [pbf], work, elevation: "work" });
      run(dir, "handle_request; stop_service", { VALHALLA_MOUNTINFO: mountinfo(share, type) });
      expect(statusOf(dir)).toMatchObject({ state: "failed", id: `net-${type}` });
      expect(statusOf(dir).message).toBe(
        `${share} is on a network share (${type}), and a walking and cycling build cannot work on one: the routing engine renames its files in a way a network share refuses. The walking and cycling in use are as they were. Choose This device's own disk or a USB disk under Where it works; source files can still be read from a share.`,
      );
      // Nothing was built: no configuration written, no boundaries read.
      expect(fs.existsSync(path.join(dir, "config.log"))).toBe(false);
      expect(fs.existsSync(path.join(dir, "admins.log"))).toBe(false);
      expect(fs.readdirSync(work)).toEqual(["notes.txt"]);
      expect(inUse(dir)).toBe("In use");
    }
  });

  it("still works on another local disk, whatever is mounted elsewhere", () => {
    const { dir, pbf } = home();
    const usb = tempDir("outpost-sidecar-usb-");
    const work = path.join(usb, "outpost-streets-work");
    ask(dir, { id: "usb1", name: "Kent", extracts: [pbf], work });
    // A share is mounted, but not where this build works; the disk it works on is exFAT.
    const mounts = mountinfo(path.join(usb, "..", "elsewhere"), "cifs");
    fs.appendFileSync(mounts, `50 22 8:1 / ${usb} rw,relatime - exfat /dev/sda1 rw\n`);
    run(dir, "handle_request; stop_service", { VALHALLA_MOUNTINFO: mounts });
    expect(statusOf(dir)).toMatchObject({ state: "ready", id: "usb1" });
    expect(inUse(dir)).toBe("Kent");
    // Its boundaries database on the streets' own volume, as for any other disk (r82x).
    expect(fs.readFileSync(path.join(dir, "admins.log"), "utf8").trim()).toBe(path.join(dir, "work", "admins.sqlite"));
  });

  it("says the line of the log that says what failed, not the warnings before it, and keeps the whole log", () => {
    const { dir, pbf } = home();
    ask(dir, { id: "why1", name: "Kent", extracts: [pbf] });
    // As on 22 Dec 2026: 28 harmless warnings, then the error.
    run(dir, "handle_request; stop_service", { NO_SQLITE_UNDER: dir });
    expect(statusOf(dir)).toMatchObject({ state: "failed", id: "why1" });
    expect(statusOf(dir).message).toBe(
      `Valhalla stopped at "admins": failed to save database to ${path.join(dir, "work", "admins.sqlite")}. The walking and cycling in use are as they were. The whole log is last-build.log in the streets' own folder (the valhalla-tiles volume).`,
    );
    const log = fs.readFileSync(path.join(dir, "last-build.log"), "utf8");
    expect(log.match(/NOT NULL constraint failed/g)).toHaveLength(28);
    expect(inUse(dir)).toBe("In use");
  });

  it("picks the cause from a build log: an error over a warning, a crash's own words, short enough to read", () => {
    const { dir } = home();
    const pick = (lines: string[]) => {
      fs.writeFileSync(path.join(dir, "x.log"), lines.join("\n"));
      return run(dir, 'failure_line "$VALHALLA_HOME/x.log"').trim();
    };
    const warn = "2026/12/22 14:02:13.1 [WARN] sqlite3_step() error: NOT NULL constraint failed: admin_access.admin_id.";
    expect(
      pick([
        "2026/12/22 14:00:00.0 [INFO] Parsing",
        warn,
        "2026/12/22 14:02:26.4 [ERROR] failed to save database to /x/admins.sqlite",
        warn,
      ]),
    ).toBe("failed to save database to /x/admins.sqlite");
    expect(pick([warn, "terminate called after throwing an instance of 'std::runtime_error'", "  what():  Bad tile", "Aborted"])).toBe(
      "Bad tile",
    );
    // osmium and others: their own last line, never a warning when there is anything else.
    expect(pick(["osmium: Error: could not open file 'a.pbf'", warn])).toBe("osmium: Error: could not open file 'a.pbf'");
    expect(pick([warn, "Killed"])).toBe("Killed");
    expect(pick([warn])).toBe("sqlite3_step() error: NOT NULL constraint failed: admin_access.admin_id.");
    expect(pick([])).toBe("");
    // A long line keeps its start and its end (where a path's file is), with the middle left out.
    const long = pick([`2026/12/22 14:02:26.4 [ERROR] failed to save database to /${"a".repeat(600)}/admins.sqlite`]);
    expect(long.length).toBeLessThanOrEqual(300);
    expect(long.startsWith("failed to save database to /aaa")).toBe(true);
    expect(long.endsWith("aaa/admins.sqlite")).toBe(true);
    expect(long).toContain("…");
  });

  it("says in its last status when a cancel came after the swap had begun", () => {
    const { dir, pbf } = home();
    ask(dir, { id: "job13", name: "Kent", extracts: [pbf] });
    run(dir, "handle_request; stop_service", { CANCEL_AT_SERVE: "job13" });
    expect(statusOf(dir)).toMatchObject({ state: "ready", id: "job13", stage: "cancel-too-late" });
    expect(inUse(dir)).toBe("Kent");
    expect(fs.existsSync(path.join(dir, "cancel"))).toBe(false);
  });

  it("on starting again, removes a build's work folder on another disk left by a restart", () => {
    const { dir } = home();
    const work = path.join(tempDir("outpost-sidecar-usb-"), "outpost-streets-work");
    fs.mkdirSync(path.join(work, "build"), { recursive: true });
    fs.writeFileSync(path.join(work, "build", "tiles.tar"), "half");
    fs.writeFileSync(path.join(dir, "last-request.json"), JSON.stringify({ id: "job10", work }));
    fs.mkdirSync(path.join(dir, "work"));
    run(dir, "clean_up_after_restart");
    expect(fs.existsSync(path.join(work, "build"))).toBe(false);
    expect(fs.existsSync(path.join(dir, "work"))).toBe(false);
    // Never anything not so named.
    const other = path.join(tempDir("outpost-sidecar-usb-"), "photos");
    fs.mkdirSync(path.join(other, "build"), { recursive: true });
    fs.writeFileSync(path.join(dir, "last-request.json"), JSON.stringify({ id: "job11", work: other }));
    run(dir, "clean_up_after_restart");
    expect(fs.existsSync(path.join(other, "build"))).toBe(true);
  });

  /** Heights as Outpost leaves them for a build: a marker and one square's file (its content does not matter here). */
  function heightsIn(dir: string) {
    fs.mkdirSync(path.join(dir, "N51"), { recursive: true });
    fs.writeFileSync(path.join(dir, "N51", "N51E000.hgt"), "heights");
    fs.writeFileSync(path.join(dir, "heights.json"), JSON.stringify({ key: "k", written: ["N51/N51E000.hgt"], skipped: 0 }));
  }
  /** The heights folder each configuration was written with: the build's, then the one the new streets are served with. */
  const heightsConfigured = (dir: string) =>
    fs
      .readFileSync(path.join(dir, "config.log"), "utf8")
      .trim()
      .split("\n")
      .map((line) => {
        const options = line.split("|");
        return options[options.indexOf("--additional-data-elevation") + 1];
      });

  it("builds with the heights Outpost made, says so in the tileset, removes them and serves without them", () => {
    const { dir, pbf } = home();
    const heights = path.join(dir, "elevation");
    heightsIn(heights);
    ask(dir, { id: "hills1", name: "Kent", extracts: [pbf], elevation: "home", hills: { terrain: ["Kent (terrain)"], squares: 99 } });
    run(dir, "handle_request; stop_service");
    // It says it builds with heights: Outpost makes none for a service that does not.
    expect(statusOf(dir)).toMatchObject({ state: "ready", id: "hills1", heights: true });
    // Built with the heights; served with none. No option names an address to fetch heights from.
    expect(heightsConfigured(dir)).toEqual([heights, ""]);
    expect(fs.readFileSync(path.join(dir, "config.log"), "utf8")).not.toMatch(/elevation-url|elevation_url|https?:/);
    // The squares are counted from the files that were there, not taken from the request.
    expect(statusOf(dir).current.hills).toEqual({ terrain: ["Kent (terrain)"], squares: 1 });
    expect(fs.existsSync(heights)).toBe(false);
    expect(fs.existsSync(path.join(dir, "heights-in-use"))).toBe(false);
  });

  it("builds without heights exactly as before when none are named, and says the streets have no hills", () => {
    const { dir, pbf } = home();
    // A folder that happens to be there is not read unless the request names it.
    heightsIn(path.join(dir, "elevation"));
    ask(dir, { id: "flat1", name: "Kent", extracts: [pbf] });
    run(dir, "handle_request; stop_service");
    expect(heightsConfigured(dir)).toEqual(["", ""]);
    expect(statusOf(dir).current.hills).toBeNull();
    expect(fs.existsSync(path.join(dir, "elevation"))).toBe(true);
  });

  it("reads heights from the work folder on another disk, and removes them there", () => {
    const { dir, pbf } = home();
    const work = path.join(tempDir("outpost-sidecar-usb-"), "outpost-streets-work");
    heightsIn(path.join(work, "elevation"));
    ask(dir, { id: "hills2", name: "Kent", extracts: [pbf], work, elevation: "work", hills: { terrain: ["A", "B"] } });
    run(dir, "handle_request; stop_service");
    expect(statusOf(dir)).toMatchObject({ state: "ready", id: "hills2" });
    expect(heightsConfigured(dir)[0]).toBe(path.join(work, "elevation"));
    expect(statusOf(dir).current.hills).toEqual({ terrain: ["A", "B"], squares: 1 });
    expect(fs.existsSync(path.join(work, "elevation"))).toBe(false);
  });

  it("fails, keeping the streets in use, when the heights named are not there, and refuses any folder but its own", () => {
    const { dir, pbf } = home();
    ask(dir, { id: "hills3", name: "Kent", extracts: [pbf], elevation: "home" });
    run(dir, "handle_request; stop_service");
    expect(statusOf(dir)).toMatchObject({ state: "failed", id: "hills3" });
    expect(statusOf(dir).message).toMatch(/heights for hills were not found/);
    expect(inUse(dir)).toBe("In use");
    // "work" with no work folder given, and a path in place of the two words: nothing of either is read or removed.
    ask(dir, { id: "hills4", name: "Kent", extracts: [pbf], elevation: "work" });
    run(dir, "handle_request; stop_service");
    expect(statusOf(dir)).toMatchObject({ state: "failed", id: "hills4" });
    const photos = path.join(tempDir("outpost-sidecar-usb-"), "photos");
    heightsIn(photos);
    ask(dir, { id: "hills5", name: "Kent", extracts: [pbf], elevation: photos });
    run(dir, "handle_request; stop_service");
    expect(statusOf(dir)).toMatchObject({ state: "failed", id: "hills5", stage: "request" });
    expect(fs.existsSync(path.join(photos, "heights.json"))).toBe(true);
    expect(inUse(dir)).toBe("In use");
  });

  it("removes the heights when the build is stopped, and on starting again after a restart cut one short", () => {
    const { dir, pbf } = home();
    const heights = path.join(dir, "elevation");
    heightsIn(heights);
    ask(dir, { id: "hills6", name: "Kent", extracts: [pbf], elevation: "home" });
    run(dir, "handle_request; stop_service", { CANCEL_AS_PACKED: "hills6" });
    expect(statusOf(dir)).toMatchObject({ state: "failed", id: "hills6", message: "Stopped." });
    expect(fs.existsSync(heights)).toBe(false);
    // Cut short: the folder the build had taken is named in heights-in-use, and goes.
    const work = path.join(tempDir("outpost-sidecar-usb-"), "outpost-streets-work");
    heightsIn(path.join(work, "elevation"));
    fs.writeFileSync(path.join(dir, "heights-in-use"), path.join(work, "elevation"));
    run(dir, "clean_up_after_restart");
    expect(fs.existsSync(path.join(work, "elevation"))).toBe(false);
    expect(fs.existsSync(path.join(dir, "heights-in-use"))).toBe(false);
    // Heights Outpost is making for a build not yet asked for are not named there, and stay.
    heightsIn(heights);
    run(dir, "clean_up_after_restart");
    expect(fs.existsSync(heights)).toBe(true);
    // Never a folder not so named.
    const other = path.join(tempDir("outpost-sidecar-usb-"), "photos", "elevation");
    heightsIn(other);
    fs.writeFileSync(path.join(dir, "heights-in-use"), other);
    run(dir, "clean_up_after_restart");
    expect(fs.existsSync(other)).toBe(true);
  });

  it("starts the streets service again during a build if it stops", () => {
    const { dir } = home();
    run(
      dir,
      // Killed once it has said it is serving: killed sooner, it may never get as far as saying so.
      'start_service; until [ -s "$VALHALLA_HOME/service.log" ]; do /bin/sleep 0.01; done; kill "$SERVICE_PID"; wait "$SERVICE_PID" 2>/dev/null || true; run_stage "$VALHALLA_HOME" tiles "Building" /bin/sleep 0.3; stop_service',
    );
    const served = fs.readFileSync(path.join(dir, "service.log"), "utf8").trim().split("\n");
    expect(served).toHaveLength(2);
  });

  it("keeps the status file's time fresh while it runs, and never makes one that is not there", () => {
    const { dir } = home();
    run(dir, "heartbeat & beat=$!; /bin/sleep 0.3; kill $beat");
    expect(fs.existsSync(path.join(dir, "status.json"))).toBe(false);
    run(dir, 'write_status idle "" ""');
    const old = new Date(Date.now() - 3_600_000);
    fs.utimesSync(path.join(dir, "status.json"), old, old);
    run(dir, "heartbeat & beat=$!; /bin/sleep 0.3; kill $beat");
    expect(fs.statSync(path.join(dir, "status.json")).mtimeMs).toBeGreaterThan(Date.now() - 60_000);
  });
});
