import { Animated, View } from "react-native";

import { useScaledTextRole } from "../../features/settings/appearance/useScaledTextRole";
import { AppText as Text } from "./AppText";

/** Scroll distance over which the large title collapses into the bar's compact one. */
export const LARGE_TITLE_COLLAPSE_DISTANCE = 56;

/** The bar's compact title fades and lifts in as the large one leaves. */
export function compactTitleCollapseStyle(scrollY: Animated.Value) {
  const range = [LARGE_TITLE_COLLAPSE_DISTANCE * 0.6, LARGE_TITLE_COLLAPSE_DISTANCE];
  return {
    opacity: scrollY.interpolate({ inputRange: range, outputRange: [0, 1], extrapolate: "clamp" }),
    transform: [
      {
        translateY: scrollY.interpolate({
          inputRange: range,
          outputRange: [8, 0],
          extrapolate: "clamp",
        }),
      },
    ],
  };
}

/** The large title lifts, shrinks and fades as the page scrolls under the bar. */
export function largeTitleCollapseStyle(scrollY: Animated.Value) {
  return {
    opacity: scrollY.interpolate({
      inputRange: [0, LARGE_TITLE_COLLAPSE_DISTANCE * 0.75],
      outputRange: [1, 0],
      extrapolate: "clamp",
    }),
    transform: [
      {
        scale: scrollY.interpolate({
          inputRange: [0, LARGE_TITLE_COLLAPSE_DISTANCE],
          outputRange: [1, 0.82],
          extrapolate: "clamp",
        }),
      },
    ],
    transformOrigin: "left bottom",
  };
}

/**
 * HyperOS's page title: a large line that opens the content. Scrolling lifts, shrinks and fades
 * it while the bar's compact title fades in (AndroidScreenHeader reads the same offset).
 */
export function ScreenLargeTitle(props: {
  readonly title: string;
  readonly scrollY?: Animated.Value | undefined;
}) {
  const title = useScaledTextRole("title");
  const size = Math.round((title.fontSize ?? 22) * 1.3);
  const collapse = props.scrollY ? largeTitleCollapseStyle(props.scrollY) : null;
  return (
    <View className="px-3 pb-3 pt-1">
      <Animated.View style={collapse}>
        <Text
          accessibilityRole="header"
          numberOfLines={2}
          className="font-t3-bold text-foreground"
          style={{ fontSize: size, lineHeight: Math.round(size * 1.25) }}
        >
          {props.title}
        </Text>
      </Animated.View>
    </View>
  );
}
