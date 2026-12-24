#!/usr/bin/env bash
# Outpost's streets sidecar: builds Valhalla tiles from country files already on this
# computer and serves them to Outpost. It never fetches anything from the internet.
#
#   outpost-valhalla.sh serve              serve /tiles/current, and build or import when asked
#   outpost-valhalla.sh build OUT NAME PBF...   build once into the folder OUT (for build-tiles.sh)
#   outpost-valhalla.sh health             for the container's health check
#   outpost-valhalla.sh priority           the priority builds run at here ("nice -n 19 ionice -c 3")
#
# Asking, in /tiles (the valhalla-tiles volume, which Outpost also mounts):
#   request.json   written by Outpost, one of
#                  {"id": "...", "name": "United Kingdom", "extracts": ["/storage/internal/…/great-britain.osm.pbf", …],
#                   "regions": [{"regionId", "name", "country", "dataDate"}, …],   optional, copied into tileset.json
#                   "work": "/storage/usb-ssd/outpost-streets-work",                 optional, see below
#                   "elevation": "home" | "work",                                    optional, see below
#                   "hills": {"terrain": ["Great Britain (terrain)"]}}               optional, copied into tileset.json
#                  {"id": "...", "name": "United Kingdom", "import": "/storage/internal/…/streets-2026-11-23.tar"}
#                  {"id": "...", "remove": true}   stops serving and deletes the streets in use
#                  Taken once: it is renamed to last-request.json when work starts. "id" is
#                  letters, digits and _~.- (Outpost's task id, "~2" and on for a later try);
#                  a field with a control character in it (a path, "work", "import") refuses
#                  the request; one in "name" becomes a space. "remove" counts only as the
#                  JSON true. The fields reach the shell NUL-separated, so nothing in one can
#                  be read as another.
#                  "work" puts a build's working files (and its ~50 GB of writes for Great Britain)
#                  in that folder instead of /tiles/work: a USB SSD rather than an SD card, never a
#                  network share (a request naming a folder on cifs, smb3, smbfs, nfs or nfs4 is
#                  refused before anything is built: see network_fs). Its last part must be
#                  "outpost-streets-work", and the storage it is on must be mounted read-write in
#                  this service. The build works in its "build" folder, which is deleted afterwards
#                  (with "elevation", below); the folder itself, and anything else in it, is never
#                  deleted. Valhalla's boundaries database (SQLite, which a foreign filesystem such as
#                  exFAT cannot be trusted to save) stays in /tiles/work.
#                  "elevation" says Outpost has made heights for this build from its own installed terrain
#                  (.hgt files, one a square of a degree, as Valhalla reads them): "home" in /tiles/elevation,
#                  "work" in the "work" folder's elevation folder. The streets are then built with them
#                  (each street knows how steep it is), and tileset.json says so ("hills"). The folder is
#                  removed when the build ends, however it ends; the streets are served without it. Nothing
#                  is ever fetched for heights: no address for them is configured, and without "elevation"
#                  the streets are built without heights, as before.
#   cancel         the id of the build to stop (the tiles in use stay); one naming another id
#                  is left over and stops nothing (an empty one, from an older Outpost, stops
#                  whatever is building). Looked for before each step, every 5 s during one,
#                  and once more before the swap; once the swap has begun it is too late.
# Answering:
#   status.json    {"state": "idle"|"building"|"ready"|"failed", "id", "name", "stage", "message",
#                   "startedAt", "finishedAt", "current": tileset.json or null, "heartbeatS": 30,
#                   "heights": true}
#                  "heights": this service builds with heights when a request names them ("elevation").
#                  Outpost makes none for a service that does not say so (one older than this).
#                  Touched every heartbeatS seconds while the service runs (see heartbeat):
#                  Outpost takes one untouched for minutes as the service not running.
#                  "failed" with stage "request": the request could not be read (its id, when
#                  that could be). "ready" with stage "cancel-too-late": a cancel came once the
#                  swap had begun, and the new streets are in use.
#   current/       tiles.tar, valhalla.json, tileset.json: what is served
#                  tileset.json: {"name", "extracts": [{"file", "bytes"}], "builtAt", "tarBytes", "valhalla", "regions",
#                                 "hills": {"terrain": [...], "squares": 61} or null}
#
# A build works in /tiles/work and replaces current/ only when it has finished; a failed
# or stopped build leaves the tiles in use as they were, and its work folders (here, and
# outpost-streets-work/build on another disk) are removed, also on starting again after a
# restart cut one short.
# Measured on a Raspberry Pi 5
# (8 GB): Great Britain takes about an hour with two threads and writes about 53 GB to
# the disk it works on; see docs/development/street-routes-measurements.md.
set -euo pipefail

