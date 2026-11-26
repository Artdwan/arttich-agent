# MEMORY.md

<!-- project: path:C:\Users\Artok\arttich\_openclaw -->

## Art.Teach — репетиторский центр Артура Ситко

Подготовка к ЦТ/РТ/ЦЭ по математике и химии. Стек: kabinet (React+Vite+Express+Drizzle+Postgres), локальный кабинет на node:sqlite (C:\arttich-kabinet), Telegram-приложение учеников и родителей.

### Ключевые факты

- Доменная модель: клиент = платящий родитель, ученик = ребёнок; абонемент принадлежит ученику, не клиенту.
- Рабочие папки: C:\Users\Artok\arttich (ucheniki, voronka, testy, knigi\matematika, knigi\himiya, kabinet, arhiv-stranic, biblioteka, klassy).
- Живой кабинет: C:\arttich-kabinet (127.0.0.1:8321), боевая база — запись только через scripts/kab.mjs после «да» Артура; проверки в kabinet_test.
- Книги и материалы: D:\Для библиотеки (269 файлов); каталог — D:\OpenClaw\knigi-index.md.
- Папка обмена с агентом: D:\OpenClaw (у агента чтение+запись). Источник Claude-памяти: D:\ClaudeProjects\projects\C--Users-Artok\memory.
- Ограничения машины: нет Docker/Python/MSVC (pg вместо better-sqlite3), мало места на C:, psql коверкает кириллицу.

### Скиллы Art.Teach (skills/)

13 скиллов: 8 arttich-* (menu, den, ucheniki, biblioteka, materialy, perepiska, facty, programma) + 3 агента со скриптами (kabinet, funnel, math) + artteach-student-app, artteach-agent-panel. Импортированы 26.11.2026 из C:\Users\Artok\.claude\skills (через D:\OpenClaw\claude-skills).

### Google-доступ (настроено 26.11.2026)

- Плагин tangleclaw-google-oauth v0.5.0 установлен и авторизован на аккаунте Артура. Токен: C:\Users\Q7-Q2\.openclaw\secrets\gmail-token.json. Скоупы: drive, spreadsheets, calendar.events, documents, presentations, gmail.modify, gmail.send.
- «АртТич - учёт» id 12Jjr5BSFV-6YWprHIvPhhGCwXHNRSarX5KfQLdFMJnI — листы: Лиды, Проекты, Счета, Контакты, Группы, Ученики, Направления, Оплаты, Задачи.
- «АртТич — кабинет» id 1n7XBSfuAGYhJ33keoQvHL3IbgcBjF2xmn5mzXwAeJow — листы: Ученик, Занятия и ДЗ, Ученики, Прогресс, Сдачи, Страницы, Из учёта.
- Доступ к C:\Users\Artok\arttich и C:\arttich-kabinet (чтение) есть.
