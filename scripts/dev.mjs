// Starts the Vite dev server, then opens the game in Electron.
import { createServer } from 'vite';
import { spawn } from 'node:child_process';
import electronPath from 'electron';

// If 5173 is taken (another dev server), use the next free port: Electron is handed whichever URL we get.
const server = await createServer({ server: { strictPort: false } });
await server.listen();
const url = server.resolvedUrls.local[0];
console.log(`Vite dev server: ${url}`);

const child = spawn(electronPath, ['.'], {
  stdio: 'inherit',
  env: { ...process.env, VITE_DEV_SERVER_URL: url },
});
child.on('close', async (code) => {
  await server.close();
  process.exit(code ?? 0);
});
