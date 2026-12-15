# Install Decision Queue

This is an Infinitary panel, installed the way Daydream is installed. The files Infinitary reads are `manifest.json` and `panel.tsx` at the root of the repository.

## Add the panel

1. In Infinitary, ask to add the panel from this git address:

   > Add the panel from https://github.com/nsideris/infinitary-decision-queue

2. Infinitary fetches the tree with hooks off, checks the manifest, the imports, and the lint, compiles `panel.tsx`, and puts up one card describing the `tasks.board` read.
3. Choose Add it. Don't add declines and removes the staged files. Putting the card aside leaves the offer pending.
4. The panel lands at the top of the left rail (`placement` in `manifest.json`). Its id is the repository name, `infinitary-decision-queue` (`suggestedId` in `src/core/plugins/pluginSource.ts`).

To pin a commit or a tag, add it after a hash, as Daydream does:

> Add the panel from https://github.com/nsideris/infinitary-decision-queue#v1.0.0

The manifest version is `1.0.0`. A tag of that name is not published by this repository until you create one.

A folder on your computer and an npm package are the other sources the installer accepts. The git address is the shareable one.

## Update

Ask Infinitary to add the panel again from the same address. The same permissions replace it immediately. A new read, move, or setting asks you again, because the consent block changed. This panel declares `tasks.board` only. It does not declare moves, settings, SQL, or integrations.

## Remove

Ask Infinitary to remove it by id:

> remove my panel infinitary-decision-queue

You can also remove it from Settings, on its row under Your panels. The app's own panels are only hidden. This one is an added panel, so Remove deletes it.

## Why there is no runbook.json

`docs/runbooks.md` and `pluginInstaller.ts` say a tree with a top-level `runbook.json` takes guidance admission instead of panel compilation. A runbook may list panel folders, and those panels run in a frame, but the install sentence is "add the runbook", the consent card is the runbook's, and the panel id becomes `<runbook>-<folder>`.

Daydream has no `runbook.json`. Its manifest is `manifest.json`, and the install sentence is "Add the panel from" the git address. This repository matches that. Adding a root `runbook.json` would stop Infinitary from compiling this tree as a panel.

`docs/panels.md` is not in the Infinitary repository. The install steps above are the ones in `docs/personal-panels.md` ("Panels for others" and "Shipping it") and in Daydream's README.

## What the panel is allowed to do

The consent card names one read: the task board. From that read the panel lists waiting decisions and counts them in the collapsed header. A tap uses `point.showCard`, which the board read grants, to open Infinitary's own card on the stage.

The panel cannot press Merge. `PanelTaskMove` does not include merge or discard, and `PanelPoint` cannot run a shell command or write the clipboard. The batch control copies `decision-queue-approve`. That command is what approves. Eligibility on the board needs `risk` and `reviewTaskId`, which `PanelTaskRow` does not declare, so the panel's count stays empty until a row carries them. The command reads those fields itself.

## Approve low-risk merges

Infinitary installs its captain command as `infinitary-axi` (`/usr/bin/infinitary-axi` on Ubuntu, Fedora, and Arch, linked at the same name in the app's `resources/axi-bin`). It talks to the open app through the local door. No door files means the app is closed. A crewmate's shell is refused. This repository does not call anything else.

From this repository:

```
npm link
decision-queue-approve
```

`npm link` puts `decision-queue-approve` on your path. Without that, run `node scripts/batch-approve.mjs` from the repository, or `npm run approve`.

The first run prints who would be approved and who would not, and asks `y/N`. Enter approves nothing. `--dry-run` skips the question. `--yes` approves the eligible cards. A run that is not a terminal, such as a script with no `--yes`, is a dry run.

Safety:

- Only an open, ready card with one host `merge` button, a non-empty `reviewTaskId`, and every risk dimension `low`.
- Merge anyway, a second merge, a merge on another button, and a merge the host is holding off the card are excluded.
- Each press is `infinitary-axi card act <id> merge --version <the version from the listing>`. The version is not read again. A changed card is refused.
- Cards are pressed one at a time. One refusal does not approve a later card that was not eligible. The process exits non-zero if any press failed.

`INFINITARY_AXI` is the binary name when it is not `infinitary-axi`.
