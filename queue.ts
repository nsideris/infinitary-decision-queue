/**
 * Ranking and batch eligibility for Decision Queue.
 *
 * Grounded in Infinitary:
 * - A pending decision is a live task whose `waitingCardId` is set. That id
 *   is a reachable shown ready decision, and it is null on hidden, working,
 *   and closed rows (`PanelTaskRow` in `src/shared/personal/contracts.ts`).
 * - Urgency is the task's `priority`: 0 urgent through 3 low (same file).
 * - Downstream work is other live tasks that wait on this one, directly or
 *   further along `blockedBy` (keys of the open tasks a row waits on).
 * - Low risk is the card risk chart (`riskDeclarationSchema` in
 *   `src/shared/cards.ts`, words in `src/shared/risk.ts`). The chart has no
 *   overall level, so low risk means every dimension is `low`.
 * - A passed independent review is a non-empty `reviewTaskId`, the
 *   host-validated review of the card's task (INF-63, `cardSchema`).
 * - `PanelTaskRow` does not declare `risk` or `reviewTaskId`. Callers pass
 *   them only when a row actually carries them. Missing means not eligible.
 * - The approve is the host's merge button, id `merge`, on a crewmate's
 *   merge card (`crewmateCards.ts`). Panel moves never include merge or
 *   discard (`PanelTaskMove`). `waitingCardMerges` means that card's own
 *   button merges. The command reads the card's actions and refuses an
 *   extra merge: Merge anyway (`merge-anyway`, `passes: "checks"`), more
 *   than one merge, a merge that is not the host's button, or a merge the
 *   host has held off the card (`data-inf-merge-held` in `mergeHeld.ts`).
 */

export const RISK_DIMENSIONS = [
  "blast",
  "behavior",
  "undo",
  "evidence",
  "sensitivity",
  "novelty",
  "deps",
] as const;

export type RiskDimension = (typeof RISK_DIMENSIONS)[number];
export type RiskLevel = "low" | "medium" | "high";

export type RiskRating = { level: RiskLevel; why: string };
export type RiskDeclaration = Record<RiskDimension, RiskRating>;

/** The card field `risk`: the crewmate's declaration, and nothing summed. */
export type RiskAssessment = { declared: RiskDeclaration };

/**
 * One urgency step outweighs nine blocked tasks, ties ten, and loses to eleven.
 * `score = urgencyPoints(priority) * URGENCY_WEIGHT + blocked * BLOCKED_WEIGHT`.
 * `urgencyPoints` is `3 - priority` for an integer priority from 0 through 3,
 * and 0 otherwise (an unknown priority is not treated as urgent).
 */
export const URGENCY_WEIGHT = 100;
export const BLOCKED_WEIGHT = 10;

const PRIORITY_WORD = ["urgent", "high", "medium", "low"] as const;
const LEVELS = new Set<RiskLevel>(["low", "medium", "high"]);

export type DecisionTask = {
  id: string;
  key: string;
  projectId: string;
  title: string;
  /** 0 urgent .. 3 low. Any other number scores no urgency. */
  priority: number;
  status: string;
  /** Keys of the tasks this one waits on. */
  blockedBy: string[];
  waitingCardId: string | null;
  assignee: string | null;
  /** Set when the task is the first mate's. Absent on other rows. */
  firstmate?: "assigned" | "handed" | null;
  createdAt: number;
  /** True when the waiting card settles with a merge. */
  merges: boolean;
  /**
   * Host-validated independent review. Not a field of `PanelTaskRow`; null
   * unless the row actually carries `reviewTaskId`.
   */
  reviewTaskId: string | null;
  /**
   * The card's risk chart. Not a field of `PanelTaskRow`; null unless the
   * row actually carries `risk`.
   */
  risk: RiskAssessment | null;
};

export type DecisionProject = { id: string; name: string };

export type DecisionBoard = {
  projects: readonly DecisionProject[];
  tasks: readonly DecisionTask[];
};

export type RankedDecision = {
  taskId: string;
  cardId: string;
  key: string;
  title: string;
  projectId: string;
  projectName: string;
  crewmate: string;
  priority: number;
  urgency: number;
  blocked: number;
  score: number;
  createdAt: number;
  merges: boolean;
  reviewTaskId: string | null;
  risk: RiskAssessment | null;
};

