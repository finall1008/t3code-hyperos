package expo.modules.t3hyperos

import android.graphics.Canvas
import android.os.Build
import android.view.SurfaceView
import android.view.TextureView
import android.view.View
import android.view.ViewGroup
import android.view.ViewTreeObserver
import android.webkit.WebView
import android.widget.ScrollView
import java.util.Collections
import java.util.IdentityHashMap
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.graphics.GraphicsLayerScope
import androidx.compose.ui.graphics.drawscope.DrawScope
import androidx.compose.ui.graphics.drawscope.drawIntoCanvas
import androidx.compose.ui.graphics.nativeCanvas
import androidx.compose.ui.layout.LayoutCoordinates
import androidx.compose.ui.layout.positionInRoot
import androidx.compose.ui.layout.positionOnScreen
import androidx.compose.ui.platform.LocalView
import androidx.compose.ui.unit.Density
import com.aritxonly.teak.common.material.LocalTeakBackdrop
import com.aritxonly.teak.common.material.LocalTeakMaterialSpec
import com.aritxonly.teak.common.material.TeakMaterialFineTuning
import com.aritxonly.teak.common.material.TeakMaterialSpec
import top.yukonga.miuix.kmp.blur.Backdrop

/**
 * A Miuix [Backdrop] that samples the Android views painted behind [host]: every sibling that
 * precedes [host], or one of its ancestors, in its parent. React Native draws T3's pages, so
 * TeakUI's Compose-only `LayerBackdrop` cannot see them; this records their display lists instead.
 */
class ViewBehindBackdrop(private val host: View) : Backdrop {
  override val isCoordinatesDependent: Boolean = true

  // Read while drawing, so a change behind the glass redraws it.
  private var version by mutableIntStateOf(0)
  private var recording = false
  private val location = IntArray(2)
  private val hostLocation = IntArray(2)
  private val traversalNodes: MutableSet<View> = Collections.newSetFromMap(IdentityHashMap())

  override fun DrawScope.drawBackdrop(
    density: Density,
    coordinates: LayoutCoordinates?,
    layerBlock: (GraphicsLayerScope.() -> Unit)?,
    downscaleFactor: Float,
  ) {
    @Suppress("UNUSED_EXPRESSION")
    version
    // Recording a sibling can reach this glass again through a shared ancestor's display list.
    if (recording) return
    // Compose caches its window position until the next layout, so a page pushed in with a
    // translation animation kept a stale origin and drew the sample offset. Ask the host directly.
    val inRoot = coordinates?.positionInRoot() ?: return
    host.getLocationInWindow(hostLocation)
    val originX = hostLocation[0] + inRoot.x
    val originY = hostLocation[1] + inRoot.y
    val scale = if (downscaleFactor > 1f) 1f / downscaleFactor else 1f
    recording = true
    try {
      drawIntoCanvas { canvas ->
        val native = canvas.nativeCanvas
        forEachLayerBehind { view, backgroundOnly ->
          // A sibling is drawn the way its parent would: at its frame, through its own transform
          // and alpha. Retained workspace panes hide with opacity 0 and must not show through.
          if (!backgroundOnly && view.alpha <= 0f) return@forEachLayerBehind
          val parent = view.parent as? View
          if (backgroundOnly || parent == null) {
            view.getLocationInWindow(location)
          } else {
            parent.getLocationInWindow(location)
            location[0] += view.left - parent.scrollX
            location[1] += view.top - parent.scrollY
          }
          val checkpoint = native.save()
          native.scale(scale, scale)
          native.translate(location[0] - originX, location[1] - originY)
          if (!backgroundOnly) {
            if (!view.matrix.isIdentity) native.concat(view.matrix)
            if (view.alpha < 1f) {
              native.saveLayerAlpha(0f, 0f, view.width.toFloat(), view.height.toFloat(), (view.alpha * 255).toInt())
            }
          }
          // The framework applies a view's own scroll and clip around draw(); calling it directly
          // skips both, which drew a scrolled page at its resting offset.
          native.clipRect(0, 0, view.width, view.height)
          if (backgroundOnly) {
            view.background?.draw(native)
          } else {
            traversalNodes.clear()
            collectBackdropTraversalNodes(view, traversalNodes)
            drawViewSafely(view, native, traversalNodes)
          }
          native.restoreToCount(checkpoint)
        }
      }
    } finally {
      traversalNodes.clear()
      recording = false
    }
  }

