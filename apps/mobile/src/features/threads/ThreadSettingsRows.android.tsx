import { useGT } from "gt-react-native";
import { Pressable, View } from "react-native";
import { useResolveClassNames } from "uniwind";

import { ProviderIcon, ProviderInstanceIcon } from "../../components/ProviderIcon";
import { SymbolView } from "../../components/ui/AppSymbol";
import { AppText as Text } from "../../components/ui/AppText";
import { RowPressable } from "../../components/ui/RowPressable";
import { cn } from "../../lib/cn";
import { MOBILE_SHAPE } from "../../lib/designTokens";
import type { ModelRowProps } from "./ThreadSettingsRows.shared";

export function ModelRow(props: ModelRowProps) {
  const gt = useGT();
  const rippleStyle = useResolveClassNames("bg-subtle-strong");
  const badge = props.option.providerBadge;
  const disabled =
    props.option.isUnavailable === true || (props.option.isHidden === true && !props.selected);
  const providerNameLabel = props.showProvider && badge?.showBadge ? badge.displayName : null;
  const subtitle = [providerNameLabel, props.option.subtitle].filter(Boolean).join(" · ");
  const radius = MOBILE_SHAPE.group.android;

  return (
    <View
      className={cn(
        "ml-2 mr-4 flex-row items-center overflow-hidden border-continuous",
        props.selected ? "bg-update" : "bg-grouped-card",
      )}
      style={{
        minHeight: 56,
        borderTopLeftRadius: props.isFirst ? radius : 0,
        borderTopRightRadius: props.isFirst ? radius : 0,
        borderBottomLeftRadius: props.isLast ? radius : 0,
        borderBottomRightRadius: props.isLast ? radius : 0,
      }}
    >
      <RowPressable
        accessibilityLabel={[
          props.option.label,
          props.showProvider ? props.option.providerLabel : null,
          props.option.subtitle,
        ]
          .filter(Boolean)
          .join(", ")}
        accessibilityRole="radio"
        accessibilityState={{
          checked: props.selected,
          disabled,
        }}
        android_ripple={{ color: rippleStyle.backgroundColor }}
        unstable_pressDelay={50}
        className={cn(
          "min-h-[56px] min-w-0 flex-1 flex-row items-center gap-3 py-3 pl-4 pr-2",
          disabled && "opacity-45",
        )}
        disabled={disabled}
        onPress={props.onPress}
      >
        {props.showProvider ? (
          <View className="w-[22px] shrink-0 items-center justify-center">
            {badge?.showBadge ? (
              <ProviderInstanceIcon
                iconUrl={props.option.providerIconUrl}
                provider={props.option.providerDriver}
                displayName={badge.displayName}
                accentColor={badge.accentColor}
                showBadge
                surfaceClassName={props.selected ? "border-update" : "border-grouped-card"}
                size={20}
              />
            ) : (
              <ProviderIcon
                iconUrl={props.option.providerIconUrl}
                provider={props.option.providerDriver}
                size={20}
              />
            )}
          </View>
        ) : null}
        <View className="min-w-0 flex-1 gap-0.5">
          <View className="flex-row items-center gap-2">
            <Text
              className={cn(
                "min-w-0 shrink text-base",
                props.selected
                  ? "font-t3-semibold text-update-foreground"
                  : "font-t3-medium text-foreground",
              )}
              numberOfLines={2}
            >
              {props.option.label}
            </Text>
            {props.option.isDefault ? (
              <View
                className={cn(
                  "rounded-full px-2 py-0.5",
                  props.selected ? "bg-update-foreground/15" : "bg-subtle-strong",
                )}
              >
                <Text
                  className={cn(
                    "text-3xs font-t3-semibold",
                    props.selected ? "text-update-foreground" : "text-foreground-muted",
                  )}
                >
                  {gt({ context: "badge on the default model" })`Default`}
                </Text>
              </View>
            ) : null}
            {props.option.isLegacy ? (
              <View
                className={cn(
                  "rounded-full px-2 py-0.5",
                  props.selected ? "bg-update-foreground/15" : "bg-subtle",
                )}
              >
                <Text
                  className={cn(
                    "text-3xs font-t3-medium",
                    props.selected ? "text-update-foreground" : "text-foreground-muted",
                  )}
                >
                  {gt({ context: "badge on an older model" })`Legacy`}
                </Text>
              </View>
            ) : null}
            {props.option.isHidden ? (
              <Text className="text-xs text-foreground-muted">
                {gt({ context: "model is hidden from the picker" })`Hidden`}
              </Text>
            ) : null}
            {props.option.isUnavailable ? (
              <Text className="text-xs text-foreground">
                {gt({ context: "model cannot be used" })`Unavailable`}
              </Text>
            ) : null}
          </View>
          {subtitle ? (
            <Text
              className={cn(
                "text-xs",
                props.selected ? "text-update-foreground/80" : "text-foreground-muted",
              )}
              numberOfLines={2}
            >
              {subtitle}
            </Text>
          ) : null}
        </View>
        {props.selected ? (
          <SymbolView
            name="checkmark"
            size={18}
            tintColorClassName="accent-update-foreground"
            type="monochrome"
            weight="semibold"
          />
        ) : null}
      </RowPressable>
      <Pressable
        accessibilityLabel={
          props.isFavorite
            ? gt`Remove from favorites: ${{ provider: props.option.providerLabel }}, ${{ model: props.option.label }}`
            : gt`Add to favorites: ${{ provider: props.option.providerLabel }}, ${{ model: props.option.label }}`
        }
        accessibilityRole="button"
        accessibilityState={{ disabled: !props.favoritesLoaded, selected: props.isFavorite }}
        android_ripple={{ borderless: true, color: rippleStyle.backgroundColor, radius: 22 }}
        className="min-h-[48px] min-w-[46px] items-center justify-center pr-1"
        disabled={!props.favoritesLoaded}
        onPress={props.onToggleFavorite}
      >
        <SymbolView
          name={props.isFavorite ? "star.fill" : "star"}
          size={18}
          tintColorClassName={
            props.isFavorite
              ? props.selected
                ? "accent-update-foreground"
                : "accent-primary-text"
              : props.selected
                ? "accent-update-foreground/60"
                : "accent-icon-subtle"
          }
          type="monochrome"
        />
      </Pressable>
    </View>
  );
}
