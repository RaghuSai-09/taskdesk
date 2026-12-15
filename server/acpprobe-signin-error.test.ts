// An agent's own sign-in check (Kiro: `whoami`) that cannot start, is killed or prints past the cap is an error with
// its own words, not "Not signed in" (acpprobe.ts probeNow). A check that ends by itself with an error code still
// means "Not signed in", whatever it prints.
import { test, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'td-acpprobe-signin-'));
process.env.TASKDESK_DATA = path.join(dir, 'data');
fs.mkdirSync(process.env.TASKDESK_DATA, { recursive: true });
process.env.TASKDESK_MOBILE = '0';
delete process.env.TASKDESK_MODE;
// Node itself stands in for kiro-cli (runs the same on every platform); the "sign-in check" is a script for it.
process.env.TASKDESK_ACP_KIRO_BIN = process.execPath;

const { acpRun, probe, forgetProbe } = await import('./acpprobe.ts');
const { agentSpec } = await import('./acpagents.ts');
after(() => fs.rmSync(dir, { recursive: true, force: true }));
beforeEach(() => {
  process.env.TASKDESK_ACP_KIRO_BIN = process.execPath;
  forgetProbe('kiro');
});

const kiro = agentSpec('kiro')!;
const script = (s: string) => ['-e', s];
const check = (s: string) => ({ ...kiro, status: script(s) });

test('a sign-in check that ends with an error code means "Not signed in", whatever it prints', async () => {
  const r = await probe(check('console.log("{\\"error\\":\\"no session\\"}"); process.exit(1)'), null);
  assert.equal(r.ok, false);
  assert.equal(r.signedOut, true);
  forgetProbe('kiro');
  const words = await probe(check('console.log("Not logged in"); process.exit(1)'), null);
  assert.equal(words.signedOut, true);
});

test('a sign-in check that cannot start is an error, not a sign-out', async () => {
  process.env.TASKDESK_ACP_KIRO_BIN = path.join(dir, 'no-such-kiro-cli');
  const r = await probe(check('process.exit(0)'), null);
  assert.equal(r.ok, false);
  assert.ok(!r.signedOut, 'a check that never ran is not "Not signed in"');
  assert.match(r.error ?? '', /not installed/);
});

test('a sign-in check that prints past the output cap is an error, not a sign-out', async () => {
  // 2 MB without an end (the cap is 1 MB): the check is killed there.
  const r = await probe(check('process.stdout.write("boom ".repeat(400_000)); setInterval(() => {}, 1000)'), null);
  assert.equal(r.ok, false);
  assert.ok(!r.signedOut, 'a check cut off at the cap is not "Not signed in"');
  assert.match(r.error ?? '', /^boom/);
});

// Windows has no signals: a process that kills itself there ends with exit code 1 like any error.
test('a sign-in check killed by a signal is an error, not a sign-out', { skip: process.platform === 'win32' ? 'no signals on Windows' : false }, async () => {
  const r = await probe(check('process.stderr.write("boom: the check crashed\\n"); process.kill(process.pid, "SIGKILL")'), null);
  assert.equal(r.ok, false);
  assert.ok(!r.signedOut, 'a crashed check is not "Not signed in"');
  assert.match(r.error ?? '', /boom: the check crashed/);
});

test('a sign-in check that hangs past its time says it timed out, not that it ended with an error code', async () => {
  const r = await acpRun(kiro, null, script('setInterval(() => {}, 1000)'), 200);
  assert.equal(r.ok, false);
  assert.equal(r.timedOut, true);
});
