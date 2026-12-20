import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { resolve } from 'node:path';

const rootDir = process.cwd();
const venvUvicorn = resolve(rootDir, 'backend', '.venv', 'bin', 'uvicorn');
const uvicornCmd = existsSync(venvUvicorn) ? venvUvicorn : 'uvicorn';

console.log('[BidGuard AI] Đang khởi động đồng thời dịch vụ xử lý nền (8000) và giao diện web (5173)...');

const backend = spawn(
  uvicornCmd,
  ['backend.main:app', '--reload', '--port', '8000'],
  { cwd: rootDir, stdio: 'inherit' }
);

const frontend = spawn(
  process.platform === 'win32' ? 'npx.cmd' : 'npx',
  ['vite', '--port', '5173'],
  { cwd: rootDir, stdio: 'inherit' }
);

const shutdown = (signal) => {
  backend.kill(signal);
  frontend.kill(signal);
  process.exit(0);
};

process.on('SIGINT', () => shutdown('SIGINT'));
process.on('SIGTERM', () => shutdown('SIGTERM'));

backend.on('exit', (code) => {
  if (code && code !== 0) {
    console.error(`[BidGuard AI] Dịch vụ xử lý nền dừng với mã lỗi ${code}`);
  }
});

frontend.on('exit', (code) => {
  backend.kill('SIGTERM');
  process.exit(code ?? 0);
});
