import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { openDb, getState } from './db.mjs';
import { assistantConfirmation, executeAssistantCommand, getAssistantHistory, interpretAssistantCommand } from './assistant.mjs';

test('requests bounded Qwen tool routing using the phone time zone', async () => {
  const result = await interpretAssistantCommand({ text: 'Что завтра?', timeZone: 'Asia/Tokyo' }, {
    key: 'test',
    history: [{ text: 'Создай предмет математика', action: 'create_subject', args: { name: 'математика' } }],
    now: new Date('2026-11-27T23:00:00Z'),
    request: async (url, options) => {
      const body = JSON.parse(options.body);
      assert.equal(url, 'https://openrouter.ai/api/v1/chat/completions');
      assert.equal(body.model, 'qwen/qwen3.7-flash');
      assert.deepEqual(body.provider.only, ['alibaba']);
      assert.equal(body.tool_choice, 'auto');
      assert.equal(body.provider.require_parameters, true);
      assert.equal(JSON.parse(body.messages[1].content).recentCommands[0].args.name, 'математика');
      assert.equal(JSON.parse(body.messages[1].content).localTime, '2026-11-28 08:00');
      return Response.json({ choices: [{ message: { tool_calls: [{
        function: { name: 'list_schedule', arguments: '{"date":"2026-11-29"}' },
      }] } }] });
    },
  });
  assert.equal(result.action, 'list_schedule');
});

test('accepts a completed Qwen text reply as an answer', async () => {
  const result = await interpretAssistantCommand({ text: 'Сколько будет два плюс два?', timeZone: 'Europe/Berlin' }, {
    key: 'test',
    request: async () => Response.json({
      choices: [{ finish_reason: 'stop', message: { content: ' Четыре. ' } }],
    }),
  });
  assert.equal(result.action, 'answer');
  assert.deepEqual(result.args, { message: 'Четыре.' });
});

test('a spoken duration change updates the named event without a date', async (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'cdmm-assistant-'));
  const db = openDb(dir);
  t.after(() => { db.close(); rmSync(dir, { recursive: true, force: true }); });
  db.prepare('INSERT INTO users VALUES (?, ?, ?, ?, ?)').run('alice', 'alice', 'unused', 'unused', Date.now());
  const timeZone = 'Asia/Riyadh';
  const run = (id, action, args) => executeAssistantCommand(db, 'alice', { action, args }, timeZone, id, id);
  const title = 'Встреча';
  run('create', 'create_event', { title, start: '2026-11-29T23:30', end: '2026-11-29T23:45' });
  const command = await interpretAssistantCommand({ text: 'Поменяй длительность эвента Встреча на 1 час', timeZone }, {
    key: 'test',
    request: async (url, options) => {
      const { tools } = JSON.parse(options.body);
      assert.deepEqual(tools.map(({ function: { name } }) => name), ['update_event', 'clarify']);
      assert.deepEqual(tools[0].function.parameters.required, []);
      return Response.json({ choices: [{ message: { tool_calls: [{
        function: { name: 'update_event', arguments: JSON.stringify({ title, durationMinutes: '60' }) },
      }] } }] });
    },
  });
  assert.match(run('resize', command.action, command.args).message, /^Обновлено: /);
  const [event] = getState(db, 'alice').events;
  assert.equal(event.start, '2026-11-29T20:30:00.000Z');
  assert.equal(event.end, '2026-11-29T21:30:00.000Z');
  run('create-another', 'create_event', { title, start: '2026-11-30T10:00', end: '2026-11-30T10:30' });
  assert.match(run('ambiguous', command.action, command.args).message, /Какое именно событие/);
  assert.equal(getState(db, 'alice').events.find(({ id }) => id === event.id).end, event.end);
});

