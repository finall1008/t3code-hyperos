import { useRoute } from "@react-navigation/native";
import { use, useLayoutEffect, useMemo, useState, type ReactNode } from "react";
import { Animated, Platform, View } from "react-native";

import type { AppBarProps } from "../../../components/ui/AppBar.types";
import { AppBar } from "../../../components/ui/AppBar";
import { ScreenContent as SettingsScreenContent } from "../../../components/ui/ScreenContent";
import { useWorkspaceTabControls } from "../../layout/workspace/WorkspaceTabsContext";
import { useDeviceType } from "../../../native/native-layout-metrics";
import { NativeWorkspaceTabActivityContext } from "../../../native/v5-workspace-context";
import { useCompactWorkspaceTabs } from "../../layout/workspace/useSystemWorkspaceTabBar";
import { useSettingsPageBack } from "../useSettingsPageBack";
import {
  FloatingHeaderScrollContext,
  ScreenHeaderOverlayContext,
  ScreenScrollViewBottomInset,
  ScreenScrollViewSurface,
} from "../../../components/ui/ScreenScrollView";

export { SettingsScreenContent };

export function SettingsScreen(
  props: Pick<
    AppBarProps,
    | "title"
    | "subtitle"
    | "actions"
    | "refresh"
    | "trailing"
    | "search"
    | "menus"
    | "guardBack"
    | "confirm"
  > & {
    readonly children: ReactNode;
    readonly workspaceRoot?: boolean;
  },
) {
  const route = useRoute();
  const workspace = useWorkspaceTabControls();
  const deviceType = useDeviceType();
  const compactTabs = useCompactWorkspaceTabs();
  const back = useSettingsPageBack();
  const cover = deviceType === "duo-folded";
  // Opened as a workspace tab, the Settings list has nothing to go back to.
  const workspaceRoot = props.workspaceRoot || (workspace !== null && route.name === "Settings");

  const surfaceClassName = workspaceRoot || cover ? "bg-screen" : "bg-sheet";

  // HyperOS floats the bar over the page; content scrolls beneath its blur.
  // Inside a workspace tab the workspace bar already floats over this page and owns the inset.
  const outerOverlay = use(ScreenHeaderOverlayContext);
  const floating = Platform.OS === "android" && outerOverlay === null;
  const [headerHeight, setHeaderHeight] = useState(0);
  const [scrolled, setScrolled] = useState(false);
  const [scrollY] = useState(() => new Animated.Value(0));
  const [scrolledInTab, setScrolledInTab] = useState(false);
  const overlay = useMemo(
    () =>
      floating
        ? {
            topInset: headerHeight,
            largeTitle: props.title,
            onScrolledChange: setScrolled,
            scrollY,
          }
        : outerOverlay && {
            ...outerOverlay,
            largeTitle: props.title,
            scrollY,
            onScrolledChange: (next: boolean) => {
              setScrolledInTab(next);
              outerOverlay.onScrolledChange(next);
            },
          },
    [floating, headerHeight, outerOverlay, props.title, scrollY],
  );
  // The workspace bar resets its scrolled state on a tab switch from offsets it records for list
  // tabs only; a settings-style tab restates its own when shown again.
  const tabActive = use(NativeWorkspaceTabActivityContext)?.active ?? true;
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- restores the shared workspace bar's material after this tab is shown again
  useLayoutEffect(() => {
    if (tabActive && !floating) outerOverlay?.onScrolledChange(scrolledInTab);
  }, [tabActive, floating, outerOverlay, scrolledInTab]);

  const appBar = (
    <AppBar
      title={props.title}
      subtitle={props.subtitle}
      actions={props.actions}
      refresh={props.refresh}
      search={props.search}
      trailing={props.trailing}
      menus={props.menus}
      confirm={props.confirm}
      onBack={workspaceRoot ? undefined : back}
      guardBack={props.guardBack}
      hideBottomBorder
      {...(floating ? { floatingScrolled: scrolled } : null)}
    />
  );

  return (
    <View collapsable={false} className={`flex-1 ${surfaceClassName}`}>
      {floating ? null : (
        <FloatingHeaderScrollContext value={overlay ? scrollY : null}>
          {appBar}
        </FloatingHeaderScrollContext>
      )}
      <ScreenHeaderOverlayContext value={overlay}>
        <ScreenScrollViewBottomInset value={deviceType === "pad" || compactTabs ? 80 : 0}>
          <ScreenScrollViewSurface value={surfaceClassName}>
            <SettingsScreenContent avoidsKeyboard={Boolean(props.search)}>
              {props.children}
            </SettingsScreenContent>
          </ScreenScrollViewSurface>
        </ScreenScrollViewBottomInset>
      </ScreenHeaderOverlayContext>
      {floating ? (
        <View
          pointerEvents="box-none"
          style={{ position: "absolute", left: 0, right: 0, top: 0 }}
          onLayout={(event) => setHeaderHeight(event.nativeEvent.layout.height)}
        >
          <FloatingHeaderScrollContext value={scrollY}>{appBar}</FloatingHeaderScrollContext>
        </View>
      ) : null}
    </View>
  );
}