  /**
   * Back to front: each ancestor's own background, then its children that precede the path to
   * [host]. Stops at the enclosing react-native-screens screen, keeping only that screen's
   * background, so a page never samples the pages stacked beneath it. Without the backgrounds a
   * stack page's sample was text on transparency, which the progressive blur smeared.
   */
  private fun forEachLayerBehind(action: (view: View, backgroundOnly: Boolean) -> Unit) {
    val levels = ArrayList<List<Pair<View, Boolean>>>()
    var child: View = host
    var parent = child.parent as? ViewGroup
    while (parent != null && !isScreen(child)) {
      val index = parent.indexOfChild(child)
      levels += listOf(parent to true) +
        (0 until index).map(parent::getChildAt)
          .filter { it.visibility == View.VISIBLE }
          .map { it to false }
      child = parent
      parent = parent.parent as? ViewGroup
    }
    if (parent != null) levels += listOf(child to true)
    for (level in levels.asReversed()) level.forEach { (view, backgroundOnly) -> action(view, backgroundOnly) }
  }

  private fun isScreen(view: View) =
    view.javaClass.name.startsWith("com.swmansion.rnscreens.") &&
      view.javaClass.simpleName in SCREEN_CLASSES

  private companion object {
    // react-native-screens' page views (legacy Screen, core StackScreen and TabsScreen).
    val SCREEN_CLASSES = setOf("Screen", "StackScreen", "TabsScreen")
  }

  private val preDraw = ViewTreeObserver.OnPreDrawListener {
    var dirty = false
    forEachLayerBehind { view, backgroundOnly -> if (!backgroundOnly && view.isDirty) dirty = true }
    if (dirty) version++
    true
  }

  internal fun attach() {
    host.viewTreeObserver.addOnPreDrawListener(preDraw)
  }

  internal fun detach() {
    host.viewTreeObserver.removeOnPreDrawListener(preDraw)
  }
}

/**
 * A [Backdrop] for glass in its own window, such as an anchored menu's dialog: samples the
 * window that [host] lives in, under the glass's position on screen. [ViewBehindBackdrop] would
 * sample only what precedes the menu's zero-size host, from that host's origin.
 */
class WindowBackdrop(private val host: View) : Backdrop {
  override val isCoordinatesDependent: Boolean = true

  private var version by mutableIntStateOf(0)
  private val rootLocation = IntArray(2)
  private val traversalNodes: MutableSet<View> = Collections.newSetFromMap(IdentityHashMap())

  override fun DrawScope.drawBackdrop(
    density: Density,
    coordinates: LayoutCoordinates?,
    layerBlock: (GraphicsLayerScope.() -> Unit)?,
    downscaleFactor: Float,
  ) {
    @Suppress("UNUSED_EXPRESSION")
    version
    val onScreen = coordinates?.positionOnScreen() ?: return
    val root = host.rootView
    root.getLocationOnScreen(rootLocation)
    val scale = if (downscaleFactor > 1f) 1f / downscaleFactor else 1f
    try {
      drawIntoCanvas { canvas ->
        val native = canvas.nativeCanvas
        val checkpoint = native.save()
        native.scale(scale, scale)
        native.translate(rootLocation[0] - onScreen.x, rootLocation[1] - onScreen.y)
        traversalNodes.clear()
        collectBackdropTraversalNodes(root, traversalNodes)
        drawViewSafely(root, native, traversalNodes)
        native.restoreToCount(checkpoint)
      }
    } finally {
      traversalNodes.clear()
    }
  }

  private val preDraw = ViewTreeObserver.OnPreDrawListener {
    version++
    true
  }

  internal fun attach() {
    host.viewTreeObserver.addOnPreDrawListener(preDraw)
  }

  internal fun detach() {
    host.viewTreeObserver.removeOnPreDrawListener(preDraw)
  }
}

// Replaying WebView's hardware functor (AwDrawFn) into offscreen backdrop RenderNodes exhausts
// Chromium's tile pool and stalls Vulkan queue submission; SurfaceView/TextureView punch holes.
private fun isBackdropUnsafeView(view: View): Boolean =
  view is WebView || view is SurfaceView || view is TextureView

private fun collectBackdropTraversalNodes(view: View, out: MutableSet<View>): Boolean {
  if (view.visibility != View.VISIBLE || view.alpha <= 0f) return false
  if (isBackdropUnsafeView(view)) {
    out.add(view)
    return true
  }
  var needsTraversal = view is ScrollView
  if (view is ViewGroup) {
    for (index in 0 until view.childCount) {
      if (collectBackdropTraversalNodes(view.getChildAt(index), out)) {
        needsTraversal = true
      }
    }
  }
  if (needsTraversal) out.add(view)
  return needsTraversal
}