/**
 * One button as `inf:cards:list` returns it. The panel's board does not
 * carry this. The command does, and passes it into `batchEligible`.
 */
export type CardActionView = {
  id?: unknown;
  effect?: unknown;
  passes?: unknown;
};

/** The host's merge button (`crewmateCards.ts`). `card act` presses this id. */
export const MERGE_ACTION = "merge";
/** Merge anyway, which the host adds beside a merge on failed checks (`cards.ts`). */
export const MERGE_ANYWAY_ACTION = "merge-anyway";
/** The mark on a merge card whose Merge the host has taken off (`cards.ts`). */
export const MERGE_HELD_MARK = "data-inf-merge-held";

/** The command a captain runs. The panel cannot press Merge. */
export const APPROVE_COMMAND = "decision-queue-approve";

/** Why a card that passed every gate is in the batch. */
export const ELIGIBLE_WHY =
  "Every risk dimension is low, its independent review passed, and it has one merge.";

export type Eligibility =
  | { ok: true }
  | {
      ok: false;
      code:
        | "no-card"
        | "not-merge"
        | "extra-merge"
        | "merge-held"
        | "no-review"
        | "not-low-risk"
        | "no-version"
        | "not-ready"
        | "ended";
      reason: string;
    };

export function urgencyPoints(priority: number): number {
  if (!Number.isInteger(priority) || priority < 0 || priority > 3) return 0;
  return 3 - priority;
}

export function priorityWord(priority: number): string | undefined {
  if (!Number.isInteger(priority) || priority < 0 || priority > 3) return undefined;
  return PRIORITY_WORD[priority];
}

export function scoreOf(urgency: number, blocked: number): number {
  return urgency * URGENCY_WEIGHT + blocked * BLOCKED_WEIGHT;
}

/** Open or underway work. Done, dropped, and any other status are not live. */
export function isLive(task: Pick<DecisionTask, "status">): boolean {
  return task.status === "open" || task.status === "active";
}

export function crewmateLabel(
  task: Pick<DecisionTask, "assignee" | "firstmate">,
): string {
  const name = task.assignee?.trim();
  if (name) return name;
  if (task.firstmate === "assigned" || task.firstmate === "handed") return "First mate";
  return "Unassigned";
}

export function parseReviewTaskId(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const id = value.trim();
  return id.length > 0 ? id : null;
}

function parseDeclaration(value: unknown): RiskAssessment | null {
  if (!value || typeof value !== "object") return null;
  const record = value as Record<string, unknown>;
  const declared = {} as RiskDeclaration;
  for (const dimension of RISK_DIMENSIONS) {
    const rating = record[dimension];
    if (!rating || typeof rating !== "object") return null;
    const level = (rating as { level?: unknown }).level;
    const why = (rating as { why?: unknown }).why;
    if (typeof level !== "string" || !LEVELS.has(level as RiskLevel)) return null;
    if (typeof why !== "string") return null;
    declared[dimension] = { level: level as RiskLevel, why };
  }
  return { declared };
}

/**
 * Accepts the card shape `{ declared: { blast, ... } }` and, if `declared`
 * is absent, a bare declaration. A missing or unreadable dimension yields
 * null, which is not low risk.
 */
export function parseRisk(value: unknown): RiskAssessment | null {
  if (!value || typeof value !== "object") return null;
  const record = value as Record<string, unknown>;
  if ("declared" in record) return parseDeclaration(record.declared);
  return parseDeclaration(record);
}

/**
 * Reads card facts the task board type does not declare. A row without
 * them stays ineligible. This does not invent a read; it only notices
 * fields if a later board puts the card's own `reviewTaskId` and `risk`
 * on the row.
 */
export function readUnexposedCardFacts(row: object): {
  reviewTaskId: string | null;
  risk: RiskAssessment | null;
} {
  const record = row as { reviewTaskId?: unknown; risk?: unknown };
  return {
    reviewTaskId: parseReviewTaskId(record.reviewTaskId),
    risk: parseRisk(record.risk),
  };
}

export function isLowRisk(risk: RiskAssessment | null): boolean {
  if (!risk) return false;
  return RISK_DIMENSIONS.every((dimension) => risk.declared[dimension].level === "low");
}

