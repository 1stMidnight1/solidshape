import path from 'node:path';
import { defineConfig } from 'vite';

/** The same code once more for the MCP server, which runs it without a browser. */
export default defineConfig({
  publicDir: false,
  ssr: { noExternal: true },
  build: {
    ssr: true,
    outDir: path.join(process.env.SOLIDSHAPE_DIST || 'dist', 'mcp'),
    emptyOutDir: true,
    copyPublicDir: false,
    rollupOptions: {
      input: { main: 'src/mcp/main.ts', tools: 'src/mcp/tools.ts' },
      output: { entryFileNames: '[name].mjs', chunkFileNames: '[name].mjs' },
    },
  },
});
