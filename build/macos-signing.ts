import path from 'node:path';

const microphoneEntitlements = path.join(
  import.meta.dirname,
  'entitlements.mac.plist',
);

export function macSigningOptions(identity: string) {
  const adHoc = identity === '-';
  return {
    identity,
    identityValidation: !adHoc,
    continueOnError: false,
    optionsForFile: (filePath: string) => {
      const mainApp =
        filePath.endsWith('.app') && !filePath.includes('.app/Contents/');
      const generalHelper = filePath.endsWith(' Helper.app');
      return {
        // Local signatures have no Team ID. Certificate builds keep the
        // hardened runtime and timestamp required for distribution signing.
        hardenedRuntime: !adHoc,
        ...(adHoc ? { timestamp: 'none' } : {}),
        // Leave Renderer/GPU/Plugin entitlements to the signer's own defaults.
        ...(mainApp || generalHelper
          ? { entitlements: microphoneEntitlements }
          : {}),
      };
    },
  };
}
