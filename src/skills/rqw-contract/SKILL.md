---
name: rqw-contract
description: "Turn a task the user explained in free form into a frozen contract before the work, then accept the work by it. Use when the user asks for a contract, a spec or to plan a task before doing it, including requests in Russian."
---

# Contract

A contract is the frozen order for one stage of work: what to do, where, what not to touch, how to check.
Before the freeze you change nothing: you read and ask.

## 1. Interview
1. Read what the task touches first: the files, the ticket, the documents the owner named.
2. Facts are your job: never ask the owner what the files answer.
3. Decisions are the owner's. Ask one question a message, about what his words and the files leave open:
   - what: the result he wants, and why;
   - where: the place it lives in;
   - limits: what the task touches and what it does not;
   - check: how to see that each item is done.
4. Give your recommended answer with every question. Word the question so that "yes" accepts it.
5. The interview is over when no decision is left open.

## 2. Write the contract
The file: `contract-<stage>.md` in the artifact directory of this conversation.
```
# Contract: <task>, <stage>
status: draft
base: <the commit the work starts from; no git: none>
why: <what it is for, one sentence> | "<owner words>"

R1: <one thing to do> | where: <file or place> | "<owner words>" | check: <action> -> <what is seen>
L1: <a limit: what is not touched, not done> | "<owner words>"
N1: <a thing knowingly not covered, and what covers it> | "<owner words>"
A1: <your assumption> | waits for the owner's yes
```
- One row is one thing.
- Every `R`, `L` and `N` row carries the owner's words, copied, never retold.
- A thing without owner words is an `A` row. The owner's yes turns it into an `R`, `L` or `N` row with that yes as its words. His no drops it.
- A row is the smallest and simplest result that covers its words.
- The rows leave no choice to the one who does the work: every decision is in them.
- The `where` fields together are the only places the work may write to.
- The `check` fields together are the acceptance checklist.

## 3. Freeze
1. No `A` row is left.
2. Read the `SKILL.md` of the `rqw-gate` skill, at the path in your skills list, and follow it. `scope`: the contract against the owner's words. `Work`: the contract file. `Owner words`: the whole dialogue of the task.
3. Accepted: show the owner the rows. His approval freezes the contract: write `status: frozen`.
4. A frozen contract changes only by new owner words: a new row with the new words.

## 4. Work and acceptance
1. Do the work by the frozen contract and nothing beyond it. Write only to the places of `where`.
2. Follow the `rqw-gate` skill again. `scope`: the work against the contract. `base`: the `base` of the contract. In `Owner words`: `document: <contract path>`, then the owner messages given after the freeze.
