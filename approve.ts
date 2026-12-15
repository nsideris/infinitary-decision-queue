/**
 * Planning for `decision-queue-approve`.
 *
 * The captain's command is `infinitary-axi` (`CAPTAIN_COMMAND` in
 * `src/shared/through.ts`). It enters through the local door, as the
 * captain (`docs/axi-commands.md`, "Infinitary from your terminal").
 *
 * `card list` and `card show` do not print `risk` or `reviewTaskId`.
 * `api inf:cards:list` returns the published `cardsSnapshotSchema`
 * (`src/shared/channels/cards.ts`), which is `cardSchema`: the seven-part
 * `risk.declared` chart, `reviewTaskId`, `actions` with effects, and
 * `offerId` / `lifecycleId`. `api inf:tasks:board` names the task and project.
 * `card act <id> merge --version <offer>/<lifecycle>` presses the host's
 * merge button (`crewmateCards.ts`). The version is the one read at listing
 * time (`versionOf` in `src/core/axi/captainCommands.ts`).
 */

import { spawn } from "node:child_process";
import {
  APPROVE_COMMAND,
  ELIGIBLE_WHY,
  MERGE_ACTION,
  batchEligible,
  parseReviewTaskId,
  parseRisk,
  type BatchSubject,
  type CardActionView,
} from "./queue.ts";

export const INFINITARY_COMMAND = "infinitary-axi";
export const CARDS_CHANNEL = "inf:cards:list";
export const BOARD_CHANNEL = "inf:tasks:board";

export type CliResult = { code: number; stdout: string; stderr: string };

export type ListedCard = {
  id?: unknown;
  title?: unknown;
  taskId?: unknown;
  reviewTaskId?: unknown;
  risk?: unknown;
  actions?: unknown;
  body?: unknown;
  status?: unknown;
  offerId?: unknown;
  lifecycleId?: unknown;
  ended?: unknown;
};

export type BoardProject = { id?: unknown; name?: unknown };
export type BoardTask = { id?: unknown; key?: unknown; projectId?: unknown; title?: unknown };

export type PlanRow = {
  id: string;
  key: string;
  title: string;
  project: string;
  why: string;
  version: string;
};

export type ExcludedRow = {
  key: string;
  title: string;
  project: string;
  reason: string;
};

export type Plan = {
  eligible: PlanRow[];
  excluded: ExcludedRow[];
};

export function versionOf(card: { offerId?: unknown; lifecycleId?: unknown }): string | null {
  const offer = typeof card.offerId === "string" ? card.offerId : "";
  const life = typeof card.lifecycleId === "string" ? card.lifecycleId : "";
  if (offer.includes("/") || life.includes("/")) return null;
  if (!offer && !life) return null;
  return `${offer}/${life}`;
}

function text(value: unknown, fallback: string): string {
  return typeof value === "string" && value.trim().length > 0 ? value.trim() : fallback;
}

function actionsOf(value: unknown): CardActionView[] {
  if (!Array.isArray(value)) return [];
  return value.filter((action): action is CardActionView => !!action && typeof action === "object");
}

/**
 * Open cards from `api inf:cards:list`, labeled from `api inf:tasks:board`.
 * A card `batchEligible` refuses is excluded and never returned in `eligible`.
 */
export function planApproval(
  cards: readonly unknown[],
  board: { projects?: readonly BoardProject[]; tasks?: readonly BoardTask[] },
): Plan {
  const tasks = board.tasks ?? [];
  const projects = board.projects ?? [];
  const eligible: PlanRow[] = [];
  const excluded: ExcludedRow[] = [];
  cards.forEach((raw, index) => {
    const card = (raw && typeof raw === "object" ? raw : {}) as ListedCard;
    const id = typeof card.id === "string" ? card.id.trim() : "";
    const task = tasks.find((one) => one.id === card.taskId);
    const project = projects.find((one) => one.id === task?.projectId);
    const key = text(task?.key, id || `card ${index + 1}`);
    const title = text(card.title, text(task?.title, key));
    const projectName = text(project?.name, text(task?.projectId, "unknown"));
    const subject: BatchSubject = {
      cardId: id,
      merges: false,
      reviewTaskId: parseReviewTaskId(card.reviewTaskId),
      risk: parseRisk(card.risk),
      actions: actionsOf(card.actions),
      body: typeof card.body === "string" ? card.body : "",
      version: versionOf(card),
      cardStatus: typeof card.status === "string" ? card.status : "",
      ended: Boolean(card.ended),
    };
    const gate = batchEligible(subject);
    if (!gate.ok || typeof subject.version !== "string") {
      excluded.push({
        key,
        title,
        project: projectName,
        reason: gate.ok ? "It has no version from the listing, so it cannot be approved as it was read." : gate.reason,
      });
      return;
    }
    eligible.push({
      id,
      key,
      title,
      project: projectName,
      why: ELIGIBLE_WHY,
      version: subject.version,
    });
  });
  return { eligible, excluded };
}

