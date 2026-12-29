import { useGT } from "gt-react-native";
import { Box, Icon, RNHostView } from "@expo/ui/jetpack-compose";
import { size } from "@expo/ui/jetpack-compose/modifiers";
import type { MenuAction } from "@react-native-menu/menu";
import {
  createContext,
  use,
  useLayoutEffect,
  useMemo,
  useState,
  useSyncExternalStore,
  type ReactNode,
} from "react";
import { Animated, Pressable, View } from "react-native";

import { NativeWorkspaceTabActivityContext } from "../../native/v5-workspace-context";
import { AndroidAnchoredMenu } from "./AndroidAnchoredMenu.android";
import { AndroidHeaderIconButton } from "./AndroidScreenHeader.android";
import { GLASS_BUTTON_SHADOW_OVERFLOW } from "./IconButton.android";
import { AppText } from "./AppText";
import { NativeAppBar } from "./NativeAppBar.android";
import { NativeThemeHost } from "./NativeThemeHost.android";
import { ScreenHeaderOverlayContext } from "./ScreenScrollView";
import { compactTitleCollapseStyle } from "./ScreenLargeTitle";
import { HyperTopBarMaterialView } from "../../native/HyperOS.android";
import {
  useWorkspaceTabControls,
  useWorkspaceTabsSelector,
} from "../../features/layout/workspace/WorkspaceTabsContext";
import { useControlTheme } from "./useControlTheme";
import { useToolbarLayout } from "./useToolbarLayout";

const SEARCH_ICON = require("../../../assets/icons/search.xml");
const FILTER_ICON = require("../../../assets/icons/filter.xml");
const FILTER_FILLED_ICON = require("../../../assets/icons/filter-filled.xml");
// Material TopAppBar: 48dp icon buttons, the last one 4dp from the end.
const ACTION_SIZE = 48;
const ACTION_END_INSET = 4;

export interface WorkspaceAppBarProps {
  readonly title: string;
  readonly titleContent?: ReactNode;
  /** Set when the tab opens with a large title: the bar's title arrives as that one collapses. */
  readonly titleScrollY?: Animated.Value | null;
  readonly search?: {
    readonly accessibilityLabel: string;
    readonly active: boolean;
    readonly field: ReactNode;
    readonly onOpen: () => void;
    readonly onClose: () => void;
  };
  /** Stays trailing while searching, so it never moves and still narrows the results. */
  readonly filter?: {
    readonly accessibilityLabel: string;
    readonly customized: boolean;
    readonly actions: MenuAction[];
    readonly onSelect: (id: string) => void;
  };
}

const scrollSourceKeys = new WeakMap<Animated.Value, string>();
let nextScrollSourceKey = 0;
function scrollSourceKey(value: Animated.Value) {
  let key = scrollSourceKeys.get(value);
  if (key === undefined) {
    key = String(++nextScrollSourceKey);
    scrollSourceKeys.set(value, key);
  }
  return key;
}