HOME_DIR="${VALHALLA_HOME:-/tiles}"
BUILD_THREADS="${VALHALLA_BUILD_THREADS:-2}"
SERVE_THREADS="${VALHALLA_SERVE_THREADS:-2}"
# Stop a build when the computer has less memory than this left (MB), so that Outpost
# and everything else on it keep working.
MIN_AVAILABLE_MB="${VALHALLA_MIN_AVAILABLE_MB:-800}"
# Where that is read from: the kernel's own figures. Another file only for the tests,
# which run this script on systems without /proc (macOS).
MEMINFO="${VALHALLA_MEMINFO:-/proc/meminfo}"
# The mounts this service sees, to know a work folder on a network share (see network_fs). Another file
# only for the tests; where there is none (macOS), no folder is taken as on one.
MOUNTINFO="${VALHALLA_MOUNTINFO:-/proc/self/mountinfo}"
# How often, in seconds, the service touches status.json while it runs (see heartbeat).
HEARTBEAT_S=30
PORT=8002

log() { printf '%s %s\n' "$(date -u +%Y-%m-%dT%H:%M:%SZ)" "$*" >&2; }

# network_fs PATH: the type of filesystem PATH is on when that is a network share (cifs, smb3, smbfs, nfs,
# nfs4), from the mount nearest it in MOUNTINFO (the last of those at one point, which is the one on top);
# nothing otherwise. A build never works on one: Valhalla 3.9.3's tiles stage renames a sorted file over the
# one it still holds open, which such a share refuses ("cannot rename: Input/output error" on way_nodes.bin,
# Pi 5 and a Synology share over SMB, 24 Dec 2026). Source files are only read, and may stay on one.
network_fs() {
  [ -r "$MOUNTINFO" ] || return 0
  python3 - "$MOUNTINFO" "$1" <<'PY' 2>/dev/null || true
import os, re, sys
def unescape(text):
    return re.sub(r"\\([0-7]{3})", lambda m: chr(int(m.group(1), 8)), text)
paths = {os.path.abspath(sys.argv[2]), os.path.realpath(sys.argv[2])}
best, kind = -1, ""
for line in open(sys.argv[1], encoding="utf-8", errors="replace"):
    left, sep, right = line.partition(" - ")
    fields = left.split()
    if not sep or len(fields) < 5 or not right.split():
        continue
    point = unescape(fields[4]).rstrip("/") or "/"
    if not any(p == point or p.startswith(point.rstrip("/") + "/") for p in paths):
        continue
    if len(point) >= best:
        best, kind = len(point), right.split()[0]
if kind in ("cifs", "smb3", "smbfs", "nfs", "nfs4"):
    print(kind)
PY
}
now_ms() { python3 -c 'import time; print(int(time.time() * 1000))'; }

# write_status STATE STAGE MESSAGE: status.json, written whole and renamed into place.
# Never stops the service: a status that cannot be written (a full disk) is logged, and
# the next one tries again.
STATUS_ID=""
STATUS_NAME=""
STATUS_STARTED=null
STATUS_FINISHED=null
write_status() {
  STATE="$1" STAGE="$2" MESSAGE="$3" ID="$STATUS_ID" NAME="$STATUS_NAME" HEARTBEAT_S="$HEARTBEAT_S" \
    STARTED="$STATUS_STARTED" FINISHED="$STATUS_FINISHED" HOME_DIR="$HOME_DIR" python3 - <<'EOF' || { log "status.json could not be written ($1)"; rm -f "$HOME_DIR/status.json.part"; }
import json, os
home = os.environ["HOME_DIR"]
current = None
try:
    with open(os.path.join(home, "current", "tileset.json")) as f:
        current = json.load(f)
except (OSError, ValueError):
    pass
def num(key):
    value = os.environ.get(key, "null")
    return None if value == "null" else int(value)
status = {
    "state": os.environ["STATE"],
    "id": os.environ["ID"] or None,
    "name": os.environ["NAME"] or None,
    "stage": os.environ["STAGE"] or None,
    "message": os.environ["MESSAGE"] or None,
    "startedAt": num("STARTED"),
    "finishedAt": num("FINISHED"),
    "current": current,
    "heartbeatS": int(os.environ["HEARTBEAT_S"]),
    "heights": True,
}
tmp = os.path.join(home, "status.json.part")
with open(tmp, "w") as f:
    json.dump(status, f)
os.replace(tmp, os.path.join(home, "status.json"))
EOF
}

# heartbeat: touches status.json every HEARTBEAT_S seconds for as long as the service runs,
# in a process of its own so that a long step of a build does not hold it up. Outpost takes
# a status.json that has not changed for some minutes as the service not running (its
# container stopped), rather than following a build that is not happening. It never makes
# a status.json that is not there.
heartbeat() {
  while true; do
    touch -c "$HOME_DIR/status.json" 2>/dev/null || true
    sleep "$HEARTBEAT_S"
  done
}

