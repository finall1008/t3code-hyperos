import type { IconButtonProps } from "./IconButton.types";
import { NativeThemeHost } from "./NativeThemeHost.android";
import {
  FilledIconButton,
  FilledTonalIconButton,
  IconButton as ComposeIconButton,
} from "@expo/ui/jetpack-compose";
import { size } from "@expo/ui/jetpack-compose/modifiers";
import { View } from "react-native";

import { useControlTheme } from "./useControlTheme";
import { useAndroidControlSizing } from "./useAndroidControlSizing";
import { SymbolView } from "./AppSymbol";
import { HyperGlassIconButtonView } from "../../native/HyperOS.android";

// TeakChromeDefaults' top button: a 40dp circle inside the 48dp touch target.
const GLASS_BUTTON_SIZE = 40;
const GLASS_SHADOW_ROOM = 6;

export function IconButton(props: IconButtonProps) {
  const { colors, colorScheme } = useControlTheme();
  const { iconSize, buttonSize } = useAndroidControlSizing();
  const variant = props.variant ?? "standard";
  // Parent Compose slots clip to this view, so the glass shadow needs room inside it.
  const outerSize = props.glass ? buttonSize + 2 * GLASS_SHADOW_ROOM : buttonSize;
  const Component =
    variant === "standard"
      ? ComposeIconButton
      : variant === "tonal"
        ? FilledTonalIconButton
        : FilledIconButton;
  const containerColor =
    variant === "primary"
      ? colors["--color-primary"]
      : variant === "danger"
        ? colors["--color-danger"]
        : colors["--color-secondary"];
  const iconTint = props.disabled
    ? "accent-icon-subtle"
    : variant === "primary"
      ? "accent-primary-foreground"
      : variant === "danger"
        ? "accent-danger-foreground"
        : variant === "tonal"
          ? "accent-secondary-foreground"
          : (props.tintColorClassName ?? "accent-foreground");
  return (
    <View
      accessible
      accessibilityLabel={props.accessibilityLabel}
      accessibilityRole="button"
      accessibilityState={{ disabled: Boolean(props.disabled), selected: props.selected }}
      accessibilityActions={[{ name: "activate" }]}
      onAccessibilityAction={() => {
        if (!props.disabled) props.onPress?.();
      }}
      style={{ width: outerSize, height: outerSize }}
    >
      <View importantForAccessibility="no-hide-descendants">
        {props.glass ? (
          <NativeThemeHost
            ignoreSafeAreaKeyboardInsets
            style={{ width: outerSize, height: outerSize }}
          >
            <HyperGlassIconButtonView
              style={{ width: outerSize, height: outerSize }}
              size={GLASS_BUTTON_SIZE}
              dark={colorScheme === "dark"}
              enabled={!props.disabled}
              revealed={props.glassRevealed ?? true}
              onPress={() => props.onPress?.()}
            />
          </NativeThemeHost>
        ) : (
          <NativeThemeHost
            ignoreSafeAreaKeyboardInsets
            style={{ width: buttonSize, height: buttonSize }}
          >
            <Component
              onClick={props.onPress}
              enabled={!props.disabled}
              modifiers={[size(buttonSize, buttonSize)]}
              colors={
                variant === "standard"
                  ? undefined
                  : { containerColor, disabledContainerColor: colors["--color-subtle-strong"] }
              }
            >
              {null}
            </Component>
          </NativeThemeHost>
        )}
      </View>
      {/* Keep RN SVG measurement outside Compose; the native button owns touch and ripple. */}
      <View pointerEvents="none" className="absolute inset-0 items-center justify-center">
        <SymbolView
          name={props.icon === "ellipsis" ? { ios: "ellipsis", android: "more_vert" } : props.icon}
          size={iconSize * (props.iconScale ?? 1)}
          tintColorClassName={iconTint}
          type="monochrome"
        />
      </View>
    </View>
  );
}
