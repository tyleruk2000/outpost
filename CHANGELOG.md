# Changelog

All notable changes to Outpost are recorded in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/).
Releases are tagged `v<major>.<minor>.<patch>`.

## [Unreleased]

The full text of this section, as it was written while the work was done, is in
[CHANGELOG-in-full.md](CHANGELOG-in-full.md).

## Known limitations

These are deliberate, and explained in
[docs/architecture.md](docs/architecture.md#limits-and-trade-offs). What has not been
tried is in [docs/testing-status.md](docs/testing-status.md).

- **Scale**: one node and one SQLite writer, for a household or a classroom.
- **Search by meaning** uses a flat index, comfortable to about 100,000 passages; the
  built-in model is small and English-only.
- **OCR** is slow, makes mistakes, and reads English only unless a language file is added.
- **No language model is included**; answers and Chat need a model server you run, and
  read documents, notes and chapters, not reference collections.
- **Reference collections need kiwix-serve**; on a portable drive they cannot be opened
  on Windows. An archive page that shows another of its own pages in a frame shows that
  frame empty, because archive pages may be framed only by Outpost itself.
- **Maps** use the Protomaps schema only, with no routing; hill shading and contours need
  a terrain download, and new downloads depend on the map source staying available.
- **Notes** detect conflicts but have no live co-editing.
- **A portable drive is a copy**, not a sync partner; conflicts are settled per page.
- **The message board has no push notifications**, and a name on it proves nothing.
- **River and sea levels are England's only**; OS Open Names covers Great Britain only.
- **No accounts** and no per-page permissions.
- **No encryption at rest**, apart from protected backups and private keys; use encrypted
  drives where that matters.
- **The HTTP API is not versioned.**