# cancelled: a cancel for the build under way. Outpost writes the build's id in it; one
# for another id is left over from an earlier build and stops nothing. (An empty one,
# from an older Outpost, stops whatever is building.)
cancelled() {
  [ -e "$HOME_DIR/cancel" ] || return 1
  local said
  said=$(head -c 200 "$HOME_DIR/cancel" 2>/dev/null || true)
  [ -z "$said" ] || [ "$said" = "$STATUS_ID" ]
}

# keep_serving: starts valhalla_service again if it has stopped, also while a build runs.
keep_serving() {
  if [ -n "$SERVICE_PID" ] && ! kill -0 "$SERVICE_PID" 2>/dev/null; then
    log "valhalla_service stopped; starting it again"
    SERVICE_PID=""
    start_service
  fi
}

# write_config DIR [HEIGHTS] [DATABASES]: a Valhalla configuration reading DIR/tiles.tar, with nothing
# fetched: no timezones, no traffic, and no heights but those in the folder HEIGHTS, which Outpost made
# from its own terrain for a build (none when serving, and none without it: no address to fetch heights
# from is ever configured). The boundaries database (SQLite) is kept in DATABASES, else in DIR: a
# build on another disk keeps it on the streets' own volume (see DB_DIR). Reachable areas go up to
# 8 hours on foot, so the longest isochrone allowed is 480 minutes (Valhalla's default is 120), at
# most 4 at once (Outpost asks for 3). Written again every time the service starts, so a rebuilt image
# takes it up over the tiles already built.
write_config() {
  local dir="$1" heights="${2:-}" databases="${3:-$1}"
  valhalla_build_config \
    --mjolnir-tile-dir "$dir/tiles" \
    --mjolnir-tile-extract "$dir/tiles.tar" \
    --mjolnir-admin "$databases/admins.sqlite" \
    --mjolnir-timezone "$databases/no-timezones.sqlite" \
    --mjolnir-traffic-extract "" \
    --additional-data-elevation "$heights" \
    --mjolnir-concurrency "$BUILD_THREADS" \
    --httpd-service-listen "tcp://*:$PORT" \
    --httpd-service-loopback "ipc:///tmp/loopback" \
    --httpd-service-interrupt "ipc:///tmp/interrupt" \
    --httpd-service-drain-seconds 1 \
    --httpd-service-shutdown-seconds 1 \
    --service-limits-isochrone-max-time-contour 480 \
    --service-limits-isochrone-max-contours 4 \
    >"$dir/valhalla.json"
}

# low_priority: PRIORITY, the words put before each step of a build so that it gives way to
# Outpost and everything else on the computer: `nice -n 19` (the lowest processor
# priority) and `ionice -c 3` (the disk only when nothing else wants it; a Pi took 30 s to
# answer a health check while Great Britain was being packed). Each only where it is there
# and allowed: a system without one, or a container that refuses it, builds without it.
PRIORITY=()
low_priority() {
  PRIORITY=()
  if command -v nice >/dev/null 2>&1 && nice -n 19 true >/dev/null 2>&1; then PRIORITY+=(nice -n 19); fi
  if command -v ionice >/dev/null 2>&1 && ionice -c 3 true >/dev/null 2>&1; then PRIORITY+=(ionice -c 3); fi
}

AS_THEY_WERE="The walking and cycling in use are as they were."
WHOLE_LOG="The whole log is last-build.log in the streets' own folder (the valhalla-tiles volume)."

# failure_line LOG: the one line of a step's log that says what failed, for a person to read. Valhalla
# prints harmless warnings on a good build (28 "NOT NULL constraint failed: admin_access.admin_id" for
# Great Britain) and its error after them, so the log's last lines are not the cause. In order: the
# last line Valhalla marks [ERROR] or [FATAL]; a crash's own words (after "what():"); the last line
# that reads as an error and is not marked [WARN], [INFO] or [DEBUG]; the last line not so marked;
# the last line. Its date and mark are left off, and a line over 300 characters keeps its start and
# its end (where a path's file is). Nothing for an empty log.
failure_line() {
  python3 - "$1" <<'EOF' 2>/dev/null || true
import re, sys
try:
    with open(sys.argv[1], errors="replace") as f:
        lines = [line.strip() for line in f if line.strip()]
except OSError:
    lines = []
stamp = re.compile(r"^\d{4}/\d\d/\d\d \d\d:\d\d:\d\d(\.\d+)?\s+")
marked = re.compile(r"^\[(ERROR|FATAL|WARN|INFO|DEBUG|TRACE)\]\s*")
def mark(line):
    m = marked.match(stamp.sub("", line))
    return m.group(1) if m else None
def words(line):
    return re.sub(r"^what\(\):\s*", "", marked.sub("", stamp.sub("", line)))
quiet = ("WARN", "INFO", "DEBUG", "TRACE")
erring = re.compile(r"error|fail|cannot|can't|could not|unable|denied|no space|killed|abort|segmentation|terminate", re.I)
def last(test):
    return next((line for line in reversed(lines) if test(line)), None)
line = (
    last(lambda l: mark(l) in ("ERROR", "FATAL"))
    or last(lambda l: mark(l) is None and l.startswith("what():"))
    or last(lambda l: mark(l) is None and erring.search(l))
    or last(lambda l: mark(l) not in quiet)
    or (lines[-1] if lines else "")
)
said = " ".join(words(line).split())
if len(said) > 300:
    said = said[:150].rstrip() + " … " + said[-145:].lstrip()
print(said)
EOF
}

