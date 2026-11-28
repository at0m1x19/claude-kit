# claude-kit

Личный набор для Claude Code:

- **status line**: две строки внизу каждой сессии (репо, ветка или worktree, PR, AWS-профиль; модель, контекст, стоимость, лимиты подписки или расход по гейтвею);
- **prod-guard**: мод, который придерживает опасные Bash-команды до запуска;
- **reply-quote**: мод для ответа на куски ответа Claude: вставил кусок в промпт, получил цитату и пишешь под ней комментарий.

Проверено на Claude Code 2.1.332. Для модов нужна версия 2.1.287 или новее (`claude update`).

## Установка на новую машину

```bash
git clone git@github.com:<you>/claude-kit.git ~/claude-kit
cd ~/claude-kit
./install.sh
```

Что делает `install.sh` (можно запускать повторно, он просто обновит установленное):

1. Создаёт `~/.claude/claude-kit.json` из `config.example.json`, если файла ещё нет. Это настройки конкретной машины, в git они не попадают.
2. Делает симлинк `~/.claude/statusline.sh` на скрипт из репо и прописывает `statusLine` в `~/.claude/settings.json` (старый файл сохраняется как `settings.json.bak.*`).
3. Подключает папку репо как маркетплейс `gr-kit` и ставит из него `prod-guard@gr-kit` и `reply-quote@gr-kit`.

Флаги: `--no-statusline` (только моды), `--no-mods` (только status line).

Нужны `jq` (на macOS: `brew install jq`) и `claude` в PATH.

## Обновление

```bash
cd ~/claude-kit && git pull && ./install.sh
```

Маркетплейс подключён как локальная папка, поэтому мод читается прямо из репо. После `git pull` достаточно открыть новую сессию.

## Настройки машины: `~/.claude/claude-kit.json`

| Ключ | Что значит |
|---|---|
| `prodAwsProfiles` | Токены в имени AWS-профиля, по которым он считается продовым. `acme-prod-admin` совпадает с `prod` (имя режется по `- _ . : /`). |
| `prodMarkers` | Регулярки (без учёта регистра). Ищутся там, где выбирается окружение: в значениях переменных (`ENV=prod`, кроме `NODE_ENV`), в URL, в флагах вроде `--env`/`--profile`/`--context`/`--host` и в отдельном аргументе (`./deploy.sh prod`). Имена файлов вроде `Dockerfile.prod` или `build:prod` не считаются. |
| `prodHosts` | Подстроки хостов прода, например `app.example.com`. |
| `protectedBranches` | Force-push сюда блокируется. Поддерживается `*`. |
| `safeRmPaths` | `rm -rf` по этим путям проходит без вопроса (артефакты тестов, кэши). Имена без `/` в начале работают только внутри папки сессии, поэтому `rm -rf ~/Documents/reports` всё равно спросит. |

После правки файла в открытой сессии выполни `/guard reload`. Status line подхватывает его сам.

## Что делает prod-guard

| Решение | Примеры |
|---|---|
| **Блок** (команда не запускается, Claude получает объяснение) | force-push в `main`/`master`/`release/*`; удаление защищённой ветки на remote (`git push --delete origin main`, `git push origin :main`); `git push --mirror`; разрушающие `aws` с прод-профилем (`delete-*`, `terminate-*`, `stop-*`, `s3 rm/mv/rb`, `s3 sync --delete` и т.п.); `rm -rf ~` или `/` |
| **Вопрос** (сессия ждёт: в agent view она будет в *Needs input*, плюс системное уведомление) | force-push в другие ветки; удаление других веток на remote; `git branch -D`; `git reset --hard`; `git clean -f`; `git checkout -f`, `git checkout -- <файлы>`, `git restore <файлы>`; `git stash drop/clear`; `rm -r` вне безопасных путей; изменяющие `aws` с прод-профилем; `ENV=prod pytest`, `BASE_URL=https://<prod> npx playwright test`; `curl -X POST/PUT/DELETE` на прод; `terraform apply/destroy`; `kubectl delete/apply` на прод-контекст |
| **Пропуск** | всё остальное, включая чтение с прода (`curl` GET, `aws ... describe/list/get`, `aws logs tail`) |

