/**
 * The tools evaluation (test/eval/tools-eval.ts) needs a real language model and is run by
 * hand. These tests keep its judging honest without one: a question whose right answer
 * moves with the date (the sunset) is judged by what the tool says on the day it was asked,
 * not by the day its pattern was written.
 */
import { describe, expect, it } from "vitest";
import { HOME, judgeToolReply, sunsetTimes, TOOL_QUESTIONS, type ToolReply } from "./eval/tool-questions.ts";

const question = (id: string) => TOOL_QUESTIONS.find((entry) => entry.id === id)!;
const reply = (text: string, tools: string[]): ToolReply => ({
  calls: tools.map((tool) => ({ tool, arguments: {}, ok: true })),
  text,
  state: "complete",
});

describe("the tools evaluation's sunset questions", () => {
  it("work out the expected time with the app's own sun arithmetic for the day asked", () => {
    // On 17 November, when the patterns were first written, sunset at the test home was 16:08 UTC;
    // on 22 December, the day of the Pi's run, the tool said 15:53.
    expect(sunsetTimes("2026-11-17").utc).toBe("16:08");
    expect(sunsetTimes("2026-12-22").utc).toBe("15:53");
    // In summer the local time is an hour on from UTC.
    expect(sunsetTimes("2026-06-21")).toMatchObject({ utc: "20:28", local: "21:28" });
    expect(HOME).toEqual({ lat: 52.2405, lon: -0.8936 });
  });

  it("count the time the tool gave that day as right, and November's time as wrong in December", () => {
    const sunset = question("sunset");
    const said = reply("Sunset at home today is at 15:53 (GMT).", ["sun_and_compass"]);
    expect(judgeToolReply(sunset, said, "2026-12-22")).toEqual({ right: true, why: "" });
    expect(judgeToolReply(sunset, said, "2026-11-17").right).toBe(false);
    expect(judgeToolReply(sunset, reply("The sun sets at 16:08.", ["sun_and_compass"]), "2026-12-22").right).toBe(false);
    expect(judgeToolReply(sunset, reply("The sun sets at 16:08.", ["sun_and_compass"]), "2026-11-17").right).toBe(true);
  });

  it("allow a minute either side, the twelve-hour clock, and the local time in summer", () => {
    const sunset = question("sunset");
    for (const text of ["Sunset is at 15:52.", "Sunset is at 15:54.", "about 3:53 pm", "3:53 p.m."]) {
      expect(judgeToolReply(sunset, reply(text, ["sun_and_compass"]), "2026-12-22").right, text).toBe(true);
    }
    expect(judgeToolReply(sunset, reply("Sunset is at 15:56.", ["sun_and_compass"]), "2026-12-22").right).toBe(false);
    expect(judgeToolReply(sunset, reply("Sunset is at 21:28 BST.", ["sun_and_compass"]), "2026-06-21").right).toBe(true);
    expect(judgeToolReply(sunset, reply("Sunset is at 20:28 UTC.", ["sun_and_compass"]), "2026-06-21").right).toBe(true);
  });

  it("judge the two-part question by the same day's time, beside the supermarket's name", () => {
    const both = question("two-tools");
    const tools = ["nearest_place", "sun_and_compass"];
    expect(judgeToolReply(both, reply("The nearest is Iceland Gold Street; sunset is 15:53.", tools), "2026-12-22").right).toBe(true);
    expect(judgeToolReply(both, reply("Sunset is 15:53 and the nearest is Iceland.", tools), "2026-12-22").right).toBe(true);
    expect(judgeToolReply(both, reply("The nearest is Iceland Gold Street; sunset is 16:04.", tools), "2026-12-22").right).toBe(false);
    expect(judgeToolReply(both, reply("Sunset is 15:53.", tools), "2026-12-22").right).toBe(false);
  });

  it("still want the tool called", () => {
    expect(judgeToolReply(question("sunset"), reply("Sunset is at 15:53.", []), "2026-12-22")).toEqual({
      right: false,
      why: "did not call sun_and_compass",
    });
  });

  it("leave the questions that do not move with the date as they were", () => {
    expect(judgeToolReply(question("capital-france"), reply("Paris.", []), "2026-12-22").right).toBe(true);
    expect(judgeToolReply(question("declination"), reply("About 0.9° west.", ["sun_and_compass"]), "2030-01-01").right).toBe(true);
  });
});
