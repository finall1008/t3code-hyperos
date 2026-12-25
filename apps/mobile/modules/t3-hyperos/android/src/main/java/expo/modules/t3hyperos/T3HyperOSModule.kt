package expo.modules.t3hyperos

import android.graphics.Color as AndroidColor
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.darkColorScheme as darkMaterialScheme
import androidx.compose.material3.lightColorScheme as lightMaterialScheme
import androidx.compose.animation.core.animateFloatAsState
import androidx.compose.animation.core.tween
import androidx.compose.foundation.clickable
import androidx.compose.foundation.interaction.MutableInteractionSource
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.size
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.derivedStateOf
import androidx.compose.ui.semantics.Role
import kotlinx.coroutines.delay
import com.aritxonly.teak.common.chrome.LocalTopBarScrollProgress
import com.aritxonly.teak.common.modal.AlertDialog as TeakAlertDialog
import com.aritxonly.teak.common.modal.MiuixDialog as TeakMiuixDialog
import com.aritxonly.teak.common.modal.TeakAnchoredGlassMenu
import top.yukonga.miuix.kmp.glass.GlassPopupItem
import androidx.compose.ui.geometry.Rect
import androidx.compose.ui.platform.LocalDensity
import top.yukonga.miuix.kmp.basic.TextField as MiuixTextField
import top.yukonga.miuix.kmp.basic.TextButton as MiuixTextButton
import top.yukonga.miuix.kmp.basic.ButtonDefaults as MiuixButtonDefaults
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.text.KeyboardActions
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.focus.focusRequester
import androidx.compose.ui.text.input.ImeAction
import com.aritxonly.teak.common.modal.TextButton as TeakTextButton
import com.aritxonly.teak.common.chrome.ProgressiveTopBarMaterial
import androidx.compose.runtime.getValue
import androidx.compose.runtime.remember
import com.aritxonly.teak.common.material.LocalTeakMaterialSpec
import com.aritxonly.teak.common.material.TeakGlassIconButton
import com.aritxonly.teak.common.material.TeakGlassRecipes
import com.aritxonly.teak.common.material.TeakGlassSurface
import com.aritxonly.teak.common.navigation.teakFloatingNavigationShadow
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.unit.dp
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition
import expo.modules.kotlin.records.Field
import expo.modules.kotlin.records.Record
import expo.modules.kotlin.views.ComposeProps
import top.yukonga.miuix.kmp.basic.InfiniteProgressIndicator
import top.yukonga.miuix.kmp.basic.Switch
import top.yukonga.miuix.kmp.basic.SwitchDefaults
import top.yukonga.miuix.kmp.theme.MiuixTheme

class HyperSwitchColors : Record {
  @Field val checkedTrack: AndroidColor? = null
  @Field val checkedThumb: AndroidColor? = null
  @Field val uncheckedTrack: AndroidColor? = null
  @Field val uncheckedThumb: AndroidColor? = null
}

data class HyperSwitchProps(
  val value: Boolean = false,
  val enabled: Boolean = true,
  val dark: Boolean = false,
  val colors: HyperSwitchColors = HyperSwitchColors(),
) : ComposeProps

data class HyperGlassIconButtonProps(
  val size: Double = 40.0,
  val dark: Boolean = false,
  val enabled: Boolean = true,
  val revealed: Boolean = true,
) : ComposeProps

data class HyperTopBarMaterialProps(
  val progress: Double = 0.0,
  val dark: Boolean = false,
  val contentHeight: Double = 0.0,
) : ComposeProps

class HyperDialogAction : Record {
  @Field val text: String = ""
  /** "default", "cancel", or "destructive", as React Native's Alert buttons. */
  @Field val style: String = "default"
}

data class HyperFloatingGlassProps(
  val dark: Boolean = false,
  val cornerRadius: Double = 0.0,
  /** Room around the glass for its shadow; the view is this much larger on every side. */
  val shadowInset: Double = 0.0,
) : ComposeProps

data class HyperDialogProps(
  val show: Boolean = false,
  val title: String? = null,
  val message: String? = null,
  val actions: List<HyperDialogAction> = emptyList(),
  val dark: Boolean = false,
  /** Non-null shows a text field seeded with this value; actions then report the field's text. */
  val inputValue: String? = null,
  val inputPlaceholder: String? = null,
) : ComposeProps

