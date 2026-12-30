# dsh-tinyasr-native — указатели для агентов

- Тесты: `node --test "test/**/*.test.js"` (или `npm test`); guard согласованности репо: `test/repo-consistency.test.js`; CI: `.github/workflows/ci.yml`.
- Очистка worktree'ов после слияния: `scripts/cleanup-worktrees.ps1` (безопасный порядок: junction → worktree → ветки явно); gotcha установки: junction профиля — README, «Частые проблемы».
- Windows-shell: stderr git/gh информационный — NativeCommandError в PowerShell косметика; суждение по `$LASTEXITCODE` и удалённым ref'ам (`git ls-remote`, `gh pr view`).
- Терминология: `GLOSSARY.md` (правило терминов в шапке).
