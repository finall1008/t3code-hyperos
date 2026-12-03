import { View } from "react-native";

import { HyperFloatingGlassView } from "../../native/HyperOS.android";
import { NativeThemeHost } from "./NativeThemeHost.android";
import { useControlTheme } from "./useControlTheme";

const SHADOW_INSET = 8;

/** The floating tab bar's glass, filling its parent with the given corner radius. */
export function FloatingGlass(props: { readonly cornerRadius: number }) {
  const { colorScheme } = useControlTheme();
  return (
    // Expo UI's Host ignores pointerEvents, and the shadow reaches past the parent's edges.
    <View
      collapsable={false}
      pointerEvents="none"
      style={{
        position: "absolute",
        top: -SHADOW_INSET,
        bottom: -SHADOW_INSET,
        left: -SHADOW_INSET,
        right: -SHADOW_INSET,
      }}
    >
      <NativeThemeHost ignoreSafeAreaKeyboardInsets style={{ width: "100%", height: "100%" }}>
        <HyperFloatingGlassView
          style={{ width: "100%", height: "100%" }}
          dark={colorScheme === "dark"}
          cornerRadius={props.cornerRadius}
          shadowInset={SHADOW_INSET}
        />
      </NativeThemeHost>
    </View>
  );
}
