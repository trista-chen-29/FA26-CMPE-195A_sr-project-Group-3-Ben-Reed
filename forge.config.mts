import type { ForgeConfig } from '@electron-forge/shared-types';
import path from 'node:path';
import electronChecksums from 'electron/checksums.json' with { type: 'json' };
import { MakerSquirrel } from '@electron-forge/maker-squirrel';
import { MakerZIP } from '@electron-forge/maker-zip';
import { MakerDeb } from '@electron-forge/maker-deb';
import { MakerRpm } from '@electron-forge/maker-rpm';
import { VitePlugin } from '@electron-forge/plugin-vite';
import { FusesPlugin } from '@electron-forge/plugin-fuses';
import { FuseV1Options, FuseVersion } from '@electron/fuses';

const config: ForgeConfig = {
  packagerConfig: {
    asar: true,
    // Use the installed release's checksums so cached builds work offline.
    download: { checksums: electronChecksums },
    appBundleId: 'com.electron.catch',
    // Local test builds still need a valid final signature after plist/fuse edits.
    // Ad-hoc signing provides no Developer ID or notarization for distribution.
    osxSign: {
      identity: '-',
      identityValidation: false,
      continueOnError: false,
      strictVerify: true,
      optionsForFile: (filePath) => ({
        timestamp: 'none',
        hardenedRuntime: true,
        entitlements: path.resolve(
          'build',
          filePath.endsWith('/catch.app') ||
            filePath.endsWith('/catch Helper.app')
            ? 'entitlements.mac.plist'
            : 'entitlements.mac.helper.plist',
        ),
      }),
    },
    // macOS refuses microphone access (and may crash the app) without it.
    extendInfo: {
      NSMicrophoneUsageDescription:
        'Catch records lectures on this device so it can transcribe them locally.',
    },
  },
  rebuildConfig: {},
  makers: [
    new MakerSquirrel({}),
    new MakerZIP({}, ['darwin']),
    new MakerRpm({}),
    new MakerDeb({}),
  ],
  plugins: [
    new VitePlugin({
      // `build` can specify multiple entry builds, which can be Main process, Preload scripts, Worker process, etc.
      // If you are familiar with Vite configuration, it will look really familiar.
      build: [
        {
          // `entry` is just an alias for `build.lib.entry` in the corresponding file of `config`.
          entry: 'src/main.ts',
          config: 'vite.main.config.mts',
          target: 'main',
        },
        {
          entry: 'src/preload.ts',
          config: 'vite.preload.config.mts',
          target: 'preload',
        },
      ],
      renderer: [
        {
          name: 'main_window',
          config: 'vite.renderer.config.mts',
        },
      ],
    }),
    // Fuses are used to enable/disable various Electron functionality
    // at package time, before code signing the application
    new FusesPlugin({
      version: FuseVersion.V1,
      [FuseV1Options.RunAsNode]: false,
      [FuseV1Options.EnableCookieEncryption]: true,
      [FuseV1Options.EnableNodeOptionsEnvironmentVariable]: false,
      [FuseV1Options.EnableNodeCliInspectArguments]: false,
      [FuseV1Options.EnableEmbeddedAsarIntegrityValidation]: true,
      [FuseV1Options.OnlyLoadAppFromAsar]: true,
    }),
  ],
};

export default config;
