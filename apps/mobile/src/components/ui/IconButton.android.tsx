import type { IconButtonProps } from "./IconButton.types";
import { NativeThemeHost } from "./NativeThemeHost.android";
import {
  FilledIconButton,
  FilledTonalIconButton,
  IconButton as ComposeIconButton,
} from "@expo/ui/jetpack-compose";
import { semantics, size } from "@expo/ui/jetpack-compose/modifiers";
import { View } from "react-native";

import { useControlTheme } from "./useControlTheme";
import { useAndroidControlSizing } from "./useAndroidControlSizing";
import { SymbolView } from "./AppSymbol";
import { HyperGlassIconButtonView } from "../../native/HyperOS.android";

// TeakChromeDefaults' top bar: 40dp glass circles with an 8dp gap inside 48dp touch slots.
const GLASS_BUTTON_SIZE = 40;
const GLASS_ITEM_GAP = 8;
/** Room past the 48dp touch slot so each glass circle keeps an 8dp shadow margin on every side. */
export const GLASS_BUTTON_SHADOW_OVERFLOW = 4;

export function IconButton(props: IconButtonProps) {
  const { colors, colorScheme } = useControlTheme();
  const { iconSize, buttonSize } = useAndroidControlSizing();
  const variant = props.variant ?? "standard";
  const glassSize = Math.max(GLASS_BUTTON_SIZE, buttonSize - GLASS_ITEM_GAP);
  const glassHostSize = buttonSize + 2 * GLASS_BUTTON_SHADOW_OVERFLOW;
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
  // Expo's semantics modifier has no selected state, so React Native labels toggles.
  const toggle = props.selected !== undefined;
  const dimensions = size(buttonSize, buttonSize);
  return (
    <View
      {...(toggle && {
        accessible: true,
        accessibilityLabel: props.accessibilityLabel,
        accessibilityRole: "button",
        accessibilityState: { disabled: Boolean(props.disabled), selected: props.selected },
        accessibilityActions: [{ name: "activate" }],
        onAccessibilityAction: () => {
          if (!props.disabled) props.onPress?.();
        },
      })}
      style={{ width: buttonSize, height: buttonSize }}
    >
      <View
        collapsable={false}
        importantForAccessibility={props.glass || toggle ? "no-hide-descendants" : "auto"}
        style={
          props.glass
            ? {
                position: "absolute",
                top: -GLASS_BUTTON_SHADOW_OVERFLOW,
                left: -GLASS_BUTTON_SHADOW_OVERFLOW,
                width: glassHostSize,
                height: glassHostSize,
              }
            : undefined
        }
      >
        {props.glass ? (
          <NativeThemeHost
            ignoreSafeAreaKeyboardInsets
            style={{ width: glassHostSize, height: glassHostSize }}
          >
            <HyperGlassIconButtonView
              style={{ width: glassHostSize, height: glassHostSize }}
              size={glassSize}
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
              modifiers={
                toggle
                  ? [dimensions]
                  : [dimensions, semantics({ contentDescription: props.accessibilityLabel })]
              }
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
      <View
        importantForAccessibility="no-hide-descendants"
        pointerEvents="none"
        className="absolute inset-0 items-center justify-center"
      >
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
