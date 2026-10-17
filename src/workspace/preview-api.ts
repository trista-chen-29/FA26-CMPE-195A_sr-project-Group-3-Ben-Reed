import type { CatchApi } from '../shared/api';
import {
  fail,
  ok,
  parse,
  PreferencesPatch,
  type Result,
} from '../shared/contracts';
import { createMockApi } from '../shared/mock-api';
import { sampleLecture } from './fixtures';

export const consentStorageKey = 'catch-workspace-consent-v1';

export function unwrap<T>(result: Result<T>): T {
  if (!result.ok) throw new Error(result.error.message);
  return result.value;
}

export function createPreviewApi(): CatchApi {
  const mock = createMockApi();
  const {
    audio: _audio,
    transcript: _transcript,
    tasks: _tasks,
    ...summary
  } = sampleLecture;
  // Read-only fixtures; the preview never calls audio or recording mutations.
  return {
    ...mock,
    async listRecordings() {
      return ok([summary]);
    },
    async getRecording(id) {
      return id === sampleLecture.id
        ? ok(sampleLecture)
        : mock.getRecording(id);
    },
    async getPreferences() {
      try {
        const preferences = unwrap(await mock.getPreferences());
        return ok({
          ...preferences,
          consentAccepted:
            localStorage.getItem(consentStorageKey) === 'accepted',
        });
      } catch {
        return fail('STORAGE_FAILED', 'Recording consent could not be loaded.');
      }
    },
    async setPreferences(patch) {
      const result = parse(PreferencesPatch, patch);
      if (!result.ok) return result;
      if (patch.consentAccepted !== undefined) {
        try {
          localStorage.setItem(
            consentStorageKey,
            patch.consentAccepted ? 'accepted' : 'declined',
          );
        } catch {
          return fail(
            'STORAGE_FAILED',
            'Consent could not be saved. Please retry before recording.',
          );
        }
      }
      return mock.setPreferences(patch);
    },
  };
}

let previewApi: CatchApi | undefined;
export function getWorkspaceApi(): CatchApi {
  return window.api ?? (previewApi ??= createPreviewApi());
}
