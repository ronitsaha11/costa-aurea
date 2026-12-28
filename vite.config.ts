import type { Server } from 'node:http';
import { defineConfig } from 'vitest/config';
import { attachRooms } from './server/attach.ts';

export default defineConfig(({ mode }) => ({
  // Portals serve the game from an unknown sub-folder: every URL must be relative.
  base: './',
  // `npm run dev` and `npm run preview` have race rooms too. Tests start their own.
  plugins: [{ name: 'race-rooms', configureServer(server) { if (server.httpServer) attachRooms(server.httpServer as Server); }, configurePreviewServer(server) { attachRooms(server.httpServer as Server); } }],
  build: {
    outDir: mode === 'production' ? 'dist' : `dist-${mode}`,
    target: 'es2022',
    chunkSizeWarningLimit: 5000,
    rolldownOptions: { output: { codeSplitting: { groups: [{ name: 'physics', test: /rapier/ }, { name: 'three', test: /node_modules[\\/]three/ }] } } },
  },
  // Whole laps are simulated; a busy computer must not turn a good lap into a time-out.
  test: { include: ['tests/**/*.test.ts'], testTimeout: 30_000 },
}));