# run_stage DIR STAGE MESSAGE COMMAND...: one step of a build, at low priority, stopped
# when cancelled or when memory runs short. Returns 0, or 1 with REASON set. While it
# runs, valhalla_service is started again if it stops (the streets in use keep answering).
REASON=""
run_stage() {
  local dir="$1" stage="$2" message="$3"
  shift 3
  if cancelled; then
    REASON="Stopped."
    return 1
  fi
  if [ -n "$STATUS_ID" ]; then write_status building "$stage" "$message"; fi
  log "$stage: $message"
  ${PRIORITY[@]+"${PRIORITY[@]}"} "$@" >>"$dir/build.log" 2>&1 &
  local pid=$!
  while kill -0 "$pid" 2>/dev/null; do
    keep_serving
    if cancelled; then
      kill "$pid" 2>/dev/null || true
      wait "$pid" 2>/dev/null || true
      REASON="Stopped."
      return 1
    fi
    local available
    available=$(awk '/MemAvailable/ { print int($2 / 1024) }' "$MEMINFO")
    if [ "$available" -lt "$MIN_AVAILABLE_MB" ]; then
      kill "$pid" 2>/dev/null || true
      wait "$pid" 2>/dev/null || true
      REASON="Stopped because this computer was running short of memory (${available} MB left). Try a smaller area, or fewer threads (VALHALLA_BUILD_THREADS)."
      return 1
    fi
    sleep 5
  done
  if ! wait "$pid"; then
    if grep -q "No space left on device" "$dir/build.log" 2>/dev/null; then
      REASON="The disk ran out of space at \"$stage\". The walking and cycling in use are as they were. Free some space on it (or choose another disk under Where it works), then try again."
    else
      local why
      why=$(failure_line "$dir/build.log")
      if [ -n "$why" ]; then
        REASON="Valhalla stopped at \"$stage\": ${why%.}. $AS_THEY_WERE $WHOLE_LOG"
      else
        REASON="Valhalla stopped at \"$stage\" without saying why. $AS_THEY_WERE $WHOLE_LOG"
      fi
    fi
    return 1
  fi
}

