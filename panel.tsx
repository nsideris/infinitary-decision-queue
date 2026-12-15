import type { PanelProps, PanelTaskBoard, PanelTaskRow } from "@infinitary/contracts";
import { Button, Empty, Input, MicroLabel, Row } from "@infinitary/ui";
import { useEffect, useMemo, useRef, useState } from "react";
import {
  APPROVE_COMMAND,
  ELIGIBLE_WHY,
  boardShowsCardFacts,
  batchEligible,
  collectQueue,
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

type CommandField = { focus: () => void; select: () => void };

/**
 * The frame's sandbox is `allow-scripts` only (`FRAME_SANDBOX` in
 * `src/shared/plugins/containment.ts`). `PanelPoint` has no clipboard and
 * no way to run a command (`docs/ui-plugins.md`, `docs/personal-panels.md`).
 * The captain's click selects this field and asks the document to copy
 * that selection. A frame that refuses leaves the command selected.
 */
function copyField(field: CommandField): boolean {
  field.focus();
  field.select();
  const command = globalThis.document?.execCommand;
  if (!command) return false;
  try {
    return command.call(globalThis.document, "copy") === true;
  } catch {
    return false;
  }
}

export default function Panel({ reads, rail, point, asks, view, keys }: PanelProps) {
  const [board, setBoard] = useState<PanelTaskBoard | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const commandField = useRef<CommandField | null>(null);

  useEffect(() => reads.subscribe("tasks.board", { closed: false }, (next) => {
    setBoard(next);
  }), [reads]);

  const ranked = useMemo(() => (board ? collectQueue(adaptBoard(board)) : null), [board]);
  const sawFacts = board ? boardShowsCardFacts(board.tasks) : false;
  const included = ranked ? eligibleItems(ranked) : [];

  const copyCommand = () => {
    const field = commandField.current;
    if (!field) {
      setNotice(APPROVE_COMMAND);
      return;
    }
    setNotice(copyField(field) ? "Copied." : "The command is selected. Copy it with the keyboard.");
  };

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
    rail.refuse("approve-low-risk", null);
  }, [rail, ranked]);

  useEffect(() => asks.subscribe((button) => {
    if (!ranked) return;
    if (button === "open-next" && ranked[0]) void openDecision(point, ranked[0]);
    if (button === "approve-low-risk") copyCommand();
  }), [asks, point, ranked]);

  if (!ranked) {
    return <Empty>Reading the board</Empty>;
  }

  const factsNote = sawFacts
    ? "Counted from the chart and the review on these rows. The command reads the open cards again, skips an extra merge, and sends each card's version."
    : "This board does not include the risk chart or the review. The command checks both, and it approves only a low-risk reviewed card with one merge.";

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
      <MicroLabel count={sawFacts ? included.length : undefined}>Low risk</MicroLabel>
      {sawFacts && included.length === 0 ? <Empty>None on this board are low risk, reviewed, and a merge</Empty> : null}
      {included.map((item) => (
        <Row
          key={item.taskId}
          title={item.title}
          tone="ok"
          toneLabel="Low risk"
          trailing={item.key}
          rest={`${item.projectName}. ${ELIGIBLE_WHY}`}
        />
      ))}
      <Empty>{factsNote}</Empty>
      <Input
        mono
        readOnly
        value={APPROVE_COMMAND}
        aria-label="Batch approve command"
        ref={(node) => {
          commandField.current = node;
        }}
        onFocus={(event) => {
          event.currentTarget.select();
        }}
      />
      {notice ? <Empty>{notice}</Empty> : null}
      <div>
        <Button
          variant="primary"
          size="sm"
          note="Copies the command. It asks before it approves."
          {...(keys["approve-low-risk"] ?? {})}
          onClick={copyCommand}
        >
          Copy the command
        </Button>
      </div>
    </div>
  );
}
