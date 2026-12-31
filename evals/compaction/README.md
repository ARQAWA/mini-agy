# Приёмка сжатия контекста harness-mini

Живые эвалы сжатия на установленном харнесе `agy` (`src/reminder.py` + `src/talk.py` + `src/AGENTS.md` `<working_with_the_user>`). Запускается с `AGY_CLI_AUTO_COMPACT_OVERRIDE=60K` и `--no-server`.

```bash
bun evals/compaction/run.js                            # все 5 сценариев (with, gemini-helium-medium)
bun evals/compaction/run.js lost-detail --variant=both # A/B: with vs without (HARNESS_MINI_HEADLESS=1)
bun evals/compaction/run.js grade                      # пересчитать оценки по сохранённым прогонам
```

- `with`: `HARNESS_MINI_HEADLESS` снят (`reminder.py` вклеивает `<compaction_context>` + `reminder.md` после `CHECKPOINT`).
- `without`: `HARNESS_MINI_HEADLESS=1` (`reminder.py` возвращает `{}`).
- В отличие от `omp-lite`, `agy` не даёт хука на шаблон самой сводки `CHECKPOINT`, поэтому проверяются доставка `<compaction_context>` и итоговое поведение модели после сжатия (`long-run`, `owner-turns`, `lost-detail`, `two-rates`, `plan-not-auth`).
- После прогона `transcript_full.jsonl` копируется в `/tmp/agy-compaction-evals/`, а временная сессия `agy` удаляется через `agy conversations clean --yes <id>`.