test('assistant writes syncable changes and replays a request only once', (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'cdmm-assistant-'));
  const db = openDb(dir);
  t.after(() => { db.close(); rmSync(dir, { recursive: true, force: true }); });
  db.prepare('INSERT INTO users VALUES (?, ?, ?, ?, ?)').run('alice', 'alice', 'unused', 'unused', Date.now());
  const run = (id, action, args) => executeAssistantCommand(db, 'alice', { action, args }, 'Asia/Riyadh', id, id);
  assert.deepEqual(run('subjects-empty', 'list_subjects', {}).context.shownSubjects, []);
  run('subject', 'create_subject', { name: 'математика' });
  assert.deepEqual(run('subjects', 'list_subjects', {}).context.shownSubjects, ['Математика']);
  run('other-subject', 'create_subject', { name: 'Физика' });
  run('show-subjects', 'list_subjects', {});
  const last = assistantConfirmation('Удали последний из них');
  const confirmation = run('delete-last', last.action, last.args);
  assert.equal(confirmation.pendingDeletion.entity, 'subjects');
  run('confirm-last', 'confirm_delete', {});
  assert.deepEqual(getState(db, 'alice').subjects.map(({ name }) => name), ['Математика']);
  run('goal', 'update_subject', { name: 'Математика', weeklyGoalMinutes: '180' });
  assert.equal(getState(db, 'alice').subjects[0].weeklyGoalMinutes, 180);
  run('note', 'write_day_note', { date: '2026-11-29', mode: 'append', content: 'проверка' });
  assert.equal(run('read-note', 'read_day_note', { date: '2026-11-29' }).message, 'Проверка');
  assert.equal(run('open-todo', 'open_screen', { screen: 'todo' }).clientRoute, '/todo');
  run('create-series', 'create_event', { title: 'Повтор', start: '2026-11-27T10:00',
    end: '2026-11-27T11:00', repeat: 'daily', until: '2026-11-29' });
  const series = getState(db, 'alice').events;
  assert.equal(series.length, 3);
  assert.equal(new Set(series.map((event) => event.recurrenceId)).size, 1);
  run('resize-series', 'update_event', { title: 'Повтор', date: '2026-11-28',
    end: '2026-11-28T11:30', scope: 'following' });
  assert.deepEqual(getState(db, 'alice').events.map((event) => event.end.slice(11, 16)).sort(),
    ['08:00', '08:30', '08:30']);
  run('delete-series', 'delete_event', { title: 'Повтор', scope: 'series' });
  run('confirm-series', 'confirm_delete', {});
  assert.deepEqual(getState(db, 'alice').events, []);
  const args = { title: 'Решить задачу', scheduledDate: '2026-11-29', dueDate: '2026-11-30' };
  assert.deepEqual(run('todo', 'create_todo', args), run('todo', 'create_todo', args));
  assert.equal(getState(db, 'alice').todos.length, 1);
  assert.equal(getAssistantHistory(db, 'alice', 'Asia/Riyadh').at(-1).args.title, args.title);
  assert.deepEqual(getAssistantHistory(db, 'bob', 'Asia/Riyadh'), []);
  assert.throws(() => executeAssistantCommand(db, 'alice', null, 'Asia/Riyadh', 'todo', 'different'),
    { status: 409 });
  const visible = run('open-list', 'list_todos', { quadrant: 'all', status: 'open', scheduledDate: args.scheduledDate });
  assert.equal(visible.list.items.length, 1);
  assert.equal(visible.list.items[0].color, null);
  assert.ok(!visible.list.items[0].text.includes(args.scheduledDate));
  const original = getState(db, 'alice').todos[0];
  run('edit', 'update_todo', { title: args.title, estMinutes: '45' });
  const edited = getState(db, 'alice').todos;
  assert.equal(edited.length, 1);
  assert.equal(edited[0].id, original.id);
  assert.equal(edited[0].scheduledDate, original.scheduledDate);
  assert.equal(edited[0].estMinutes, 45);
  run('complete', 'complete_todo', { title: args.title });
  assert.ok(getState(db, 'alice').todos[0].completedAt);
  assert.equal(run('remaining', 'list_todos', { quadrant: 'all', status: 'open' }).list, undefined);
  assert.equal(getState(db, 'alice').todos[0].dueDate, '2026-11-30T15:00:00.000Z');
  run('a', 'create_event', { title: 'Математика', start: '2026-11-29T16:00', end: '2026-11-29T17:00' });
  run('b', 'create_event', { title: 'Английский', start: '2026-11-29T17:00', end: '2026-11-29T17:30' });
  run('swap', 'swap_events', { date: '2026-11-29', first: '1', second: '2' });
  assert.equal(getState(db, 'alice').events.find((event) => event.title === 'Математика').start, '2026-11-29T13:30:00.000Z');
  const deleteRef = assistantConfirmation('Удали это событие.');
  run('schedule-several', 'list_schedule', { date: '2026-11-29' });
  const ambiguous = run('delete-several', deleteRef.action, deleteRef.args);
  assert.equal(ambiguous.pendingDeletion, undefined);
  run('single', 'create_event', { title: 'Физика', start: '2026-11-30T10:00', end: '2026-11-30T11:00' });
  run('schedule-one', 'list_schedule', { date: '2026-11-30' });
  const pending = run('delete-one', deleteRef.action, deleteRef.args);
  assert.equal(getState(db, 'alice').events.find((event) => event.id === pending.pendingDeletion.references[0].id).title, 'Физика');
  run('confirm', 'confirm_delete', {});
  assert.equal(getState(db, 'alice').events.length, 2);
  const deleteTodos = assistantConfirmation('Удали их всех.');
  const listed = run('list-todos', 'list_todos', { quadrant: 'neither' });
  assert.equal(listed.todoReferences.length, 1);
  const pendingTodos = run('delete-todos', deleteTodos.action, deleteTodos.args);
  assert.equal(pendingTodos.pendingDeletion.references.length, 1);
  assert.equal(getState(db, 'alice').todos.length, 1);
  run('confirm-todos', 'confirm_delete', {});
  assert.equal(getState(db, 'alice').todos.length, 0);
  run('duplicate-a', 'create_todo', { title: 'Заметки', estMinutes: '30' });
  run('duplicate-b', 'create_todo', { title: 'Заметки', estMinutes: '60' });
  const ambiguousTodo = run('ambiguous-todo', 'delete_todo', { title: 'Заметки' });
  assert.equal(ambiguousTodo.todoReferences.length, 2);
  assert.equal(ambiguousTodo.pendingDeletion, undefined);
  const ordinal = assistantConfirmation('Удали первое');
  const chosen = run('delete-first-todo', ordinal.action, ordinal.args);
  assert.equal(chosen.pendingDeletion.references[0].id, ambiguousTodo.todoReferences[0].id);
  run('confirm-first-todo', 'confirm_delete', {});
  const remaining = getState(db, 'alice').todos;
  assert.equal(remaining.length, 1);
  assert.equal(remaining[0].id, ambiguousTodo.todoReferences[1].id);
  assert.equal(getState(db, 'alice').events.length, 2);
});

