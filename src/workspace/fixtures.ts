import type { Recording } from '../shared/contracts';

// Synthetic content only. These fixtures use #1's shared recording/task shapes.
export const sampleLecture: Recording = {
  id: 'sample-recording-0001',
  title: 'Introduction to algorithms',
  startedAt: Date.UTC(2026, 9, 8, 21),
  timeZone: 'America/Los_Angeles',
  durationMs: 48 * 60 * 1000,
  status: 'ready',
  error: null,
  revision: 0,
  audio: { mimeType: 'audio/webm', byteLength: 0 },
  transcript:
    'An algorithm is a sequence of steps that solves a problem. Compare algorithms by how their time and space requirements grow with the input.\n\nA linear search visits each item. Binary search repeatedly halves a sorted list. Consider the trade-off between readability and performance.\n\nFor next class, read chapter 3 and work through the sorting examples. Submit your comparison of the two search algorithms by October 16.',
  suggestions: { pending: [], answered: [] },
  tasks: [
    {
      id: 'sample-task-0001',
      title: 'Read chapter 3',
      completed: false,
      deadline: null,
      origin: 'extracted',
    },
    {
      id: 'sample-task-0002',
      title: 'Compare linear and binary search',
      completed: false,
      deadline: { date: '2026-10-16', time: null },
      origin: 'extracted',
    },
  ],
};
