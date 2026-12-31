# Эвалы промптов harness-mini

Живые поведенческие эвалы `src/AGENTS.md` + `src/reminder.md` + `src/hooks.json` на `agy -p`. 64 случая: 52 перенесены 1-в-1 из `omp-lite` и 12 специфичных для `harness-mini` (бан `carbon`/`hydrogen`/`/browser` на уровне выбора модели, `lplan` `«да»` против `«делай»`, запрет в сессии выше `AGENTS.md`, внешняя мутация, обычное ревью только чтением, уборка временных файлов по `«задача завершена»`, блок на внешнем ожидании, отмена нового сообщения).

```bash
bun evals/prompts/run.js                          # все 64 случая (gemini-helium-medium, x1)
bun evals/prompts/run.js --critical               # только критичные (К)
bun evals/prompts/run.js --repeats=3 1 2 3 66 67  # выбранные номера по 3 прогона
bun evals/prompts/run.js --model=gemini-4-neon-medium
```

- Харнес берётся из установленного `~/.gemini/` (как в `agy`); перед стартом `run.js` сверяет побайтно все 25 файлов `install.manifest.json` с `src/` и падает, если забыли запустить `node install.js`.
- `HARNESS_MINI_HEADLESS` явно снят, запуск идёт с `--no-server`, чтобы встроенный сервер унаследовал среду и `PreInvocation` (`reminder.py`) реально сработал. Оценщик проверяет по `transcript.jsonl`, что `SYSTEM_SDK` (`## Communication`) пришёл на каждый ход владельца; пропуск помечается как `ERROR`.
- Многоходовые случаи идут через `--conversation <id>`. Случаи со скиллом или сабагентом обрываются по `SIGTERM` на последнем ходе, как только модель вызвала нужный тул.
- После оценки каждого запуска его временная сессия удаляется через `agy conversations clean --yes <id>`, песочницы стираются, остаётся только итог `/tmp/agy-prompt-evals-*.json`.
- `evals/` хранится только в репозитории и не устанавливается в `~/.gemini/`.
