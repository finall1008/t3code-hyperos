export type MobileStageLabel = "Dev" | "Nightly";

// Single release channel build: no Dev/Nightly badge in the mobile header.
export function resolveMobileStageLabel(_appVariant: unknown): MobileStageLabel | null {
  return null;
}
