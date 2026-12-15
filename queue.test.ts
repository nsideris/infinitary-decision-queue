import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  APPROVE_COMMAND,
  APPROVE_REFUSAL,
  BLOCKED_WEIGHT,
  ELIGIBLE_WHY,
  MERGE_ACTION,
  MERGE_ANYWAY_ACTION,
  MERGE_HELD_MARK,
  RISK_DIMENSIONS,
  URGENCY_WEIGHT,
  batchEligible,
  collectQueue,
  commitBatch,
  downstreamIds,
  eligibleItems,
  isLowRisk,
  parseRisk,
  parseReviewTaskId,
  readUnexposedCardFacts,
  scoreOf,
  urgencyPoints,
  waitingSummary,
  type DecisionTask,
  type RankedDecision,
  type RiskAssessment,
  type RiskLevel,
} from "./queue.ts";

function levels(level: RiskLevel, overrides: Partial<Record<(typeof RISK_DIMENSIONS)[number], RiskLevel>> = {}): RiskAssessment {
  const declared = {} as RiskAssessment["declared"];
  for (const dimension of RISK_DIMENSIONS) {
    declared[dimension] = { level: overrides[dimension] ?? level, why: dimension };
  }
  return { declared };
}

function task(partial: Partial<DecisionTask> & Pick<DecisionTask, "id" | "key">): DecisionTask {
  return {
    projectId: "atlas",
    title: partial.key,
    priority: 2,
    status: "open",
    blockedBy: [],
    waitingCardId: null,
    assignee: "Ada",
    createdAt: 0,
    merges: false,
    reviewTaskId: null,
    risk: null,
    ...partial,
  };
}

function ranked(partial: Partial<RankedDecision> & Pick<RankedDecision, "cardId">): RankedDecision {
  return {
    taskId: partial.cardId,
    key: partial.cardId,
    title: partial.cardId,
    projectId: "atlas",
    projectName: "Atlas",
    crewmate: "Ada",
    priority: 2,
    urgency: 1,
    blocked: 0,
    score: 0,
    createdAt: 0,
    merges: false,
    reviewTaskId: null,
    risk: null,
    ...partial,
  };
}

describe("urgency and score", () => {
  it("maps priority 0 through 3 onto 3 through 0", () => {
    assert.deepEqual([0, 1, 2, 3].map(urgencyPoints), [3, 2, 1, 0]);
  });

  it("treats an unknown priority as no urgency", () => {
    assert.equal(urgencyPoints(-1), 0);
    assert.equal(urgencyPoints(4), 0);
    assert.equal(urgencyPoints(1.5), 0);
    assert.equal(urgencyPoints(Number.NaN), 0);
  });

  it("weights one urgency step above nine blocked tasks", () => {
    assert.equal(scoreOf(1, 0), URGENCY_WEIGHT);
    assert.equal(scoreOf(0, 9), 9 * BLOCKED_WEIGHT);
    assert.ok(scoreOf(1, 0) > scoreOf(0, 9));
    assert.equal(scoreOf(0, 10), scoreOf(1, 0));
    assert.ok(scoreOf(0, 11) > scoreOf(1, 0));
  });
});

describe("downstream work", () => {
  const tasks = [
    task({ id: "a", key: "ATLAS-1", waitingCardId: "card-a", priority: 0 }),
    task({ id: "b", key: "ATLAS-2", blockedBy: ["ATLAS-1"] }),
    task({ id: "c", key: "ATLAS-3", blockedBy: ["ATLAS-2"] }),
    task({ id: "e", key: "ATLAS-5", blockedBy: ["ATLAS-1", "ATLAS-2"] }),
    task({ id: "d", key: "ATLAS-4", status: "done", blockedBy: ["ATLAS-1"] }),
    task({ id: "dropped", key: "ATLAS-6", status: "dropped", blockedBy: ["ATLAS-1"] }),
  ];

  it("counts distinct live tasks behind a key, including indirect waits", () => {
    assert.deepEqual(downstreamIds(tasks, "ATLAS-1").sort(), ["b", "c", "e"]);
    assert.deepEqual(downstreamIds(tasks, "ATLAS-2").sort(), ["c", "e"]);
  });

  it("does not count the task itself or a self-wait", () => {
    const self = [task({ id: "a", key: "ATLAS-1", blockedBy: ["ATLAS-1"] })];
    assert.deepEqual(downstreamIds(self, "ATLAS-1"), []);
  });

  it("stops on a cycle", () => {
    const cycle = [
      task({ id: "a", key: "ATLAS-1", blockedBy: ["ATLAS-2"] }),
      task({ id: "b", key: "ATLAS-2", blockedBy: ["ATLAS-1"] }),
    ];
    assert.deepEqual(downstreamIds(cycle, "ATLAS-1"), ["b"]);
  });
});

