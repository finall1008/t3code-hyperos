export type AndroidNavigationStyle = "one-ui" | "material";

// HyperOS floats its tab bar on every device, so the floating style is the default.
export function resolveAndroidNavigationStyle(
  preference: AndroidNavigationStyle | undefined,
): AndroidNavigationStyle {
  return preference ?? "one-ui";
}