# build OUT NAME PBF...: tiles.tar, valhalla.json and tileset.json in OUT. With ELEVATION_DIR set
# (a folder of .hgt files Outpost made), the streets are built with those heights. With DB_DIR set,
# the boundaries database is kept there rather than in OUT, and removed once the tiles are packed.
ELEVATION_DIR=""
# DB_DIR: for a build working on another disk, a folder on the streets' own volume. Valhalla's
# boundaries database is SQLite (with SpatiaLite), which cannot be saved reliably on every disk: on a
# NAS over SMB (22 Dec 2026) valhalla_build_admins stopped with "failed to save database to
# .../admins.sqlite", and a USB disk formatted exFAT or NTFS is no better trusted. It is the only
# database a build writes (valhalla_build_timezones is never run here, and the timezones file named is
# never made); valhalla_build_tiles reads it. Everything else stays in OUT: the large files (the
# tiles, the joined source, the packed tar) and valhalla_build_tiles's own working files (ways.bin,
# nodes.bin, edges.bin and the rest). Those cannot be on a network share: with the database here, a
# build on a NAS over SMB (24 Dec 2026) passed the boundaries and then stopped in the tiles stage,
# which renames a sorted file over one it still holds open. A network share is refused before that.
DB_DIR=""
# The room asked for it on the streets' own volume, in MB: not measured, a margin over what a
# country's boundaries take (tens of MB expected for Great Britain).
DB_ROOM_MB=256
build() {
  local out="$1" name="$2"
  shift 2
  local extracts=("$@") total=0 file
  [ "${#extracts[@]}" -gt 0 ] || { REASON="No country files were given."; return 1; }
  for file in "${extracts[@]}"; do
    [ -r "$file" ] || { REASON="The country file $file cannot be read."; return 1; }
    total=$((total + $(stat -c %s "$file")))
  done
  local databases="${DB_DIR:-$out}"
  mkdir -p "$out"
  : >"$out/build.log"
  # A Pi 5 building Great Britain (2.2 GB) ended with 5.2 GB in its work folder; ask for
  # three times the country files, and more when several are joined.
  local need=$((total * 3)) free
  [ "${#extracts[@]}" -gt 1 ] && need=$((total * 4))
  free=$(df -B1 --output=avail "$out" | tail -n 1)
  if [ "$free" -lt "$need" ]; then
    REASON="Not enough free space: building needs about $((need / 1000000000 + 1)) GB, and $((free / 1000000000)) GB is free."
    return 1
  fi
  if [ "$databases" != "$out" ]; then
    if ! mkdir -p "$databases" 2>/dev/null || ! free=$(df -B1 --output=avail "$databases" 2>/dev/null | tail -n 1) || [ -z "$free" ]; then
      REASON="The streets' own disk (the valhalla-tiles volume) ran out of space, or could not be written, as the build began. $AS_THEY_WERE Free some space there, then try again."
      return 1
    fi
    if [ "$free" -lt $((DB_ROOM_MB * 1000000)) ]; then
      REASON="Not enough free space on the streets' own disk (the valhalla-tiles volume), where the build keeps its boundaries database: it needs about $DB_ROOM_MB MB, and $((free / 1000000)) MB is free. $AS_THEY_WERE Free some space there, then try again."
      return 1
    fi
  fi
  write_config "$out" "$ELEVATION_DIR" "$databases"
  if [ -n "$ELEVATION_DIR" ]; then log "building with heights from $ELEVATION_DIR"; fi
  local pbf="${extracts[0]}"
  if [ "${#extracts[@]}" -gt 1 ]; then
    pbf="$out/joined.osm.pbf"
    run_stage "$out" merge "Joining ${#extracts[@]} country files" osmium merge --overwrite -o "$pbf" "${extracts[@]}" || return 1
  fi
  run_stage "$out" admins "Reading boundaries" valhalla_build_admins -c "$out/valhalla.json" "$pbf" || return 1
  run_stage "$out" tiles "Building streets (the long part)" valhalla_build_tiles -c "$out/valhalla.json" "$pbf" || return 1
  run_stage "$out" extract "Packing tiles" valhalla_build_extract -c "$out/valhalla.json" --overwrite || return 1
  rm -rf "$out/tiles" "$out/joined.osm.pbf" "$databases/admins.sqlite"
  NAME="$name" OUT="$out" REQUEST="${REQUEST_FILE:-}" ELEVATION="$ELEVATION_DIR" python3 - "${extracts[@]}" <<'EOF'
import json, os, sys, time
out = os.environ["OUT"]
regions = []
said = {}
try:
    request = json.load(open(os.environ["REQUEST"]))
    regions = request.get("regions") or []
    said = request.get("hills") or {}
except (OSError, ValueError, KeyError, AttributeError):
    pass
# Hills: only when the streets were built with heights, and counted from the files that were there.
hills = None
elevation = os.environ.get("ELEVATION", "")
if elevation:
    squares = sum(1 for _, _, files in os.walk(elevation) for f in files if f.endswith(".hgt"))
    terrain = said.get("terrain") if isinstance(said, dict) else None
    terrain = [t[:200] for t in terrain if isinstance(t, str)][:50] if isinstance(terrain, list) else []
    if squares > 0:
        hills = {"terrain": terrain, "squares": squares}
tileset = {
    "name": os.environ["NAME"],
    "extracts": [{"file": os.path.basename(p), "bytes": os.path.getsize(p)} for p in sys.argv[1:]],
    "builtAt": int(time.time() * 1000),
    "tarBytes": os.path.getsize(os.path.join(out, "tiles.tar")),
    "valhalla": "3.9.3",
    "regions": regions if isinstance(regions, list) else [],
    "hills": hills,
}
with open(os.path.join(out, "tileset.json"), "w") as f:
    json.dump(tileset, f, indent=1)
EOF
}

# import_tar OUT NAME TAR: a tiles.tar built elsewhere (deploy/valhalla/build-tiles.sh).
import_tar() {
  local out="$1" name="$2" tar="$3"
  [ -r "$tar" ] || { REASON="The file $tar cannot be read."; return 1; }
  mkdir -p "$out"
  : >"$out/build.log"
  write_config "$out"
  run_stage "$out" import "Copying the tiles" cp "$tar" "$out/tiles.tar" || return 1
  local manifest="${tar%.tar}.json"
  if [ -r "$manifest" ]; then
    cp "$manifest" "$out/tileset.json"
  else
    NAME="$name" OUT="$out" python3 -c 'import json, os, time; out = os.environ["OUT"]; json.dump({"name": os.environ["NAME"], "extracts": [], "builtAt": int(time.time() * 1000), "tarBytes": os.path.getsize(os.path.join(out, "tiles.tar")), "valhalla": None}, open(os.path.join(out, "tileset.json"), "w"))'
  fi
  # A file that is not a tar fails here rather than after the swap.
  tar -tf "$out/tiles.tar" >/dev/null 2>&1 || { REASON="$tar is not a tiles file."; return 1; }
}