describe("collectQueue", () => {
  const board = {
    projects: [
      { id: "atlas", name: "Atlas" },
      { id: "borealis", name: "Borealis" },
    ],
    tasks: [
      task({
        id: "late-urgent",
        key: "ATLAS-1",
        title: "Ship the gate",
        priority: 0,
        waitingCardId: "card-urgent",
        createdAt: 20,
        assignee: "Ada",
      }),
      task({
        id: "early-urgent",
        key: "ATLAS-2",
        title: "Name the panel",
        priority: 0,
        waitingCardId: "card-early",
        createdAt: 10,
        assignee: "Bea",
        projectId: "borealis",
      }),
      task({
        id: "blocked-low",
        key: "ATLAS-3",
        title: "Quiet copy",
        priority: 3,
        waitingCardId: "card-low",
        createdAt: 1,
        assignee: null,
        firstmate: "handed",
      }),
      task({ id: "behind", key: "ATLAS-4", blockedBy: ["ATLAS-3"], status: "active" }),
      task({ id: "no-card", key: "ATLAS-5", waitingCardId: null, priority: 0 }),
      task({ id: "closed", key: "ATLAS-6", status: "done", waitingCardId: "card-closed", priority: 0 }),
      task({ id: "blank", key: "ATLAS-7", waitingCardId: "  ", priority: 0 }),
    ],
  };

  it("keeps every project's and every crewmate's waiting card, and drops the rest", () => {
    const queue = collectQueue(board);
    assert.deepEqual(
      queue.map((item) => item.cardId),
      ["card-early", "card-urgent", "card-low"],
    );
    assert.deepEqual(
      queue.map((item) => [item.projectName, item.crewmate]),
      [
        ["Borealis", "Bea"],
        ["Atlas", "Ada"],
        ["Atlas", "First mate"],
      ],
    );
  });

  it("ranks by score, then oldest, then key", () => {
    const queue = collectQueue(board);
    assert.equal(queue[0]?.cardId, "card-early");
    assert.equal(queue[0]?.score, scoreOf(3, 0));
    assert.equal(queue[1]?.cardId, "card-urgent");
    assert.equal(queue[2]?.blocked, 1);
    assert.equal(queue[2]?.score, scoreOf(0, 1));
  });

  it("uses the project id when the board names no project", () => {
    const queue = collectQueue({
      projects: [],
      tasks: [task({ id: "a", key: "X-1", waitingCardId: "card", projectId: "missing" })],
    });
    assert.equal(queue[0]?.projectName, "missing");
  });
});

const mergeButton = { id: MERGE_ACTION, effect: { kind: "merge", after: "close" } };