/**
 * Draws [view] into a backdrop canvas in [view]'s local frame while skipping [ScrollView] itself
 * (so Android 12+ stretch overscroll never stretches the glass) and skipping hardware-surface
 * views ([WebView], [SurfaceView], [TextureView]) along with off-clip subtrees.
 */
private fun drawViewSafely(view: View, canvas: Canvas, traversalNodes: Set<View>) {
  if (view.visibility != View.VISIBLE || view.alpha <= 0f) return
  if (view.width <= 0 || view.height <= 0) return
  if (isBackdropUnsafeView(view)) {
    view.background?.draw(canvas)
    return
  }
  val clipsSelf = view is ScrollView || view !is ViewGroup || view.clipChildren
  if (clipsSelf && canvas.quickReject(0f, 0f, view.width.toFloat(), view.height.toFloat())) {
    return
  }
  if (view !in traversalNodes) {
    view.clipBounds?.let(canvas::clipRect)
    val scrollX = view.scrollX
    val scrollY = view.scrollY
    if (scrollX != 0 || scrollY != 0) {
      canvas.translate(-scrollX.toFloat(), -scrollY.toFloat())
    }
    view.draw(canvas)
    return
  }
  val group = view as ViewGroup
  if (clipsSelf) {
    canvas.clipRect(0, 0, view.width, view.height)
  }
  view.clipBounds?.let(canvas::clipRect)
  view.background?.draw(canvas)
  val scrollX = view.scrollX
  val scrollY = view.scrollY
  if (scrollX != 0 || scrollY != 0) {
    canvas.translate(-scrollX.toFloat(), -scrollY.toFloat())
  }
  for (index in 0 until group.childCount) {
    val child = group.getChildAt(index)
    if (child.visibility != View.VISIBLE || child.alpha <= 0f) continue
    if (child.width <= 0 || child.height <= 0) continue
    val childCheckpoint = canvas.save()
    canvas.translate(child.left.toFloat(), child.top.toFloat())
    if (!child.matrix.isIdentity) canvas.concat(child.matrix)
    val childClips = child is ScrollView || child !is ViewGroup || child.clipChildren
    if (childClips && canvas.quickReject(0f, 0f, child.width.toFloat(), child.height.toFloat())) {
      canvas.restoreToCount(childCheckpoint)
      continue
    }
    if (child.alpha < 1f) {
      canvas.saveLayerAlpha(
        0f,
        0f,
        child.width.toFloat(),
        child.height.toFloat(),
        (child.alpha * 255).toInt(),
      )
    }
    drawViewSafely(child, canvas, traversalNodes)
    canvas.restoreToCount(childCheckpoint)
  }
}

// bdFun's TeakTheme spec with advanced material on: blur needs RenderEffect shaders (API 33).
private val HyperGlassSpec = TeakMaterialSpec(
  enabled = true,
  blurEnabled = Build.VERSION.SDK_INT >= 33,
  navigationTintAlpha = 0.72f,
  fineTuning = TeakMaterialFineTuning.Default.copy(
    refractionEnabled = true,
    postRefractionBlurEnabled = true,
  ),
)

/** Turns on TeakUI's glass for [content], sampling the React Native views behind this host. */
@Composable
fun HyperGlass(content: @Composable () -> Unit) {
  val view = LocalView.current
  val backdrop = remember(view) { ViewBehindBackdrop(view) }
  DisposableEffect(backdrop) {
    backdrop.attach()
    onDispose { backdrop.detach() }
  }
  HyperGlassProvider(backdrop, content)
}

/** [HyperGlass] for glass that opens in its own window, sampling this host's whole window. */
@Composable
fun HyperWindowGlass(content: @Composable () -> Unit) {
  val view = LocalView.current
  val backdrop = remember(view) { WindowBackdrop(view) }
  DisposableEffect(backdrop) {
    backdrop.attach()
    onDispose { backdrop.detach() }
  }
  HyperGlassProvider(backdrop, content)
}

@Composable
private fun HyperGlassProvider(backdrop: Backdrop, content: @Composable () -> Unit) {
  CompositionLocalProvider(
    LocalTeakMaterialSpec provides HyperGlassSpec,
    LocalTeakBackdrop provides backdrop,
    content = content,
  )
}