/** The exact `infinitary-axi` arguments that press one card's merge. */
export function actArgs(card: Pick<PlanRow, "id" | "version">): string[] {
  return ["card", "act", card.id, MERGE_ACTION, "--version", card.version, "--json"];
}

export function parseArgs(
  argv: readonly string[],
): { yes: boolean; dryRun: boolean; help: boolean } | { error: string } {
  let yes = false;
  let dryRun = false;
  let help = false;
  for (const arg of argv) {
    if (arg === "--yes") yes = true;
    else if (arg === "--dry-run") dryRun = true;
    else if (arg === "--help" || arg === "-h") help = true;
    else return { error: `Unknown argument ${arg}` };
  }
  return { yes, dryRun, help };
}

/** What this run will do. `--dry-run` never acts. Otherwise `--yes` acts, and a terminal asks. */
export function runMode(options: { yes: boolean; dryRun: boolean; tty: boolean }): "act" | "dry-run" | "ask" {
  if (options.dryRun) return "dry-run";
  if (options.yes) return "act";
  if (!options.tty) return "dry-run";
  return "ask";
}

export function formatPlan(plan: Plan): string {
  const lines: string[] = [];
  lines.push(plan.eligible.length === 1 ? "Eligible (1)" : `Eligible (${plan.eligible.length})`);
  if (plan.eligible.length === 0) lines.push("  None.");
  for (const row of plan.eligible) {
    lines.push(`  ${row.key}  ${row.title}  ${row.project}`);
    lines.push(`    ${row.why}`);
  }
  lines.push(plan.excluded.length === 1 ? "Excluded (1)" : `Excluded (${plan.excluded.length})`);
  if (plan.excluded.length === 0) lines.push("  None.");
  for (const row of plan.excluded) {
    lines.push(`  ${row.key}  ${row.title}  ${row.project}`);
    lines.push(`    ${row.reason}`);
  }
  return `${lines.join("\n")}\n`;
}

export function readApiValue(stdout: string): unknown {
  let parsed: unknown;
  try {
    parsed = JSON.parse(stdout);
  } catch {
    throw new Error("infinitary-axi did not return JSON.");
  }
  if (!parsed || typeof parsed !== "object") throw new Error("infinitary-axi returned nothing.");
  const record = parsed as { error?: unknown; value?: unknown };
  if (typeof record.error === "string" && record.error.length > 0) throw new Error(record.error);
  if (!("value" in record)) throw new Error("infinitary-axi returned no value.");
  return record.value;
}

function failureText(error: unknown): string {
  if (error && typeof error === "object" && "code" in error && error.code === "ENOENT") {
    return `${INFINITARY_COMMAND} is not on PATH. Infinitary's install links it.`;
  }
  return error instanceof Error ? error.message : String(error);
}

function refusalOf(result: CliResult): string {
  try {
    const parsed = JSON.parse(result.stdout) as { error?: unknown };
    if (typeof parsed.error === "string" && parsed.error.length > 0) return parsed.error;
  } catch {
    // The refusal is the text the command printed.
  }
  const text = `${result.stdout}${result.stderr}`.trim();
  return text.length > 0 ? text : `infinitary-axi exited ${result.code}`;
}

export type ActResult = { key: string; id: string; ok: true } | { key: string; id: string; ok: false; reason: string };

/**
 * Press merge on each planned card, in order. The list is the one `planApproval`
 * already kept. This does not read the cards again and does not add any.
 */
