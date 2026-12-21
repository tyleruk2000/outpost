/**
 * The small helpers that had a copy in every feature (audit finding CQ-13), each with
 * the rule that was chosen where the copies had drifted apart.
 */
import { capital, escapeXml, listWords } from "@outpost/shared";
import { afterEach, describe, expect, it } from "vitest";
import { overlaps } from "@/features/maps/lib/geo";
import { sheetItemsToSvg } from "@/features/print-kit/blocks";
import { stepDisc } from "@/features/print-kit/components";
import { mhz } from "@/features/propagation/words";
import { hostOf, isTypingTarget } from "./utils";

describe("listWords", () => {
  it('joins with "and", or with "or" where a choice is given', () => {
    expect([[], ["a"], ["a", "b"], ["a", "b", "c"]].map((items) => listWords(items))).toEqual(["", "a", "a and b", "a, b and c"]);
    expect([[], ["c5"], ["c5", "e5"], ["c5", "e5", "g5"]].map((items) => listWords(items, "or"))).toEqual([
      "",
      "c5",
      "c5 or e5",
      "c5, e5 or g5",
    ]);
  });
});

describe("capital", () => {
  it("gives the first letter a capital and leaves the rest", () => {
    expect(["", "a", "salad leaves", "École", "éclair", "7 MHz", "already Capital"].map(capital)).toEqual([
      "",
      "A",
      "Salad leaves",
      "École",
      "Éclair",
      "7 MHz",
      "Already Capital",
    ]);
  });
});

describe("hostOf", () => {
  it('names a site without "www.", and gives the address as typed when it has no host', () => {
    expect(hostOf("https://www.repeaterbook.com/row_repeaters/")).toBe("repeaterbook.com");
    expect(hostOf("https://en.wikipedia.org/wiki/OSCAR_7")).toBe("en.wikipedia.org");
    expect(hostOf("http://www.example.org:8080/a")).toBe("example.org:8080");
    expect(hostOf("not an address")).toBe("not an address");
    expect(hostOf("file:///tmp/list.csv")).toBe("file:///tmp/list.csv");
    expect(hostOf("")).toBe("");
  });

  it("keeps the host exactly as Outpost asks it, where a line says which host that is", () => {
    expect(hostOf("https://www.repeaterbook.com/row_repeaters/", { exact: true })).toBe("www.repeaterbook.com");
    expect(hostOf("http://localhost:11434/v1", { exact: true })).toBe("localhost:11434");
    expect(hostOf("https://download.geofabrik.de/europe.html", { exact: true })).toBe("download.geofabrik.de");
    expect(hostOf("not an address", { exact: true })).toBe("not an address");
  });
});

describe("isTypingTarget", () => {
  afterEach(() => {
    document.body.innerHTML = "";
  });
  const page = () => {
    document.body.innerHTML = `
      <input id="input" /><textarea id="textarea"></textarea><select id="select"><option>a</option></select>
      <div id="editable" contenteditable="true">words</div>
      <div role="textbox"><span id="in-textbox" tabindex="0">words</span></div>
      <div role="menu"><button id="in-menu">Item</button></div>
      <ul role="listbox"><li id="in-listbox" tabindex="0">Option</li></ul>
      <div role="dialog"><button id="in-dialog">Close</button><svg id="svg-in-dialog" tabindex="0"></svg></div>
      <div role="alertdialog"><button id="in-alert">Delete</button></div>
      <button id="button">Press</button>`;
    // jsdom does not work out isContentEditable from the attribute.
    Object.defineProperty(document.getElementById("editable"), "isContentEditable", { value: true });
    return (id: string) => document.getElementById(id);
  };

  it("is a field, or anything in an open menu, list or dialog", () => {
    const at = page();
    for (const id of [
      "input",
      "textarea",
      "select",
      "editable",
      "in-textbox",
      "in-menu",
      "in-listbox",
      "in-dialog",
      "svg-in-dialog",
      "in-alert",
    ])
      expect(isTypingTarget(at(id)), id).toBe(true);
    expect(isTypingTarget(at("button"))).toBe(false);
    expect(isTypingTarget(document.body)).toBe(false);
    expect(isTypingTarget(null)).toBe(false);
    expect(isTypingTarget(window)).toBe(false);
  });

  it("with textOnly is only where text is typed, as the map's route drawing has always had it", () => {
    const at = page();
    for (const id of ["input", "textarea", "editable"]) expect(isTypingTarget(at(id), { textOnly: true }), id).toBe(true);
    for (const id of ["select", "in-textbox", "in-menu", "in-listbox", "in-dialog", "in-alert", "button"])
      expect(isTypingTarget(at(id), { textOnly: true }), id).toBe(false);
  });
});

describe("escapeXml in drawn SVG", () => {
  it("writes all five entities, so words can stand in an attribute too", () => {
    expect(escapeXml(`Gran's "big" <house> & barn`)).toBe("Gran&apos;s &quot;big&quot; &lt;house&gt; &amp; barn");
    const sheet = sheetItemsToSvg([{ kind: "text", x: 1, y: 2, size: 9, color: [0, 0, 0], text: `Gran's "big" <house> & barn` } as never], {
      x: 0,
      y: 0,
      width: 10,
      height: 10,
    });
    expect(sheet).toContain(">Gran&apos;s &quot;big&quot; &lt;house&gt; &amp; barn</text>");
    expect(stepDisc(`"`, "#000000")).toContain(">&quot;</text>");
    // Read back, the words are what was given.
    const read = new DOMParser().parseFromString(sheet, "image/svg+xml");
    expect(read.querySelector("text")?.textContent).toBe(`Gran's "big" <house> & barn`);
  });
});

describe("overlaps", () => {
  it("is true for boxes that share some area, and false for boxes that only touch", () => {
    expect(overlaps([0, 0, 2, 2], [1, 1, 3, 3])).toBe(true);
    expect(overlaps([0, 0, 2, 2], [2, 0, 4, 2])).toBe(false);
    expect(overlaps([0, 0, 2, 2], [0, 2, 2, 4])).toBe(false);
    expect(overlaps([0, 0, 4, 4], [1, 1, 2, 2])).toBe(true);
    expect(overlaps([1, 1, 2, 2], [0, 0, 4, 4])).toBe(true);
    expect(overlaps([0, 0, 1, 1], [2, 2, 3, 3])).toBe(false);
  });
});

describe("mhz", () => {
  it("gives two places below 10 MHz and one from there up", () => {
    expect([3.5, 7.1, 9.999, 10, 14.2, 28.074].map(mhz)).toEqual(["3.50 MHz", "7.10 MHz", "10.00 MHz", "10.0 MHz", "14.2 MHz", "28.1 MHz"]);
  });
});
