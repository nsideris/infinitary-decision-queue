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

The panel cannot approve a card. `PanelTaskMove` does not include merge or discard, and `waitingCardMerges` says only the card's own button merges. The batch button confirms and lists eligible rows, then stops without writing. Eligibility needs card fields the board type does not currently include (`risk`, `reviewTaskId`), so the button stays off until a row carries them.