export async function actOn(
  eligible: readonly PlanRow[],
  cli: (args: readonly string[]) => Promise<CliResult>,
): Promise<ActResult[]> {
  const results: ActResult[] = [];
  for (const card of eligible) {
    let result: CliResult;
    try {
      result = await cli(actArgs(card));
    } catch (error) {
      results.push({ key: card.key, id: card.id, ok: false, reason: failureText(error) });
      continue;
    }
    if (result.code !== 0) {
      results.push({ key: card.key, id: card.id, ok: false, reason: refusalOf(result) });
      continue;
    }
    try {
      const parsed = JSON.parse(result.stdout) as { error?: unknown; pressed?: unknown };
      if (typeof parsed.error === "string") {
        results.push({ key: card.key, id: card.id, ok: false, reason: parsed.error });
        continue;
      }
    } catch {
      results.push({ key: card.key, id: card.id, ok: false, reason: "infinitary-axi did not return JSON." });
      continue;
    }
    results.push({ key: card.key, id: card.id, ok: true });
  }
  return results;
}

export function formatActs(results: readonly ActResult[]): string {
  return `${results
    .map((result) => (result.ok ? `${result.key}  approved` : `${result.key}  refused  ${result.reason}`))
    .join("\n")}\n`;
}

const HELP = `${APPROVE_COMMAND} [--dry-run] [--yes]

Lists open cards with ${INFINITARY_COMMAND} and approves each one that is low risk on every dimension, has passed independent review, and has one host merge. It runs \`card act <id> ${MERGE_ACTION} --version <v>\` with the version from that listing.

--dry-run   print the list and approve nothing
--yes       approve without asking
Without either, a terminal asks y/N. Any other run prints the list and approves nothing.
`;

export type ApproveIo = {
  argv: readonly string[];
  tty: boolean;
  cli: (args: readonly string[]) => Promise<CliResult>;
  ask: () => Promise<string>;
  write: (text: string) => void;
};

export async function runApprove(io: ApproveIo): Promise<number> {
  const parsed = parseArgs(io.argv);
  if ("error" in parsed) {
    io.write(`${parsed.error}\n${HELP}`);
    return 2;
  }
  if (parsed.help) {
    io.write(HELP);
    return 0;
  }
  let cards: unknown;
  let board: unknown;
  try {
    const listed = await io.cli(["api", CARDS_CHANNEL, "--json"]);
    if (listed.code !== 0) throw new Error(refusalOf(listed));
    cards = readApiValue(listed.stdout);
    const tasks = await io.cli(["api", BOARD_CHANNEL, "--json"]);
    if (tasks.code !== 0) throw new Error(refusalOf(tasks));
    board = readApiValue(tasks.stdout);
  } catch (error) {
    io.write(`${failureText(error)}\n`);
    return 1;
  }
  if (!Array.isArray(cards)) {
    io.write("inf:cards:list did not return a list.\n");
    return 1;
  }
  const boardRecord = board && typeof board === "object" ? (board as { projects?: BoardProject[]; tasks?: BoardTask[] }) : {};
  const plan = planApproval(cards, boardRecord);
  io.write(formatPlan(plan));
  if (plan.eligible.length === 0) {
    io.write("Nothing to approve.\n");
    return 0;
  }
  const mode = runMode({ yes: parsed.yes, dryRun: parsed.dryRun, tty: io.tty });
  if (mode === "dry-run") {
    io.write(
      parsed.dryRun
        ? "Dry run. Nothing was approved.\n"
        : "Dry run, because this is not a terminal. Nothing was approved. Pass --yes to approve.\n",
    );
    return 0;
  }
  if (mode === "ask") {
    io.write("Approve these? [y/N] ");
    const answer = (await io.ask()).trim().toLowerCase();
    if (answer !== "y" && answer !== "yes") {
      io.write("Nothing approved.\n");
      return 0;
    }
  }
  const results = await actOn(plan.eligible, io.cli);
  io.write(formatActs(results));
  return results.some((result) => !result.ok) ? 1 : 0;
}

export function spawnCli(bin: string, args: readonly string[]): Promise<CliResult> {
  return new Promise((resolve, reject) => {
    const child = spawn(bin, args, { stdio: ["ignore", "pipe", "pipe"] });
    let stdout = "";
    let stderr = "";
    child.stdout.setEncoding("utf8");
    child.stderr.setEncoding("utf8");
    child.stdout.on("data", (chunk: string) => {
      stdout += chunk;
    });
    child.stderr.on("data", (chunk: string) => {
      stderr += chunk;
    });
    child.on("error", reject);
    child.on("close", (code) => {
      resolve({ code: code ?? 1, stdout, stderr });
    });
  });
}
