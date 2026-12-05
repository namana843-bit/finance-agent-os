import { describe, expect, it } from "vitest";
import { parseArgs } from "../src/cli.js";

describe("finance-agent cli args", () => {
  it("defaults to start on the default port", () => {
    expect(parseArgs([], {})).toMatchObject({ command: "start", port: 4132 });
  });
  it("reads --port and treats serve as start", () => {
    expect(parseArgs(["serve", "--port", "5000"], {})).toMatchObject({ command: "start", port: 5000 });
  });
  it("rejects unknown commands and bad ports", () => {
    expect(parseArgs(["pair"], {})).toHaveProperty("error");
    expect(parseArgs(["--port", "99999"], {})).toHaveProperty("error");
  });
});
