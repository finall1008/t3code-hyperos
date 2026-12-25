import { createContext, use, useState, type ComponentProps } from "react";
import {
  Animated,
  Platform,
  type NativeScrollEvent,
  type NativeSyntheticEvent,
} from "react-native";
import { ScreenLargeTitle } from "./ScreenLargeTitle";
import { cn } from "../../lib/cn";
import { NativeScrollView as ScrollView } from "../../native/NativeScrollViewMarker";

export const ScreenScrollViewBottomInset = createContext(0);

/**
 * Android HyperOS pages float their header over the content: the scroll view starts under the
 * header, opens with the page's large title, and reports whether content has scrolled beneath.
 */
export interface ScreenHeaderOverlay {
  readonly topInset: number;
  readonly largeTitle?: string;
  readonly onScrolledChange: (scrolled: boolean) => void;
  /** Driven natively by the scroll offset; the large title collapses into the bar with it. */
  readonly scrollY?: Animated.Value;
}
export const ScreenHeaderOverlayContext = createContext<ScreenHeaderOverlay | null>(null);
/** A floating header that its caller built (such as a thread's) reads its scroll state here. */
export const FloatingHeaderScrolledContext = createContext<boolean | undefined>(undefined);
/** The floating page's scroll offset, for the bar's compact title to fade in as the large one leaves. */
export const FloatingHeaderScrollContext = createContext<Animated.Value | null>(null);
/**
 * The screen's surface class. UIKit's scroll-edge material under the header takes the scroll
 * view's own color; a clear scroll view gets the system's near-white bar over the screen's surface.
 */
export const ScreenScrollViewSurface = createContext<string | undefined>(undefined);

function createOverlayScrollTracker() {
  let lastOverlay: ScreenHeaderOverlay | null = null;
  let lastScrolled: boolean | null = null;
  return (overlay: ScreenHeaderOverlay | null, y: number) => {
    if (!overlay) return;
    const nextScrolled = y > 4;
    if (lastOverlay !== overlay || lastScrolled !== nextScrolled) {
      lastOverlay = overlay;
      lastScrolled = nextScrolled;
      overlay.onScrolledChange(nextScrolled);
    }
  };
}

export function ScreenScrollView(props: ComponentProps<typeof ScrollView>) {
  const bottomInset = use(ScreenScrollViewBottomInset);
  const surface = use(ScreenScrollViewSurface);
  const overlay = Platform.OS === "android" ? use(ScreenHeaderOverlayContext) : null;
  const contentContainerStyle = [
    props.contentContainerStyle,
    Platform.OS === "android" && {
      width: "100%" as const,
      maxWidth: 720,
      alignSelf: "center" as const,
    },
    overlay && { paddingTop: overlay.topInset },
  ];
  const children = (
    <>
      {overlay?.largeTitle ? (
        <ScreenLargeTitle title={overlay.largeTitle} scrollY={overlay.scrollY} />
      ) : null}
      {props.children}
    </>
  );
  const [trackOverlayScroll] = useState(createOverlayScrollTracker);
  const reportScroll = (event: NativeSyntheticEvent<NativeScrollEvent>) => {
    trackOverlayScroll(overlay, event.nativeEvent.contentOffset.y);
    props.onScroll?.(event);
  };

  if (overlay?.scrollY) {
    // Android only: a plain ScrollView there, animated so the title collapses on the UI thread.
    return (
      <Animated.ScrollView
        {...props}
        scrollEventThrottle={props.scrollEventThrottle ?? 16}
        onScroll={Animated.event([{ nativeEvent: { contentOffset: { y: overlay.scrollY } } }], {
          useNativeDriver: true,
          listener: reportScroll,
        })}
        contentContainerStyle={contentContainerStyle}
      >
        {children}
      </Animated.ScrollView>
    );
  }

  return (
    <ScrollView
      {...props}
      {...(overlay
        ? { scrollEventThrottle: props.scrollEventThrottle ?? 16, onScroll: reportScroll }
        : null)}
      // iOS renders the refresh control as the first child; an empty slot keeps the content
      // from remounting (and interrupting native animations) when a screen toggles refresh.
      refreshControl={
        Platform.OS === "ios" ? (props.refreshControl ?? <></>) : props.refreshControl
      }
      className={Platform.OS === "ios" && surface ? cn(surface, props.className) : props.className}
      contentInset={
        Platform.OS === "ios" && bottomInset > 0
          ? { ...props.contentInset, bottom: (props.contentInset?.bottom ?? 0) + bottomInset }
          : props.contentInset
      }
      contentContainerStyle={contentContainerStyle}
    >
      {children}
    </ScrollView>
  );
}