export function hasPassedReview(reviewTaskId: string | null): boolean {
  return reviewTaskId !== null && reviewTaskId.trim().length > 0;
}

/**
 * The merge a card action asks for, if any (`mergeEffectOf` in
 * `src/shared/cardEffects.ts`). A settle whose mode is merge, and a legacy
 * `request_merge`, read as a merge of the change they named then.
 */
export function mergeEffectOf(action: { effect?: unknown }): { kind: "merge" } | undefined {
  const effect = action.effect as { kind?: unknown; mode?: unknown; review?: unknown } | undefined;
  if (!effect || typeof effect !== "object") return undefined;
  if (effect.kind === "merge") return { kind: "merge" };
  if (effect.kind === "settle" && effect.mode === "merge") return { kind: "merge" };
  if (effect.kind === "request_merge" && typeof effect.review === "string") return { kind: "merge" };
  return undefined;
}

function isAnyway(action: CardActionView): boolean {
  return action.id === MERGE_ANYWAY_ACTION || action.passes === "checks";
}

/**
 * The one host merge, or why this card's merges keep it out. Actions the
 * command read are decisive. Without them, `merges` is the board's
 * `waitingCardMerges` bit: the card's own button merges, and extra merges
 * are not on the row.
 */
export function routineMerge(
  actions: readonly CardActionView[] | undefined,
  merges: boolean,
  body?: string,
): Eligibility | { ok: true } {
  if (actions === undefined) {
    if (!merges) {
      return { ok: false, code: "not-merge", reason: "Its waiting card does not merge." };
    }
    return { ok: true };
  }
  if (actions.some(isAnyway)) {
    return {
      ok: false,
      code: "extra-merge",
      reason: "It offers Merge anyway, which passes failed checks.",
    };
  }
  const live = actions.filter((action) => mergeEffectOf(action) !== undefined);
  if (live.length > 1) {
    return { ok: false, code: "extra-merge", reason: "It has more than one merge." };
  }
  if (live.length === 0) {
    if (typeof body === "string" && body.includes(MERGE_HELD_MARK)) {
      return {
        ok: false,
        code: "merge-held",
        reason: "Its merge is held until the card shows the current change.",
      };
    }
    return { ok: false, code: "not-merge", reason: "It has no merge button." };
  }
  if (live[0]?.id !== MERGE_ACTION) {
    return {
      ok: false,
      code: "extra-merge",
      reason: "Its merge is not the host's merge button.",
    };
  }
  return { ok: true };
}

/** `card show`'s version: offer id, a slash, lifecycle id. Either side may be empty, not both. */
export function versionOk(version: string): boolean {
  const at = version.indexOf("/");
  if (at < 0 || version.indexOf("/", at + 1) >= 0) return false;
  return version.slice(0, at).length > 0 || version.slice(at + 1).length > 0;
}

export type BatchSubject = Pick<RankedDecision, "cardId" | "merges" | "reviewTaskId" | "risk"> & {
  /** Set by the command from `inf:cards:list`. Absent on a panel row. */
  actions?: readonly CardActionView[];
  body?: string;
  /**
   * Set by the command from the listing. Omitted on a panel row, which has
   * no version. Present and unreadable refuses the card.
   */
  version?: string | null;
  /** Set by the command. A panel row has no card status. */
  cardStatus?: string;
  ended?: boolean;
};

/**
 * Eligible only with a card, one host merge and no extra merge, a
 * host-validated review id, and every risk dimension low. The command also
 * requires a ready card and the version it read.
 */
export function batchEligible(item: BatchSubject): Eligibility {
  if (item.cardId.trim().length === 0) {
    return { ok: false, code: "no-card", reason: "It has no waiting card." };
  }
  if (item.ended === true) {
    return { ok: false, code: "ended", reason: "The card has ended." };
  }
  if (item.actions !== undefined && item.cardStatus !== "ready") {
    return { ok: false, code: "not-ready", reason: "The card is not ready." };
  }
  const merge = routineMerge(item.actions, item.merges, item.body);
  if (!merge.ok) return merge;
  if (!hasPassedReview(item.reviewTaskId)) {
    return {
      ok: false,
      code: "no-review",
      reason: "It has no host-validated independent review.",
    };
  }
  if (!isLowRisk(item.risk)) {
    return {
      ok: false,
      code: "not-low-risk",
      reason: "Its risk chart is not low on every dimension.",
    };
  }
  if (Object.hasOwn(item, "version")) {
    if (typeof item.version !== "string" || !versionOk(item.version)) {
      return {
        ok: false,
        code: "no-version",
        reason: "It has no version from the listing, so it cannot be approved as it was read.",
      };
    }
  }
  return { ok: true };
}

