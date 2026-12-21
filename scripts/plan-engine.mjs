import { readFile } from 'node:fs/promises';
import { createServer } from 'vite';

const args = process.argv.slice(2);
if (args.length !== 1) {
  console.error('Usage: pnpm engine:plan <snapshot.json>');
  process.exitCode = 1;
} else {
  let server;
  try {
    const input = JSON.parse(await readFile(args[0], 'utf8'));
    server = await createServer({
      configFile: false,
      appType: 'custom', optimizeDeps: { noDiscovery: true },
      server: { middlewareMode: true, ws: false, hmr: false, watch: null },
    });
    const { evaluateEngine } = await server.ssrLoadModule('/packages/engine-core/src/index.ts');
    console.log(JSON.stringify(evaluateEngine(input), null, 2));
  } catch (error) {
    if (error instanceof RangeError || error instanceof SyntaxError) {
      console.error('Invalid engine snapshot. Check the dates, dose limits, and approved routine.');
    } else {
      console.error('Could not read the snapshot or evaluate the engine.');
    }
    process.exitCode = 1;
  } finally {
    await server?.close();
  }
}