describe("batch eligibility", () => {
  const low = levels("low");

  it("requires a merge, a review id, and every dimension low", () => {
    const gate = batchEligible(ranked({ cardId: "card", merges: true, reviewTaskId: "review-1", risk: low }));
    assert.equal(gate.ok, true);
    assert.equal(ELIGIBLE_WHY.includes("one merge"), true);
  });

  it("refuses a blank card, a card that does not merge, a missing review, and any higher dimension", () => {
    assert.equal(batchEligible(ranked({ cardId: "  " })).code, "no-card");
    assert.equal(
      batchEligible(ranked({ cardId: "card", merges: false, reviewTaskId: "review-1", risk: low })).code,
      "not-merge",
    );
    assert.equal(batchEligible(ranked({ cardId: "card", merges: true, risk: low })).code, "no-review");
    assert.equal(
      batchEligible(ranked({ cardId: "card", merges: true, reviewTaskId: "   ", risk: low })).code,
      "no-review",
    );
    const raised = levels("low", { sensitivity: "medium" });
    assert.equal(
      batchEligible(ranked({ cardId: "card", merges: true, reviewTaskId: "review-1", risk: raised })).code,
      "not-low-risk",
    );
  });

  it("keeps one host merge and refuses an extra merge, a held merge, and a missing version", () => {
    const ready = {
      cardId: "card",
      merges: false,
      reviewTaskId: "review-1",
      risk: low,
      cardStatus: "ready",
      version: "offer-1/life-1",
      actions: [mergeButton],
    };
    assert.equal(batchEligible(ready).ok, true);
    assert.equal(
      batchEligible({ ...ready, actions: [mergeButton, { id: MERGE_ANYWAY_ACTION, passes: "checks", effect: { kind: "merge", after: "close" } }] }).code,
      "extra-merge",
    );
    assert.equal(
      batchEligible({ ...ready, actions: [mergeButton, { id: "land", effect: { kind: "merge", after: "continue" } }] }).code,
      "extra-merge",
    );
    assert.equal(
      batchEligible({ ...ready, actions: [{ id: "approve", effect: { kind: "settle", mode: "merge" } }] }).code,
      "extra-merge",
    );
    assert.equal(
      batchEligible({ ...ready, actions: [], body: `<p ${MERGE_HELD_MARK}="[]"></p>` }).code,
      "merge-held",
    );
    assert.equal(batchEligible({ ...ready, actions: [] }).code, "not-merge");
    assert.equal(batchEligible({ ...ready, version: null }).code, "no-version");
    assert.equal(batchEligible({ ...ready, version: "no-slash" }).code, "no-version");
    assert.equal(batchEligible({ ...ready, cardStatus: "streaming" }).code, "not-ready");
    assert.equal(batchEligible({ ...ready, ended: true }).code, "ended");
  });

  it("does not treat a missing or partial chart as low risk", () => {
    assert.equal(isLowRisk(null), false);
    assert.equal(parseRisk(null), null);
    assert.equal(parseRisk({ declared: { blast: { level: "low", why: "one area" } } }), null);
    assert.equal(parseReviewTaskId("  "), null);
    assert.equal(parseReviewTaskId(12), null);
  });

  it("reads a card-shaped chart and ignores a row that has neither fact", () => {
    const chart = levels("low");
    assert.deepEqual(parseRisk({ declared: chart.declared })?.declared.blast.level, "low");
    assert.deepEqual(readUnexposedCardFacts({}), { reviewTaskId: null, risk: null });
    assert.deepEqual(readUnexposedCardFacts({ reviewTaskId: " review-9 ", risk: chart }), {
      reviewTaskId: "review-9",
      risk: chart,
    });
  });

  it("lists only the eligible items", () => {
    const items = [
      ranked({ cardId: "keep", merges: true, reviewTaskId: "review-1", risk: low }),
      ranked({ cardId: "note", merges: false, reviewTaskId: "review-1", risk: low }),
      ranked({ cardId: "plain", merges: true }),
    ];
    assert.deepEqual(eligibleItems(items).map((item) => item.cardId), ["keep"]);
  });
});

describe("batch commit", () => {
  it("never writes, and still names the eligible set and the command", () => {
    const low = levels("low");
    const items = [
      ranked({ cardId: "keep", merges: true, reviewTaskId: "review-1", risk: low }),
      ranked({ cardId: "plain", merges: true }),
    ];
    const committed = commitBatch(items);
    assert.equal(committed.wrote, false);
    assert.equal(committed.command, APPROVE_COMMAND);
    assert.equal(committed.reason, APPROVE_REFUSAL);
    assert.deepEqual(committed.included.map((item) => item.cardId), ["keep"]);
  });
});

describe("collapsed count", () => {
  it("says the count, strong only when someone is waiting", () => {
    assert.deepEqual(waitingSummary(0), { text: "0 waiting", strong: false });
    assert.deepEqual(waitingSummary(1), { text: "1 waiting", strong: true });
    assert.deepEqual(waitingSummary(12), { text: "12 waiting", strong: true });
  });

  it("keeps the part inside the header's 32 characters", () => {
    const summary = waitingSummary(10 ** 40);
    assert.ok(summary.text.length <= 32);
    assert.equal(summary.strong, true);
  });
});
