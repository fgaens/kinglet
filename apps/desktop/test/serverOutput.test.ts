import { describe, expect, it } from "vitest";
import { lineSplitter, signInLink } from "../src/serverOutput.ts";

const key = "qzRgvAnDIuGaubQst1xYodRon7Ys2SNkeeDoy7NK5do";

describe("signInLink", () => {
  it("finds the link in the server's log line", () => {
    expect(
      signInLink(
        `[07:43:26.389] INFO (#118): Sign in from a browser: http://127.0.0.1:48711/sign-in#key=${key}`,
      ),
    ).toBe(`http://127.0.0.1:48711/sign-in#key=${key}`);
    expect(signInLink(`message="Sign in: http://127.0.0.1:4870/sign-in#key=${key}"`)).toBe(
      `http://127.0.0.1:4870/sign-in#key=${key}`,
    );
  });

  it("ignores other lines", () => {
    expect(signInLink("[07:43:26.346] INFO (#2): Listening on http://127.0.0.1:48711")).toBeNull();
    expect(signInLink("GET /sign-in 403")).toBeNull();
    expect(signInLink(`http://127.0.0.1:4870/sign-in?key=${key}`)).toBeNull();
  });
});

describe("lineSplitter", () => {
  it("joins a line that arrives in two chunks", () => {
    const lines: Array<string> = [];
    const push = lineSplitter((line) => lines.push(line));
    push("first\nSign in: http://127.0.0.1:4870/sign-in#key=");
    push(`${key}\nlast\n`);
    expect(lines).toEqual(["first", `Sign in: http://127.0.0.1:4870/sign-in#key=${key}`, "last"]);
    expect(lines.map(signInLink).filter((link) => link !== null)).toEqual([
      `http://127.0.0.1:4870/sign-in#key=${key}`,
    ]);
  });
});
