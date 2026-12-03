package expo.modules.t3hyperos

import androidx.compose.ui.graphics.Color
import top.yukonga.miuix.kmp.theme.Colors
import top.yukonga.miuix.kmp.theme.darkColorScheme
import top.yukonga.miuix.kmp.theme.lightColorScheme

private val HyperBlue = Color(0xFF3482FF)
private val HyperBlueDeep = Color(0xFF1D63D8)

/**
 * bdFun's HyperOS palette (presentation/shell/AppTheme.kt) with HyperOS blue as the brand, so
 * Compose controls match the React Native theme in apps/mobile (HYPEROS_*_THEME_COLORS).
 */
fun hyperMiuixColors(dark: Boolean): Colors =
  if (dark) {
    darkColorScheme(
      primary = HyperBlue,
      onPrimary = Color.White,
      primaryVariant = HyperBlueDeep,
      onPrimaryVariant = Color.White,
      secondaryVariant = HyperBlueDeep,
      onSecondaryVariant = Color.White,
      background = Color(0xFF000000),
      onBackground = Color(0xFFF2F2F2),
      onBackgroundVariant = Color(0xFFA6A6A6),
      surface = Color(0xFF000000),
      onSurface = Color(0xFFF2F2F2),
      surfaceVariant = Color(0xFF333333),
      onSurfaceSecondary = Color(0xFFF2F2F2).copy(alpha = 0.8f),
      onSurfaceVariantSummary = Color(0xFFA6A6A6),
      disabledOnSurface = Color(0xFFA6A6A6).copy(alpha = 0.5f),
      surfaceContainer = Color(0xFF242424),
      onSurfaceContainer = Color(0xFFF2F2F2),
      onSurfaceContainerVariant = Color(0xFFA6A6A6),
      surfaceContainerHigh = Color(0xFF242424),
      onSurfaceContainerHigh = Color(0xFFF2F2F2),
      surfaceContainerHighest = Color(0xFF2D2D2D),
      onSurfaceContainerHighest = Color(0xFFF2F2F2),
      outline = Color(0xFF404040),
      dividerLine = Color(0xFF393939),
    )
  } else {
    lightColorScheme(
      primary = HyperBlue,
      onPrimary = Color.White,
      primaryVariant = HyperBlue,
      onPrimaryVariant = Color.White,
      secondaryVariant = HyperBlue,
      onSecondaryVariant = Color.White,
      background = Color(0xFFF3F3F3),
      onBackground = Color(0xFF191919),
      onBackgroundVariant = Color(0xFF6F6F6F),
      surface = Color(0xFFF3F3F3),
      onSurface = Color(0xFF191919),
      surfaceVariant = Color(0xFFECECEC),
      onSurfaceSecondary = Color(0xFF191919).copy(alpha = 0.8f),
      onSurfaceVariantSummary = Color(0xFF6F6F6F),
      disabledOnSurface = Color(0xFF6F6F6F).copy(alpha = 0.5f),
      surfaceContainer = Color(0xFFFFFFFF),
      onSurfaceContainer = Color(0xFF191919),
      onSurfaceContainerVariant = Color(0xFF6F6F6F),
      surfaceContainerHigh = Color(0xFFE8E8E8),
      onSurfaceContainerHigh = Color(0xFF191919),
      surfaceContainerHighest = Color(0xFFE8E8E8),
      onSurfaceContainerHighest = Color(0xFF191919),
      outline = Color(0xFFD9D9D9),
      dividerLine = Color(0xFFE0E0E0),
    )
  }
