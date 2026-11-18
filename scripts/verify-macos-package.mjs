// Local ad-hoc package checks used by macOS CI. No launch or capture occurs.
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import {
  mkdtempSync,
  readdirSync,
  rmdirSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import os from 'node:os';
import path from 'node:path';

assert.equal(process.platform, 'darwin', 'Run package verification on macOS');
const requested = process.argv.slice(2);
const packages = requested.length
  ? requested.map((file) => path.resolve(file))
  : readdirSync('out', { withFileTypes: true })
      .filter(
        (entry) =>
          entry.isDirectory() &&
          /-darwin-(arm64|x64|universal)$/.test(entry.name),
      )
      .flatMap((entry) => {
        const directory = path.resolve('out', entry.name);
        return readdirSync(directory)
          .filter((name) => name.endsWith('.app'))
          .map((name) => path.join(directory, name));
      });
assert(packages.length > 0, 'No packaged macOS app found');
const temporary = mkdtempSync(path.join(os.tmpdir(), 'catch-signing-check-'));
const plist = path.join(temporary, 'entitlements.plist');
const audio = 'com.apple.security.device.audio-input';
const library = 'com.apple.security.cs.disable-library-validation';
const unsigned = 'com.apple.security.cs.allow-unsigned-executable-memory';

function readKey(file, key) {
  const result = spawnSync(
    '/usr/libexec/PlistBuddy',
    ['-c', `Print :${key}`, file],
    { encoding: 'utf8' },
  );
  return result.status === 0 ? result.stdout.trim() : null;
}

function checkProcess(bundle, kind) {
  const detail = spawnSync('codesign', ['-dv', bundle], { encoding: 'utf8' });
  assert.equal(detail.status, 0, `Cannot inspect ${kind} signature`);
  assert(
    detail.stderr.includes('Signature=adhoc'),
    `${kind} must be locally signed`,
  );
  assert(
    !/flags=.*\bruntime\b/.test(detail.stderr),
    `${kind} must not enable hardened runtime in local builds`,
  );
  writeFileSync(
    plist,
    execFileSync('codesign', ['-d', '--entitlements', '-', '--xml', bundle], {
      stdio: ['ignore', 'pipe', 'pipe'],
    }),
  );
  if (kind === 'main' || kind === 'general helper') {
    assert.equal(
      readKey(plist, audio),
      'true',
      `${kind} microphone entitlement missing`,
    );
  }
  if (kind === 'Plugin') {
    assert.equal(
      readKey(plist, unsigned),
      'true',
      'Upstream Plugin executable-memory entitlement missing',
    );
    assert.equal(
      readKey(plist, library),
      'true',
      'Upstream Plugin library entitlement missing',
    );
  } else {
    assert.notEqual(
      readKey(plist, library),
      'true',
      `${kind} must not receive a library-validation exception`,
    );
    assert.notEqual(
      readKey(plist, unsigned),
      'true',
      `${kind} must not receive an unsigned-memory exception`,
    );
  }
}

try {
  for (const app of packages) {
    execFileSync('codesign', ['--verify', '--deep', '--strict', app], {
      stdio: 'pipe',
    });
    assert(
      readKey(
        path.join(app, 'Contents', 'Info.plist'),
        'NSMicrophoneUsageDescription',
      ),
      'Microphone usage description missing',
    );
    checkProcess(app, 'main');
    const frameworks = path.join(app, 'Contents', 'Frameworks');
    const found = new Set();
    for (const name of readdirSync(frameworks)) {
      const match = / Helper(?: \((Renderer|GPU|Plugin)\))?\.app$/.exec(name);
      if (!match) continue;
      const kind = match[1] ?? 'general helper';
      checkProcess(path.join(frameworks, name), kind);
      found.add(kind);
    }
    for (const kind of ['general helper', 'Renderer', 'GPU', 'Plugin']) {
      assert(found.has(kind), `Missing ${kind} in package`);
    }
    console.log(
      `Verified local macOS signature, microphone access entitlements and helper policy (${path.basename(app)}).`,
    );
  }
} finally {
  rmSync(plist, { force: true });
  rmdirSync(temporary);
}
