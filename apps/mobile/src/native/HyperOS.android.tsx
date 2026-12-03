import { requireNativeView } from "expo";
import type { ColorValue, ViewProps } from "react-native";

export type HyperSwitchViewProps = ViewProps & {
  readonly value: boolean;
  readonly enabled: boolean;
  readonly dark: boolean;
  readonly colors?: {
    readonly checkedTrack?: string;
    readonly checkedThumb?: string;
    readonly uncheckedTrack?: string;
    readonly uncheckedThumb?: string;
  };
};

export type HyperLoadingViewProps = ViewProps & {
  readonly color?: ColorValue;
  readonly size: number;
  readonly dark: boolean;
};

export type HyperGlassIconButtonViewProps = ViewProps & {
  readonly size: number;
  readonly dark: boolean;
  readonly enabled: boolean;
  readonly revealed?: boolean;
  readonly onPress?: () => void;
};

export type HyperTopBarMaterialViewProps = ViewProps & {
  readonly progress: number;
  readonly dark: boolean;
  readonly contentHeight: number;
};

export const HyperTopBarMaterialView = requireNativeView<HyperTopBarMaterialViewProps>(
  "T3HyperOS",
  "HyperTopBarMaterialView",
);

export type HyperFloatingGlassViewProps = ViewProps & {
  readonly dark: boolean;
  readonly cornerRadius: number;
  readonly shadowInset: number;
};

export const HyperFloatingGlassView = requireNativeView<HyperFloatingGlassViewProps>(
  "T3HyperOS",
  "HyperFloatingGlassView",
);

export const HyperGlassIconButtonView = requireNativeView<HyperGlassIconButtonViewProps>(
  "T3HyperOS",
  "HyperGlassIconButtonView",
);

export type HyperDialogViewProps = ViewProps & {
  readonly show: boolean;
  readonly title?: string;
  readonly message?: string;
  readonly actions: ReadonlyArray<{ readonly text: string; readonly style: string }>;
  readonly dark: boolean;
  readonly inputValue?: string;
  readonly inputPlaceholder?: string;
  readonly onAction: (event: {
    readonly nativeEvent: { readonly index: number; readonly value?: string };
  }) => void;
  readonly onDismiss: () => void;
};

export const HyperDialogView = requireNativeView<HyperDialogViewProps>(
  "T3HyperOS",
  "HyperDialogView",
);

export type HyperMenuViewProps = ViewProps & {
  readonly visible: boolean;
  readonly anchorX: number;
  readonly anchorY: number;
  readonly anchorWidth: number;
  readonly anchorHeight: number;
  readonly items: ReadonlyArray<{
    readonly title: string;
    readonly subtitle?: string;
    readonly selected: boolean;
    readonly destructive: boolean;
    readonly disabled: boolean;
    readonly submenu: boolean;
  }>;
  readonly backTitle?: string;
  readonly dark: boolean;
  readonly onMenuSelect: (event: { readonly nativeEvent: { readonly index: number } }) => void;
  readonly onMenuDismiss: () => void;
};

export const HyperMenuView = requireNativeView<HyperMenuViewProps>("T3HyperOS", "HyperMenuView");

export const HyperSwitchView = requireNativeView<HyperSwitchViewProps>(
  "T3HyperOS",
  "HyperSwitchView",
);

export const HyperLoadingView = requireNativeView<HyperLoadingViewProps>(
  "T3HyperOS",
  "HyperLoadingView",
);
