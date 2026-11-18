import { readFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { expect, it } from 'vitest';
import { macSigningOptions } from './macos-signing';

it.each(['catch', 'Catch', 'Study Space'])(
  'keeps microphone access after naming the app %s',
  (name) => {
    const sign = macSigningOptions('-');
    const app = `/tmp/build/${name}.app`;
    const main = sign.optionsForFile(app);
    const helper = sign.optionsForFile(
      `${app}/Contents/Frameworks/${name} Helper.app`,
    );
    expect(main.entitlements).toBe(helper.entitlements);
    expect(readFileSync(main.entitlements!, 'utf8')).toContain(
      '<key>com.apple.security.device.audio-input</key>',
    );
  },
);

it('resolves the entitlement file independently of the working directory', () => {
  const before = process.cwd();
  try {
    process.chdir(os.tmpdir());
    const { entitlements } =
      macSigningOptions('-').optionsForFile('/tmp/Catch.app');
    expect(entitlements).toBe(
      path.join(import.meta.dirname, 'entitlements.mac.plist'),
    );
    expect(readFileSync(entitlements!, 'utf8')).toContain('<plist');
  } finally {
    process.chdir(before);
  }
});

it.each(['Renderer', 'GPU', 'Plugin'])(
  'preserves upstream %s helper entitlements',
  (kind) => {
    const file = `/tmp/Catch.app/Contents/Frameworks/Catch Helper (${kind}).app`;
    expect(macSigningOptions('-').optionsForFile(file)).not.toHaveProperty(
      'entitlements',
    );
    expect(
      macSigningOptions('Developer ID Application: Test').optionsForFile(file),
    ).not.toHaveProperty('entitlements');
  },
);

it('does not assign microphone entitlements to a framework', () => {
  const file =
    '/tmp/Catch.app/Contents/Frameworks/Electron Framework.framework';
  expect(macSigningOptions('-').optionsForFile(file)).not.toHaveProperty(
    'entitlements',
  );
});

it('recognizes the main app even when its source directory ends in .app', () => {
  expect(
    macSigningOptions('-').optionsForFile('/tmp/project.app/out/Catch.app'),
  ).toHaveProperty('entitlements');
});

it('keeps local ad-hoc builds separate from hardened certificate signing', () => {
  const local = macSigningOptions('-');
  expect(local.identityValidation).toBe(false);
  expect(local.continueOnError).toBe(false);
  expect(local.optionsForFile('/tmp/Catch.app')).toMatchObject({
    hardenedRuntime: false,
    timestamp: 'none',
  });
  const certificate = macSigningOptions('Developer ID Application: Test');
  expect(certificate.identityValidation).toBe(true);
  expect(certificate.continueOnError).toBe(false);
  const options = certificate.optionsForFile('/tmp/Catch.app');
  expect(options.hardenedRuntime).toBe(true);
  expect(options).not.toHaveProperty('timestamp');
  expect(readFileSync(options.entitlements!, 'utf8')).not.toContain(
    'disable-library-validation',
  );
});
