import type { CatchApi } from '../shared/api';
import {
  fail,
  ok,
  parse,
  PreferencesPatch,
  type Result,
} from '../shared/contracts';
import { createMockApi } from '../shared/mock-api';
import {
  TranscriptionModelId,
  defaultTranscriptionModelId,
} from '../transcription/model-catalog';
import { sampleLecture } from './fixtures';

export const consentStorageKey = 'catch-workspace-consent-v1';
export const liveTranscriptStorageKey = 'catch-workspace-live-transcript-v1';
export const transcriptionModelStorageKey = 'catch-transcription-model-v1';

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
    suggestions: _suggestions,
    ...summary
  } = sampleLecture;
  // The sample lecture is a read-only fixture. Recordings made in the preview
  // go through the same audio API as the real app, held in the mock's memory
  // until reload.
  return {
    ...mock,
    async listRecordings() {
      const recorded = unwrap(await mock.listRecordings());
      return ok(
        [...recorded, summary].sort((a, b) => b.startedAt - a.startedAt),
      );
    },
    async getRecording(id) {
      return id === sampleLecture.id
        ? ok(sampleLecture)
        : mock.getRecording(id);
    },
    async getPreferences() {
      try {
        const preferences = unwrap(await mock.getPreferences());
        const live = localStorage.getItem(liveTranscriptStorageKey);
        return ok({
          ...preferences,
          consentAccepted:
            localStorage.getItem(consentStorageKey) === 'accepted',
          liveTranscript:
            live === null ? preferences.liveTranscript : live === 'on',
          transcriptionModel:
            TranscriptionModelId.safeParse(
              localStorage.getItem(transcriptionModelStorageKey),
            ).data ?? defaultTranscriptionModelId,
        });
      } catch {
        return fail('STORAGE_FAILED', 'Recording consent could not be loaded.');
      }
    },
    async setPreferences(patch) {
      const result = parse(PreferencesPatch, patch);
      if (!result.ok) return result;
      if (result.value.consentAccepted !== undefined) {
        try {
          localStorage.setItem(
            consentStorageKey,
            result.value.consentAccepted ? 'accepted' : 'declined',
          );
        } catch {
          return fail(
            'STORAGE_FAILED',
            'Consent could not be saved. Please retry before recording.',
          );
        }
      }
      if (result.value.liveTranscript !== undefined) {
        try {
          localStorage.setItem(
            liveTranscriptStorageKey,
            result.value.liveTranscript ? 'on' : 'off',
          );
        } catch {
          return fail(
            'STORAGE_FAILED',
            'The live captions setting could not be saved.',
          );
        }
      }
      if (result.value.transcriptionModel !== undefined) {
        try {
          localStorage.setItem(
            transcriptionModelStorageKey,
            result.value.transcriptionModel,
          );
        } catch {
          return fail(
            'STORAGE_FAILED',
            'Transcription model could not be saved. Please retry.',
          );
        }
      }
      return mock.setPreferences(result.value);
    },
  };
}

let previewApi: CatchApi | undefined;
export function getWorkspaceApi(): CatchApi {
  return window.api ?? (previewApi ??= createPreviewApi());
}
