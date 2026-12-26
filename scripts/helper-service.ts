/**
 * Makes the LeadForge helper start by itself whenever you're logged in to this Mac
 * (and restart if it ever stops).
 *
 *   npm run helper:install     turn it on (and start it now)
 *   npm run helper:uninstall   turn it off
 *   npm run helper:status      is it running? shows the last few log lines
 */
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const LABEL = 'com.leadforge.hermes-helper';
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const PLIST = path.join(os.homedir(), 'Library', 'LaunchAgents', `${LABEL}.plist`);
const LOG = path.join(ROOT, 'data', 'hermes-helper.log');
const domain = `gui/${process.getuid!()}`;

const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
const launchctl = (...args: string[]) => {
  try {
    return execFileSync('/bin/launchctl', args, { stdio: ['ignore', 'pipe', 'pipe'] }).toString();
  } catch (err) {
    return (err as { stderr?: Buffer }).stderr?.toString() ?? String(err);
  }
};

const isLoaded = () => /state = /.test(launchctl('print', `${domain}/${LABEL}`));
const sleep = (ms: number) => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);

function install() {
  const tsx = path.join(ROOT, 'node_modules', 'tsx', 'dist', 'cli.mjs');
  if (!fs.existsSync(tsx)) throw new Error('Run `npm install` in ~/leadforge first.');
  const pathDirs = [path.join(os.homedir(), '.local', 'bin'), '/opt/homebrew/bin', '/usr/local/bin', '/usr/bin', '/bin', '/usr/sbin', '/sbin'];
  const env: Record<string, string> = { PATH: pathDirs.join(':'), HOME: os.homedir() };
  if (process.env.LEADFORGE_URL) env.LEADFORGE_URL = process.env.LEADFORGE_URL;
  const plist = `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>Label</key><string>${LABEL}</string>
  <key>ProgramArguments</key>
  <array>
    <string>${esc(process.execPath)}</string>
    <string>${esc(tsx)}</string>
    <string>${esc(path.join(ROOT, 'scripts', 'hermes-helper.ts'))}</string>
  </array>
  <key>WorkingDirectory</key><string>${esc(ROOT)}</string>
  <key>EnvironmentVariables</key>
  <dict>
${Object.entries(env).map(([k, v]) => `    <key>${k}</key><string>${esc(v)}</string>`).join('\n')}
  </dict>
  <key>RunAtLoad</key><true/>
  <key>KeepAlive</key><true/>
  <key>ThrottleInterval</key><integer>30</integer>
  <key>ProcessType</key><string>Background</string>
  <key>StandardOutPath</key><string>${esc(LOG)}</string>
  <key>StandardErrorPath</key><string>${esc(LOG)}</string>
</dict>
</plist>
`;
  fs.mkdirSync(path.dirname(PLIST), { recursive: true });
  fs.mkdirSync(path.dirname(LOG), { recursive: true });
  // Replace any older copy, and wait until it has fully stopped (starting too soon fails quietly).
  launchctl('bootout', `${domain}/${LABEL}`);
  for (let i = 0; i < 50 && isLoaded(); i++) sleep(100);
  fs.writeFileSync(PLIST, plist);
  for (let attempt = 0; attempt < 3 && !isLoaded(); attempt++) {
    if (attempt) sleep(1000);
    launchctl('bootstrap', domain, PLIST);
  }
  if (!isLoaded()) throw new Error('macOS wouldn’t start the helper. Try `npm run helper:install` again.');
  console.log(`The LeadForge helper is on. It starts by itself when you log in to this Mac.\nLog: ${LOG}`);
}

function uninstall() {
  launchctl('bootout', `${domain}/${LABEL}`);
  if (fs.existsSync(PLIST)) fs.unlinkSync(PLIST);
  console.log('The LeadForge helper is off and won’t start with your Mac.');
}

function status() {
  const info = launchctl('print', `${domain}/${LABEL}`);
  const running = /state = running/.test(info);
  console.log(fs.existsSync(PLIST) ? `Helper is installed and ${running ? 'running' : 'NOT running'}.` : 'Helper is not installed.');
  if (fs.existsSync(LOG)) console.log('\nLast log lines:\n' + fs.readFileSync(LOG, 'utf8').trim().split('\n').slice(-8).join('\n'));
}

const cmd = process.argv[2];
if (cmd === 'install') install();
else if (cmd === 'uninstall') uninstall();
else if (cmd === 'status') status();
else console.log('Use: install | uninstall | status');
