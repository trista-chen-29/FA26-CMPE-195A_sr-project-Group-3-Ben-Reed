import { EventEmitter } from 'node:events';
import { mkdtemp, readFile, rm, stat, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import type { App } from 'electron';
import { afterEach, describe, expect, it } from 'vitest';

import {
  createDiagnosticLog,
  errorDetails,
  watchProcesses,
} from './diagnostics';
import { StorageError } from './storage/store';

// Synthetic private values that must never reach the log.
const lectureText = 'Midterm moved to Friday';
const userPath = path.join(os.homedir(), 'Lectures', 'week 3.webm');

const directories: string[] = [];
afterEach(async () => {
  await Promise.all(
    directories.splice(0).map((d) => rm(d, { recursive: true, force: true })),
  );
});

async function logFile() {
  const directory = await mkdtemp(path.join(os.tmpdir(), 'catch-diag-'));
  directories.push(directory);
  return path.join(directory, 'catch-diagnostics.log');
}

const lines = async (file: string) =>
  (await readFile(file, 'utf8'))
    .trim()
    .split('\n')
    .map((line) => JSON.parse(line));

describe('createDiagnosticLog', () => {
  it('appends one timestamped JSON line per event', async () => {
    const file = await logFile();
    const log = createDiagnosticLog(file);
    log({ event: 'app.started' });
    log({ event: 'ipc.failed', details: { os: 'ENOSPC', count: 2 } });

    const [first, second] = await lines(file);
    expect(first).toEqual({ t: expect.any(String), event: 'app.started' });
    expect(new Date(first.t).toISOString()).toBe(first.t);
    expect(second).toMatchObject({
      event: 'ipc.failed',
      details: { os: 'ENOSPC', count: 2 },
    });
  });

  it('keeps one older file once the log passes its size limit', async () => {
    const file = await logFile();
    const log = createDiagnosticLog(file, 300);
    for (let index = 0; index < 20; index += 1)
      log({ event: 'segment.saved', details: { index } });

    expect((await stat(file)).size).toBeLessThanOrEqual(300);
    expect((await stat(`${file}.1`)).size).toBeLessThanOrEqual(300);
    await expect(stat(`${file}.2`)).rejects.toThrow();
    expect((await lines(file)).at(-1).details.index).toBe(19);
  });

  it('drops values that could hold lecture content or paths', async () => {
    const file = await logFile();
    const log = createDiagnosticLog(file);
    log({
      event: 'task.saved',
      details: { title: lectureText, file: userPath },
    });
    log({ event: lectureText });

    const text = await readFile(file, 'utf8');
    expect(text).not.toContain('Midterm');
    expect(text).not.toContain('Lectures');
    expect(await lines(file)).toEqual([
      {
        t: expect.any(String),
        event: 'task.saved',
        details: { title: null, file: null },
      },
    ]);
  });

  it('never throws when the log cannot be written', async () => {
    const blocker = await logFile();
    await writeFile(blocker, '');
    const log = createDiagnosticLog(path.join(blocker, 'nested.log'));
    expect(() => log({ event: 'app.started' })).not.toThrow();
  });
});

describe('errorDetails', () => {
  it('keeps the operating system code but not the message or path', async () => {
    const error = await readFile(userPath).catch((caught: unknown) => caught);
    const wrapped = new StorageError(
      'STORAGE_FAILED',
      'Changes could not be saved.',
      {
        cause: error,
      },
    );

    expect(errorDetails(error)).toEqual({
      name: 'Error',
      os: 'ENOENT',
      syscall: 'open',
    });
    expect(errorDetails(wrapped)).toEqual({
      name: 'Error',
      code: 'STORAGE_FAILED',
      os: 'ENOENT',
      syscall: 'open',
    });
    expect(errorDetails(lectureText)).toEqual({ name: 'string' });
  });
});

describe('watchProcesses', () => {
  it('records process and page failures without URLs, paths or messages', async () => {
    const file = await logFile();
    const app = new EventEmitter();
    const contents = new EventEmitter();
    watchProcesses(app as unknown as App, createDiagnosticLog(file));

    app.emit('render-process-gone', {}, contents, {
      reason: 'oom',
      exitCode: 5,
    });
    app.emit(
      'child-process-gone',
      {},
      {
        type: 'GPU',
        reason: 'crashed',
        exitCode: 1,
      },
    );
    app.emit('web-contents-created', {}, contents);
    contents.emit('unresponsive');
    contents.emit('preload-error', {}, userPath, new Error(lectureText));
    contents.emit(
      'did-fail-load',
      {},
      -6,
      'ERR_FILE_NOT_FOUND',
      `file://${userPath}`,
      true,
    );

    const text = await readFile(file, 'utf8');
    expect(text).not.toContain('Midterm');
    expect(text).not.toContain('Lectures');
    expect((await lines(file)).map(({ t: _t, ...rest }) => rest)).toEqual([
      { event: 'renderer.gone', details: { reason: 'oom', exitCode: 5 } },
      {
        event: 'child-process.gone',
        details: { type: 'GPU', reason: 'crashed', exitCode: 1, service: null },
      },
      { event: 'renderer.unresponsive' },
      { event: 'preload.failed', details: { name: 'Error' } },
      {
        event: 'page.load-failed',
        details: {
          errorCode: -6,
          error: 'ERR_FILE_NOT_FOUND',
          mainFrame: true,
        },
      },
    ]);
  });
});