SERVICE_PID=""
start_service() {
  if [ -r "$HOME_DIR/current/tiles.tar" ]; then
    write_config "$HOME_DIR/current"
    valhalla_service "$HOME_DIR/current/valhalla.json" "$SERVE_THREADS" &
    SERVICE_PID=$!
    log "serving $(cat "$HOME_DIR/current/tileset.json" 2>/dev/null | tr -d '\n' | cut -c1-200)"
  fi
}
stop_service() {
  if [ -n "$SERVICE_PID" ]; then
    kill "$SERVICE_PID" 2>/dev/null || true
    wait "$SERVICE_PID" 2>/dev/null || true
    SERVICE_PID=""
  fi
}

handle_request() {
  local request="$HOME_DIR/request.json"
  # Outpost may take a request back (a cancel) between the look and the move: nothing to do then.
  mv "$request" "$HOME_DIR/last-request.json" 2>/dev/null || return 0
  # A cancel left for another build stops nothing; one for this build, written as it was taken, still counts.
  local left_cancel=""
  [ -e "$HOME_DIR/cancel" ] && left_cancel=$(head -c 200 "$HOME_DIR/cancel" 2>/dev/null || true)
  # The fields, checked, one after another with a NUL between: a line break in a name stays in the name.
  local fields_file="$HOME_DIR/request.fields" id_file="$HOME_DIR/request.id"
  rm -f "$id_file"
  if ! python3 - "$HOME_DIR/last-request.json" "$fields_file" "$id_file" <<'EOF' 2>/dev/null; then
import json, re, sys
r = json.load(open(sys.argv[1]))
control = re.compile(r"[\x00-\x1f\x7f]")
def text(key, default=""):
    value = r.get(key)
    if value is None:
        return default
    if not isinstance(value, str) or control.search(value):
        raise ValueError(key)
    return value
if not isinstance(r, dict):
    raise ValueError("request")
rid = r.get("id")
if not isinstance(rid, str) or not re.fullmatch(r"[A-Za-z0-9_~.-]{1,100}", rid):
    raise ValueError("id")
# A request with a good id and a bad field is answered by that id, so Outpost knows which it was.
with open(sys.argv[3], "w") as f:
    f.write(rid)
name = r.get("name")
name = " ".join(control.sub(" ", name).split())[:400] if isinstance(name, str) else ""
extracts = r.get("extracts") or []
if not isinstance(extracts, list) or any(not isinstance(p, str) or not p or control.search(p) for p in extracts):
    raise ValueError("extracts")
elevation = r.get("elevation")
if elevation is not None and elevation not in ("home", "work"):
    raise ValueError("elevation")
fields = [rid, name or "Streets", text("import"), text("work"), "yes" if r.get("remove") is True else "", elevation or ""] + extracts
with open(sys.argv[2], "w") as f:
    f.write("".join(field + "\0" for field in fields))
EOF
    rm -f "$fields_file"
    # Stage "request": the request itself could not be read, which Outpost says as such (not a lost build).
    STATUS_ID="$(cat "$id_file" 2>/dev/null || true)" STATUS_NAME="" STATUS_STARTED=null STATUS_FINISHED=$(now_ms)
    rm -f "$id_file"
    write_status failed request "The request could not be read."
    return 0
  fi
  rm -f "$id_file"
  local -a fields=()
  # Each field ends in a NUL. Read one at a time rather than with `mapfile -d ''` (bash 4.4),
  # so the tests can run it with the bash 3.2 macOS has.
  local field
  while IFS= read -r -d '' field; do fields+=("$field"); done <"$fields_file"
  rm -f "$fields_file"
  local id="${fields[0]}" name="${fields[1]}" import_from="${fields[2]}" work_from="${fields[3]}" remove="${fields[4]}" elevation="${fields[5]}"
  local -a extracts=("${fields[@]:6}")
  STATUS_ID="$id" STATUS_NAME="$name" STATUS_STARTED=$(now_ms) STATUS_FINISHED=null
  if [ -n "$left_cancel" ] && [ "$left_cancel" != "$id" ]; then rm -f "$HOME_DIR/cancel"; fi
  if [ "$remove" = "yes" ]; then
    write_status building remove "Removing the streets"
    stop_service
    rm -rf "$HOME_DIR/current" "$HOME_DIR/previous"
    STATUS_FINISHED=$(now_ms)
    log "removed the streets in use"
    write_status idle "" ""
    return 0
  fi
  # Said at once, so that Outpost knows the request was taken and by which build.
  write_status building "" "Starting"
  local work="$HOME_DIR/work"
  REASON=""
  local ok=true
  if [ -n "$work_from" ] && [ -z "$import_from" ]; then
    # Another disk for the working files: Outpost's own folder there, never anything else.
    local share_type=""
    # Looked at first (a share mounted only when first used is mounted by then), before anything is written there.
    [ -e "$work_from" ] || true
    share_type=$(network_fs "$(dirname "$work_from")")
    if [ "$(basename "$work_from")" != "outpost-streets-work" ]; then
      ok=false
      REASON="The work folder must be called outpost-streets-work."
    elif [ -n "$share_type" ]; then
      ok=false
      REASON="$(dirname "$work_from") is on a network share ($share_type), and a walking and cycling build cannot work on one: the routing engine renames its files in a way a network share refuses. $AS_THEY_WERE Choose This device's own disk or a USB disk under Where it works; source files can still be read from a share."
    elif ! mkdir -p "$work_from" 2>/dev/null || ! touch "$work_from/.writable" 2>/dev/null; then
      ok=false
      REASON="The streets service cannot write to $(dirname "$work_from"). Mount that disk read-write in the valhalla service in compose.override.yaml, then docker compose up -d, or choose This device's own disk under Where it works."
    else
      rm -f "$work_from/.writable"
      work="$work_from/build"
    fi
  fi
  # The streets' own work folder is emptied too: a build on another disk keeps its boundaries database
  # there (DB_DIR), and it goes with that folder however the build ends.
  rm -rf "$work" "$HOME_DIR/work"
  local databases=""
  if [ "$work" != "$HOME_DIR/work" ]; then databases="$HOME_DIR/work"; fi
  # Heights Outpost made for this build: only ever its own folder, here or in the work folder on another disk.
  # heights-in-use names it from now until it is removed, so that a restart part of the way through removes it too.
  local heights=""
  if [ -z "$import_from" ]; then
    if [ "$elevation" = "home" ]; then heights="$HOME_DIR/elevation"; fi
    if [ "$elevation" = "work" ] && [ -n "$work_from" ] && [ "$(basename "$work_from")" = "outpost-streets-work" ]; then heights="$work_from/elevation"; fi
    if [ -n "$elevation" ] && [ -z "$heights" ]; then
      ok=false
      REASON="The heights for hills were asked for in a work folder that was not given."
    elif [ -n "$heights" ]; then
      printf %s "$heights" >"$HOME_DIR/heights-in-use" 2>/dev/null || true
      if $ok && [ ! -r "$heights/heights.json" ]; then
        ok=false
        REASON="The heights for hills were not found where Outpost made them. The walking and cycling in use are as they were. Try again: they are made afresh."
      fi
    fi
  fi
  if $ok; then
    if [ -n "$import_from" ]; then
      import_tar "$work" "$name" "$import_from" || ok=false
    else
      ELEVATION_DIR="$heights" DB_DIR="$databases" REQUEST_FILE="$HOME_DIR/last-request.json" build "$work" "$name" "${extracts[@]}" || ok=false
    fi
  fi
  # The heights have done their work, or the build has failed or been stopped: removed either way.
  if [ -n "$heights" ]; then
    rm -rf "$heights"
    rm -f "$HOME_DIR/heights-in-use"
  fi
  # Built on another disk: bring the finished streets onto the streets' volume before the swap,
  # when there is room for them there. The copy's log stays on the other disk, which has room.
  if $ok && [ "$work" != "$HOME_DIR/work" ]; then
    rm -rf "$HOME_DIR/work"
    local size="" free="" tar_bytes="" tileset_bytes=""
    # Each step can fail on a full disk; none may stop the service (set -e), each says so instead.
    if mkdir -p "$HOME_DIR/work" 2>/dev/null && tar_bytes=$(stat -c %s "$work/tiles.tar" 2>/dev/null) &&
      tileset_bytes=$(stat -c %s "$work/tileset.json" 2>/dev/null) &&
      free=$(df -B1 --output=avail "$HOME_DIR/work" 2>/dev/null | tail -n 1) && [ -n "$free" ]; then
      size=$((tar_bytes + tileset_bytes))
    fi
    if [ -z "$size" ]; then
      ok=false
      REASON="The streets' own disk (the valhalla-tiles volume) ran out of space, or could not be written, as the new streets were brought onto it. The walking and cycling in use are as they were. Free some space there, then try again."
    elif [ "$free" -lt "$size" ]; then
      ok=false
      REASON="Not enough free space to bring the new streets onto the streets' own disk (the valhalla-tiles volume): they take about $((size / 1000000000 + 1)) GB, and $((free / 1000000000)) GB is free. The walking and cycling in use are as they were. Free some space there, then try again."
    elif run_stage "$work" swap "Copying the new streets" cp "$work/tiles.tar" "$work/tileset.json" "$HOME_DIR/work/"; then
      cp "$work/build.log" "$HOME_DIR/work/build.log" 2>/dev/null || true
      rm -rf "$work"
      work="$HOME_DIR/work"
    else
      ok=false
    fi
  fi
  # A cancel that came as the build ended: the new streets are not put in use.
  if $ok && cancelled; then
    ok=false
    REASON="Stopped."
  fi
  STATUS_FINISHED=$(now_ms)
  if ! $ok; then
    log "failed: $REASON"
    cp "$work/build.log" "$HOME_DIR/last-build.log" 2>/dev/null || true
    # Both work folders go before the status is written: on a full disk, that frees the room to write it.
    rm -rf "$work" "$HOME_DIR/work"
    if cancelled; then rm -f "$HOME_DIR/cancel"; fi
    write_status failed "" "$REASON"
    return 0
  fi
  # Swap: the old tiles go only once the new ones are in place. Past here a cancel is too late.
  write_status building swap "Starting the new streets"
  stop_service
  rm -rf "$HOME_DIR/previous"
  if [ -d "$HOME_DIR/current" ]; then mv "$HOME_DIR/current" "$HOME_DIR/previous"; fi
  mv "$work" "$HOME_DIR/current"
  cp "$HOME_DIR/current/build.log" "$HOME_DIR/last-build.log" 2>/dev/null || true
  rm -rf "$HOME_DIR/previous"
  start_service
  # A cancel that came once the swap had begun: the new streets are in use, and the last status says so
  # (stage "cancel-too-late"), so that Outpost reports what happened whatever the timing.
  if cancelled; then
    rm -f "$HOME_DIR/cancel"
    log "a cancel came after the swap had begun; the new streets are in use"
    write_status ready cancel-too-late "The cancel came too late: the new walking and cycling were already being put in use."
  else
    write_status ready "" ""
  fi
}

