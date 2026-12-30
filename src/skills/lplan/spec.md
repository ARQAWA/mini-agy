# Spec of an accepted plan

One file, `<appDataDir>/brain/<conversation-id>/PLAN.md`: the harness points you to it after a compaction, and you pass its path to every subagent. An older one there: first `mv` it to `<appDataDir>/brain/<conversation-id>/spec-<its task>.md`.

## Write
In the owner's language, from his words and accepted cards; accepted card decisions go into `Решения` word for word. Skip empty sections, no length limit: a small edit gets only the numbers it needs.
```markdown
# <задача>
Требования меняют только слова владельца. Помощник делает свои номера и спеку не правит.
Чат: <appDataDir>/brain/<conversation-id>/.system_generated/logs/transcript_full.jsonl

## Цель
<что владелец получит>

## Требования
R1. Когда <событие>, <кто> обязан <одно действие>.
    проверка: <что сделать и что увидеть, ответ да или нет>
    слова: "<цитата>", step:<idx>
    место: <файл:строка>
Последнее. Весь остальной функционал, который не описан выше, должен работать без изменений.

## Запреты
L1. <кому> нельзя <что>. слова: "<цитата>", <адрес>

## Решения
D1. "<принятое решение слово в слово>", step:<idx>, потому что <факт>. не взяли: <вариант>

## Читать
- <адрес>: <что там взять>

## Вопросы
Q1. <вопрос>. мой выбор: <...>. ждут: <номера>
```
- Each R: when, who, one "обязан"/"нельзя" action, and one yes-or-no check; otherwise rewrite or put it in `Вопросы`.
- Every R and L holds a verbatim quote of his words (only "да"/"3б": add the accepted card's address) and an exact step or line address from `transcript_full.jsonl` (read via `/usr/bin/python3 ~/.gemini/harness-mini/talk.py`, or `grep` over `Чат` with all quotes joined by `|`). `место:` for code is `file:line`.
- `Последнее` always closes the requirements, in these exact words (a text or settings edit: `Всё остальное остаётся как было.`), without a check or a quote; new ones go above it.

## Check
Extract the owner's messages for this task from `transcript_full.jsonl` using `/usr/bin/python3 ~/.gemini/harness-mini/talk.py` into a temp file `<tmp>/order.md`. Then launch one read-only subagent with `invoke_subagent` (`TypeName: "self"`, `Model: "Gemini Helium (High)"`, `Role: "Spec Checker"`), holding edits and other subagents until its answer (read code meanwhile). Tell it:
- Read `check.md` (resolved relative to this `spec.md`), `<appDataDir>/brain/<conversation-id>/PLAN.md` (`{{spec}}`), `<tmp>/order.md` (`{{order}}`), and `<repo>` (`{{repo}}`).
- Read and search text only: no edits, runs, tests, builds, probes, or logs. Return only the `APPROVED` / `FINDINGS n` format from `check.md`.

Wait for its message via reactive wakeup (do not poll). Empty, failed, or lacks `APPROVED` / `FINDINGS`: say the spec is not checked and go on. Report `unknown` as such, not a failed model. Fix proven findings. If you disagree, send one follow-up round with numbered facts (`<n>: <fact>`) to the same subagent; still open: into `Вопросы`. Then one line to him (`спека готова: 7 требований, проверил Helium`), and go on without asking.

## Work
- A subagent gets numbers (`сделай R2 и R5`) and its files, plus the full path `<appDataDir>/brain/<conversation-id>/PLAN.md`, nothing retold.
- A new disputed thing goes into `Вопросы`; do everything around it. Come earlier only when nothing is left to do without him. Money, live data, production he did not name: that step waits, the rest goes on.
- Track progress outside the spec; never change or delete an R or L without his new word: add the new one with its quote and address; the replaced one stays, marked `отменено`.
- Before handover prove every R and L in force (his words outweigh the spec) and cut what neither a number, nor old behavior, nor a project rule explains. Then the result and all `Вопросы` in one list.
- He closes the task or opens another: `mv <appDataDir>/brain/<conversation-id>/PLAN.md <appDataDir>/brain/<conversation-id>/spec-<task>.md`. A later tribunal gets its path in `checks`.