test('offers task choices for a partial title and resumes the original edit by number', async (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'cdmm-assistant-'));
  const db = openDb(dir);
  t.after(() => { db.close(); rmSync(dir, { recursive: true, force: true }); });
  db.prepare('INSERT INTO users VALUES (?, ?, ?, ?, ?)').run('alice', 'alice', 'unused', 'unused', Date.now());
  const timeZone = 'Asia/Riyadh';
  const run = (id, action, args) => executeAssistantCommand(db, 'alice', { action, args }, timeZone, id, id);
  run('math', 'create_todo', { title: 'Подготовить доклад по математике' });
  run('english', 'create_todo', { title: 'Выучить английские слова' });
  const suggestion = run('edit', 'update_todo', { title: 'Доклад по математике', estMinutes: '60' });
  assert.match(suggestion.list.items[0].text, /Подготовить доклад/);
  assert.ok(getState(db, 'alice').todos.every((todo) => todo.estMinutes == null));
  const history = getAssistantHistory(db, 'alice', timeZone);
  const choice = await interpretAssistantCommand({ text: 'Первую', timeZone }, { history, key: '' });
  assert.deepEqual(choice.args, { estMinutes: '60', targetIndex: '1' });
  run('choice', choice.action, choice.args);
  const tasks = getState(db, 'alice').todos;
  assert.equal(tasks.find((todo) => todo.id === suggestion.todoReferences[0].id).estMinutes, 60);
  assert.ok(tasks.find((todo) => todo.title.includes('английские')).estMinutes == null);
});