function createWorkspaceAppBarStore() {
  let owner: object | null = null;
  let content: WorkspaceAppBarProps | null = null;
  const listeners = new Set<() => void>();
  const emit = () => {
    for (const listener of listeners) listener();
  };
  return {
    subscribe: (listener: () => void) => {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    get: () => content,
    set: (nextOwner: object, next: WorkspaceAppBarProps) => {
      owner = nextOwner;
      content = next;
      emit();
    },
    clear: (previousOwner: object) => {
      if (owner !== previousOwner) return;
      owner = null;
      content = null;
      emit();
    },
  };
}

const WorkspaceAppBarStoreContext = createContext<ReturnType<
  typeof createWorkspaceAppBarStore
> | null>(null);

/**
 * Hosts one app bar above a set of workspace tab panes, so a tab switch swaps the bar's contents
 * instead of mounting a Compose bar per pane. The shown tab projects its contents into it.
 */
export function WorkspaceAppBarScope(props: {
  readonly children: ReactNode;
  /** Off, panes draw their own bars; the children keep their place so toggling keeps their state. */
  readonly enabled?: boolean;
}) {
  const [store] = useState(createWorkspaceAppBarStore);
  const enabled = props.enabled ?? true;
  // HyperOS: the bar floats over the panes and their lists scroll beneath its blur.
  const controls = useWorkspaceTabControls();
  const tab = useWorkspaceTabsSelector((state) => state.selectedTab);
  const [headerHeight, setHeaderHeight] = useState(0);
  const [scrolled, setScrolled] = useState(false);
  const [shownTab, setShownTab] = useState(tab);
  if (tab !== shownTab) {
    setShownTab(tab);
    setScrolled(tab !== undefined && (controls?.getScrollOffset(tab) ?? 0) > 4);
  }
  const overlay = useMemo(
    () => (enabled ? { topInset: headerHeight, onScrolledChange: setScrolled } : null),
    [enabled, headerHeight],
  );
  return (
    <WorkspaceAppBarStoreContext value={enabled ? store : null}>
      <ScreenHeaderOverlayContext value={overlay}>{props.children}</ScreenHeaderOverlayContext>
      {enabled ? (
        <View
          collapsable={false}
          pointerEvents="box-none"
          style={{ position: "absolute", left: 0, right: 0, top: 0, zIndex: 20 }}
          onLayout={(event) => setHeaderHeight(event.nativeEvent.layout.height)}
        >
          <WorkspaceAppBarHost scrolled={scrolled} />
        </View>
      ) : null}
    </WorkspaceAppBarStoreContext>
  );
}

function WorkspaceAppBarHost(props: { readonly scrolled: boolean }) {
  const store = use(WorkspaceAppBarStoreContext)!;
  const content = useSyncExternalStore(store.subscribe, store.get, store.get);
  return <WorkspaceAppBarView {...(content ?? { title: "" })} floatingScrolled={props.scrolled} />;
}

export function useHasWorkspaceAppBar() {
  return use(WorkspaceAppBarStoreContext) !== null;
}

/** Shows a tab's header in the enclosing scope's bar, or inline outside one. */
export function WorkspaceAppBar(props: WorkspaceAppBarProps) {
  const store = use(WorkspaceAppBarStoreContext);
  const [owner] = useState(() => ({}));
  // A retained tab stays mounted while hidden and still re-renders, so only the shown tab writes.
  const tabActive = use(NativeWorkspaceTabActivityContext)?.active ?? true;
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- projects this tab's header into the out-of-tree workspace bar after every commit
  useLayoutEffect(() => {
    if (tabActive) store?.set(owner, props);
  });
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- releases the workspace bar when this tab hides or unmounts
  useLayoutEffect(
    () => (store && tabActive ? () => store.clear(owner) : undefined),
    [store, owner, tabActive],
  );
  return store ? null : <WorkspaceAppBarView {...props} />;
}

/**
 * Every tab draws the same bar, so a switch only changes its contents. The actions are Compose nodes
 * and the title host keeps one height: React Native content hosted in Compose lags Compose's layout
 * by a frame whenever its size changes, which showed as the filter jumping between tabs.
 */
function WorkspaceAppBarView(
  props: WorkspaceAppBarProps & { readonly floatingScrolled?: boolean },
) {
  const gt = useGT();
  const { search, filter } = props;
  const searching = search?.active === true;
  const { colors, colorScheme } = useControlTheme();
  const floating = props.floatingScrolled !== undefined;
  const [barHeight, setBarHeight] = useState(0);
  const tint = colors["--color-header-foreground"];
  const { height, paddingTop, paddingBottom } = useToolbarLayout();
  const filterMenu = filter ? (
    <AndroidAnchoredMenu
      actions={filter.actions}
      onPressAction={({ nativeEvent }) => filter.onSelect(nativeEvent.event)}
    >
      {(open) =>
        searching || floating ? (
          <AndroidHeaderIconButton
            accessibilityLabel={filter.accessibilityLabel}
            icon={
              filter.customized
                ? "line.3.horizontal.decrease.circle.fill"
                : "line.3.horizontal.decrease.circle"
            }
            glassRevealed={props.floatingScrolled === true}
            onPress={open}
          />
        ) : (
          // The bar draws the icon; this takes the touch so the menu can anchor to the slot.
          <Pressable
            accessibilityLabel={filter.accessibilityLabel}
            accessibilityRole="button"
            android_ripple={{ borderless: true, radius: 20 }}
            onPress={open}
            style={{ width: ACTION_SIZE, height: ACTION_SIZE }}
          />
        )
      }
    </AndroidAnchoredMenu>
  ) : null;
  return (
    <View
      className={floating ? undefined : "bg-header"}
      style={{ paddingTop, paddingBottom }}
      onLayout={(event) => setBarHeight(event.nativeEvent.layout.height)}
    >
      {floating && barHeight > 0 ? (
        // Expo UI's Host ignores pointerEvents, so a React Native view keeps the material, which
        // reaches a third below the bar, from becoming the touch target for the list beneath.
        <View
          collapsable={false}
          pointerEvents="none"
          // The material fades out a third below the bar's content.
          style={{ position: "absolute", left: 0, right: 0, top: 0, height: barHeight * 1.5 }}
        >
          <NativeThemeHost
            ignoreSafeAreaKeyboardInsets
            style={{ width: "100%", height: barHeight * 1.5 }}
          >
            <HyperTopBarMaterialView
              style={{ width: "100%", height: barHeight * 1.5 }}
              progress={props.floatingScrolled ? 1 : 0}
              dark={colorScheme === "dark"}
              contentHeight={barHeight}
            />
          </NativeThemeHost>
        </View>
      ) : null}
      {searching ? (
        <View
          className="flex-row items-center gap-1"
          style={{
            height,
            paddingStart: ACTION_END_INSET,
            paddingEnd: filterMenu ? ACTION_END_INSET : 16,
          }}
        >
          <AndroidHeaderIconButton
            accessibilityLabel={gt`Close search`}
            icon="arrow.left"
            glassRevealed={props.floatingScrolled === true}
            onPress={search.onClose}
          />
          {search.field}
          {filterMenu}
        </View>
      ) : (
        <View>
          <NativeAppBar
            transparent={floating}
            title={
              <RNHostView matchContents={{ vertical: true }}>
                <View
                  collapsable={false}
                  className="justify-center"
                  style={{ height: ACTION_SIZE }}
                >
                  <Animated.View
                    // JS-driven Animated writes opacity past React, so a tab switch that changes the
                    // scroll source would keep the last tab's opacity. Remount per source instead.
                    key={
                      floating && props.titleScrollY
                        ? scrollSourceKey(props.titleScrollY)
                        : "static"
                    }
                    style={[
                      { flex: 1, justifyContent: "center" },
                      floating && props.titleScrollY
                        ? compactTitleCollapseStyle(props.titleScrollY)
                        : undefined,
                    ]}
                  >
                    {props.titleContent ?? (
                      <AppText
                        textRole="title"
                        numberOfLines={1}
                        className="text-header-foreground"
                      >
                        {props.title}
                      </AppText>
                    )}
                  </Animated.View>
                </View>
              </RNHostView>
            }
            // HyperOS: TeakUI glass buttons, drawn by React Native so they can sample the page.
            actions={
              floating ? (
                <View
                  collapsable={false}
                  className="flex-row items-center"
                  style={{ padding: GLASS_BUTTON_SHADOW_OVERFLOW }}
                >
                  {search ? (
                    <AndroidHeaderIconButton
                      accessibilityLabel={search.accessibilityLabel}
                      icon="magnifyingglass"
                      glassRevealed={props.floatingScrolled === true}
                      onPress={search.onOpen}
                    />
                  ) : null}
                  {filterMenu}
                </View>
              ) : undefined
            }
            // Both slots always exist: Expo UI applies a child insert or removal a frame before the
            // other children's new props, so changing the slot count drew the wrong glyph mid-switch.
            nativeActions={
              floating ? undefined : (
                <>
                  {/* Not a Compose button: a disabled one would stay in the accessibility tree unnamed. */}
                  <Box contentAlignment="center" modifiers={[size(ACTION_SIZE, ACTION_SIZE)]}>
                    <Icon source={SEARCH_ICON} size={24} tint={search ? tint : "transparent"} />
                  </Box>
                  <Box contentAlignment="center" modifiers={[size(ACTION_SIZE, ACTION_SIZE)]}>
                    <Icon
                      source={filter?.customized ? FILTER_FILLED_ICON : FILTER_ICON}
                      size={24}
                      tint={filter ? tint : "transparent"}
                    />
                  </Box>
                </>
              )
            }
          />
          {search && !floating ? (
            <Pressable
              accessibilityLabel={search.accessibilityLabel}
              accessibilityRole="button"
              android_ripple={{ borderless: true, radius: 20 }}
              onPress={search.onOpen}
              className="absolute"
              style={{
                right: ACTION_END_INSET + ACTION_SIZE,
                top: (height - ACTION_SIZE) / 2,
                width: ACTION_SIZE,
                height: ACTION_SIZE,
              }}
            />
          ) : null}
          {filter && !floating ? (
            <View
              className="absolute"
              style={{ right: ACTION_END_INSET, top: (height - ACTION_SIZE) / 2 }}
            >
              {filterMenu}
            </View>
          ) : null}
        </View>
      )}
    </View>
  );
}
