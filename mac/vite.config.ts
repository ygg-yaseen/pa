import { defineConfig } from 'vite';

/** Packs PA's server and its libraries into one file, so the Mac app works without this folder. */
export default defineConfig({
  publicDir: false,
  ssr: { noExternal: true },
  build: {
    ssr: 'server/index.ts', target: 'node22', emptyOutDir: true,
    rolldownOptions: {
      external: ['@aws-sdk/client-s3'], // named by the Excel library for files kept at Amazon, which PA never opens
      output: { entryFileNames: 'index.mjs', codeSplitting: false },
    },
  },
});