test('clarification cannot ask for a deletion confirmation', (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'cdmm-assistant-clarify-'));
  const db = openDb(dir);
  t.after(() => { db.close(); rmSync(dir, { recursive: true, force: true }); });
  db.prepare('INSERT INTO users VALUES (?, ?, ?, ?, ?)').run('alice', 'alice', 'unused', 'unused', Date.now());
  const result = executeAssistantCommand(db, 'alice', {
    action: 'clarify', args: { detail: 'Вы подтверждаете?' },
  }, 'Asia/Riyadh', 'request', 'Удали событие');
  assert.equal(result.message, 'Не удалось разобрать команду. Укажи действие и название задачи, события или предмета.');
  assert.equal(result.pendingDeletion, undefined);
});

test('a time-specific question keeps only matching calendar events and tasks', async (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'cdmm-assistant-'));
  const db = openDb(dir);
  t.after(() => { db.close(); rmSync(dir, { recursive: true, force: true }); });
  db.prepare('INSERT INTO users VALUES (?, ?, ?, ?, ?)').run('alice', 'alice', 'unused', 'unused', Date.now());
  const timeZone = 'Asia/Riyadh';
  const date = '2026-11-29';
  const run = (id, action, args) => executeAssistantCommand(db, 'alice', { action, args }, timeZone, id, id);
  run('morning', 'create_event', { title: 'Завтрак', start: date + 'T09:00', end: date + 'T09:30' });
  run('lesson', 'create_event', { title: 'Урок', start: date + 'T11:00', end: date + 'T12:00' });
  const ask = (text, name, args) => interpretAssistantCommand({ text, timeZone }, {
    key: 'test',
    now: new Date(date + 'T06:00:00Z'),
    request: async () => Response.json({ choices: [{ message: { tool_calls: [{
      function: { name, arguments: JSON.stringify(args) },
    }] } }] }),
  });
  const command = await ask('Какой эвент у меня на 11:00?', 'list_schedule', { date });
  const result = run('eleven', command.action, command.args);
  assert.equal(result.message, 'Урок 11:00–12:00');
  assert.ok(result.eventReference);
  assert.deepEqual(result.context.shownEvents.map(({ title }) => title), ['Урок']);
  assert.match(run('empty', 'list_schedule', { date, time: '11:30' }).message, /нет/);
  assert.equal(run('active', 'list_schedule', { date, time: '11:30', timeMatch: 'active' }).message, result.message);
  assert.equal(run('free', 'find_free_time', { date, from: '10:00', to: '13:00', durationMinutes: '60' }).message,
    'Свободное время: 10:00–11:00, 12:00–13:00');
  run('task-first', 'create_todo', { title: 'Доклад', estMinutes: '45' });
  run('task-slot', 'plan_todo', { start: date + 'T11:00' });
  run('task-second', 'create_todo', { title: 'Сдать эссе', dueDate: date + 'T11:00' });
  const planned = await ask('Какая задача у меня на 11:00?', 'list_todos', { scheduledDate: date });
  const task = run('planned-query', planned.action, planned.args);
  assert.equal(task.message, 'Доклад, 45 мин, в календаре 11:00–11:45');
  assert.ok(task.todoReference);
  assert.match(run('finish-it', 'complete_todo', {}).message, /Доклад/);
  assert.match(run('reopen-it', 'reopen_todo', {}).message, /Доклад/);
  const deadline = await ask('Какую задачу надо сдать к 11:00?', 'list_todos', {});
  assert.match(run('deadline-query', deadline.action, deadline.args).message, /^Сдать эссе/);
  assert.deepEqual(run('date-query', 'list_todos', { scheduledDate: date }).context.args, { scheduledDate: date });
});