# clean_up_after_restart: what a build cut short (the service stopped, the power cut) left:
# its work folder here, and its folder on another disk, named in the last request taken
# (only one called outpost-streets-work, never anything else); a swap cut short.
clean_up_after_restart() {
  rm -rf "$HOME_DIR/work" "$HOME_DIR/status.json.part" "$HOME_DIR/request.fields" "$HOME_DIR/request.id"
  local work_from
  work_from=$(python3 -c '
import json, sys
w = json.load(open(sys.argv[1])).get("work")
print(w if isinstance(w, str) and "\n" not in w else "")
' "$HOME_DIR/last-request.json" 2>/dev/null || true)
  if [ -n "$work_from" ] && [ "$(basename "$work_from")" = "outpost-streets-work" ]; then rm -rf "$work_from/build"; fi
  # The heights of a build cut short: the folder it had taken, only one called elevation, here or in such a work folder.
  local heights
  heights=$(head -c 4000 "$HOME_DIR/heights-in-use" 2>/dev/null || true)
  if [ "$heights" = "$HOME_DIR/elevation" ] || { [ "$(basename "$heights")" = "elevation" ] && [ "$(basename "$(dirname "$heights")")" = "outpost-streets-work" ]; }; then
    rm -rf "$heights"
  fi
  rm -f "$HOME_DIR/heights-in-use"
  # A swap cut short: previous/ is the last complete set.
  if [ ! -d "$HOME_DIR/current" ] && [ -d "$HOME_DIR/previous" ]; then mv "$HOME_DIR/previous" "$HOME_DIR/current"; fi
}

serve() {
  mkdir -p "$HOME_DIR"
  # Outpost (another container, as OUTPOST_UID, 1000 by default) leaves its requests here, so
  # it must be able to write in this folder. This service runs as root and keeps writing.
  chown "${OUTPOST_UID:-1000}:${OUTPOST_GID:-1000}" "$HOME_DIR" 2>/dev/null || true
  chmod 0775 "$HOME_DIR" 2>/dev/null || true
  clean_up_after_restart
  local beat=""
  trap 'stop_service; [ -n "$beat" ] && kill "$beat" 2>/dev/null; exit 0' TERM INT
  start_service
  if [ -n "$SERVICE_PID" ]; then write_status ready "" ""; else write_status idle "" ""; fi
  heartbeat &
  beat=$!
  while true; do
    if [ -e "$HOME_DIR/request.json" ]; then
      handle_request
    fi
    keep_serving
    sleep 5 &
    wait $! || true
  done
}

health() {
  if [ -r "$HOME_DIR/current/tiles.tar" ] && [ "$(python3 -c 'import json,sys; print(json.load(open(sys.argv[1])).get("state"))' "$HOME_DIR/status.json" 2>/dev/null)" = "ready" ]; then
    curl -fsS -m 4 "http://127.0.0.1:$PORT/status" >/dev/null
  fi
}

# Sourced (by the tests), only the functions are defined.
[ "${BASH_SOURCE[0]}" = "$0" ] || return 0

case "${1:-serve}" in
  serve)
    low_priority
    log "builds run at: ${PRIORITY[*]:-normal priority (neither nice nor ionice can be used here)}"
    serve
    ;;
  priority)
    low_priority
    printf '%s\n' "${PRIORITY[*]:-}"
    ;;
  build)
    shift
    low_priority
    [ "$#" -ge 3 ] || { echo "usage: outpost-valhalla.sh build OUT NAME PBF..." >&2; exit 2; }
    out="$1" name="$2"
    shift 2
    if build "$out" "$name" "$@"; then
      log "built $out/tiles.tar"
    else
      log "failed: $REASON"
      exit 1
    fi
    ;;
  health) health ;;
  *)
    echo "usage: outpost-valhalla.sh serve | build OUT NAME PBF... | health | priority" >&2
    exit 2
    ;;
esac
