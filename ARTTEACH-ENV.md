# ARTTEACH-ENV.md — карта доступа Art.Teach в OpenClaw

Настроено 2026-11-26. Google — через плагин tangleclaw-google-oauth (28 инструментов). Аккаунт: chemartutormath@gmail.com.

## Таблицы Google Sheets

- «АртТич - учёт» — id 12Jjr5BSFV-6YWprHIvPhhGCwXHNRSarX5KfQLdFMJnI
  Листы: Лиды, Проекты, Счета, Контакты, Группы, Ученики, Направления, Оплаты, Задачи
- «АртТич — кабинет» — id 1n7XBSfuAGYhJ33keoQvHL3IbgcBjF2xmn5mzXwAeJow
  Листы: Ученик, Занятия и ДЗ, Ученики, Прогресс, Сдачи, Страницы, Из учёта
- Старая «АртТич — учёт» (12.11.2026) — id 1vFoIQ4CwHs3jODaUm4jR1Nsm1k7RhTGX5CaEXBpLOQg — вероятно устарела, не трогать без подтверждения Артура.

## Календарь

- Календарь занятий (из icalUrl кабинета): id c21b11fbb6772f6c2729e9c42722e8e8ce6a97f685dc28b5d4d4a4f0969e0075@group.calendar.google.com — события вида «МатЦТ», «МатЦт».
- primary-календарь аккаунта — старые Zoom-события (2023–2024), для расписания не использовать.
- «Даша Занятия» — отдельный календарь, его id пока не известен (уточнить у Артура).

## Как работать с Google в OpenClaw

- Читать лист: sheets_values_get({spreadsheetId, range:"'Лист'!A1:Z1000"})
- Структура/листы: sheets_get({spreadsheetId})
- Добавить строки: sheets_values_append({spreadsheetId, range:"'Лист'!A1", values:[...]})
- Изменить ячейки: sheets_values_update({...})
- Формат/закрепление/ширины: sheets_batch_update({...})
- Календарь: calendar_events_list({calendarId, timeMin, timeMax}) / calendar_event_create / calendar_event_update / calendar_event_delete
- Gmail: gmail_message_send / gmail_messages_list / gmail_message_get

## Локальные файлы (у агента есть чтение)

- C:\Users\Artok\arttich\ — ucheniki, voronka, testy, knigi, biblioteka, klassy, dvizhok, claude\dela.md
- C:\arttich-kabinet\ — локальный кабинет (node:sqlite), скрипты kab.mjs / rules.mjs
- D:\Для библиотеки\ — книги (269 файлов); каталог D:\OpenClaw\knigi-index.md

## Замена claude.ai-страниц

- «Дела на день» → локальный C:\Users\Artok\arttich\claude\dela.md
- «Картотека», «карта скиллов», «дашборд учёта» — были артефактами claude.ai → локальные .md в arttich/ (создать при необходимости)
- Приёмник публикации уроков — Google Apps Script endpoint (см. arttich-materialy), не через OAuth-плагин.
