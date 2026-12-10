// Uploads the `dist` export's bundles and source maps to Sentry (run after `eas update`).
//
// Wraps `sentry-expo-upload-sourcemaps`, which runs `@sentry/cli/bin/sentry-cli` through
// spawnSync without a shell. That file is a Node script, so on Windows the spawn fails with
// ENOENT. On Windows this points SENTRY_CLI_EXECUTABLE at the native sentry-cli.exe from
// @sentry/cli's per-platform package instead; elsewhere the default works as is.
// Run: node scripts/upload-sourcemaps.mjs [dist] (needs SENTRY_AUTH_TOKEN, SENTRY_ORG,
// SENTRY_PROJECT: `pnpm sentry:sourcemaps` loads them from EAS).
import { spawnSync } from 'node:child_process';
import { createRequire } from 'node:module';

// Resolve each package from the one that depends on it, as Node would at runtime.
const fromMobile = createRequire(import.meta.url);
const fromReactNative = createRequire(fromMobile.resolve('@sentry/react-native/package.json'));
const uploadCli = fromReactNative.resolve('@sentry/expo-upload-sourcemaps/cli.js');

const env = { ...process.env };

if (process.platform === 'win32' && !env.SENTRY_CLI_EXECUTABLE) {
  // @sentry/cli names its Windows packages win32-x64, win32-arm64 and win32-i686.
  const arch = process.arch === 'ia32' ? 'i686' : process.arch;
  const fromUploadCli = createRequire(uploadCli);
  const fromSentryCli = createRequire(fromUploadCli.resolve('@sentry/cli/package.json'));
  try {
    env.SENTRY_CLI_EXECUTABLE = fromSentryCli.resolve(
      `@sentry/cli-win32-${arch}/bin/sentry-cli.exe`,
    );
  } catch {
    console.error(
      `Could not find @sentry/cli-win32-${arch}: run pnpm install, or set SENTRY_CLI_EXECUTABLE to sentry-cli.exe.`,
    );
    process.exit(1);
  }
}

const outputDir = process.argv[2] ?? 'dist';
const result = spawnSync(process.execPath, [uploadCli, outputDir], { env, stdio: 'inherit' });
if (result.error) {
  console.error('Failed to run sentry-expo-upload-sourcemaps:', result.error);
  process.exit(1);
}
process.exit(result.status ?? 1);
