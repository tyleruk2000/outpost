/**
 * The block handle without Yjs (DP-4): the stand-in for its two shared-editing peers gives
 * it every name it asks for, and the handle works with it as it did with the real ones.
 */
import fs from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import { DragHandle, dragHandlePluginDefaultKey } from "@tiptap/extension-drag-handle";
import { Editor } from "@tiptap/react";
import { afterEach, describe, expect, it } from "vitest";
import { buildExtensions } from "./extensions";
import * as standIn from "./no-collaboration";

const STOOD_IN_FOR = ["@tiptap/y-tiptap", "@tiptap/extension-collaboration"];

/** The names the installed handle imports from the packages the stand-in replaces. */
function namesTheHandleAsksFor(): string[] {
  const require = createRequire(import.meta.url);
  const entry = path.join(path.dirname(require.resolve("@tiptap/extension-drag-handle")), "index.js");
  const names: string[] = [];
  for (const match of fs.readFileSync(entry, "utf8").matchAll(/^import\s*\{([^}]*)\}\s*from\s*"([^"]+)";/gm)) {
    if (!STOOD_IN_FOR.includes(match[2] as string)) continue;
    for (const name of (match[1] as string).split(",")) names.push((name.trim().split(/\s+as\s+/)[0] as string).trim());
  }
  return names;
}

let editor: Editor | undefined;
afterEach(() => {
  editor?.destroy();
  editor = undefined;
});

function mount(): { editor: Editor; handle: HTMLElement } {
  const handle = document.createElement("div");
  const made = new Editor({
    element: document.body.appendChild(document.createElement("div")),
    extensions: [...buildExtensions(null), DragHandle.configure({ render: () => handle })],
    content: { type: "doc", content: [{ type: "paragraph", content: [{ type: "text", text: "Water" }] }, { type: "paragraph" }] },
  });
  editor = made;
  return { editor: made, handle };
}

describe("the stand-in for the block handle's shared-editing packages", () => {
  it("has every name the installed handle imports from them", () => {
    const asked = namesTheHandleAsksFor();
    // If this is empty the handle no longer needs the stand-in, and the aliases can go.
    expect(asked.length).toBeGreaterThan(0);
    expect(asked.filter((name) => !(name in standIn))).toEqual([]);
  });

  it("is what the handle is given here, as in the build: Yjs is not loaded", () => {
    mount();
    expect((globalThis as Record<string, unknown>)["__ $YJS$ __"]).toBeUndefined();
  });

  it("finds no sync plugin, so no change is taken for another person's", () => {
    const { editor } = mount();
    expect(standIn.ySyncPluginKey.getState(editor.state)).toBeUndefined();
    expect(standIn.isChangeOrigin(editor.state.tr.insertText("x", 1))).toBe(false);
    expect(standIn.isChangeOrigin(editor.state.tr.setMeta("lockDragHandle", true))).toBe(false);
  });
});

describe("the block handle with the stand-in", () => {
  it("goes on working through edits, locking and unlocking", () => {
    const { editor } = mount();
    expect(dragHandlePluginDefaultKey.getState(editor.state)).toEqual({ locked: false });
    // An edit runs the handle's own plugin, which asks whether the change came from someone else.
    editor.commands.insertContentAt(1, "Boil ");
    expect(editor.getText()).toContain("Boil Water");
    // What the block menu does while it is open (block-handle.tsx), and the handle's own commands.
    editor.view.dispatch(editor.state.tr.setMeta("lockDragHandle", true));
    editor.commands.insertContentAt(1, "First: ");
    editor.view.dispatch(editor.state.tr.setMeta("lockDragHandle", false));
    expect(editor.commands.lockDragHandle()).toBe(true);
    expect(editor.commands.unlockDragHandle()).toBe(true);
    expect(editor.getText()).toContain("First: Boil Water");
    editor.commands.undo();
    editor.commands.undo();
    expect(editor.getText()).not.toContain("Boil");
  });
});
