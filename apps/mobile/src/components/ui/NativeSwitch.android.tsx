import { NativeThemeHost } from "./NativeThemeHost.android";
import { Pressable, View } from "react-native";
import { HyperSwitchView } from "../../native/HyperOS.android";
import type { ThemedSwitchProps } from "./NativeSwitch.types";

import { useControlTheme } from "./useControlTheme";

/** RN Pressable must own touch: Compose-handled switch taps can activate the parent row instead. */
export function NativeSwitch(props: ThemedSwitchProps) {
  const { colors, colorScheme } = useControlTheme();

  return (
    <Pressable
      disabled={props.disabled}
      onPress={() => props.onValueChange?.(!props.value)}
      accessibilityLabel={props.accessibilityLabel}
      accessibilityHint={props.accessibilityHint}
      accessibilityRole="switch"
      accessibilityState={{ checked: Boolean(props.value), disabled: Boolean(props.disabled) }}
      style={props.style}
      testID={props.testID}
    >
      <View importantForAccessibility="no-hide-descendants" pointerEvents="none">
        <NativeThemeHost ignoreSafeAreaKeyboardInsets style={{ width: 53, height: 48 }}>
          <HyperSwitchView
            style={{ width: 53, height: 48 }}
            value={Boolean(props.value)}
            enabled={!props.disabled}
            dark={colorScheme === "dark"}
            colors={{ checkedTrack: colors["--color-switch-active-track"] }}
          />
        </NativeThemeHost>
      </View>
    </Pressable>
  );
}
