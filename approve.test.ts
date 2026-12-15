import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  actArgs,
  actOn,
  formatPlan,
  planApproval,
  runApprove,
  runMode,
  type CliResult,
  type ListedCard,
} from "./approve.ts";
import { ELIGIBLE_WHY, MERGE_ACTION, MERGE_ANYWAY_ACTION, MERGE_HELD_MARK, RISK_DIMENSIONS } from "./queue.ts";

function declared(level: "low" | "medium" | "high" = "low"): ListedCard["risk"] {
  const chart: Record<string, { level: string; why: string }> = {};
  for (const dimension of RISK_DIMENSIONS) chart[dimension] = { level, why: dimension };
  return { declared: chart };
}

function card(partial: ListedCard & { id: string }): ListedCard {
  return {
    title: partial.id,
    taskId: "task-1",
    reviewTaskId: "review-1",
    risk: declared(),
    status: "ready",
    offerId: "offer-1",
    lifecycleId: "life-1",
    actions: [{ id: MERGE_ACTION, effect: { kind: "merge", after: "close" } }],
    body: "",
    ...partial,
  };
}

const board = {
  projects: [{ id: "atlas", name: "Atlas" }],
  tasks: [{ id: "task-1", key: "ATLAS-1", projectId: "atlas", title: "Ship the gate" }],
};

function cliOf(handlers: {
  cards?: ListedCard[];
  board?: typeof board;
  act?: (args: readonly string[]) => CliResult | Promise<CliResult>;
}): {
  calls: string[][];
  cli: (args: readonly string[]) => Promise<CliResult>;
} {
  const calls: string[][] = [];
  const cli = async (args: readonly string[]): Promise<CliResult> => {
    calls.push([...args]);
    if (args[0] === "api" && args[1] === "inf:cards:list") {
      return { code: 0, stdout: JSON.stringify({ channel: args[1], value: handlers.cards ?? [] }), stderr: "" };
    }
    if (args[0] === "api" && args[1] === "inf:tasks:board") {
      return { code: 0, stdout: JSON.stringify({ channel: args[1], value: handlers.board ?? board }), stderr: "" };
    }
    if (handlers.act) return handlers.act(args);
    return { code: 0, stdout: JSON.stringify({ card: args[2], pressed: "Merge" }), stderr: "" };
  };
  return { calls, cli };
}

describe("planApproval", () => {
  it("keeps a low-risk reviewed merge and names the act it would run", () => {
    const plan = planApproval([card({ id: "card-1", title: "Ship the gate" })], board);
    assert.equal(plan.eligible.length, 1);
    assert.deepEqual(plan.eligible[0], {
      id: "card-1",
      key: "ATLAS-1",
      title: "Ship the gate",
      project: "Atlas",
      why: ELIGIBLE_WHY,
      version: "offer-1/life-1",
    });
    assert.deepEqual(actArgs(plan.eligible[0]!), [
      "card",
      "act",
      "card-1",
      "merge",
      "--version",
      "offer-1/life-1",
      "--json",
    ]);
    assert.equal(plan.excluded.length, 0);
  });

  it("excludes a higher dimension, a missing review, an extra merge, a held merge, and a card with no version", () => {
    const plan = planApproval(
      [
        card({ id: "high", risk: declared("medium") }),
        card({ id: "unreviewed", reviewTaskId: "" }),
        card({
          id: "anyway",
          actions: [
            { id: MERGE_ACTION, effect: { kind: "merge", after: "close" } },
            { id: MERGE_ANYWAY_ACTION, passes: "checks", effect: { kind: "merge", after: "close" } },
          ],
        }),
        card({ id: "held", actions: [], body: `<p ${MERGE_HELD_MARK}="[]"></p>` }),
        card({ id: "stale", offerId: undefined, lifecycleId: undefined }),
        card({ id: "note", actions: [{ id: "ok", label: "Looks good" }] }),
      ],
      board,
    );
    assert.deepEqual(plan.eligible.map((row) => row.id), []);
    assert.deepEqual(
      plan.excluded.map((row) => row.reason),
      [
        "Its risk chart is not low on every dimension.",
        "It has no host-validated independent review.",
        "It offers Merge anyway, which passes failed checks.",
        "Its merge is held until the card shows the current change.",
        "It has no version from the listing, so it cannot be approved as it was read.",
        "It has no merge button.",
      ],
    );
    assert.equal(formatPlan(plan).includes("Eligible (0)"), true);
    assert.equal(formatPlan(plan).includes("ATLAS-1"), true);
  });

  it("uses the card id when the board has no task", () => {
    const plan = planApproval([card({ id: "card-9", taskId: "missing", title: "Loose" })], { projects: [], tasks: [] });
    assert.equal(plan.eligible[0]?.key, "card-9");
    assert.equal(plan.eligible[0]?.project, "unknown");
  });
});

