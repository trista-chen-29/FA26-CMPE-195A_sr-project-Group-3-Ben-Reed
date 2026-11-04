import { z } from 'zod';

export const transcriptionModelIds = [
  'onnx-community/whisper-base.en',
  'onnx-community/whisper-tiny.en',
] as const;

export const TranscriptionModelId = z.enum(transcriptionModelIds);
export type TranscriptionModelId = z.infer<typeof TranscriptionModelId>;

export type TranscriptionModel = {
  id: TranscriptionModelId;
  name: string;
  summary: string;
  downloadSummary: string;
};

export const transcriptionModels = [
  {
    id: 'onnx-community/whisper-base.en',
    name: 'Whisper Base English',
    summary: 'Recommended balance of transcription quality and speed.',
    downloadSummary: 'Approximately 80–210 MB, depending on your hardware.',
  },
  {
    id: 'onnx-community/whisper-tiny.en',
    name: 'Whisper Tiny English',
    summary: 'Faster and lighter, with lower transcription accuracy.',
    downloadSummary: 'Approximately 44–123 MB, depending on your hardware.',
  },
] as const satisfies readonly TranscriptionModel[];

export const defaultTranscriptionModelId: TranscriptionModelId =
  'onnx-community/whisper-base.en';

export function getTranscriptionModel(
  id: TranscriptionModelId,
): TranscriptionModel {
  return transcriptionModels.find((model) => model.id === id)!;
}
