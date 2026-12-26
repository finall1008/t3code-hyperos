// Single release channel build: prerelease/nightly channel is disabled.
export function isNightlyDesktopVersion(_version: string): boolean {
  return false;
}