describe("runMode", () => {
  it("asks on a terminal, acts on --yes, and stays a dry run otherwise", () => {
    assert.equal(runMode({ yes: false, dryRun: false, tty: true }), "ask");
    assert.equal(runMode({ yes: true, dryRun: false, tty: false }), "act");
    assert.equal(runMode({ yes: false, dryRun: false, tty: false }), "dry-run");
    assert.equal(runMode({ yes: true, dryRun: true, tty: true }), "dry-run");
  });
});

describe("runApprove", () => {
  it("does not act on a dry run, and never acts on an excluded card", async () => {
    const { calls, cli } = cliOf({
      cards: [card({ id: "keep", title: "Ship the gate" }), card({ id: "skip", risk: declared("high") })],
    });
    let asked = false;
    const code = await runApprove({
      argv: [],
      tty: false,
      cli,
      ask: async () => {
        asked = true;
        return "y";
      },
      write: () => {},
    });
    assert.equal(code, 0);
    assert.equal(asked, false);
    assert.deepEqual(
      calls.map((args) => args[0]),
      ["api", "api"],
    );
  });

  it("acts only on the eligible card, with the version from the listing", async () => {
    const { calls, cli } = cliOf({
      cards: [
        card({ id: "keep", title: "Ship the gate", offerId: "offer-9", lifecycleId: "life-9" }),
        card({ id: "skip", actions: [{ id: MERGE_ANYWAY_ACTION, passes: "checks", effect: { kind: "merge", after: "close" } }] }),
      ],
    });
    const written: string[] = [];
    const code = await runApprove({
      argv: ["--yes"],
      tty: false,
      cli,
      ask: async () => "n",
      write: (text) => written.push(text),
    });
    assert.equal(code, 0);
    const acts = calls.filter((args) => args[0] === "card");
    assert.deepEqual(acts, [["card", "act", "keep", "merge", "--version", "offer-9/life-9", "--json"]]);
    assert.equal(written.some((text) => text.includes("ATLAS-1  approved")), true);
    assert.equal(written.some((text) => text.includes("Merge anyway")), true);
  });

  it("asks, and approves nothing when the answer is not yes", async () => {
    const { calls, cli } = cliOf({ cards: [card({ id: "keep" })] });
    const code = await runApprove({
      argv: [],
      tty: true,
      cli,
      ask: async () => "N",
      write: () => {},
    });
    assert.equal(code, 0);
    assert.equal(calls.some((args) => args[0] === "card"), false);
  });

  it("continues after a refusal and exits non-zero", async () => {
    const { calls, cli } = cliOf({
      cards: [
        card({ id: "first", taskId: "task-1" }),
        card({ id: "second", taskId: "task-2", offerId: "offer-2", lifecycleId: "life-2" }),
      ],
      board: {
        projects: [{ id: "atlas", name: "Atlas" }],
        tasks: [
          { id: "task-1", key: "ATLAS-1", projectId: "atlas", title: "First" },
          { id: "task-2", key: "ATLAS-2", projectId: "atlas", title: "Second" },
        ],
      },
      act: (args) =>
        args[2] === "first"
          ? { code: 1, stdout: JSON.stringify({ error: "The card changed.", code: "REFUSED" }), stderr: "" }
          : { code: 0, stdout: JSON.stringify({ card: "second", pressed: "Merge" }), stderr: "" },
    });
    const written: string[] = [];
    const code = await runApprove({
      argv: ["--yes"],
      tty: false,
      cli,
      ask: async () => "y",
      write: (text) => written.push(text),
    });
    assert.equal(code, 1);
    const acts = calls.filter((args) => args[0] === "card");
    assert.deepEqual(
      acts.map((args) => args[2]),
      ["first", "second"],
    );
    assert.equal(acts[1]?.[5], "offer-2/life-2");
    assert.equal(written.at(-1)?.includes("ATLAS-1  refused  The card changed."), true);
    assert.equal(written.at(-1)?.includes("ATLAS-2  approved"), true);
  });

  it("acts in listing order, one card after the previous press returns", async () => {
    const order: string[] = [];
    let release: (() => void) | undefined;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    const { cli } = cliOf({
      cards: [card({ id: "first" }), card({ id: "second", offerId: "offer-2" })],
      act: async (args) => {
        order.push(`start ${args[2]}`);
        if (args[2] === "first") await gate;
        order.push(`end ${args[2]}`);
        return { code: 0, stdout: JSON.stringify({ pressed: "Merge" }), stderr: "" };
      },
    });
    const running = runApprove({
      argv: ["--yes"],
      tty: false,
      cli,
      ask: async () => "y",
      write: () => {},
    });
    await new Promise((resolve) => setTimeout(resolve, 20));
    assert.deepEqual(order, ["start first"]);
    release?.();
    assert.equal(await running, 0);
    assert.deepEqual(order, ["start first", "end first", "start second", "end second"]);
  });

  it("exits non-zero when the listing is refused, and does not act", async () => {
    const calls: string[][] = [];
    const code = await runApprove({
      argv: ["--yes"],
      tty: true,
      cli: async (args) => {
        calls.push([...args]);
        return { code: 1, stdout: JSON.stringify({ error: "Infinitary is closed.", code: "REFUSED" }), stderr: "" };
      },
      ask: async () => "y",
      write: () => {},
    });
    assert.equal(code, 1);
    assert.deepEqual(calls, [["api", "inf:cards:list", "--json"]]);
  });

  it("reports a missing CLI without acting", async () => {
    const written: string[] = [];
    const code = await runApprove({
      argv: ["--yes"],
      tty: true,
      cli: async () => {
        const error = new Error("spawn infinitary-axi ENOENT") as Error & { code: string };
        error.code = "ENOENT";
        throw error;
      },
      ask: async () => "y",
      write: (text) => written.push(text),
    });
    assert.equal(code, 1);
    assert.match(written.join(""), /infinitary-axi is not on PATH/);
  });

  it("refuses an unknown argument before it reads any card", async () => {
    let called = false;
    const code = await runApprove({
      argv: ["--force"],
      tty: true,
      cli: async () => {
        called = true;
        return { code: 0, stdout: "{}", stderr: "" };
      },
      ask: async () => "y",
      write: () => {},
    });
    assert.equal(code, 2);
    assert.equal(called, false);
  });
});

describe("actOn", () => {
  it("presses only the rows it was given", async () => {
    const seen: string[][] = [];
    const results = await actOn(
      [{ id: "card-1", key: "ATLAS-1", title: "Ship", project: "Atlas", why: ELIGIBLE_WHY, version: "a/b" }],
      async (args) => {
        seen.push([...args]);
        return { code: 0, stdout: JSON.stringify({ pressed: "Merge" }), stderr: "" };
      },
    );
    assert.equal(results[0]?.ok, true);
    assert.deepEqual(seen, [actArgs({ id: "card-1", version: "a/b" })]);
  });
});
