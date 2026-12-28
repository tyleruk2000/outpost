# Pi-only review

"An important use case is we can just run on a pi" (the owner, 23 Nov 2026). This page
checks, from the code and the guides, that someone who downloads Outpost and runs it on a
Raspberry Pi with nothing else can do everything, and lists what still has to be measured
on a real Pi. Helpers that use a faster computer (`scripts/build-vectors.mjs`,
`deploy/valhalla/build-tiles.sh`, `scripts/build-p533-engine.mjs`) are optional extras
and must never be a step.

Reviewed 28 Nov 2026 from the code; nothing on this page was run on a Pi. The measured
figures it quotes come from [street-routes-measurements.md](street-routes-measurements.md)
(23 Nov 2026), [testing-status.md](../testing-status.md) and the search tuning (22 and
23 Nov 2026), all on the owner's Pi 5 with 8 GB and an SD card.

The Pi in question: a Pi 5 or 4, 4 or 8 GB, four cores, an SD card, 64-bit Raspberry Pi
OS, Docker Compose as `deploy/pi/install.sh` sets it up. Compose caps Outpost at 1 GB,
Kiwix at 512 MB and the streets service at 3 GB (`compose.yaml`), but Raspberry Pi OS
applies those caps only with `cgroup_enable=memory cgroup_memory=1`; as it comes, nothing
is capped ([deployment.md](../deployment.md#raspberry-pi-4-and-5)).

## States

- **Works on a Pi**: run on the owner's Pi, with a figure in the repository.
- **Works, unmeasured**: nothing in it needs another computer and its memory is bounded,
  but no one has timed it on a Pi.
- **Needs another computer**: no Pi-only path. (None found.)
- **Risky**: could run a Pi out of memory or disk, or take so long it looks broken,
  without saying so first.

## The review

| Item | State | Evidence | Measure on the Pi | Fix |
| --- | --- | --- | --- | --- |
| Installing: building Outpost's image | Works, unmeasured; risky on 4 GB | `deploy/pi/install.sh:344-358` runs `docker compose up -d --build`; `Dockerfile:6` builds the web app and the server bundle on the build platform, which on a Pi is the Pi. The script and [deployment.md](../deployment.md) say the first build is untimed. | M1 | None needed now; once timed, put the figure in `install.sh`'s message and step 3 of the Pi guide. If a 4 GB Pi runs out, ship a built image with releases. |
| Search by meaning: built-in model, building the index | Works on a Pi | About four minutes per thousand passages on a Pi 5 ([search-by-meaning.md](../search-by-meaning.md#what-it-costs)). Threads capped at four and at half the processors (`semantic/built-in-model.ts:166`); worker heap 512 MB (`semantic/built-in.ts:36`); a second copy on one thread answers searches during a build. | M2 (memory on a Pi is unmeasured; about 430 MiB was seen once) | Guides now say the Pi does it on its own and the laptop is optional (this review). **Settings** quotes the laptop's time first and the Pi's as "five times longer" (`settings/semantic-options.tsx:253`); it should quote the Pi's first on a Pi. Left to whoever owns Settings. |
| Search by meaning: `scripts/build-vectors.mjs` | Optional extra | Presented as optional in [search-by-meaning.md](../search-by-meaning.md#reading-the-library-on-a-faster-computer); copies default to a quarter of the processors (`scripts/build-vectors.mjs:50`), on the laptop. | — | None. |
| Answers and Chat: a model server | Works on a Pi (8 GB), slowly | `lfm3:1.7b` on a Pi 5 with 8 GB (M3, 22 Dec, one run): 11 of 16 look-up questions, 67.9 s to the first word and 109.9 s to the whole reply (medians), 1.48 GB held; on the Mac 15 of 16 in 3.5 s and 4.2 s. [which-model.md](../which-model.md) and its screen now quote it (`model-trials.ts`, `pi`), and the Chat model picker says "about 110 s a reply on a Raspberry Pi" for it and "not timed on a Raspberry Pi" for the others. Two replies spent the whole allowance of 1,024 tokens thinking (`chat/run.ts:54`), a length limit, not a time limit. | M3 (done for `lfm3:1.7b` on 8 GB) | Time `llama3.2:3b` on 8 GB and `lfm3:1.7b` on a 4 GB board; run the 45 library questions on a Pi. The tools evaluation's sunset patterns (`apps/server/test/eval/tool-questions.ts`) follow the date since 24 December (outpost-dyk0); judge the saved replies again with `tools-eval.ts --rejudge FILE --on 2026-12-22`. |
| Routes (Outpost's own main roads) | Works on a Pi | Great Britain: 168 s, 367 MB at most, 47 MB written; routes in 0.08–0.18 s. One file read whole to load the network (`roads/network-file.ts:121`), 30 MB for Great Britain. France, 21 Dec with the 1 GB cap on: built in 6 min 39 s, 65 MB (M4). | M4 (done) | Guides said "unmeasured" or "minutes"; now quote the measurement (this review). |
| Routes for France or joined countries | Works on a Pi (France, 8 GB, cap on); little room once joined | Measured 21 Dec on a Pi 5 with the 1 GB cap on (M4): France built in 6 min 39 s with no out-of-memory count; the process's own memory reached 554 MB while building and 799 MB as the two networks were joined. With Great Britain and France both loaded after a route, Outpost sat at 892 MiB of its 1 GiB (`docker stats`) for as long as watched, and that memory is given back only after 30 idle minutes (`roads/service.ts:49`). A Mac needed 852 MB ([road-routes.md](road-routes.md#measured)). The "import" queue runs one at a time (`core/jobs.ts:157`), so it is not doubled by another read. A third country, or a heavy job started while the networks are loaded, is untried. | M4 (done) | Give the networks back sooner when memory is short, or say in the Pi guide to raise `OUTPOST_MEMORY_LIMIT` for more than two countries. |
| Walking and cycling (Valhalla) for Great Britain or the UK | Works on a Pi | 56 and 91 minutes, 2.3 GB of memory, 8 GB free while building, 53 GB written; the screen says all of it before the button (`streets/tiles.ts:45-105`); the service stops a build below 800 MB available (`docker/valhalla/outpost-valhalla.sh:40,138`); two threads by default. With hills (M5b, 22 Dec, working on the NAS): heights for the United Kingdom's 132 squares made in about 6 min 50 s (84 files, 2.18 GB, the screen guessed 27 minutes), then the build failed at its second stage because Valhalla could not save its boundaries database on the SMB share; the streets in use kept answering. | M5 (in Compose, and on a NAS work folder); M5b (heights done; the build with them not) | A NAS work folder over SMB fails every build: keep the boundaries database on the streets' own disk, or say before the button that an SMB share cannot be worked on. The failure's message is Valhalla's last three log lines cut at 400 characters (`outpost-valhalla.sh:226`): here a harmless "NOT NULL constraint" warning first, and the real cause cut off part of the way through its path. |
| Walking and cycling for France or joined countries | Risky, said so | Not built on a Pi; past Great Britain's size the screen says the figures are guesses and to expect several hours (`streets/tiles.ts:96-98`). Under 6 GB of memory a large area gets a warning (`streets/tiles.ts:100`). Compose caps the service at 3 GB when the cgroup is on; the Pi build's processes reached 7.5 GB resident, mostly mapped files. | M5, M6 | None until measured. |
| `deploy/valhalla/build-tiles.sh` | Optional extra | [street-routes-measurements.md](street-routes-measurements.md) and [deployment.md](../deployment.md#street-routes) build on the Pi; the script is "build on any computer with Docker, optional". | — | None. |
| Reachable from here | Works on a Pi (to 1 hour by car); unmeasured beyond | An hour's drive over Great Britain's streets took about 5 s; 15 to 60 min over main roads 59–349 ms. 2 hours' drive and walks over terrain are untimed; [map-getting-around.md](../map-getting-around.md) had "tens of seconds" and "about ten" with nothing behind them. | M7 | Guide now says what was measured and what was not (this review). |
| OCR (scanned PDFs and pictures) | Works on a Pi (one 200-page scan) | One worker with a 1 GB heap (`ocr/host.ts:22`); pages up to 12 MP, sources up to 40 MP, 1,000 pages, PDFs up to 512 MB (`ocr/types.ts`). Since 28 Nov the PDF is read in 64 KB pieces as each page asks for them, through PDF.js's range transport (`core/pdf-source.ts`); drawing every page still reads most of a scan, held until the end, so each PDF also takes its size from a 512 MB budget it shares with text extraction and waits for room, saying so (`documents/pdf-budget.ts`). OCR is a heavy job for the memory check (see the last rows). Measured 21 Dec on a Pi 5 with the cap on (M8): 7.1 s a page for 200 pages at 200 dpi, the process's own memory 626 MB at most, no out-of-memory count. | M8 (done for one scan) | Done in code (jk7k). |
| Reading documents (text extraction) | Works on a Pi (one large PDF at a time); several at once unmeasured | Workers with a 1 GB heap each (`documents/extract-host.ts:17`). Since 28 Nov a PDF is read in pieces as its pages need them (`core/pdf-source.ts`): a scan's pictures are not read at all for its text. The PDFs being read at once, here and by OCR, hold at most 512 MB between them by their sizes; one that would go past waits, with "Waiting for memory" on its task (`documents/pdf-budget.ts`). **Documents processed at once** defaults to 1 on every computer (`settings/service.ts:25`) and goes to 8; at more than 1 the budget and the memory check still apply. Measured 21 Dec on a Pi 5 with the cap on (M8): a 367 MB PDF of 1,500 pages read in 10.6 s, the process's own memory 643 MB at most. | M8 (done for one PDF; four at once not run) | Done in code (jk7k); measure four at once. |
| Downloads | Works, unmeasured (bounded) | Default 2 at once, up to 8 (`settings/service.ts:16`); checksums streamed in 1 MB pieces (`core/hashing.ts`); 16 file threads so a stalled NAS does not stop the map (`core/threadpool.ts:13`). | — | None. |
| Map data: country files, nearby places, reference layers | Works on a Pi (England, every kind, 1 GiB cap) | Until 21 December 2026 the PBF reader held everything that matched in memory. On the owner's Pi 5 that day, the first under the 1 GiB limit (Node's heap ceiling in it: 536 MiB), England with all eight kinds stopped Outpost three times in pass 2 of 3 with "JavaScript heap out of memory" (heap 458 to 489 MB; the kernel killed nothing). Reproduced with the United Kingdom's file (2.29 GB, all eight kinds: 564,180 places) on a Mac under the same ceiling and in a Linux container limited to 1 GiB. Now the reader sets what matched aside on disk (229 MB for the United Kingdom, in the temporary folder) and reads positions in rounds of at most 256 MiB, fewer under a container's limit (`readPbf` in `core/geo/pbf.ts`). The United Kingdom on a Mac (Apple M-series), the reader alone: **before** 286 s, 1,614 MiB heap used, 2,150 MiB resident at most (default heap; under the 536 MiB ceiling it stopped at 192 s); **after** 190 s, 51 MiB heap, 412 MiB resident under that ceiling, and 188 s, 30 MiB heap, 310 MiB resident in the container. The same places in the same order, by SHA-256. Run again on the Pi that afternoon under the real limit (M9): memory held (the process's own 360 MB at most, nothing stopped), but the read still did not finish. As pass 3 of 3 ended the server was too busy to answer its own storage check within 5 s, took both storage locations for disconnected, failed the download saying so, and began the read again from the first pass; the same happened the second time. [reference-layers.md](../reference-layers.md) had "a few minutes on a Raspberry Pi" with nothing behind it. A whole country's food and supplies (the United States, 12.3 GB) is untried anywhere. | M9 | Finished on 22 December after shorter writes, a storage check that allows for server delays and a paged duplicate check. Three health probes still timed out. On 24 December, measured on a Mac with a made-up set of England's size (outpost-g1h3, below M9): the log's copy after publication moved to a worker, removal in batches of 1,000, the set's figures read in a worker. On 25 December, on the Mac with a made-up country (`scripts/bench-places-country.ts`): a set is published by a change of a few rows, Wikidata's items are matched against it in slices, and reading it in, replacing it and removing it copy the log by a worker and go in short turns; the longest hold of any step went from 125 s to under 0.2 s of the server's own work. Not yet run on the Pi again. |
| OS place names for Great Britain | Works on a Pi (cgroup off) | 103 MB, 519 MB in the database; "five to ten minutes on a Pi" in [map-places.md](../map-places.md) had nothing behind it; search speed on a Pi was unmeasured. | M10 | Searches measured 18 Dec (0.02 to 0.29 s on a Pi 5); reading them in measured 20 Dec (12 min 46 s, 671 MB resident, 6.2 GB written). The guide says so. |
| Radio range and line of sight | Works, unmeasured | About 0.6 s for a new point on a laptop (commit 1ff843c); [map-sun-and-radio.md](../map-sun-and-radio.md) and [radio.md](../radio.md) said "a second or two on a Raspberry Pi". | M11 | Measured 18 Dec: 2.3 s for a new point on a Pi 5, 0.25 s for another height; the guides say so. |
| HF propagation: P.533 engine built on the device | Works on a Pi | Compiled by a job on the device, about 860 MB free, 25 s on a Pi 5 on a fast line ([hf-propagation.md](../hf-propagation.md)); `scripts/build-p533-engine.mjs` is the optional alternative. | — | None. |
| Satellite imagery | Works on a Pi (one town) | One scene over 20 km² took 7.0 s on a Pi 5, 20 Dec; before that the encoder was tried only on macOS arm64 ([testing-status.md](../testing-status.md)). | M12 | None. |
| Kiwix reference collections | Works on a Pi (a small archive on a NAS) | kiwix-serve reads archives in place, capped at 512 MB when the cgroup is on; search on the owner's Pi asked its collections during the search tuning. A 53 MB archive read from a NAS share on a Pi 5 opened articles in 0.02 to 0.03 s, 20 Dec; a large one is untried ([testing-status.md](../testing-status.md)). | M15 | `kiwix-serve` keeps a removed archive open until restarted (filed). |
| Backups, export, imports | Works, unmeasured | Hashes streamed; imports cap each page (`imports/plan.ts:225`) and a CSV at 32 MB (`imports/database.ts:23`), archives at 8 GB unpacked with 512 MB kept free (`imports/extract.ts:42`). | — | None. |
| Checking for an update | Was risky; fixed | The release page was read whole before its size was checked (`update/index.ts`), so a page that never ended was held in memory. Now read in pieces and stopped past 256 KB (this review, with a test). | — | Done. |
| Worker counts from `os.cpus()` | Works on a Pi | The only two: the embedding threads (capped at 4) and `build-vectors.mjs` (a laptop's). `os.cpus()` elsewhere only describes the machine (`cli/bench-propagation.ts`, `system/index.ts`). | — | None. |
| Several heavy jobs at once | Works, unmeasured (waits for memory) | Queues still run side by side, but since 28 Nov the job runner checks memory across them (`core/jobs.ts`, `core/memory.ts`): a heavy job (`HEAVY_JOB_TYPES`: country file and nearby places reads, routes builds, search by meaning, reading a PDF or an EPUB, OCR) does not start while another heavy job runs and memory is low: below `LOW_MEMORY_BYTES` (1 GB) free, or under a cgroup limit below `LOW_MEMORY_SHARE` (35%) of it. Available is the less of MemAvailable and what the memory cgroup leaves (v2: `memory.max` and `memory.high`, this group and those above; v1: `memory.limit_in_bytes` and `hierarchical_memory_limit`), dropping reclaimable cache. It waits with "Waiting for memory: “…” is running, and only … MB is free" on Downloads and tasks, said again as what runs changes, cleared on start, pause and restart; it looks again every 15 s and whenever a job ends, and the heavy job that has waited longest starts first whatever its queue. One heavy job alone always starts. A Valhalla build is not counted: it runs in its own container with its own cap and stops itself below 800 MB. | M13 | Done in code (jk7k); measure M13, and whether 35% of the cap and 1 GB are the right thresholds on a 4 GB board. |
| Wear on the SD card | Said so | A Valhalla build writes 53 GB; the guides and the screen say so and offer a USB disk to work on (a NAS cannot be: M5b). Other jobs' writes are unmeasured. | M14 | None. |

## To measure on the Pi

Run top to bottom on a Pi 5 (and, where it says, a 4 GB board) with Outpost installed by
`deploy/pi/install.sh`, from an SSH session. Note the date, the board, its memory, the
card or disk, and whether the memory cgroup is on (`cat /proc/cgroups | grep memory`: the
last column is 1 when on). Watch memory in a second session with `free -m -s 5` and
`docker stats --no-stream` (or the Prometheus dashboard in `deploy/pi/monitoring.md`).
Write each figure where its row's Fix says, and in [testing-status.md](../testing-status.md).

- [ ] **M1. First image build.** On a freshly written card: `time ./deploy/pi/install.sh
  --install-docker --lan`. Record the wall time, the lowest `free -m` "available" during
  `pnpm` and the web build, and whether it finished on a 4 GB board.
- [ ] **M2. Search by meaning, memory.** **Settings → Search by meaning**, turn it on, and
  while it reads note `docker stats` for `outpost` every minute for ten minutes; then the
  same five minutes after it is ready (the model is given back after five idle minutes).
- [x] **M3. A model server.** `ollama pull lfm3:1.7b`, point **Chat** at it, ask the
  sixteen questions of [which-model.md](../which-model.md); record first word and whole
  reply. The same with `llama3.2:3b` on 8 GB.
  *Measured 22 December 2026 on a Pi 5 with 8 GB, Outpost running beside it under its
  1 GiB memory limit. Ollama ran in a throwaway container from `ollama/ollama:latest` as
  pulled that day (its version was not recorded), held to 4 GB of memory, one request at a
  time, on the processor alone, and was removed afterwards. `lfm3:1.7b` was asked the
  sixteen questions of `apps/server/test/eval/tools-eval.ts`, over its made-up household,
  by the evaluation's own Outpost on a Mac through a tunnel to the Pi, so the look-ups ran
  on the Mac and the model on the Pi. One run: 11 right of 16; first word 67.9 s and whole
  reply 109.9 s (medians); Ollama held 1.48 GB with an 8,192-token context. On the Mac
  (17 November, Ollama 0.40.16) the same model got 15 of 16 in 3.5 s and 4.2 s, so on a
  Pi an answer that looks something up takes one to two minutes. The five wrong: `river`
  and `haiku` did not finish (the reply failed after 311.9 s and 153.6 s): each used up
  the reply's allowance of 1,024 tokens thinking (`CHAT_MAX_TOKENS`, `chat/run.ts:54`;
  the notice says so), which is a limit on length, not on time, and neither the
  evaluation nor the server has a time limit that ended them; on the Mac both finished.
  `sunset` and `two-tools` were marked as not holding what the tool said, but both gave
  15:53, which is what the tool said that day (`tools-eval.ts --probe`); the patterns they
  were judged by want a time just after 16:00, written on 17 November. `shipping-forecast`
  searched the library instead of calling the radio frequencies tool, the same mistake as
  on the Mac. Not done: `llama3.2:3b` on the Pi, the 45 library questions on the Pi, a
  board with 4 GB.*
- [x] **M4. Routes for France.** With the memory cgroup on: **Maps → Offline maps → Add a
  place → France**, tick **Routes**, keep the source file. Record the build time on
  **Downloads and tasks**, the peak of `docker stats outpost`, and whether it finished
  under the 1 GB cap. Then plan Leatherhead to Chamonix in **Directions** and note the time.
  *Measured 21 December 2026 on a Pi 5 (8 GB, an SD card), the memory cgroup on for the
  first time (Outpost capped at 1 GB), through the API as the screen sends it, the source
  file kept on the card. One run. Downloading France's file (5.14 GB) took 64 min at the
  line's speed, checking it 64 s, and building the routes 6 min 39 s (224 s on a Mac): 65 MB,
  812,168 junctions and 958,694 stretches. It finished under the cap: `oom` and `oom_kill`
  stayed 0. The process's own memory (`anon` in the cgroup's `memory.stat`, sampled every
  10 s) was about 200 MB while downloading, 554 MB at most while building and 799 MB in the
  sample just after, as France was joined to the United Kingdom; `docker stats` showed
  696 MiB at most during the build. The cgroup itself stood at the cap from the ninth minute
  of the download, filled by the file's cache (0.83 GB of it), which the kernel took back as
  needed (`memory.events` `max` counted to 2,486): so `memory.peak` reads 1 GiB and says
  nothing about the process. Lowest available memory on the Pi 5,971 MB; 5.24 GB written
  (`df`); `/api/health` answered every 10 s throughout, 1.9 s at the slowest. Leatherhead to
  Chamonix by the Channel Tunnel: 1,075 km, 3.2 s the first time and 0.33 to 0.36 s after.
  After that route, with both networks loaded, `docker stats` showed 892 MiB of 1 GiB while
  idle (`anon` 732 MB), unchanged three minutes later and after France's routes were
  removed. France's routes and source file were removed afterwards; the disk came back to
  within 39 MB.*
- [ ] **M5. Walking and cycling in Compose.** `./deploy/pi/install.sh --street-routes`, then
  **Keep a map → United Kingdom → Walking and cycling**, once on the card and once with
  **Where it works** on a USB disk (a NAS is no longer offered: see M5b). Record time,
  lowest available memory and `docker stats outpost-valhalla-1`.
- [x] **M5b. Walking and cycling with hills.** With hills and heights installed for Great
  Britain: the same build with **Where it works** on the NAS. Record the minutes of
  "Making heights from the terrain", the size of `outpost-streets-work/elevation` at its
  end, each stage's time, the tiles' size, lowest available memory and what was written,
  as listed under [Hills in a build](street-routes-measurements.md#hills-in-a-build).
  *Run 22 December 2026 on the Pi 5 (8 GB, SD card, memory cgroup on), through the API as
  the screen sends it: the installed United Kingdom streets (source file 2,291,161,370
  bytes, kept on the NAS) built again with the United Kingdom's terrain, working on the
  NAS over SMB. One run. **The heights were made; the build failed** at its second stage,
  so no streets with hills were built and the streets in use stayed as they were. The
  screen said beforehand "about 27 more minutes … (a guess: not measured yet) and up to
  3.4 GB more room". Making heights from the terrain took about 6 min 50 s for the 132
  squares planned (3.1 s a square), writing 84 `.hgt` files, 2,178,489,768 bytes (the
  other 48 squares hold no land); the heights process ran at `nice` 19 with about 258 MB
  resident, Outpost's container at 383 MiB at most of its 1 GiB. Reading boundaries then
  ran 86 s and stopped: Valhalla could not save its boundaries database on the share
  ("failed to save database to …/outpost-streets-work/build/admins.sqlite"). Lowest
  available memory 5,957 MB (6,871 MB before); the streets service at 684 MiB at most;
  82 MB written to the card in the 8.5 minutes, about 2.2 GB to the NAS. `/api/health`
  answered every 10 s in under 10 ms, and a walk in central London every minute in 0.06
  to 0.15 s, throughout. The work folder was removed afterwards, the streets service put
  back on its read-only mount, and Outpost and kiwix were not restarted. Not measured:
  how long Valhalla takes to build with heights, what it writes and what memory it takes;
  a NAS work folder over SMB cannot hold a build until the boundaries database is kept
  elsewhere.*
  *Run again 24 December 2026 at commit 4e53f31d (the boundaries database kept on the
  `valhalla-tiles` volume): Great Britain with hills, working on the NAS (Synology, SMB
  mounted `cifs`, `vers=3.0`). One run. The heights took 6 min 40 s ("about 7 more
  minutes" said before; 132 squares planned, 85 files, 2.20 GB on the NAS). Reading
  boundaries passed in about 85 s with `admins.sqlite` (10,067,968 bytes) in `/tiles/work`.
  **Building tiles failed** after 15 min 1 s (1,408 s into the task), just after "Sorting
  osm way node references by node id...", with one clear line: "Valhalla stopped at
  "tiles": filesystem error: cannot rename: Input/output error
  [.../build/tiles/way_nodes.bin.tmp] [.../build/tiles/way_nodes.bin]". The streets in use
  kept serving (no failed route in 110 samples, `/api/health` 0.19 s at the slowest); the
  streets service at 2,594 MiB at most, Outpost 383 MiB; 1.0 GB written to the card, 9.8
  GB on the NAS at most; afterwards the tiles unchanged and the work folder emptied.
  Tried by hand on the share: renaming over a file still open fails, which Valhalla 3.9.3's
  sort does. So a build no longer works on a network share (refused on the screen, by the
  server and by the streets service;
  [the measurements](street-routes-measurements.md#hills-in-a-build)). **Hills in tiles
  are still not built on a Pi**: not via the NAS, and a build working on the card or a USB
  disk, with the source file and terrain where they are, is the way to it; not run yet.*
- [ ] **M6. Walking and cycling on 4 GB.** On a 4 GB board, the same for Greater London,
  then for Great Britain; record whether Great Britain finishes or the service stops it
  for memory, and what the screen said before the button.
- [x] **M7. Reachable areas.** With Great Britain's streets: **Reachable from here** at
  Trafalgar Square for a 2 hour drive, a 2 hour ride, and 4 and 8 hour walks; with terrain
  installed, an 8 hour walk on the terrain. Time each from pressing to the areas drawn.
  *Measured 7 December 2026 on a Pi 5 (8 GB), one request each, timed at the Pi (the
  browser's drawing is not in these): a 1 hour drive 11.8 s (the first request after a
  restart; about 5 s was measured before), a 2 hour drive 19.7 s, a 2 hour ride 1.6 s, a
  4 hour walk 1.4 s, an 8 hour walk 2.5 s, an 8 hour walk on the terrain 5.1 s. The server
  answered other requests in milliseconds straight after.*
- [x] **M8. Documents and OCR.** Add a 200-page scanned PDF and a 300 MB text PDF to the
  library; press **Read text from the scanned pages** on the first. Record the time per
  page and the peak of `docker stats outpost`. Then set **Documents processed at once** to
  4, add ten large PDFs, and note the peak; set it back to 1.
  *Measured in part 21 December 2026 on the same Pi 5 with the cap on, with two files made
  for the test and kept on the card, **Documents processed at once** at 1 and search by
  meaning on. One run each. The scan (200 A4 pages of made-up text as grey pictures at
  200 dpi, 116 MB): added in 4.7 s, found to be 200 scanned pages in 0.9 s; **Read text from
  the scanned pages** took 23 min 43 s, 7.1 s a page, and read all 200 (489,583 characters).
  The process's own memory reached 626 MB, `docker stats` 596 MiB, `memory.peak` 924 MB with
  the file's cache. The text PDF (1,500 pages, each with text and a picture, 367 MB, not the
  300 MB asked): added in 14.6 s and read in 10.6 s (1.6 million characters), the process's
  own memory 643 MB at most; the upload's cache filled the cgroup to its cap for a moment
  (`max` counted 188) with nothing killed. Search by meaning then took in the scan's 600
  passages in 135 s and the PDF's 1,506 in 402 s. `oom` and `oom_kill` stayed 0, the lowest
  available memory was 6,080 MB and `/api/health` answered every 10 s. Both documents were
  removed afterwards. Not run: ten large PDFs with **Documents processed at once** at 4.*
- [x] **M9. Nearby places.** **Keep a map → England → Nearby places** (1.72 GB), tick
  every kind. Record time and peak memory. Then Ohio, for comparison with the Mac's
  minute and 650 MB.
  *Measured 21 December 2026 on the same Pi 5 with the cap on: it does not finish, in the
  morning for want of memory and in the afternoon, with that mended, for another reason
  (below). Asked for
  through the API as the screen sends it, with the eight kinds read from the source file
  (hospitals; police, fire and ambulance; shelters; food and supplies; military sites;
  nuclear facilities; waymarked routes; rights of way) and the file kept on the card.
  Downloading England's file (1.73 GB) took 50 min at the line's speed and checking it
  22 s. The read's first pass took 3 min 25 s and found about 41,600 places; about 80 s into
  "pass 2 of 3" Outpost stopped with "FATAL ERROR: CALL_AND_RETRY_LAST Allocation failed -
  JavaScript heap out of memory", the heap at 489 MB. Docker started it again, the download
  said "Resuming after restart", and the same happened twice more at the same point (heap
  458 MB each time), at 11:42, 11:48 and 11:54; then the download failed with "Outpost
  stopped while this was running, 3 times, so it was not started again. Resume it to try
  again." Each stop left `/api/health` unanswered for about 15 s. The kernel killed nothing
  (`oom_kill` 0): the limit met is Node's own heap, which it sizes from the container's
  1 GB. The process's own memory was 680 to 725 MB at each stop. The first try began with
  the road networks of M4 still loaded (613 MB); the other two began from a fresh start and
  failed alike. Nothing was read in: the United Kingdom's own set kept its 89,326 places.
  Removing the failed download left England's whole file on the card with no record of it
  (only a `.part` file is deleted); it was deleted by hand. Population density (WorldPop,
  its own download) and Ohio were not run.*
  *Run again that afternoon (13:21 to 13:48) on commit 85f30400, where the reader sets what
  matched aside on disk: the memory held, and it still did not finish. The same request,
  with the source file not kept this time. Downloading the file (1.73 GB) took 13 min 30 s
  and checking it 20 s. Pass 1 took 3 min 25 s (41,644 places), pass 2 about 40 s and
  pass 3 about 1 min 35 s; it reached the end of pass 3, 5 min 45 s into the read. The
  process's own memory was 190 to 208 MB while downloading, 246 MB at most in pass 1,
  269 MB in pass 2 and 360 MB in pass 3, the highest of the run (`docker stats`: 388 MiB
  of 1 GiB). `oom` and `oom_kill` stayed 0, Outpost did not restart, and the lowest
  available memory was 6,473 MB. The cgroup sat at its cap with the file's cache
  throughout (`max` counted 1,694), nothing killed. Then, as pass 3 ended, the server
  did not answer for seconds at a time: the log has "storage location did not answer its
  check in time" for both storage locations in the same instant, the card and a network
  share the read never touches, at 13:41:02 and 13:41:28, and the download failed with
  "'Internal storage' was disconnected during this download. The part already downloaded
  is still on it, and the download will continue when it is connected again." The card
  had not gone anywhere: the check has 5 s (`OUTPOST_STORAGE_PROBE_TIMEOUT_MS`) and the
  server's one thread was busy with the read. Outpost then found the storage back, checked
  the file again and read it again from pass 1; 6 min later, at the same point, the same
  warning and "'Internal storage' stopped responding for a moment. Outpost will try
  again." (attempt 2 of 8). The third read was cancelled at 13:48 so it would not go
  round again. Nothing was read in either time: the United Kingdom's set kept its 89,326
  places and no waymarked route was held. `/api/health` answered all 174 samples, nine of
  them in more than a second (3.7 s the slowest, in pass 1; 2.2 to 3.2 s as pass 3 began
  and ended). What was set aside on disk has no name in the temporary folder, so listing
  it showed nothing; the card's free space, read once during the read, was 83 MB below
  what the file alone accounts for. Cancelling left the whole file as a `.part`; removing
  the download deleted it, and the country-files folder was empty. The card had 41 MB
  less free afterwards than before (74.85 GB against 74.89 GB), not accounted for by
  anything read in. The request also set "keep the source file" to "delete" for next
  time; it was set back to "keep".*
  *22 December, commit dec75d40, same board and cap. Reproduced locally on two healthy
  folders with a 100 ms timeout and 28,000 generated paths. The last add of each batch of
  2,000 paths writes the whole batch to SQLite, including the spatial and text indexes.
  Those calls, including the yield, took 876 ms of 1,034 ms in one run. A marker check
  needs several turns to finish its file calls. Both locations timed out together after
  136 ms even though each of those writes took under 100 ms. A second refresh could also
  mark a pending check away immediately. That change of state aborts a download and
  finding the location again retries it. With 256 paths per write, time counted in
  short intervals that the server gets to handle, and duplicate checks in pages of 512,
  the same reproducer kept both locations available.*

  *On the Pi, one add through the API, with the source file on the card and deleted
  after reading. England (1,728,968,003 bytes) finished on its first attempt in 31 min
  including about 4 min 51 s to download. All 523,614 records were installed, including
  72,900 duplicates. The eight counts were 1,527 hospitals, 3,403 emergency services,
  325 shelters, 66,211 food and supplies, 1,862 military, 3 nuclear, 10,161 routes and
  440,122 rights of way. Peak sampled anonymous memory 811 MB, least available on the
  board 6.18 GB. No storage timeout, restart or out-of-memory event. Three health
  requests exceeded 10 s and the slowest successful one took 8.06 s. The default
  remained Keep. After removal the original pack still held 89,326 records and the
  country-files folder was empty. Ohio was not run.*

  *24 December, on a Mac (Apple M-series, SSD, other work running: load 4 to 7), not the
  Pi (outpost-g1h3). `node scripts/bench-places-pack.ts` installs two made-up sets through
  the import route: an older one of 89,326 records, then one of 523,614 sharing 72,900 of
  them, each record carrying about 300 characters (304 MB of database), then removes them.
  A 5 ms timer listed every stretch over 200 ms in which the server's thread answered
  nothing, with this thread's own working time in it. **Before:** publishing the large set
  (`store.adopt`, one transaction, with SQLite's automatic checkpoint at its commit) held
  it 1,047 ms (996 ms working); measured apart, the transaction was 1,090 ms and the
  checkpoint of its 173 MB of log 296 ms. The set's figures for the list of sets
  (`countsOf`, `layersOf`), read on the thread right after the duplicate check, held it
  862 ms, and the first list of sets after that 695 ms (265 ms for the request alone).
  Removing it (16 to 23 s in all) held it up to 285 ms at a time, in batches of 5,000
  records. The duplicate check took 16.4 s in pages of 512 with turns between them and
  never held it over 200 ms. **After:** the checkpoint after publication is made by a
  worker on a connection of its own (`core/wal-checkpoint.ts`), the set's figures are read
  in a worker before the change is announced, removal goes in batches of 1,000 in one
  transaction each, and a page of duplicates is marked in one transaction. Publishing held
  the thread 851 ms and 1,382 ms in two runs (842 and 1,046 ms working); nothing else of
  publication, the duplicate check (14.4 to 20.6 s) or the figures went over 200 ms; the
  list of sets took 33 ms; removal held it at most 55 ms of work at a time, but took 25 to
  27 s in all. The remaining stretches over 200 ms were the import route's own batches of
  2,000 records (120 to 330 ms; a country file writes 256 at a time). A test holds removal
  to under 50 ms and installation to under 150 ms of this thread's work at a time, at
  30,000 records (`layers-publication-blocking.test.ts`).

  What was left then, the publication itself (one `UPDATE` of every record's
  `collection_id` from `pending:<download>`), was done on 25 December, below.*

  *25 December, on the same Mac (Apple M-series, SSD; another test run on the machine,
  load 3 to 22), not the Pi (outpost-g1h3). `node --max-old-space-size=536
  scripts/bench-places-country.ts --update` makes up a country
  (`test/fixtures/layers/country-like.ts`: 1,200 towns of Zipf sizes in England's box;
  rights of way, food with chains, postcodes and Wikidata links, emergency, military,
  hospitals and assembly points) and installs, through the real readers: an older country
  set of 89,326 records, the FSA's food list (shops), a council's list of 150 places, a
  set of 523,614 records sharing 72,900 with the older one, and Wikidata's nuclear sites
  (403, three of them in the set); then reads the large set again, and removes each. A 5
  ms timer records the server's thread's own working time between ticks, which another
  program's load does not inflate. **Before** (one run; an earlier one without the update
  agreed): matching Wikidata's sites against the set held the thread **125 s** in one
  statement (for each of the set's OSM objects, a scan for the item it names); reading the
  set again held it 18.3 s (13.1 s working), the old set's records being deleted inside
  the publishing transaction; publishing the set 1.2 s; the recheck after it 0.5 s;
  removal 0.38 s. In all: the large set 64.5 s, the sites 125 s, reading again 124.6 s,
  removing the large set 49.8 s; peak 150 MB heap, 641 MB resident. **After** (two runs
  with every change below, load 5 and 10; two runs before the last two agreed but for
  removal): a set is written under its own id and held back by a row in
  `reference_unpublished` (migration 0054), so that publishing is a transaction of a few
  rows and one that stopped part way is removed at start; Wikidata's items are matched
  against the set's links read in slices of 5,000 ids with turns between; a page of the
  duplicate check stops after 25 ms; the duplicates of a removed set are released a page
  at a time; removal goes in turns of about 20 ms sized by the clock; and reading in and
  removal run with SQLite's own checkpoint off, a worker copying the log before it passes
  its 64 MB limit (past it, the commit that cut it back took 70 to 170 ms). The longest
  hold of this thread's work by step: reading the large set in 69 and 70 ms, the sites 152
  and 163 ms (17 ms under a profiler, so not pinned down), reading again 135 and 152 ms,
  removing the large set 52 and 147 ms, the council's list 104 and 113 ms, the others
  under 85 ms. In all: the large set 59.5 and 67.5 s, the sites 0.33 and 0.39 s, reading
  again 94 and 133 s, removing the large set 21 and 47 s; peak 132 and 138 MB heap, 649
  and 673 MB resident. The same duplicates were found in every run before and after (shops
  42,989, council 1,807, large set 78,225, sites 3), and a test compares a digest of every
  record and what it is hidden under, step by step, with the one taken before the change
  (`layers-duplicates-country.test.ts`); `layers-country-holds.test.ts` holds each step to
  150 ms at 30,000 records (before: the sites 3.5 s, reading again 3.8 s, removal 0.7 s).
  Not shown here: the Pi's SD card, where a commit and a copy of the log wait for the
  card; real England; the FSA reader, which still parses its whole answer at once (about
  115 ms at 30,000 shops); and removing held-back records at start, which is not in
  turns.*

  *27 December 2026, on the owner's Pi 5 (8 GB, SD card), in a second Outpost made for the
  purpose with storage of its own on the same card and the same 1 GiB limit (the owner's
  data untouched), real England, all eight kinds, added from Geofabrik and removed
  (outpost-g1h3). The server now names in its log any statement that takes a second or
  more and any stretch in which its thread answers nothing, with how much of the stretch
  it worked (`core/slow-statements.ts`); health was asked for every second.*

  *Run 1 (the build of that morning): added in 67 minutes, 7.2 GB written to the card;
  524,283 records. The two longest waits for health were 13.7 s and 22.3 s.
  Eight commits of small writes held the thread 1.0 to 7.7 s; kernel stacks of the thread
  showed the write of the log waiting, in its update of the file's time, for ext4's
  journal (`file_modified`, `jbd2_journal_get_write_access`): the card, not SQLite or
  Outpost. As the set was made visible, the list of sets counted its records on the
  server's thread: four statements of 1.1 to 5.6 s, 14 s in all. Removal took 28 minutes
  and no health request waited a second.*

  *Run 2 (a large set's figures now read only in a worker, `store.ts` `bigSet`), under a
  CPU profiler (added in 68 minutes, 9.1 GB written): no statement counted the records. Found instead: the install failed once
  with "database is locked" eight minutes into its read and began again (a transaction
  that had read was refused the write lock at once while the worker that copies the log
  held it; every transaction on the server's connection now asks for the lock as it
  begins, `db/client.ts`); two stretches of 4.5 s of work in the country file's reader,
  gathering a round between passes (it now gives way every 20 ms); and stretches of 7 and
  3 s in which the thread did almost no work, in a page fault and in the garbage
  collector: the process's memory had been swapped out to the card (the container may
  swap as much again as its limit, and the board's 512 MB of swap was nearly full).
  Removal took 35 minutes; one health request waited 1.3 s.*

  *Run 3 (those three changes, and the second Outpost not allowed to swap,
  `--memory-swap` equal to its memory): added in 38 minutes (the download was quicker),
  7.1 GB written. Three stretches over a second, the longest 2.3 s, in each of which the
  thread worked about 5 ms (the card again); health waited over a second twice, 1.06 s at
  worst; no error; the memory limit was reached and nothing was stopped. One run each:
  the card's waits vary from run to run (a run of Wales that morning had none at all),
  so how much of the difference is the swap is not shown. Not changed: the waits for the
  card's journal in a commit, which Outpost cannot shorten from inside its container.*

  *Run 4 (27 to 28 December, the same build and limits as run 3, the Pi's root file system
  remounted with `lazytime`, which keeps a file's changed times in memory instead of
  sending each to the journal): added in 33 minutes, 7.0 GB written. No stretch in which
  the thread waited; one of 1.1 s in which it worked throughout (the reader sorting a
  round's ids); no health request waited a second; no error; the limit was reached and
  nothing was stopped; the owner's own Outpost on the same card logged nothing meanwhile
  (during run 2 it had logged two writes held about 6 s). One run, as before. The owner's
  Pi now has `lazytime` in `/etc/fstab` (the file before it is `/etc/fstab.before-lazytime`),
  and `compose.yaml` gives Outpost's container no swap and 1.5 GiB.*
- [x] **M10. OS place names.** Add Great Britain's OS place names under **Offline maps**: record the
  time to read them, then the time of ten searches on the map ("SY23 3", "Box Hill",
  "Afon Rheidol").
  *Searches measured 18 December 2026 on a Pi 5 (8 GB) with OS place names and the United
  Kingdom's street names installed, one request each, timed from the same network: "SY23 3"
  0.11 s, "Box Hill" 0.04 s, "Afon Rheidol" 0.07 s, "Leatherhead" 0.02 s, "Ben Nevis"
  0.04 s, "KT22 8" 0.09 s, "High Street" 0.29 s, "Olney" 0.05 s, "Snowdon" 0.03 s, "Loch
  Ness" 0.02 s.*
  *Reading them in, measured 20 December 2026 on the same Pi 5 (8 GB, an SD card, the
  memory cgroup off, so nothing capped): removing the installed set took 71 s; downloading
  and reading 2,956,719 names took 12 min 46 s from pressing to ready, wrote 6.2 GB to the
  card (`/sys/block/mmcblk0/stat`) and the server's resident memory reached 671 MB. One
  run. With the 1 GB cap on, 671 MB leaves little room: to repeat once the cgroup is on.*
- [x] **M11. Radio range.** On the map, a radio range at a new point with terrain
  installed: time to the full range, then another height at the same point.
  *Measured 18 December 2026 on a Pi 5 (8 GB), timed from the same network: Box Hill with
  a 10 m aerial 2.3 s to the full range; a 25 m aerial at the same point 0.25 s; the first
  asked again 0.03 s; a second new point (Leith Hill) 0.7 s.*
- [x] **M12. Satellite imagery.** Download a small imagery area (a town) and record the
  time of its encoding step on **Downloads and tasks**.
  *Measured 20 December 2026 on a Pi 5 (8 GB): one scene over 20 km² around Keswick took
  7.0 s from pressing to ready, the download included; the set was removed afterwards. One
  run, one small area: a county has not been tried.*
- [ ] **M13. Heavy jobs together.** On a 4 GB board with the memory cgroup on: start a
  France country file read (M4), turn on search by meaning (M2), and start OCR (M8) within
  a minute of each other. Record the lowest available memory, whether any was stopped, and
  whether `/api/health` kept answering (`while sleep 5; do curl -s -o /dev/null -w
  '%{time_total}\n' http://localhost:8080/api/health; done`).
- [ ] **M14. Writes to the card.** Before and after M4, M8 and M9: `cat
  /sys/block/mmcblk0/stat` (the seventh field is sectors written, 512 bytes each).
  *M9 on 22 December wrote 9.82 GB to the card through completion, including other
  activity on the board and excluding removal. M4 and M8 give free space only.*
- [x] **PF-1. Worker limits under the 1 GiB limit, before and after.** *Measured 22 December
  2026 on a Pi 5 (8 GB): a second, throwaway Outpost in Compose with the 1 GiB limit and
  empty storage, once from the image before the worker limits were fitted (commit 758403f3)
  and once from the image after (ec6a8acf). Each was given a made 512,000,000-byte PDF of
  1,500 pages (text and a grey picture on every page) and a made PNG of 8,000 by 5,000
  pixels (40 MP), and the picture was read by OCR. Before: the PDF's text read in 10.3 s,
  793,644 characters, the process's own memory 814 MB at most; the scan read in 4.8 s,
  420 MB at most. After: 10.1 s and 828 MB; 3.8 s and 490 MB. Neither stopped, restarted or
  was killed (`oom_kill` 0, restart count 0) and every job succeeded, so on these two files
  the fitted limits changed nothing a person would see. The picture is a made one with 80
  characters on it and packs to 67 KB: a real 40 MP photograph of a page was not tried. Both
  Outposts and their volumes were removed.*
- [x] **M15. A collection on the NAS.** Download **Wikipedia 100** with **Where to keep it**
  on the NAS, open five articles and search for "battery"; note the time to the first
  article and the peak of `docker stats outpost-kiwix-1`.
  *Measured 20 December 2026 on a Pi 5 (8 GB), memory cgroup off, with **Physics by
  Wikipedia** (53 MB) in its place: Kiwix's library no longer lists Wikipedia 100, and the
  download was refused with a message saying so. (Kiwix had begun listing it as the `full`
  edition, which the entry did not name; the entry was corrected on 24 December 2026.) Kept on the NAS share, the archive was
  served 4 s after the download finished; five articles opened in 0.02 to 0.03 s each; a
  search across all 38 installed archives took 3.8 s; `kiwix-serve`'s resident memory went
  from 277 to 281 MB. The archive was removed afterwards; `kiwix-serve` held the removed
  file open on the share until it was next restarted. A large archive (tens of GB) on the
  share is still untried.*
