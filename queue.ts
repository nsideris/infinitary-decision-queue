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
 * - A card that merges is never eligible. `waitingCardMerges` means only
 *   that card's own button merges, and panel moves never include merge or
 *   discard (`PanelTaskMove` in the same contracts file).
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

export type Eligibility =
  | { ok: true }
  | {
      ok: false;
      code: "no-card" | "merge" | "no-review" | "not-low-risk";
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
 * Eligible only when the waiting card is not a merge, a host-validated
 * review id is present, and every risk dimension is low.
 */
export function batchEligible(
  item: Pick<RankedDecision, "cardId" | "merges" | "reviewTaskId" | "risk">,
): Eligibility {
  if (item.cardId.trim().length === 0) {
    return { ok: false, code: "no-card", reason: "It has no waiting card." };
  }
  if (item.merges) {
    return {
      ok: false,
      code: "merge",
      reason: "Its card merges, and only that card's own button merges.",
    };
  }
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
  return { ok: true };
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
 * What a confirmed batch would include, and whether this panel can write
 * the answer. It cannot: merge and discard are not panel moves, and a
 * merge stays on the card. `wrote` is therefore always false. Confirming
 * still lists `included` so the captain sees the set before anything else.
 */
export const APPROVE_REFUSAL =
  "A panel cannot answer a card. Merge and discard stay on the card's own buttons.";

export function commitBatch(items: readonly RankedDecision[]): {
  included: RankedDecision[];
  wrote: false;
  reason: string;
} {
  return {
    included: eligibleItems(items),
    wrote: false,
    reason: APPROVE_REFUSAL,
  };
}