test('next event skips an ongoing event and can find the next date', async (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'cdmm-assistant-'));
  const db = openDb(dir);
  t.after(() => { db.close(); rmSync(dir, { recursive: true, force: true }); });
  db.prepare('INSERT INTO users VALUES (?, ?, ?, ?, ?)').run('alice', 'alice', 'unused', 'unused', Date.now());
  const text = 'Какое у меня событие следующее по расписанию?';
  const timeZone = 'Asia/Riyadh';
  const command = await interpretAssistantCommand({ text, timeZone }, { key: '' });
  assert.equal(command.action, 'next_event');
  const run = (id, action, args) => executeAssistantCommand(db, 'alice', { action, args }, timeZone, id, id);
  assert.match(run('empty', command.action, command.args).message, /Предстоящих событий.*нет/);
  const format = new Intl.DateTimeFormat('sv-SE', {
    timeZone, dateStyle: 'short', timeStyle: 'short',
  });
  const now = Date.now();
  run('ongoing', 'create_event', { title: 'Текущее', start: format.format(now - 3600000).replace(' ', 'T'),
    end: format.format(now + 3600000).replace(' ', 'T') });
  const tomorrow = format.format(now + 86400000).slice(0, 10);
  run('later', 'create_event', { title: 'Позднее', start: tomorrow + 'T15:00', end: tomorrow + 'T16:00' });
  run('next', 'create_event', { title: 'Следующее', start: tomorrow + 'T11:00', end: tomorrow + 'T12:00' });
  const result = run('query', command.action, command.args);
  assert.match(result.message, /Следующее 11:00–12:00/);
  assert.deepEqual(result.context.shownEvents, [{ title: 'Следующее', date: tomorrow, time: '11:00' }]);
  assert.ok(result.eventReference);
});

test('an explicit focus session command starts the named subject', async (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'cdmm-assistant-'));
  const db = openDb(dir);
  t.after(() => { db.close(); rmSync(dir, { recursive: true, force: true }); });
  db.prepare('INSERT INTO users VALUES (?, ?, ?, ?, ?)').run('alice', 'alice', 'unused', 'unused', Date.now());
  const text = 'Запусти сессию русский язык.';
  const timeZone = 'Asia/Riyadh';
  const options = { key: '' };
  const command = await interpretAssistantCommand({ text, timeZone }, options);
  assert.deepEqual(command, { action: 'focus_start', args: { subject: 'русский язык' }, usage: null });
  const run = (id, action, args) => executeAssistantCommand(db, 'alice', { action, args }, timeZone, id, id);
  assert.match(run('missing', command.action, command.args).message, /нет предметов/);
  assert.equal(getState(db, 'alice').settings?.data?.activeSession, undefined);
  run('create', 'create_subject', { name: 'Русский язык' });
  assert.equal(run('start', command.action, command.args).message, 'Фокус-сессия начата');
  const state = getState(db, 'alice');
  assert.equal(state.settings.data.activeSession.subjectId, state.subjects[0].id);
  run('finish', 'focus_finish', {});
  run('second-subject', 'create_subject', { name: 'Русская литература' });
  run('unrelated', 'create_subject', { name: 'Физика' });
  const suggestions = run('suggest', 'focus_start', { subject: 'русскому языку' });
  assert.deepEqual(suggestions.context.shownSubjects, ['Русский язык', 'Русская литература']);
  assert.equal(getState(db, 'alice').settings.data.activeSession, null);
  for (const text of ['1', 'первый', 'Русский язык']) {
    const followup = await interpretAssistantCommand({ text, timeZone }, {
      ...options, history: getAssistantHistory(db, 'alice', timeZone),
    });
    assert.equal(followup.action, 'choose_record');
    assert.equal(followup.args.selection, suggestions.context.recordChoices[0].selection);
  }
  const resume = await interpretAssistantCommand({ text: 'Русский язык', timeZone }, {
    ...options, history: getAssistantHistory(db, 'alice', timeZone),
  });
  assert.equal(run('picked-subject', resume.action, resume.args).message, 'Фокус-сессия начата');
  assert.equal(getState(db, 'alice').settings.data.activeSession.subjectId, state.subjects[0].id);
});

