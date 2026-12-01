# Быстрый старт

## Требования

Нужны macOS, Bun, Node.js 22.12+ и Xcode Command Line Tools. Сводка в строке меню требует macOS 13+. Другие ОС не поддерживаются.

## Установка и запуск

Из скачанного репозитория:

```sh
bun install
bun run build
bun run start
```

Откройте [127.0.0.1:8480](http://127.0.0.1:8480). Терминал сервера должен оставаться открытым. `Ctrl+C` останавливает только панель. При ошибке Swift проверьте `xcode-select -p`; инструменты Apple устанавливаются через `xcode-select --install`.

По умолчанию проекты ищутся в `~/projects`. Для другого существующего каталога запустите панель через `bun run start --projects-root "$HOME/code"`. Репозиторий самой панели может находиться в другом месте.

## Первые действия

1. Дождитесь первого снимка — обычно до 5 секунд.
2. Запустите проект в рабочем каталоге. В настройках проекта нажмите **Автонастройка мониторинга**, проверьте предложения и сохраните настройки.
3. Проверьте [сетевые проверки](./software.md#сеть-и-приватность): они включены и передают только публичные имена и версии.
4. При необходимости включите колокольчик и разрешите уведомления macOS; изначально они выключены.

Язык приложения следует настройкам браузера/macOS; запасной — английский. Имена, пути и логи не переводятся.

## Попробовать демо

После сборки выполните `bun run demo` и откройте [127.0.0.1:8481](http://127.0.0.1:8481). Стенд работает отдельно от вашей панели в режиме чтения. Он показывает вымышленные данные и не обращается к папкам проектов, базе SQLite или сетевым реестрам. Остановка — `Ctrl+C` в терминале демостенда.

- **Email Outreach** показывает панель рассылок на Next.js, API кампаний, очередь отправки, PostgreSQL, Redis и фоновую сборку.
- **Game Asset Pipeline** показывает обработку игровых текстур на Python с высокой загрузкой CPU.
- **Delivery Routing** показывает API на Go и брокер сообщений NATS.
- **Team Notes** показывает Rails-сервис с неудачной HTTP-проверкой и работающий воркер Sidekiq.
- **Invoice Reconciliation** показывает API сверки счетов на Rust с сетевым портом и остановленным импортом выписок.

Посмотрите, как [читать дашборд, графики и список портов](./interface.md) или [разобрать совпадение с CVE](./software.md).

## Файлы и данные

| Путь                        | Назначение                       |
| --------------------------- | -------------------------------- |
| `data/panel.sqlite`         | Настройки и история              |
| `projects.json`             | Только первое заполнение базы    |
| `projects.example.json`     | Обезличенный пример конфигурации |
| `dist/`                     | Сборка интерфейса панели         |
| `data/Local Panel Menu.app` | Необязательная сводка macOS      |

Не передавайте SQLite и личные конфиги. Копируйте остановленную базу либо используйте SQLite backup. Архив сохраняет данные без остановки процессов; удаление записи не удаляет папку проекта.

## Постоянный запуск

<details>
<summary>Установить пользовательский LaunchAgent</summary>

Используйте сервер в терминале или агент, не оба на порту 8480. Шаблон содержит заглушки; подставьте реальные пути Bun и репозитория с XML-экранированием:

```sh
python3 - <<'PYSETUP'
from pathlib import Path
from shutil import which
from xml.sax.saxutils import escape
bun = which('bun')
if not bun:
    raise SystemExit('Bun is not on PATH')
root = Path.cwd().resolve()
(root / 'data').mkdir(exist_ok=True)
template = (root / 'deploy/local.local-panel.server.plist').read_text()
rendered = template.replace('__BUN_PATH__', escape(bun)).replace('__PROJECT_PATH__', escape(str(root)))
target = Path.home() / 'Library/LaunchAgents/local.local-panel.server.plist'
if target.exists():
    raise SystemExit(f'Review the existing file first: {target}')
target.parent.mkdir(parents=True, exist_ok=True)
target.write_text(rendered)
PYSETUP
plutil -lint "$HOME/Library/LaunchAgents/local.local-panel.server.plist"
launchctl bootstrap "gui/$(id -u)" "$HOME/Library/LaunchAgents/local.local-panel.server.plist"
```

Остановить установленный агент:

```sh
launchctl bootout "gui/$(id -u)/local.local-panel.server"
```

[Автозапуск сводки](./macos.md#автозапуск-при-входе) не запускает сервер.

</details>
