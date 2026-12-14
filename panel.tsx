import type { PanelProps, PanelTaskBoard, PanelTaskRow } from "@infinitary/contracts";
import { Button, Empty, MicroLabel, Row } from "@infinitary/ui";
import { useEffect, useMemo, useState } from "react";
import {
  APPROVE_REFUSAL,
  batchEligible,
  collectQueue,
  commitBatch,
  eligibleItems,
  priorityWord,
  readUnexposedCardFacts,
  waitingSummary,
  type DecisionBoard,
  type DecisionTask,
  type RankedDecision,
} from "./queue";

/**
 * `showCard` puts the task's waiting card on the stage. That is the app's
 * own card view (`PanelPoint.showCard`). `openTask` is the same path a
 * Tasks row takes when the card did not come forward.
 */
async function openDecision(point: PanelProps["point"], item: RankedDecision): Promise<void> {
  const shown = await point.showCard(item.cardId);
  if (!shown) await point.openTask(item.taskId);
}

function adaptTask(task: PanelTaskRow): DecisionTask {
  // PanelTaskRow does not declare risk or reviewTaskId (contracts.ts).
  // The card does (cards.ts). Read them only when this row carries them.
  const facts = readUnexposedCardFacts(task);
  return {
    id: task.id,
    key: task.key,
    projectId: task.projectId,
    title: task.title,
    priority: task.priority,
    status: task.status,
    blockedBy: task.blockedBy ?? [],
    waitingCardId: task.waitingCardId,
    assignee: task.assignee,
    firstmate: task.firstmate ?? null,
    createdAt: task.createdAt,
    merges: task.waitingCardMerges === true,
    reviewTaskId: facts.reviewTaskId,
    risk: facts.risk,
  };
}

function adaptBoard(board: PanelTaskBoard): DecisionBoard {
  return {
    projects: board.projects.map((project) => ({ id: project.id, name: project.name })),
    tasks: board.tasks.map(adaptTask),
  };
}

function restOf(item: RankedDecision): string {
  const behind =
    item.blocked === 1 ? "1 task blocked behind it" : `${item.blocked} tasks blocked behind it`;
  const gate = batchEligible(item);
  const urgency = priorityWord(item.priority) ?? "priority unknown";
  return `${item.projectName}. ${item.crewmate}. ${behind}. ${urgency}. ${gate.ok ? "Low risk, reviewed" : gate.reason}`;
}

export default function Panel({ reads, rail, point, asks, view }: PanelProps) {
  const [board, setBoard] = useState<PanelTaskBoard | null>(null);
  const [confirming, setConfirming] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);

  useEffect(() => reads.subscribe("tasks.board", { closed: false }, (next) => {
    setBoard(next);
  }), [reads]);

  const ranked = useMemo(() => (board ? collectQueue(adaptBoard(board)) : null), [board]);
  const included = ranked ? eligibleItems(ranked) : [];

  useEffect(() => {
    if (!rail) return;
    if (!ranked) {
      rail.summarize(null);
      rail.refuse("open-next", "The board has not arrived");
      rail.refuse("approve-low-risk", "The board has not arrived");
      return;
    }
    const summary = waitingSummary(ranked.length);
    rail.summarize([{ text: summary.text, strong: summary.strong }]);
    rail.refuse("open-next", ranked.length === 0 ? "No decision is waiting" : null);
    rail.refuse(
      "approve-low-risk",
      included.length === 0 ? "None are low-risk and reviewed" : null,
    );
  }, [rail, ranked, included.length]);

  useEffect(() => {
    if (confirming && included.length === 0) setConfirming(false);
  }, [confirming, included.length]);

  useEffect(() => asks.subscribe((button) => {
    if (!ranked) return;
    if (button === "open-next" && ranked[0]) void openDecision(point, ranked[0]);
    if (button === "approve-low-risk" && eligibleItems(ranked).length > 0) {
      setNotice(null);
      setConfirming(true);
    }
  }), [asks, point, ranked]);

  const onCommit = () => {
    const result = commitBatch(included);
    setConfirming(false);
    setNotice(result.wrote ? null : result.reason);
  };

  if (!ranked) {
    return <Empty>Reading the board</Empty>;
  }

  const disabledNote = "None are low-risk with a passed review";

  return (
    <div>
      <MicroLabel count={ranked.length}>Waiting</MicroLabel>
      {ranked.length === 0 ? (
        <Empty>No decision is waiting</Empty>
      ) : (
        ranked.map((item) => (
          <Row
            key={item.taskId}
            title={item.title}
            tone="captain"
            toneLabel="Waiting on you"
            word={priorityWord(item.priority)}
            trailing={item.key}
            selected={view.shownTaskId === item.taskId}
            rest={restOf(item)}
            ariaLabel={`${item.key}. ${item.title}. ${restOf(item)}`}
            onClick={() => {
              void openDecision(point, item);
            }}
          />
        ))
      )}
      {notice ? <Empty>{notice}</Empty> : null}
      {confirming ? (
        <div>
          <MicroLabel count={included.length}>Included</MicroLabel>
          {included.map((item) => (
            <Row
              key={item.taskId}
              title={item.title}
              tone="ok"
              toneLabel="Included"
              trailing={item.key}
              rest={`${item.projectName}. ${item.crewmate}`}
            />
          ))}
          <div>
            <Button variant="secondary" size="sm" onClick={() => setConfirming(false)}>
              Cancel
            </Button>
          </div>
          <div>
            <Button variant="primary" size="sm" note={APPROVE_REFUSAL} onClick={onCommit}>
              Approve these
            </Button>
          </div>
        </div>
      ) : (
        <Button
          variant="primary"
          size="sm"
          off={included.length === 0}
          note={included.length === 0 ? disabledNote : "Shows which decisions would be included"}
          onClick={() => {
            setNotice(null);
            setConfirming(true);
          }}
        >
          Approve low-risk
        </Button>
      )}
    </div>
  );
}
