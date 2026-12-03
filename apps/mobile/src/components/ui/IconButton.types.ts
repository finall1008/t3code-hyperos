import type { AppSymbolName } from "./AppSymbol";

export interface IconButtonProps {
  readonly accessibilityLabel: string;
  readonly icon: AppSymbolName;
  readonly onPress?: () => void;
  readonly disabled?: boolean;
  readonly selected?: boolean;
  readonly variant?: "standard" | "primary" | "tonal" | "danger";
  readonly tintColorClassName?: string;
  /** Android only. */
  readonly iconScale?: number;
  /** Android only: TeakUI's glass circle, as on HyperOS top bars. */
  readonly glass?: boolean;
  /** Android, with `glass`: whether the circle shows. HyperOS fades it in once content scrolls under. */
  readonly glassRevealed?: boolean;
}
