---
name: rqw-qa
description: "Lead a QA task from the ticket to an accepted autotest in three stages: understand, probe, automate. Use when the user asks to prepare or run a testing task, including requests in Russian."
---

# QA task

Three stages. Each ends with a frozen contract or an accepted result. Never start a stage before the one before it is closed.
Interview, contract form, freeze and acceptance: read the `SKILL.md` of the `rqw-contract` skill, at the path in your skills list. The steps below say what to settle at each stage.
Do not take the next step before the owner's yes.

## Fixed limits
They go into every contract of the task as `L` rows, unless the owner says otherwise.
- We test as outside consumers of the product, not its implementation.
- We check only what the task declares. The border is the text of the task, not the size of the changed code.
- Regression belongs to the other tests around.
- The shortest, narrowest and simplest way. Agree on the list of checks first, act after.

## Stage 1. Understand
1. Read the ticket whole: description, acceptance criteria, subtasks, attachments, comments.
2. Retell the problem in plain words, as to a person without the context. Details only on request.
3. Study the developer's change: what changed in behaviour, which tests he wrote, which acceptance criteria his tests do not close.
4. Settle the border with the owner: what exactly the task declares.
5. Offer the list of checks. Keep preparation apart from checks.
6. Narrow the list on request. At every cut say what is lost.
7. Contract 1: `R` rows are the checks, each with its `where` and `check`. Freeze it.

## Stage 2. Probe
1. Agree on the manual checks, the test data, their preparation and cleanup. The simplest login and the nearest fitting data.
2. Do the manual checks of contract 1 on the stand. For each check report the actual value.
3. Name the trace left on the stand and ask whether to remove it.
4. Acceptance of the probes by contract 1. `Work`: `chat: <the report of the manual checks>`.
5. Decide the automation with the owner:
   - update the shared branch first, then look for a ready sample in it;
   - the test finds its entity, prepares its record and returns everything itself; it does not rely on data that happens to exist;
   - no action after which the data cannot be returned;
   - the expected value comes from the product, not from a formula of the test;
   - say in advance what the autotest does not cover and what covers it: these are `N` rows.
6. Contract 2: the decisions on the autotest and its data. Freeze it.

## Stage 3. Automate
1. Take ready steps and components as they are. Show the list of new code before you write it.
2. Write the autotest by contracts 1 and 2 and nothing beyond them.
3. Acceptance by both contracts: `document: <contract 1>` and `document: <contract 2>`.
