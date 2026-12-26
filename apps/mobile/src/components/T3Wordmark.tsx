import type { ColorValue } from "react-native";
import Svg, { Circle, Path, Rect } from "react-native-svg";
import { withUniwind } from "uniwind";

const ThemedPath = withUniwind(Path);
const ThemedRect = withUniwind(Rect);

export function T3Wordmark(props: {
  readonly height: number;
  readonly color?: ColorValue;
  readonly colorClassName?: string;
}) {
  const aspectRatio = 28 / 24;
  return (
    <Svg
      accessibilityLabel="HyperCode"
      height={props.height}
      width={props.height * aspectRatio}
      viewBox="0 0 28 24"
    >
      <ThemedPath
        d="M3.5 5.5L11.5 12L3.5 18.5"
        color={props.color}
        colorClassName={props.colorClassName}
        fill="none"
        stroke="currentColor"
        strokeLinecap="round"
        strokeLinejoin="round"
        strokeWidth="3.2"
      />
      <ThemedRect
        x="13"
        y="16"
        width="9.5"
        height="3.2"
        rx="1.6"
        color={props.color}
        colorClassName={props.colorClassName}
        fill="currentColor"
      />
      <Circle cx="23" cy="6" r="2.7" fill="#FF5A1F" />
    </Svg>
  );
}
