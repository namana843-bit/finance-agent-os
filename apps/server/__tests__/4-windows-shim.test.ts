import { describe, expect, it } from "vitest";
import { parseNpmShimTarget } from "../src/llm/windows-shim.js";
import { pickWindowsExecutable } from "../src/llm/engines.js";

// Real npm-generated shim shapes (Windows, %APPDATA%\npm).
const CLASSIC_CMD_JS = `@ECHO off
SETLOCAL
CALL :find_dp0
IF EXIST "%~dp0\\node.exe" (
  SET "_prog=%~dp0\\node.exe"
) ELSE (
  SET "_prog=node"
)
"%_prog%"  "%~dp0\\node_modules\\@google\\gemini-cli\\bundle\\gemini.js" %*
`;

const MODERN_CMD_EXE = `@ECHO off
GOTO start
:find_dp0
SET dp0=%~dp0
EXIT /b
:start
SETLOCAL
CALL :find_dp0
endLocal & goto #_undefined_# 2>NUL || title %COMSPEC% & "%_prog%"  "%dp0%\\node_modules\\opencode-ai\\bin\\opencode.exe" %*
`;

const POSIX_SH = `#!/bin/sh
basedir=$(dirname "$(echo "$0" | sed -e 's,\\\\,/,g')")
case \`uname\` in
    *CYGWIN*|*MINGW*|*MSYS*) basedir=\`cygpath -w "$basedir"\`;;
esac
exec "$basedir/node"  "$basedir/node_modules/opencode-ai/bin/opencode.exe" "$@"
`;

describe("parseNpmShimTarget", () => {
  it("parses the classic .cmd shim with a .js target", () => {
    expect(parseNpmShimTarget(CLASSIC_CMD_JS)).toBe("node_modules\\@google\\gemini-cli\\bundle\\gemini.js");
  });

  it("parses the modern .cmd shim with an .exe target", () => {
    expect(parseNpmShimTarget(MODERN_CMD_EXE)).toBe("node_modules\\opencode-ai\\bin\\opencode.exe");
  });

  it("parses the extensionless POSIX sh shim", () => {
    expect(parseNpmShimTarget(POSIX_SH)).toBe("node_modules/opencode-ai/bin/opencode.exe");
  });

  it("returns null for text without a node_modules target", () => {
    expect(parseNpmShimTarget("@ECHO off\r\necho hello\r\n")).toBeNull();
    expect(parseNpmShimTarget("")).toBeNull();
    expect(parseNpmShimTarget('"%~dp0\\node.exe" %*')).toBeNull();
  });
});

describe("pickWindowsExecutable", () => {
  it("prefers a real .exe over shims", () => {
    expect(
      pickWindowsExecutable([
        "C:\\Users\\x\\AppData\\Roaming\\npm\\opencode",
        "C:\\Users\\x\\AppData\\Roaming\\npm\\opencode.exe",
        "C:\\Users\\x\\AppData\\Roaming\\npm\\opencode.cmd",
      ]),
    ).toBe("C:\\Users\\x\\AppData\\Roaming\\npm\\opencode.exe");
  });

  it("falls back to the .cmd shim, never the extensionless or .ps1 shims", () => {
    expect(
      pickWindowsExecutable([
        "C:\\Users\\x\\AppData\\Roaming\\npm\\opencode",
        "C:\\Users\\x\\AppData\\Roaming\\npm\\opencode.cmd",
        "C:\\Users\\x\\AppData\\Roaming\\npm\\opencode.ps1",
      ]),
    ).toBe("C:\\Users\\x\\AppData\\Roaming\\npm\\opencode.cmd");
  });

  it("returns null when only unspawnable shims exist", () => {
    expect(pickWindowsExecutable(["C:\\npm\\opencode", "C:\\npm\\opencode.ps1"])).toBeNull();
    expect(pickWindowsExecutable([])).toBeNull();
  });
});
