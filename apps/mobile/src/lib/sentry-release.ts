/**
 * Sentry release and dist in the format the native SDK used to set
 * (`<applicationId>@<version>+<build>`, dist = build), so events keep grouping by release
 * now that the native SDK is off. Source maps are matched by debug ID, not by release.
 * Nothing when a part is unknown (web, tests): Sentry then sends the event without one.
 */
export function sentryRelease(
  applicationId: string | null,
  version: string | null,
  build: string | null,
): { release: string; dist: string } | Record<string, never> {
  if (!applicationId || !version || !build) return {};
  return { release: `${applicationId}@${version}+${build}`, dist: build };
}
