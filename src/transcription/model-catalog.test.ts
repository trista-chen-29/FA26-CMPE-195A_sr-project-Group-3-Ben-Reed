import { describe, expect, it } from 'vitest';
import {
  TranscriptionModelId,
  defaultTranscriptionModelId,
  getTranscriptionModel,
  transcriptionModelIds,
  transcriptionModels,
} from './model-catalog';

describe('transcription model catalog', () => {
  it('allows only the two reviewed local model identifiers', () => {
    expect(transcriptionModelIds).toEqual([
      'onnx-community/whisper-base.en',
      'onnx-community/whisper-tiny.en',
    ]);
    expect(
      TranscriptionModelId.safeParse('someone/arbitrary-model').success,
    ).toBe(false);
  });

  it('uses Whisper Base English as the default', () => {
    expect(defaultTranscriptionModelId).toBe('onnx-community/whisper-base.en');
    expect(getTranscriptionModel(defaultTranscriptionModelId).name).toBe(
      'Whisper Base English',
    );
  });

  it('provides one display entry for every allowlisted identifier', () => {
    expect(transcriptionModels.map(({ id }) => id)).toEqual(
      transcriptionModelIds,
    );
    expect(new Set(transcriptionModels.map(({ id }) => id)).size).toBe(
      transcriptionModels.length,
    );
    expect(
      transcriptionModels.every((model) =>
        model.downloadSummary.includes('MB'),
      ),
    ).toBe(true);
  });
});
