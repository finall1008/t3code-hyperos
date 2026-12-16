import { AppActivityIndicator } from "./AppActivityIndicator";
import { Column, Text as NativeText, RNHostView } from "@expo/ui/jetpack-compose";
import { useGT } from "gt-react-native";
import { createContext, use, useState, type ReactNode } from "react";
import { Animated, View } from "react-native";
import { AppText as Text } from "./AppText";
import { HyperTopBarMaterialView } from "../../native/HyperOS.android";
import { compactTitleCollapseStyle } from "./ScreenLargeTitle";

import type { AppSymbolName } from "./AppSymbol";
import { NativeAppBar } from "./NativeAppBar.android";
import { NativeThemeHost } from "./NativeThemeHost.android";
import { IconButton } from "./IconButton";
import { GLASS_BUTTON_SHADOW_OVERFLOW } from "./IconButton.android";
import { AndroidAnchoredMenu } from "./AndroidAnchoredMenu.android";
import { splitAndroidHeaderActions } from "./headerMenu.android";
import { useScaledTextRole } from "../../features/settings/appearance/useScaledTextRole";
import { useToolbarLayout } from "./useToolbarLayout";
import { useControlTheme } from "./useControlTheme";
import { RoutedFormSheetContext } from "./RoutedFormSheetContext";

export interface AndroidHeaderAction {
  readonly id?: string;
  readonly accessibilityLabel: string;
  readonly icon: AppSymbolName;
  readonly onPress: () => void;
  readonly disabled?: boolean;
  readonly loading?: boolean;
  readonly selected?: boolean;
  readonly subtitle?: string;
  readonly destructive?: boolean;
  readonly iconScale?: number;
  readonly overflowOnly?: boolean;
}

export function AndroidHeaderIconButton(props: {
  readonly accessibilityLabel: string;
  readonly icon: AppSymbolName;
  readonly onPress?: () => void;
  readonly disabled?: boolean;
  readonly selected?: boolean;
  readonly iconScale?: number;
  readonly glassRevealed?: boolean;
}) {
  const revealed = use(HeaderGlassRevealedContext);
  return (
    <IconButton
      {...props}
      glass
      glassRevealed={props.glassRevealed ?? revealed}
      tintColorClassName={props.selected ? "accent-primary-text" : "accent-header-foreground"}
    />
  );
}

/** Whether the bar's glass buttons show their circle: HyperOS reveals it once content scrolls under. */
const HeaderGlassRevealedContext = createContext(false);

export function AndroidFloatingBarMaterial(props: {
  readonly height: number;
  readonly scrolled: boolean;
}) {
  const { colorScheme } = useControlTheme();
  if (props.height <= 0) return null;
  // Expo UI's Host ignores pointerEvents, so a React Native view keeps the material, which
  // reaches a third below the bar, from becoming the touch target for the list beneath.
  return (
    <View
      collapsable={false}
      pointerEvents="none"
      // The material fades out a third below the bar's content.
      style={{ position: "absolute", left: 0, right: 0, top: 0, height: props.height * 1.5 }}
    >
      <NativeThemeHost
        ignoreSafeAreaKeyboardInsets
        style={{ width: "100%", height: props.height * 1.5 }}
      >
        <HyperTopBarMaterialView
          style={{ width: "100%", height: props.height * 1.5 }}
          progress={props.scrolled ? 1 : 0}
          dark={colorScheme === "dark"}
          contentHeight={props.height}
        />
      </NativeThemeHost>
    </View>
  );
}