class HyperMenuItem : Record {
  @Field val title: String = ""
  @Field val subtitle: String? = null
  @Field val selected: Boolean = false
  @Field val destructive: Boolean = false
  @Field val disabled: Boolean = false
  @Field val submenu: Boolean = false
}

data class HyperMenuProps(
  val visible: Boolean = false,
  /** The trigger's window frame in dp, as React Native measures it. */
  val anchorX: Double = 0.0,
  val anchorY: Double = 0.0,
  val anchorWidth: Double = 0.0,
  val anchorHeight: Double = 0.0,
  val items: List<HyperMenuItem> = emptyList(),
  /** A nested level's way back to its parent, drawn above the items. */
  val backTitle: String? = null,
  val dark: Boolean = false,
) : ComposeProps

data class HyperLoadingProps(
  val color: AndroidColor? = null,
  val size: Double = 20.0,
  val dark: Boolean = false,
) : ComposeProps

private val AndroidColor?.compose: Color?
  get() = this?.let { Color(it.toArgb()) }

@Composable
private fun HyperTheme(dark: Boolean, content: @Composable () -> Unit) {
  MiuixTheme(colors = hyperMiuixColors(dark), content = content)
}

class T3HyperOSModule : Module() {
  override fun definition() = ModuleDefinition {
    Name("T3HyperOS")

    // React Native owns the touch; the switch only animates to the value it is given.
    View<HyperSwitchProps>("HyperSwitchView") {
      Content { props ->
        HyperTheme(props.dark) {
          val scheme = MiuixTheme.colorScheme
          Box(Modifier.fillMaxSize(), contentAlignment = Alignment.Center) {
            Switch(
              checked = props.value,
              onCheckedChange = null,
              enabled = props.enabled,
              colors = SwitchDefaults.switchColors(
                checkedTrackColor = props.colors.checkedTrack.compose ?: scheme.primary,
                checkedThumbColor = props.colors.checkedThumb.compose ?: scheme.onPrimary,
                uncheckedTrackColor = props.colors.uncheckedTrack.compose ?: scheme.secondary,
                uncheckedThumbColor = props.colors.uncheckedThumb.compose ?: scheme.onSecondary,
              ),
            )
          }
        }
      }
    }

    // TeakUI's top glass circle; React Native draws the glyph over it.
    View<HyperGlassIconButtonProps>("HyperGlassIconButtonView") {
      val onPress by Event<Unit>()
      Content { props ->
        HyperTheme(props.dark) {
          MaterialTheme(colorScheme = if (props.dark) darkMaterialScheme() else lightMaterialScheme()) {
            // TeakTopGlassButton: the glass fades in over 300ms once content scrolls beneath;
            // unrevealed buttons skip mounting the glass surface and backdrop listener entirely.
            val revealState = animateFloatAsState(
              targetValue = if (props.revealed) 1f else 0f,
              animationSpec = tween(durationMillis = 300),
              label = "hyper-glass-button-reveal",
            )
            val glassVisible by remember { derivedStateOf { revealState.value > 0.01f } }
            HyperGlass(enabled = glassVisible) {
              val material = LocalTeakMaterialSpec.current
              val recipe = remember(material) { TeakGlassRecipes.floatingNavigation(material.fineTuning) }
              Box(Modifier.fillMaxSize(), contentAlignment = Alignment.Center) {
                if (glassVisible) {
                  TeakGlassIconButton(
                    onClick = { onPress(Unit) },
                    modifier = Modifier.graphicsLayer { alpha = revealState.value },
                    enabled = props.enabled,
                    size = props.size.dp,
                    recipe = recipe,
                    materialAlpha = 1f,
                    materialAlphaProvider = null,
                  ) {}
                } else {
                  val interactionSource = remember { MutableInteractionSource() }
                  Box(
                    Modifier
                      .size(props.size.dp)
                      .clickable(
                        interactionSource = interactionSource,
                        indication = null,
                        enabled = props.enabled,
                        role = Role.Button,
                        onClick = { onPress(Unit) },
                      ),
                  )
                }
              }
            }
          }
        }
      }
    }

    // TeakUI's progressive top bar material behind a React Native header. `progress` is the
    // page's scroll reveal (0..1); the material runs a third past the header to fade out.
    View<HyperTopBarMaterialProps>("HyperTopBarMaterialView") {
      Content { props ->
        HyperTheme(props.dark) {
          MaterialTheme(colorScheme = if (props.dark) darkMaterialScheme() else lightMaterialScheme()) {
            val activeTarget = props.progress > 0.001
            var backdropActive by remember { mutableStateOf(activeTarget) }
            if (activeTarget) backdropActive = true
            LaunchedEffect(activeTarget) {
              if (!activeTarget && backdropActive) {
                delay(320)
                backdropActive = false
              }
            }
            HyperGlass(enabled = backdropActive) {
              CompositionLocalProvider(LocalTopBarScrollProgress provides props.progress.toFloat()) {
                Box(Modifier.fillMaxSize(), contentAlignment = Alignment.TopStart) {
                  ProgressiveTopBarMaterial(
                    includeStatusBar = false,
                    modifier = Modifier.fillMaxWidth(),
                  ) {
                    Spacer(Modifier.fillMaxWidth().height(props.contentHeight.dp))
                  }
                }
              }
            }
          }
        }
      }
    }

    // The floating tab bar's glass on a rounded rectangle, behind a React Native control such as
    // the composer. The recipe's lens follows the corner radius instead of the capsule's half height.
    View<HyperFloatingGlassProps>("HyperFloatingGlassView") {
      Content { props ->
        HyperTheme(props.dark) {
          MaterialTheme(colorScheme = if (props.dark) darkMaterialScheme() else lightMaterialScheme()) {
            HyperGlass {
              val material = LocalTeakMaterialSpec.current
              val radius = props.cornerRadius.dp
              val recipe = remember(material, radius) {
                TeakGlassRecipes.floatingNavigation(material.fineTuning).let {
                  it.copy(geometry = it.geometry.copy(cornerRadius = radius))
                }
              }
              val shape = RoundedCornerShape(radius)
              Box(
                Modifier
                  .fillMaxSize()
                  .padding(props.shadowInset.dp)
                  .teakFloatingNavigationShadow(shape = shape, isDark = props.dark),
              ) {
                TeakGlassSurface(modifier = Modifier.fillMaxSize(), shape = shape, recipe = recipe) {}
              }
            }
          }
        }
      }
    }

    // TeakUI's Miuix dialog (own window): title, summary, an optional text field, and actions.
    // Two actions sit side by side; more stack full width, as HyperOS lays them out.
    View<HyperDialogProps>("HyperDialogView") {
      val onAction by Event<Map<String, Any>>()
      val onDismiss by Event<Unit>()
      Content { props ->
        HyperTheme(props.dark) {
          MaterialTheme(colorScheme = if (props.dark) darkMaterialScheme() else lightMaterialScheme()) {
            val actions = props.actions
            var text by remember { mutableStateOf(props.inputValue ?: "") }
            val focus = remember { FocusRequester() }
            val report: (Int) -> Unit = { index ->
              onAction(mapOf("index" to index, "value" to text))
            }
            val actionButton: @Composable (Int, Boolean) -> Unit = { index, stacked ->
              val action = actions[index]
              val primary = index == actions.lastIndex && action.style != "destructive"
              val destructive = action.style == "destructive"
              if (stacked) {
                // Stacked actions sit outside TeakUI's two-slot row, so they take its colors here.
                val scheme = MiuixTheme.colorScheme
                MiuixTextButton(
                  text = action.text,
                  onClick = { report(index) },
                  modifier = Modifier.fillMaxWidth(),
                  cornerRadius = 20.dp,
                  colors = if (primary) {
                    MiuixButtonDefaults.textButtonColorsPrimary()
                  } else {
                    MiuixButtonDefaults.textButtonColors(
                      color = scheme.secondaryContainer.copy(alpha = .85f),
                      textColor = if (destructive) MaterialTheme.colorScheme.error else scheme.onSecondaryContainer,
                    )
                  },
                )
              } else {
                TeakTextButton(
                  onClick = { report(index) },
                  miuixText = action.text,
                  primary = primary,
                  destructive = destructive,
                ) {}
              }
            }
            val field: (@Composable () -> Unit)? = props.inputValue?.let {
              {
                MiuixTextField(
                  value = text,
                  onValueChange = { text = it },
                  label = props.inputPlaceholder ?: "",
                  useLabelAsPlaceholder = true,
                  singleLine = true,
                  keyboardOptions = KeyboardOptions(imeAction = ImeAction.Done),
                  keyboardActions = KeyboardActions(onDone = { report(actions.lastIndex) }),
                  modifier = Modifier.fillMaxWidth().padding(bottom = 4.dp).focusRequester(focus),
                )
                LaunchedEffect(Unit) { focus.requestFocus() }
              }
            }
            if (actions.size <= 2) {
              TeakAlertDialog(
                show = props.show && actions.isNotEmpty(),
                onDismissRequest = { onDismiss(Unit) },
                miuixTitle = props.title?.takeIf { it.isNotBlank() },
                miuixSummary = props.message?.takeIf { it.isNotBlank() },
                text = field,
                renderTextContentInMiuix = field != null,
                dismissButton = if (actions.size > 1) ({ actionButton(0, false) }) else null,
                confirmButton = { if (actions.isNotEmpty()) actionButton(actions.lastIndex, false) },
              )
            } else {
              TeakMiuixDialog(
                show = props.show,
                onDismissRequest = { onDismiss(Unit) },
                title = props.title?.takeIf { it.isNotBlank() },
                summary = props.message?.takeIf { it.isNotBlank() },
              ) {
                Column(Modifier.fillMaxWidth(), verticalArrangement = Arrangement.spacedBy(12.dp)) {
                  field?.invoke()
                  actions.indices.forEach { index -> actionButton(index, true) }
                }
              }
            }
          }
        }
      }
    }

    // TeakUI's anchored Miuix glass dropdown (own window). `onMenuSelect` reports an item's index,
    // or -1 for a nested level's back row. (`onSelect` would clash with React Native's own event.)
    View<HyperMenuProps>("HyperMenuView") {
      val onMenuSelect by Event<Map<String, Any>>()
      val onMenuDismiss by Event<Unit>()
      Content { props ->
        HyperTheme(props.dark) {
          MaterialTheme(colorScheme = if (props.dark) darkMaterialScheme() else lightMaterialScheme()) {
            var menuBackdropActive by remember { mutableStateOf(props.visible) }
            if (props.visible) menuBackdropActive = true
            LaunchedEffect(props.visible) {
              if (!props.visible && menuBackdropActive) {
                delay(520)
                menuBackdropActive = false
              }
            }
            HyperWindowGlass(enabled = menuBackdropActive) {
              val density = LocalDensity.current
              val anchor = with(density) {
                Rect(
                  left = props.anchorX.dp.toPx(),
                  top = props.anchorY.dp.toPx(),
                  right = (props.anchorX + props.anchorWidth).dp.toPx(),
                  bottom = (props.anchorY + props.anchorHeight).dp.toPx(),
                )
              }
              TeakAnchoredGlassMenu(
                visible = props.visible,
                onDismiss = { onMenuDismiss(Unit) },
                anchorInWindow = anchor,
              ) {
                props.backTitle?.let { back ->
                  GlassPopupItem(text = back, onClick = { onMenuSelect(mapOf("index" to -1)) })
                }
                props.items.forEachIndexed { index, item ->
                  GlassPopupItem(
                    text = item.title,
                    summary = item.subtitle,
                    selected = item.selected,
                    enabled = !item.disabled,
                    showArrow = item.submenu,
                    contentColor = if (item.destructive) {
                      MaterialTheme.colorScheme.error
                    } else {
                      MiuixTheme.colorScheme.onSurfaceContainer
                    },
                    onClick = { onMenuSelect(mapOf("index" to index)) },
                  )
                }
              }
            }
          }
        }
      }
    }

    View<HyperLoadingProps>("HyperLoadingView") {
      Content { props ->
        HyperTheme(props.dark) {
          Box(Modifier.fillMaxSize(), contentAlignment = Alignment.Center) {
            InfiniteProgressIndicator(
              color = props.color.compose ?: MiuixTheme.colorScheme.onSurfaceVariantSummary,
              size = props.size.dp,
            )
          }
        }
      }
    }
  }
}