Профиль AWS берётся из `--profile`, из `AWS_PROFILE`/`AWS_DEFAULT_PROFILE` перед командой, из `export AWS_PROFILE=...` раньше в той же команде или из переменной окружения сессии.

Если ответить «Выполнить», команда дальше проходит обычную проверку разрешений Claude Code, то есть вопрос может прийти второй раз. Любой другой ответ (включая свободный текст) отменяет команду. Если сам мод сломается, команда не выполнится (fail closed).

`/guard` в сессии показывает загруженные правила и последние решения.

## Что делает reply-quote

1. Выдели кусок ответа Claude (или вывода команды) мышью. В fullscreen-режиме Claude Code (`/tui fullscreen`, а сессии из agent view всегда в нём) выделение копируется само при отпускании кнопки. В классическом режиме выдели и нажми `Cmd+C`.
2. Вставь в промпт (`Cmd+V`). Вместо сырого текста появится цитата:
   ```
   > Сессии продолжают работать после закрытия agent view или
   > терминала.
   ```
   Курсор встаёт на строку под ней: пиши комментарий.
3. Повтори для следующего куска: новая цитата встанет через пустую строку после твоего комментария.
4. Отправь. Вместе с промптом Claude получит пометку, что `>`-блоки это цитаты, а текст под каждой твой комментарий к ней, и ответит по каждой.

Мод трогает только вставки, которые есть в последних 40 сообщениях сессии (ответы Claude и вывод инструментов). Логи, код и всё, что скопировано из других мест, вставляется как обычно. Маркеры `●`, рамки таблиц и отступы терминала из цитаты убираются, цитата длиннее 40 строк сокращается до начала и конца.

`/quote off` выключает (запоминается на этой машине), `/quote on` включает обратно, `/quote` показывает состояние.

Ограничение: очень длинную вставку Claude Code может свернуть в `[Pasted text #1]`, и тогда она, скорее всего, вставится как обычно, без цитаты.

## Status line

```
my-service · wt:flaky-login · fix/flaky-login*3 · api-endpoints · PR#42 · aws:acme-prod-admin
Opus high │ ▓▓▓▓▓▓░░░░ 63% │ $1.23 │ 5h 23% (1h30) · 7d 41%
```

- Прод-профиль AWS красный, остальные серые.
- На личной подписке показываются лимиты 5h и 7d (и сколько осталось до сброса 5h). За корпоративным гейтвеем со spend limit: `spend $314/$1000 (31%) monthly`.
- Контекст и лимиты: зелёный до 50%, жёлтый до 80%, дальше красный.

## Проверка

```bash
claude plugin validate .                 # маркетплейс и мод
(cd plugins/prod-guard && claude plugin test)   # 17 тестов
(cd plugins/reply-quote && claude plugin test)  # 14 тестов
echo '{}' | ./statusline/statusline.sh   # status line на пустом вводе
```

## Удаление

```bash
claude plugin uninstall prod-guard@gr-kit
claude plugin uninstall reply-quote@gr-kit
claude plugin marketplace remove gr-kit
jq 'del(.statusLine)' ~/.claude/settings.json > /tmp/s && mv /tmp/s ~/.claude/settings.json
rm ~/.claude/statusline.sh
```

## Если мод не грузится

- `claude --version` меньше 2.1.287: обнови.
- На рабочей машине админ может запрещать пользовательские моды через managed settings (`allowManagedModsOnly`, `allowManagedHooksOnly`). Тогда в `/plugin` мод будет установлен, но не активен. Status line при этом работает.
- Запуск с `--safe-mode` / `--bare` или `"disableAllHooks": true` в настройках отключает моды.
