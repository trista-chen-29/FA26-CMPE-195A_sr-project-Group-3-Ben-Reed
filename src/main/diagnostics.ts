// The private diagnostic log (#10). Main and renderer events share one shape
// of short tokens and numbers, so transcript text, task titles, audio and file
// paths cannot reach the file.
import { appendFileSync, renameSync, statSync } from 'node:fs';
import type { App } from 'electron';

import { DiagnosticEvent } from '../shared/contracts';
import { StorageError } from './storage/store';

export type DiagnosticLog = (event: DiagnosticEvent) => void;
type Details = NonNullable<DiagnosticEvent['details']>;

export const MAX_LOG_BYTES = 512 * 1024;

const fits = (key: string, value: unknown) =>
  DiagnosticEvent.safeParse({ event: 'check', details: { [key]: value } })
    .success;

// A value that does not fit is dropped, never rewritten to fit: rewriting
// would let "Thank you all" through as "Thank_you_all".
const safeDetails = (details: Details): Details =>
  Object.fromEntries(
    Object.entries(details)
      .filter(([key]) => fits(key, null))
      .map(([key, value]) => [key, fits(key, value) ? value : null]),
  );

/**
 * Appends one JSON line per event. Past `maxBytes` the file becomes `.1`,
 * replacing the older one, so the log stays under twice that size.
 */
export function createDiagnosticLog(
  file: string,
  maxBytes = MAX_LOG_BYTES,
): DiagnosticLog {
  return (event) => {
    const valid = DiagnosticEvent.safeParse({
      ...event,
      details: event.details && safeDetails(event.details),
    });
    if (!valid.success) return;
    const line = `${JSON.stringify({ t: new Date().toISOString(), ...valid.data })}\n`;
    try {
      // Synchronous, so lines stay in order and reach the disk before a quit.
      const size = statSync(file, { throwIfNoEntry: false })?.size ?? 0;
      if (size > 0 && size + Buffer.byteLength(line) > maxBytes)
        renameSync(file, `${file}.1`);
      appendFileSync(file, line);
    } catch {
      // Diagnostics must never interrupt recording, transcription or saving.
    }
  };
}

/**
 * What an error is, without its message or path: Node puts file paths in both,
 * and other libraries can echo their input.
 */
export function errorDetails(error: unknown): Details {
  const os = (error instanceof StorageError ? error.cause : error) as
    | { code?: unknown; syscall?: unknown }
    | undefined;
  return {
    name: error instanceof Error ? error.name : typeof error,
    ...(error instanceof StorageError && { code: error.code }),
    ...(typeof os?.code === 'string' && { os: os.code }),
    ...(typeof os?.syscall === 'string' && { syscall: os.syscall }),
  };
}

/** Records crashed, hung and failed-to-load processes and pages. */
export function watchProcesses(app: App, log: DiagnosticLog): void {
  app.on('render-process-gone', (_event, _contents, { reason, exitCode }) =>
    log({ event: 'renderer.gone', details: { reason, exitCode } }),
  );
  app.on('child-process-gone', (_event, details) =>
    log({
      event: 'child-process.gone',
      details: {
        type: details.type,
        reason: details.reason,
        exitCode: details.exitCode,
        service: details.serviceName ?? null,
      },
    }),
  );
  app.on('web-contents-created', (_event, contents) => {
    contents.on('unresponsive', () => log({ event: 'renderer.unresponsive' }));
    contents.on('responsive', () => log({ event: 'renderer.responsive' }));
    // Not the preload path: it names the user's folders.
    contents.on('preload-error', (_event, _preloadPath, error) =>
      log({ event: 'preload.failed', details: errorDetails(error) }),
    );
    // Not the URL: a packaged file URL names the user's folders too.
    contents.on(
      'did-fail-load',
      (_event, errorCode, errorDescription, _url, isMainFrame) =>
        log({
          event: 'page.load-failed',
          details: {
            errorCode,
            error: errorDescription,
            mainFrame: isMainFrame,
          },
        }),
    );
  });
}