/** True when any row actually carries `risk` or `reviewTaskId`, even if unreadable. */
export function boardShowsCardFacts(rows: readonly object[]): boolean {
  return rows.some((row) => "risk" in row || "reviewTaskId" in row);
}

/**
 * Ids of distinct live tasks behind `rootKey`, walking `blockedBy` outward.
 * The root task is not counted. Cycles stop. A task reached by two paths
 * counts once.
 */
export function downstreamIds(tasks: readonly DecisionTask[], rootKey: string): string[] {
  const liveById = new Map<string, DecisionTask>();
  const dependents = new Map<string, string[]>();
  const rootIds = new Set<string>();
  for (const task of tasks) {
    if (task.key === rootKey) rootIds.add(task.id);
    if (!isLive(task)) continue;
    liveById.set(task.id, task);
    for (const key of task.blockedBy) {
      const ids = dependents.get(key);
      if (ids) ids.push(task.id);
      else dependents.set(key, [task.id]);
    }
  }
  const seen = new Set<string>();
  const stack = [...(dependents.get(rootKey) ?? [])];
  while (stack.length > 0) {
    const id = stack.pop() as string;
    if (seen.has(id) || rootIds.has(id)) continue;
    const task = liveById.get(id);
    if (!task) continue;
    seen.add(id);
    const next = dependents.get(task.key);
    if (next) stack.push(...next);
  }
  return [...seen];
}

export function collectQueue(board: DecisionBoard): RankedDecision[] {
  const names = new Map(board.projects.map((project) => [project.id, project.name]));
  const ranked: RankedDecision[] = [];
  for (const task of board.tasks) {
    const cardId = task.waitingCardId?.trim() ?? "";
    if (cardId.length === 0 || !isLive(task)) continue;
    const urgency = urgencyPoints(task.priority);
    const blocked = downstreamIds(board.tasks, task.key).length;
    ranked.push({
      taskId: task.id,
      cardId,
      key: task.key,
      title: task.title,
      projectId: task.projectId,
      projectName: names.get(task.projectId) ?? task.projectId,
      crewmate: crewmateLabel(task),
      priority: task.priority,
      urgency,
      blocked,
      score: scoreOf(urgency, blocked),
      createdAt: task.createdAt,
      merges: task.merges,
      reviewTaskId: task.reviewTaskId,
      risk: task.risk,
    });
  }
  ranked.sort(
    (a, b) => b.score - a.score || a.createdAt - b.createdAt || (a.key < b.key ? -1 : a.key > b.key ? 1 : 0),
  );
  return ranked;
}

export function eligibleItems(items: readonly RankedDecision[]): RankedDecision[] {
  return items.filter((item) => batchEligible(item).ok);
}

/**
 * The collapsed header's count. One part, at most 32 characters, strong
 * when any decision is waiting (the Tasks panel's waiting count).
 */
export function waitingSummary(count: number): { text: string; strong: boolean } {
  const text = count === 1 ? "1 waiting" : `${count} waiting`;
  if (text.length <= 32) return { text, strong: count > 0 };
  return { text: "waiting", strong: count > 0 };
}

/**
 * What a confirmed batch would include. The panel still cannot press Merge:
 * `wrote` is false, and `command` is what the captain runs. The command
 * reads the cards again and asks before it approves.
 */
export const APPROVE_REFUSAL =
  "A panel cannot press Merge. Run decision-queue-approve. It checks the open cards again and asks before it approves.";

export function commitBatch(items: readonly RankedDecision[]): {
  included: RankedDecision[];
  wrote: false;
  command: string;
  reason: string;
} {
  return {
    included: eligibleItems(items),
    wrote: false,
    command: APPROVE_COMMAND,
    reason: APPROVE_REFUSAL,
  };
}