export function AndroidScreenHeader(props: {
  readonly title: string;
  readonly titleContent?: ReactNode;
  readonly subtitle?: string | null;
  readonly subtitleAccent?: boolean;
  readonly actions?: ReadonlyArray<AndroidHeaderAction>;
  readonly leading?: ReactNode;
  readonly trailing?: ReactNode;
  readonly onBack?: () => void;
  readonly embedded?: boolean;
  readonly hideBottomBorder?: boolean;
  readonly inlineTitle?: boolean;
  readonly floatingScrolled?: boolean;
  readonly floatingScrollY?: Animated.Value | null;
}) {
  const gt = useGT();
  const { colors } = useControlTheme();
  const titleTypography = { ...useScaledTextRole("title"), fontWeight: "bold" as const };
  const largeTitleSize = Math.round((titleTypography.fontSize ?? 22) * 1.3);
  const subtitleTypography = useScaledTextRole("label");
  const inFormSheet = use(RoutedFormSheetContext);
  const { paddingTop, paddingBottom } = useToolbarLayout(props.embedded || inFormSheet);
  const [headerWidth, setHeaderWidth] = useState(0);
  // HyperOS pages put their title in a large line under the bar; sheets and custom titles keep it inline.
  const floating = props.floatingScrolled !== undefined;
  const scrolled = props.floatingScrolled === true;
  // A floating header's large title lives in the scrolling content (ScreenLargeTitle).
  const largeTitle =
    !floating && !props.embedded && !inFormSheet && !props.titleContent && !props.inlineTitle;
  const [headerHeight, setHeaderHeight] = useState(0);
  const { visibleActions, overflowActions } = splitAndroidHeaderActions(
    props.actions ?? [],
    headerWidth >= 600,
  );

  return (
    <HeaderGlassRevealedContext value={scrolled}>
      <View
        onLayout={(event) => {
          setHeaderWidth(event.nativeEvent.layout.width);
          setHeaderHeight(event.nativeEvent.layout.height);
        }}
        className={floating ? undefined : "bg-header"}
        style={{ paddingTop, paddingBottom }}
      >
        {floating ? <AndroidFloatingBarMaterial height={headerHeight} scrolled={scrolled} /> : null}
        {inFormSheet ? (
          <View
            pointerEvents="none"
            className="absolute top-1 h-1 w-8 self-center rounded-full bg-header-foreground/40"
          />
        ) : null}
        <NativeAppBar
          transparent={floating}
          navigationIcon={
            props.onBack || props.leading ? (
              <View
                collapsable={false}
                className="flex-row items-center"
                style={{ padding: GLASS_BUTTON_SHADOW_OVERFLOW }}
              >
                {props.onBack ? (
                  <IconButton
                    glass
                    glassRevealed={scrolled}
                    accessibilityLabel={gt`Navigate up`}
                    icon="chevron.left"
                    tintColorClassName="accent-header-foreground"
                    onPress={props.onBack}
                  />
                ) : null}

                {props.leading}
              </View>
            ) : undefined
          }
          title={
            floating && !props.inlineTitle && props.floatingScrollY ? (
              // The compact title arrives as the page's large title collapses beneath the bar.
              <RNHostView matchContents={{ vertical: true }}>
                <Animated.View
                  collapsable={false}
                  style={compactTitleCollapseStyle(props.floatingScrollY)}
                >
                  <Text
                    numberOfLines={1}
                    className="font-t3-bold text-header-foreground"
                    style={{
                      fontSize: titleTypography.fontSize,
                      lineHeight: titleTypography.lineHeight,
                    }}
                  >
                    {props.title}
                  </Text>
                </Animated.View>
              </RNHostView>
            ) : largeTitle || (floating && !scrolled && !props.inlineTitle) ? (
              <NativeText color={colors["--color-header-foreground"]}> </NativeText>
            ) : props.titleContent ? (
              <RNHostView matchContents={{ vertical: true }}>
                <View collapsable={false}>{props.titleContent}</View>
              </RNHostView>
            ) : !props.subtitle ? (
              <NativeText
                color={colors["--color-header-foreground"]}
                maxLines={1}
                overflow="ellipsis"
                style={titleTypography}
              >
                {props.title}
              </NativeText>
            ) : (
              <Column>
                <NativeText
                  color={colors["--color-header-foreground"]}
                  maxLines={1}
                  overflow="ellipsis"
                  style={titleTypography}
                >
                  {props.title}
                </NativeText>
                {props.subtitle ? (
                  <NativeText
                    color={
                      props.subtitleAccent
                        ? colors["--color-primary-text"]
                        : colors["--color-foreground-muted"]
                    }
                    maxLines={1}
                    overflow="ellipsis"
                    style={subtitleTypography}
                  >
                    {props.subtitle}
                  </NativeText>
                ) : null}
              </Column>
            )
          }
          actions={
            visibleActions.length > 0 || overflowActions.length > 0 || props.trailing ? (
              <View
                collapsable={false}
                className="flex-row items-center"
                style={{ padding: GLASS_BUTTON_SHADOW_OVERFLOW }}
              >
                {visibleActions.map((action) =>
                  action.loading ? (
                    <View
                      key={action.id ?? action.accessibilityLabel}
                      accessibilityLabel={action.accessibilityLabel}
                      className="size-12 items-center justify-center"
                    >
                      <AppActivityIndicator colorClassName="accent-header-foreground" />
                    </View>
                  ) : (
                    <AndroidHeaderIconButton
                      key={action.id ?? action.accessibilityLabel}
                      accessibilityLabel={action.accessibilityLabel}
                      disabled={action.disabled}
                      selected={action.selected}
                      icon={action.icon}
                      iconScale={action.iconScale}
                      glassRevealed={scrolled}
                      onPress={action.onPress}
                    />
                  ),
                )}
                {overflowActions.length > 0 ? (
                  <AndroidAnchoredMenu
                    actions={overflowActions.map((action, index) => ({
                      id: String(index),
                      title: action.accessibilityLabel,
                      subtitle: action.subtitle,
                      state: action.selected ? "on" : undefined,
                      attributes: {
                        disabled: Boolean(action.disabled),
                        destructive: action.destructive,
                      },
                    }))}
                    onPressAction={({ nativeEvent }) =>
                      overflowActions[Number(nativeEvent.event)]?.onPress()
                    }
                  >
                    {(open) => (
                      <IconButton
                        glass
                        glassRevealed={scrolled}
                        accessibilityLabel={gt`More actions`}
                        icon="ellipsis"
                        tintColorClassName="accent-header-foreground"
                        onPress={open}
                      />
                    )}
                  </AndroidAnchoredMenu>
                ) : null}
                {props.trailing}
              </View>
            ) : undefined
          }
        />
        {largeTitle ? (
          <View className="px-6 pb-2 pt-1">
            <Text
              accessibilityRole="header"
              numberOfLines={2}
              className="font-t3-bold text-header-foreground"
              style={{ fontSize: largeTitleSize, lineHeight: Math.round(largeTitleSize * 1.25) }}
            >
              {props.title}
            </Text>
            {props.subtitle ? (
              <Text
                textRole="footnote"
                numberOfLines={1}
                className={
                  props.subtitleAccent ? "mt-1 text-primary-text" : "mt-1 text-foreground-muted"
                }
              >
                {props.subtitle}
              </Text>
            ) : null}
          </View>
        ) : null}
      </View>
    </HeaderGlassRevealedContext>
  );
}
