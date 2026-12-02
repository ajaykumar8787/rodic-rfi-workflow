import { execSync, spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

const isWin = process.platform === 'win32';
const npmCmd = isWin ? 'npm.cmd' : 'npm';

const backendDist = path.resolve(process.cwd(), 'backend', 'dist', 'index.js');
const frontendDist = path.resolve(process.cwd(), 'frontend', 'dist', 'index.html');

if (!fs.existsSync(backendDist)) {
  console.log('[start] Building backend...');
  execSync(`${npmCmd} --prefix backend run build`, { stdio: 'inherit' });
}

if (!fs.existsSync(frontendDist)) {
  console.log('[start] Building frontend...');
  execSync(`${npmCmd} --prefix frontend run build`, { stdio: 'inherit' });
}

console.log('[start] Launching Rodic RFI server on http://localhost:3001 ...');
const server = spawn(process.execPath, [backendDist], {
  stdio: 'inherit',
  env: { ...process.env, NODE_ENV: 'production' },
});

server.on('exit', (code) => process.exit(code ?? 0));
