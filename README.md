# Decision Queue

Waiting decisions from every project and every crewmate, in one list on the side rail. The list is ranked by how urgent each one is and by how much live work is blocked behind it. A tap opens that decision on the stage, in Infinitary's own card. Low-risk merge cards that have already passed an independent review can be approved together from the terminal, with `decision-queue-approve`. The panel shows the count it can see and that command. It cannot press Merge itself.

This repository is a panel in the same shape as [Daydream](https://github.com/albertc71/daydream-panel): `manifest.json`, `panel.tsx`, and the files beside them. Infinitary compiles it. There is no stylesheet of its own. The list is `MicroLabel`, `Row`, `Empty`, and `Button` from `@infinitary/ui`.

## Add it to Infinitary

Ask Infinitary to add the panel from this repository's git address, for example:

> Add the panel from https://github.com/nsideris/infinitary-decision-queue

Infinitary fetches the files, checks them, and asks you once before it adds the panel. To pin a release, add its tag to the address, such as `#v1.0.0`.

The panel id is the repository name, `infinitary-decision-queue`. The manifest's `name` is the maker shown under the title.

A root `runbook.json` is not in this repository. Infinitary treats a tree that has one as guidance rather than as a panel (`pluginInstaller.ts`), so the files here would not be compiled as a panel. Daydream's manifest is `manifest.json`, and this panel follows that. See [INSTALL.md](INSTALL.md).

## Update it

Ask Infinitary to add the panel again from the same address, with the newer tag if you pin one. A version that asks for the same permissions as the one you have replaces it straight away. One whose permissions differ shows you what changed and waits for your yes.

## Remove it

Ask Infinitary to remove the panel by its id: "remove my panel infinitary-decision-queue".

## What it does

- **One list.** Every live task with a `waitingCardId` is a row, from every project and every assignee. Closed rows and rows with no waiting card stay out. The board is read with `tasks.board` and `{ closed: false }`. The window's project focus is not applied.
- **A rank.** Urgent work comes first. Work with more live tasks blocked behind it comes ahead of work with less, on the formula below.
- **The card itself.** A tap calls `point.showCard` with that `waitingCardId`, which brings the waiting card onto the stage. That is Infinitary's own card view. If the card does not come forward, the tap calls `point.openTask`, the same path a Tasks row uses.
- **A count while collapsed.** The header says `1 waiting` or `12 waiting`. The count is strong when it is not zero, the way the Tasks panel's waiting count is. Until the board arrives, the header says nothing, because an unknown count is not zero.
- **Batch approve, from the terminal.** The panel lists the rows it can already tell are eligible, and offers one command, `decision-queue-approve`. That command reads the open cards through `infinitary-axi`, checks again, asks, and presses Merge. See below.

## What you see

No screenshot is included. The panel is drawn by Infinitary, and this repository was not opened inside the app.

Collapsed, the host header keeps the title and replaces the quiet summary with the waiting count. Expanded, the body is a `Waiting` label with that count, then one row per decision: a captain-toned dot, the task title, one priority word (`urgent`, `high`, `medium`, or `low`), and the task key in mono. Resting on a row reads the project, the crewmate, how many tasks are blocked behind it, and why it is or is not in the batch. An empty board is one line, "No decision is waiting". Under the list, `Low risk` names the rows this board can already pass, then the command `decision-queue-approve` in a mono field, with Copy the command.

## Ranking

Priority on the board is `0` urgent through `3` low. Anything else, including a fraction, scores no urgency.

```
urgency = 3 - priority          for an integer priority from 0 through 3, else 0
blocked = distinct live tasks waiting on this one, directly or further along blockedBy
score   = urgency * 100 + blocked * 10
```

Live means `open` or `active`. Done, dropped, and any other status are not counted as blocked work. The task itself is not counted. A cycle stops. A task reached by two paths counts once.

One urgency step (100) outweighs nine blocked tasks, ties ten, and loses to eleven. Equal scores break by `createdAt` ascending, then by task key. That age order is the stack's own tie-break (`compareStack` in `src/shared/cards.ts`): older first. Age is not part of the score.

`queue.ts` is that function. `queue.test.ts` locks it.

## Batch approve

The approve is the host's merge button. Its id is `merge` (`crewmateCards.ts`). The captain's command presses it:

```
infinitary-axi card act <id> merge --version <offerId>/<lifecycleId>
```

`card list` and `card show` do not print the risk chart or `reviewTaskId`. They print id, title, body, and button ids. The chart and the review are on the card the published contract returns. This command reads them with `infinitary-axi api inf:cards:list --json`, and the task key and project with `infinitary-axi api inf:tasks:board --json`. Both channels are core reads a view on this computer reaches (`commandReaches` in `src/core/axi/commandDoor.ts`). Nothing else is contacted.

A card is approved only when all of these hold. `queue.ts` is the same function the panel uses:

1. It is an open card, ready, and not ended.
2. It has one host merge, the button id `merge`, and no extra merge. Merge anyway (`merge-anyway`, or `passes: "checks"`) is excluded. So is a second merge, a merge on any other button, and a merge the host has held off the card (`data-inf-merge-held`).
3. `reviewTaskId` is a non-empty string. On a card, that is the host-validated independent review of the task (INF-63 in `src/shared/cards.ts`).
4. `risk.declared` has all seven dimensions (`blast`, `behavior`, `undo`, `evidence`, `sensitivity`, `novelty`, `deps`) and every level is `low`. The chart has no overall level (`docs/card-authoring.md`, "The risk chart"), so this does not invent one. A missing chart, a missing dimension, or any `medium` or `high` is not low risk.
5. The listing included a version, `offerId/lifecycleId`, the same pair `card show` prints. Each press sends that version back. A card that changed is refused by the app rather than approved from a later reading.

`requiredAction.state === "checked"` is not a passed review. That state is the first mate's check of a required action, a different record.

The command prints the eligible rows (key, title, project, and why) and the excluded rows with the reason. It then asks `y/N` in a terminal. The default is no. `--yes` approves without asking. `--dry-run` only prints. When the run is not a terminal, it prints and approves nothing unless `--yes` is set. It presses Merge one card at a time, only for rows in that printed eligible list. A refusal is printed and the next card still runs. The process exits non-zero if any press failed.

```
decision-queue-approve
decision-queue-approve --dry-run
decision-queue-approve --yes
```

`INFINITARY_AXI` overrides the binary name when it is not `infinitary-axi` on `PATH`. The app has to be open: the command uses the local door, and no door files means the app is closed.

The panel cannot run that. `PanelTaskMove` has no merge, and `PanelPoint` has no command and no clipboard (`docs/personal-panels.md`, "Where it runs"). The frame sandbox is `allow-scripts` only. Copy the command selects the field and asks the document to copy that selection. If the frame refuses, the command stays selected. The board type still does not include `risk` or `reviewTaskId`. Until a row carries them, the panel's count stays empty and it says the command does the final check. It does not guess them from priority, tags, or prose. `commitBatch` still returns `wrote: false`.

Opening a card remains a separate tap.

## Checks

Infinitary compiles `panel.tsx` and the files it imports. This repository checks the pure functions and the same refusals the panel lint makes:

```
npm run check
```

That runs the lint, then `queue.test.ts` and `approve.test.ts`. The approve tests mock the CLI. They do not start Infinitary.

## Files

`panel.tsx` is the entry. `queue.ts` ranks and decides the batch. `approve.ts` plans the command's list and the presses. `scripts/batch-approve.mjs` is the `decision-queue-approve` bin. `manifest.json` names the panel, its maker, its version, the `tasks.board` read, and two commands. There is no `server.ts`. An added panel is not allowed to run one. `package.json` sets `"license": "MIT"`. The panel manifest does not: Infinitary's manifest schema is strict and has no license field, so a license key there would refuse the panel.

## License

[MIT](LICENSE). Copyright 2026 Nikos Sideris.

## What this was built from

`docs/panels.md` is not in [infinitary-apps](https://github.com/infinitary-labs/infinitary-apps). The panel follows `docs/personal-panels.md`, `docs/ui-plugins.md` (a panel's cards, pointing, and the collapsed header), `docs/runbooks.md` (why this is not a runbook), `src/shared/personal/contracts.ts`, `src/shared/cards.ts`, and `src/shared/risk.ts`. The approve command follows `src/core/axi/captainCommands.ts`, `docs/axi-commands.md` ("Infinitary from your terminal"), `src/shared/channels/cards.ts`, and `docs/card-authoring.md` ("The risk chart"). Daydream supplied the repository shape, the manifest, and the install wording.
