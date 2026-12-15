#!/usr/bin/env node
/**
 * Approve low-risk, reviewed merge cards through the local Infinitary CLI.
 * `infinitary-axi` is the captain's command. This process only spawns it.
 */

import { createInterface } from "node:readline/promises";
import { stdin as input, stdout as output } from "node:process";
import { INFINITARY_COMMAND, runApprove, spawnCli } from "../approve.ts";

const bin = process.env.INFINITARY_AXI?.trim() || INFINITARY_COMMAND;

let code;
try {
  code = await runApprove({
    argv: process.argv.slice(2),
    tty: Boolean(input.isTTY),
    cli: (args) => spawnCli(bin, args),
    ask: async () => {
      const prompts = createInterface({ input, output });
      try {
        return await prompts.question("");
      } finally {
        prompts.close();
      }
    },
    write: (text) => {
      output.write(text);
    },
  });
} catch (error) {
  const missing = error && typeof error === "object" && error.code === "ENOENT";
  const reason = missing
    ? `${bin} is not on PATH. Infinitary's install links infinitary-axi.`
    : error instanceof Error
      ? error.message
      : String(error);
  output.write(`${reason}\n`);
  code = 1;
}

process.exit(code);
