import { defineConfig } from 'vitest/config';

// Tests run without Electron, a microphone or a Whisper download.
export default defineConfig({
  test: {
    projects: [
      {
        test: {
          name: 'node',
          include: ['src/**/*.test.ts', 'build/**/*.test.ts'],
          environment: 'node',
        },
      },
      {
        test: {
          name: 'dom',
          include: ['src/**/*.test.tsx'],
          environment: 'happy-dom',
          globals: true, // lets Testing Library unmount between tests
        },
      },
    ],
  },
});
