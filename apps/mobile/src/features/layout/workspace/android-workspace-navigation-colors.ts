import {
  flattenThemeColor,
  isDarkThemeColor,
  themeColorWithContrast,
  type MobileThemeVariables,
} from "../../../lib/mobileTheme";

// A dark page swallows the native shadow, so the fill alone has to lift the pill off the page
// and off the cards it floats over.
function floatingContainerColor(colors: MobileThemeVariables) {
  const screen = colors["--color-screen"];
  const fill = flattenThemeColor(colors["--color-secondary"], screen);
  if (!isDarkThemeColor(screen)) return fill;
  return themeColorWithContrast(
    fill,
    [screen, flattenThemeColor(colors["--color-grouped-card"], screen)],
    1.25,
  );
}

export function androidWorkspaceNavigationColors(
  colors: MobileThemeVariables,
  rail: boolean,
  floating = false,
  hyperOS = false,
) {
  const screen = colors["--color-screen"];
  const header = flattenThemeColor(colors["--color-header"], screen);
  if (hyperOS && floating) {
    // HyperOS capsule: a card-colored pill (lifted off dark pages), a soft inner capsule on the
    // selected tab, and the accent marking the selection.
    const card = flattenThemeColor(colors["--color-grouped-card"], screen);
    const containerColor = isDarkThemeColor(screen)
      ? themeColorWithContrast(card, [screen, card], 1.25)
      : card;
    const indicatorColor = flattenThemeColor(colors["--color-secondary"], containerColor);
    return {
      containerColor,
      indicatorColor,
      selectedColor: themeColorWithContrast(colors["--color-primary"], [
        containerColor,
        indicatorColor,
      ]),
      unselectedColor: themeColorWithContrast(
        flattenThemeColor(colors["--color-foreground"], containerColor),
        containerColor,
      ),
    };
  }
  if (hyperOS && !rail && !floating) {
    // HyperOS bottom bar: page-colored, no indicator pill, selection shown by label color.
    return {
      containerColor: header,
      indicatorColor: header,
      selectedColor: flattenThemeColor(colors["--color-foreground"], header),
      unselectedColor: themeColorWithContrast(
        flattenThemeColor(colors["--color-foreground-muted"], header),
        header,
      ),
    };
  }
  const containerColor = rail ? header : floatingContainerColor(colors);
  // The lifted dark pill already took the secondary fill's place, so its indicator lifts further.
  const indicatorColor = themeColorWithContrast(
    floating && isDarkThemeColor(screen)
      ? containerColor
      : flattenThemeColor(colors["--color-secondary"], containerColor),
    containerColor,
    1.5,
  );
  return {
    containerColor,
    indicatorColor,
    selectedColor: themeColorWithContrast(
      flattenThemeColor(colors["--color-secondary-foreground"], indicatorColor),
      [indicatorColor, containerColor],
    ),
    unselectedColor: floating
      ? themeColorWithContrast(
          flattenThemeColor(colors["--color-secondary-foreground"], containerColor),
          containerColor,
        )
      : flattenThemeColor(colors["--color-header-foreground"], containerColor),
  };
}
