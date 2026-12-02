import { defineConfig, type Plugin } from 'vite';
import fs from 'node:fs';
import path from 'node:path';
import settings from './settings.json' with { type: 'json' };

/**
 * Dev only: lets the F1 test panel write files into the project folder.
 *   POST /__dev/export        → settings.export.json
 *   POST /__dev/snapshot/N    → snapshots/snapshot-N.json
 *   GET  /__dev/snapshot/N    → that file, or 404
 */
function devFiles(): Plugin {
  return {
    name: 'dev-files',
    configureServer(server) {
      const root = server.config.root;
      server.middlewares.use('/__dev', (req, res) => {
        const send = (code: number, body = '') => {
          res.statusCode = code;
          res.end(body);
        };
        const url = req.url ?? '';
        const snap = /^\/snapshot\/(\d+)$/.exec(url);
        const n = snap ? Number(snap[1]) : 0;
        const snapFile = path.join(root, 'snapshots', `snapshot-${n}.json`);
        if (snap && (n < 1 || n > settings.debug.snapshotSlots)) return send(400, 'bad snapshot slot');
        if (req.method === 'GET' && snap) {
          if (!fs.existsSync(snapFile)) return send(404, 'empty');
          res.setHeader('Content-Type', 'application/json');
          return send(200, fs.readFileSync(snapFile, 'utf8'));
        }
        if (req.method !== 'POST' || (!snap && url !== '/export')) return send(404);
        let body = '';
        req.setEncoding('utf8');
        req.on('data', (c: string) => (body += c));
        req.on('end', () => {
          try {
            JSON.parse(body);
          } catch {
            return send(400, 'not JSON');
          }
          const file = snap ? snapFile : path.join(root, 'settings.export.json');
          fs.mkdirSync(path.dirname(file), { recursive: true });
          fs.writeFileSync(file + '.tmp', body);
          fs.renameSync(file + '.tmp', file);
          send(200, path.relative(root, file));
        });
      });
    },
  };
}

/** Ships the font license (M12: Rubik and JetBrains Mono are OFL) next to the built game. */
function fontLicense(): Plugin {
  return {
    name: 'font-license',
    generateBundle() {
      this.emitFile({ type: 'asset', fileName: 'OFL.txt', source: fs.readFileSync('OFL.txt', 'utf8') });
    },
  };
}

export default defineConfig({
  base: './',
  plugins: [devFiles(), fontLicense()],
  server: { port: 5173, strictPort: true },
  build: { outDir: 'dist', chunkSizeWarningLimit: 2000 },
});