test('ambiguous mutations offer numbered choices and retain the original edit or deletion', async (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'cdmm-assistant-'));
  const db = openDb(dir);
  t.after(() => { db.close(); rmSync(dir, { recursive: true, force: true }); });
  db.prepare('INSERT INTO users VALUES (?, ?, ?, ?, ?)').run('alice', 'alice', 'unused', 'unused', Date.now());
  const timeZone = 'Asia/Riyadh';
  const run = (id, action, args) => executeAssistantCommand(db, 'alice', { action, args }, timeZone, id, id);
  const pick = async (id, text) => {
    const command = await interpretAssistantCommand({ text, timeZone }, {
      key: '', history: getAssistantHistory(db, 'alice', timeZone),
    });
    return run(id, command.action, command.args);
  };
  run('first', 'create_event', { title: 'Тренировка утром', start: '2026-11-29T09:00', end: '2026-11-29T10:00' });
  run('second', 'create_event', { title: 'Тренировка вечером', start: '2026-11-29T18:00', end: '2026-11-29T19:00' });
  const eventOptions = run('edit', 'update_event', { title: 'Тренировка', durationMinutes: '30' });
  assert.equal(eventOptions.list.items.length, 2);
  assert.ok(getState(db, 'alice').events.every(({ start, end }) => Date.parse(end) - Date.parse(start) === 3600000));
  assert.match((await pick('event-choice', 'Тренировка вечером')).message, /Обновлено/);
  const events = getState(db, 'alice').events;
  assert.equal(events.find(({ title }) => title.endsWith('вечером')).end, '2026-11-29T15:30:00.000Z');
  run('subject-a', 'create_subject', { name: 'Русский язык' });
  run('subject-b', 'create_subject', { name: 'Русская литература' });
  const subjects = run('subject-delete', 'delete_subject', {});
  assert.equal(subjects.list.items.length, 2);
  assert.equal(getState(db, 'alice').subjects.length, 2);
  const pending = await pick('subject-choice', 'второй');
  assert.equal(pending.pendingDeletion.entity, 'subjects');
  assert.equal(getState(db, 'alice').subjects.length, 2);
  run('reject', 'cancel_delete', {});
  assert.equal(getState(db, 'alice').subjects.length, 2);
  run('todo-a', 'create_todo', { title: 'Конспект' });
  run('todo-b', 'create_todo', { title: 'Доклад' });
  const command = await interpretAssistantCommand({ text: 'Удали задачу', timeZone }, {
    key: 'test', history: getAssistantHistory(db, 'alice', timeZone),
    request: async () => Response.json({ choices: [{ message: { tool_calls: [{
      function: { name: 'delete_todo', arguments: '{}' },
    }] } }] }),
  });
  const tasks = executeAssistantCommand(db, 'alice', command, timeZone, 'task-delete', 'Удали задачу');
  assert.equal(tasks.list.items.length, 2);
  assert.equal(tasks.pendingDeletion, undefined);
  assert.match((await pick('task-choice', 'Конспект')).message, /Удалить задачу «Конспект»/);
  assert.equal(getState(db, 'alice').todos.length, 2);
});

test('creates a named event with a start time supplied immediately or after clarification', async (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'cdmm-assistant-'));
  const db = openDb(dir);
  t.after(() => { db.close(); rmSync(dir, { recursive: true, force: true }); });
  db.prepare('INSERT INTO users VALUES (?, ?, ?, ?, ?)').run('alice', 'alice', 'unused', 'unused', Date.now());
  const timeZone = 'Asia/Riyadh';
  const original = 'поставь завтра эвент Тренировка';
  const now = new Date('2026-11-29T22:00:00Z');
  const direct = await interpretAssistantCommand({ text: original + ' на 14:00', timeZone }, { now });
  executeAssistantCommand(db, 'alice', { action: 'clarify', args: { detail: 'time' } }, timeZone, 'ask', original);
  const history = getAssistantHistory(db, 'alice', timeZone);
  const reply = await interpretAssistantCommand({ text: 'на 14:00', timeZone }, { now, history });
  assert.deepEqual(reply, direct);
  assert.equal(reply.args.title, 'Тренировка');
  executeAssistantCommand(db, 'alice', reply, timeZone, 'answer', 'на 14:00');
  const [event] = getState(db, 'alice').events;
  assert.equal(event.start, '2026-12-01T11:00:00.000Z');
  assert.equal(event.end, '2026-12-01T12:00:00.000Z');
});
