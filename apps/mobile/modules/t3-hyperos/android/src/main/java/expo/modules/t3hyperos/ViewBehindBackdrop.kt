package expo.modules.t3hyperos

import android.graphics.Canvas
import android.graphics.RenderNode
import android.os.Build
import android.view.SurfaceView
import android.view.TextureView
import android.view.View
import android.view.ViewGroup
import android.view.ViewTreeObserver
import android.webkit.WebView
import android.widget.HorizontalScrollView
import android.widget.ScrollView
import androidx.core.widget.NestedScrollView
import java.util.Collections
import java.util.IdentityHashMap
import java.util.WeakHashMap
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.runtime.snapshots.Snapshot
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
 * Coordinates all active HyperGlass backdrops on the UI thread so:
 * 1) Glass hosts never recursively record each other into nested offscreen display lists.
 * 2) Scroll containers only use an isolated per-frame [RenderNode] while at an overscroll edge
 *    (preventing stale Android 12+ StretchEffect from pinning a full-screen offscreen layer).
 * 3) View-tree traversal classification and scroll-view tracking are shared across glass surfaces.
 */
private object BackdropFrameCoordinator {
  private var activeRecordingDepth = 0
  private var frameSeq = 1L
  private var layoutEpoch = 1L
  private var structureEpoch = 1L
  private var lastLayoutFrameSeq = -1L
  private var drewSinceLastPreDraw = true

  private val glassHosts = IdentityHashMap<View, Int>()
  // Only populated for the active frameSeq when a ScrollView is at an overscroll edge; cleared on
  // the next frame so a finished EdgeEffect StretchEffect can never stick across frames.
  private val edgeScrollNodes = IdentityHashMap<View, RenderNode>()
  private val traversalCache = WeakHashMap<View, CachedTraversal>()

  private class CachedTraversal {
    var frame: Long = -1L
    var layoutEpoch: Long = -1L
    var structureEpoch: Long = -1L
    var skipGlass: Boolean = false
    val traversalNodes: MutableSet<View> = Collections.newSetFromMap(IdentityHashMap())
    val unsafeNodes: MutableSet<View> = Collections.newSetFromMap(IdentityHashMap())
    val scrollViews: ArrayList<View> = ArrayList(4)
  }

  val isRecording: Boolean
    get() = activeRecordingDepth > 0

  fun registerGlassHost(view: View) {
    val prev = glassHosts[view] ?: 0
    glassHosts[view] = prev + 1
    if (prev == 0) structureEpoch++
  }

  fun unregisterGlassHost(view: View) {
    val next = (glassHosts[view] ?: 0) - 1
    if (next <= 0) {
      if (glassHosts.remove(view) != null) structureEpoch++
    } else {
      glassHosts[view] = next
    }
    if (glassHosts.isEmpty()) {
      edgeScrollNodes.clear()
    }
  }

  fun isGlassHost(view: View): Boolean = glassHosts.containsKey(view)

  fun onGlobalLayout() {
    if (lastLayoutFrameSeq != frameSeq) {
      lastLayoutFrameSeq = frameSeq
      layoutEpoch++
    }
  }

  fun onPreDraw() {
    if (drewSinceLastPreDraw) {
      frameSeq++
      drewSinceLastPreDraw = false
      if (edgeScrollNodes.isNotEmpty()) {
        edgeScrollNodes.clear()
      }
    }
  }

  inline fun withRecording(block: () -> Unit) {
    if (activeRecordingDepth > 0) return
    drewSinceLastPreDraw = true
    activeRecordingDepth++
    try {
      block()
    } finally {
      activeRecordingDepth--
    }
  }

  private fun obtainTraversal(root: View, skipGlassHosts: Boolean): CachedTraversal {
    val cached = traversalCache.getOrPut(root) { CachedTraversal() }
    val needsRebuild =
      cached.frame < 0L ||
        cached.skipGlass != skipGlassHosts ||
        cached.layoutEpoch != layoutEpoch ||
        cached.structureEpoch != structureEpoch ||
        (frameSeq - cached.frame) >= 120L
    if (needsRebuild) {
      cached.frame = frameSeq
      cached.layoutEpoch = layoutEpoch
      cached.structureEpoch = structureEpoch
      cached.skipGlass = skipGlassHosts
      cached.traversalNodes.clear()
      cached.unsafeNodes.clear()
      cached.scrollViews.clear()
      collectBackdropTraversalNodes(
        root,
        skipGlassHosts,
        cached.traversalNodes,
        cached.unsafeNodes,
        cached.scrollViews,
      )
    }
    return cached
  }

  fun getTraversalSets(root: View, skipGlassHosts: Boolean): Pair<Set<View>, Set<View>> {
    val cached = obtainTraversal(root, skipGlassHosts)
    return cached.traversalNodes to cached.unsafeNodes
  }

  fun getScrollViews(root: View, skipGlassHosts: Boolean): List<View> =
    obtainTraversal(root, skipGlassHosts).scrollViews

  fun obtainEdgeScrollRenderNode(view: View): RenderNode {
    edgeScrollNodes[view]?.let { return it }
    val node = RenderNode("HyperGlassScroll")
    node.setPosition(0, 0, view.width, view.height)
    node.clipToBounds = true
    val nodeCanvas = node.beginRecording(view.width, view.height)
    try {
      view.clipBounds?.let(nodeCanvas::clipRect)
      val scrollX = view.scrollX
      val scrollY = view.scrollY
      if (scrollX != 0 || scrollY != 0) {
        nodeCanvas.translate(-scrollX.toFloat(), -scrollY.toFloat())
      }
      view.draw(nodeCanvas)
    } finally {
      node.endRecording()
    }
    edgeScrollNodes[view] = node
    return node
  }
}

/**
 * A Miuix [Backdrop] that samples the Android views painted behind [host]: every sibling that
 * precedes [host], or one of its ancestors, in its parent. React Native draws T3's pages, so
 * TeakUI's Compose-only `LayerBackdrop` cannot see them; this records their display lists instead.
 */
class ViewBehindBackdrop(private val host: View) : Backdrop {
  override val isCoordinatesDependent: Boolean = true

  // Read while drawing, so a change behind the glass redraws it.
  private var version by mutableIntStateOf(0)
  private var attached = false
  private val location = IntArray(2)
  private val hostLocation = IntArray(2)
  private val ancestorChain = ArrayList<View>(16)
  private val layerViews = ArrayList<View>(24)
  private val layerBgOnly = ArrayList<Boolean>(24)
  private val lastScrollPacked = IdentityHashMap<View, Long>()
  private val lastTransformPacked = IdentityHashMap<View, Long>()

  override fun DrawScope.drawBackdrop(
    density: Density,
    coordinates: LayoutCoordinates?,
    layerBlock: (GraphicsLayerScope.() -> Unit)?,
    downscaleFactor: Float,
  ) {
    @Suppress("UNUSED_EXPRESSION")
    version
    if (BackdropFrameCoordinator.isRecording || !isEffectivelyVisible(host)) return
    // Compose caches its window position until the next layout, so a page pushed in with a
    // translation animation kept a stale origin and drew the sample offset. Ask the host directly.
    val inRoot = coordinates?.positionInRoot() ?: return
    host.getLocationInWindow(hostLocation)
    val originX = hostLocation[0] + inRoot.x
    val originY = hostLocation[1] + inRoot.y
    val hostW = host.width
    val hostH = host.height
    val hostCanCull = host.matrix.isIdentity && hostW > 0 && hostH > 0
    val cullPad = (128f * density.density).toInt()
    val childCullPadPx = 16f * density.density
    val scale = if (downscaleFactor > 1f) 1f / downscaleFactor else 1f
    BackdropFrameCoordinator.withRecording {
      collectLayersBehind()
      drawIntoCanvas { canvas ->
        val native = canvas.nativeCanvas
        for (i in 0 until layerViews.size) {
          val view = layerViews[i]
          val backgroundOnly = layerBgOnly[i]
          // A sibling is drawn the way its parent would: at its frame, through its own transform
          // and alpha. Retained workspace panes hide with opacity 0 and must not show through.
          if (!backgroundOnly && (view.alpha <= 0f || BackdropFrameCoordinator.isGlassHost(view))) {
            continue
          }
          val parent = view.parent as? View
          if (backgroundOnly || parent == null) {
            view.getLocationInWindow(location)
          } else {
            parent.getLocationInWindow(location)
            location[0] += view.left - parent.scrollX
            location[1] += view.top - parent.scrollY
          }
          if (!backgroundOnly && hostCanCull && view.matrix.isIdentity) {
            if (!rectsOverlap(
                location[0], location[1], view.width, view.height,
                hostLocation[0] - cullPad, hostLocation[1] - cullPad,
                hostW + cullPad * 2, hostH + cullPad * 2,
              )) {
              continue
            }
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
            val (traversalNodes, unsafeNodes) = BackdropFrameCoordinator.getTraversalSets(view, skipGlassHosts = true)
            drawViewSafely(view, native, traversalNodes, unsafeNodes, skipGlassHosts = true, childCullPadPx = childCullPadPx)
          }
          native.restoreToCount(checkpoint)
        }
      }
      layerViews.clear()
      layerBgOnly.clear()
    }
  }

  /**
   * Populates [layerViews] and [layerBgOnly] back-to-front without per-frame heap allocations:
   * each ancestor's own background, then its children that precede the path to [host]. Stops at
   * the enclosing react-native-screens screen, keeping only that screen's background.
   */
  private fun collectLayersBehind() {
    ancestorChain.clear()
    layerViews.clear()
    layerBgOnly.clear()
    var child: View = host
    var parent = child.parent as? ViewGroup
    while (parent != null && !isScreen(child)) {
      ancestorChain.add(child)
      child = parent
      parent = parent.parent as? ViewGroup
    }
    if (parent != null) {
      // `child` is the enclosing Screen; keep only its background.
      layerViews.add(child)
      layerBgOnly.add(true)
    }
    for (idx in ancestorChain.size - 1 downTo 0) {
      val pathChild = ancestorChain[idx]
      val group = pathChild.parent as? ViewGroup ?: continue
      layerViews.add(group)
      layerBgOnly.add(true)
      val childIndex = group.indexOfChild(pathChild)
      for (i in 0 until childIndex) {
        val sibling = group.getChildAt(i)
        if (sibling.visibility == View.VISIBLE) {
          layerViews.add(sibling)
          layerBgOnly.add(false)
        }
      }
    }
    ancestorChain.clear()
  }

  private fun isScreen(view: View) =
    view.javaClass.name.startsWith("com.swmansion.rnscreens.") &&
      view.javaClass.simpleName in SCREEN_CLASSES

  private companion object {
    // react-native-screens' page views (legacy Screen, core StackScreen and TabsScreen).
    val SCREEN_CLASSES = setOf("Screen", "StackScreen", "TabsScreen")
  }

  private val preDraw = ViewTreeObserver.OnPreDrawListener {
    BackdropFrameCoordinator.onPreDraw()
    if (!isEffectivelyVisible(host)) {
      return@OnPreDrawListener true
    }
    val hostCanCull = host.matrix.isIdentity
    if (hostCanCull) host.getLocationInWindow(hostLocation)
    val pad = (128f * host.resources.displayMetrics.density).toInt()
    collectLayersBehind()
    var dirty = false
    for (i in 0 until layerViews.size) {
      if (layerBgOnly[i]) continue
      val view = layerViews[i]
      if (view.alpha <= 0f || BackdropFrameCoordinator.isGlassHost(view)) continue
      if (hostCanCull && view.matrix.isIdentity) {
        view.getLocationInWindow(location)
        if (!rectsOverlap(
            location[0], location[1], view.width, view.height,
            hostLocation[0] - pad, hostLocation[1] - pad,
            host.width + pad * 2, host.height + pad * 2,
          )) {
          continue
        }
      }
      val transformHash = packViewTransform(view)
      val prevTransform = lastTransformPacked.put(view, transformHash)
      if (view.isDirty || view.isLayoutRequested || prevTransform == null || prevTransform != transformHash) {
        dirty = true
      }
      val scrollViews = BackdropFrameCoordinator.getScrollViews(view, skipGlassHosts = true)
      for (s in 0 until scrollViews.size) {
        val sv = scrollViews[s]
        if (!isEffectivelyVisible(sv)) continue
        val packed = packScroll(sv)
        val prev = lastScrollPacked.put(sv, packed)
        if (sv.isDirty || sv.isLayoutRequested || prev == null || prev != packed) {
          dirty = true
        }
      }
    }
    layerViews.clear()
    layerBgOnly.clear()
    if (lastScrollPacked.size > 32) {
      lastScrollPacked.entries.removeAll { !it.key.isAttachedToWindow }
    }
    if (lastTransformPacked.size > 32) {
      lastTransformPacked.entries.removeAll { !it.key.isAttachedToWindow }
    }
    if (dirty) {
      version++
      if (!BackdropFrameCoordinator.isRecording) {
        Snapshot.sendApplyNotifications()
      }
    }
    true
  }

  private val globalLayout = ViewTreeObserver.OnGlobalLayoutListener {
    BackdropFrameCoordinator.onGlobalLayout()
  }

  internal fun attach() {
    if (attached) return
    attached = true
    BackdropFrameCoordinator.registerGlassHost(host)
    val observer = host.viewTreeObserver
    observer.addOnGlobalLayoutListener(globalLayout)
    observer.addOnPreDrawListener(preDraw)
  }

  internal fun detach() {
    if (!attached) return
    attached = false
    val observer = host.viewTreeObserver
    observer.removeOnPreDrawListener(preDraw)
    observer.removeOnGlobalLayoutListener(globalLayout)
    BackdropFrameCoordinator.unregisterGlassHost(host)
    lastScrollPacked.clear()
    lastTransformPacked.clear()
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
  private var attached = false
  private val rootLocation = IntArray(2)

  override fun DrawScope.drawBackdrop(
    density: Density,
    coordinates: LayoutCoordinates?,
    layerBlock: (GraphicsLayerScope.() -> Unit)?,
    downscaleFactor: Float,
  ) {
    @Suppress("UNUSED_EXPRESSION")
    version
    if (BackdropFrameCoordinator.isRecording) return
    val onScreen = coordinates?.positionOnScreen() ?: return
    val root = host.rootView
    root.getLocationOnScreen(rootLocation)
    val childCullPadPx = 16f * density.density
    val scale = if (downscaleFactor > 1f) 1f / downscaleFactor else 1f
    BackdropFrameCoordinator.withRecording {
      drawIntoCanvas { canvas ->
        val native = canvas.nativeCanvas
        val checkpoint = native.save()
        native.scale(scale, scale)
        native.translate(rootLocation[0] - onScreen.x, rootLocation[1] - onScreen.y)
        val (traversalNodes, unsafeNodes) = BackdropFrameCoordinator.getTraversalSets(root, skipGlassHosts = false)
        drawViewSafely(root, native, traversalNodes, unsafeNodes, skipGlassHosts = false, childCullPadPx = childCullPadPx)
        native.restoreToCount(checkpoint)
      }
    }
  }

  private val preDraw = ViewTreeObserver.OnPreDrawListener {
    BackdropFrameCoordinator.onPreDraw()
    // WindowBackdrop hosts (e.g. HyperMenuView) are intentionally 0x0 anchors in the main window.
    if (host.isShown && host.rootView.isDirty) {
      version++
      if (!BackdropFrameCoordinator.isRecording) {
        Snapshot.sendApplyNotifications()
      }
    }
    true
  }

  private val globalLayout = ViewTreeObserver.OnGlobalLayoutListener {
    BackdropFrameCoordinator.onGlobalLayout()
  }

  internal fun attach() {
    if (attached) return
    attached = true
    val observer = host.viewTreeObserver
    observer.addOnGlobalLayoutListener(globalLayout)
    observer.addOnPreDrawListener(preDraw)
  }

  internal fun detach() {
    if (!attached) return
    attached = false
    val observer = host.viewTreeObserver
    observer.removeOnPreDrawListener(preDraw)
    observer.removeOnGlobalLayoutListener(globalLayout)
  }
}

private fun isEffectivelyVisible(view: View): Boolean {
  if (!view.isShown || view.width <= 0 || view.height <= 0) return false
  var cur: View? = view
  while (cur != null) {
    if (cur.visibility != View.VISIBLE || cur.alpha <= 0f) return false
    cur = cur.parent as? View
  }
  return true
}

private fun packScroll(view: View): Long =
  (view.scrollX.toLong() shl 32) or (view.scrollY.toLong() and 0xffffffffL)

private fun packViewTransform(view: View): Long {
  var h = view.left.toLong() * 31L + view.top.toLong()
  h = h * 31L + java.lang.Float.floatToRawIntBits(view.translationX).toLong()
  h = h * 31L + java.lang.Float.floatToRawIntBits(view.translationY).toLong()
  h = h * 31L + java.lang.Float.floatToRawIntBits(view.alpha).toLong()
  return h
}

private fun isAtScrollEdge(view: View): Boolean = when (view) {
  is HorizontalScrollView -> !view.canScrollHorizontally(-1) || !view.canScrollHorizontally(1)
  else -> !view.canScrollVertically(-1) || !view.canScrollVertically(1)
}

private fun rectsOverlap(
  ax: Int, ay: Int, aw: Int, ah: Int,
  bx: Int, by: Int, bw: Int, bh: Int,
): Boolean = ax < bx + bw && ax + aw > bx && ay < by + bh && ay + ah > by

// Replaying WebView's hardware functor (AwDrawFn) into offscreen backdrop RenderNodes exhausts
// Chromium's tile pool and stalls Vulkan queue submission; SurfaceView/TextureView punch holes.
private fun isBackdropUnsafeView(view: View): Boolean =
  view is WebView || view is SurfaceView || view is TextureView

private fun isBackdropScrollContainer(view: View): Boolean =
  view is ScrollView || view is HorizontalScrollView || view is NestedScrollView

// Tracks both ancestors that need custom traversal (scroll containers, glass hosts, and unsafe
// views) and ancestors that actually contain unsafe hardware views.
private const val BACKDROP_NEEDS_TRAVERSAL = 1
private const val BACKDROP_HAS_UNSAFE = 2

private fun collectBackdropTraversalNodes(
  view: View,
  skipGlassHosts: Boolean,
  traversalNodes: MutableSet<View>,
  unsafeNodes: MutableSet<View>,
  scrollViews: MutableList<View>,
): Int {
  // Visibility changes trigger layout (invalidating the cache); alpha animations do not, so keep
  // alpha-0 subtrees in the topology cache and cull alpha <= 0 at draw/preDraw time instead.
  if (view.visibility != View.VISIBLE) return 0
  if (skipGlassHosts && BackdropFrameCoordinator.isGlassHost(view)) {
    traversalNodes.add(view)
    unsafeNodes.add(view)
    return BACKDROP_NEEDS_TRAVERSAL or BACKDROP_HAS_UNSAFE
  }
  if (isBackdropUnsafeView(view)) {
    traversalNodes.add(view)
    unsafeNodes.add(view)
    return BACKDROP_NEEDS_TRAVERSAL or BACKDROP_HAS_UNSAFE
  }
  val isScroll = isBackdropScrollContainer(view)
  if (isScroll) scrollViews.add(view)
  var flags = if (isScroll) BACKDROP_NEEDS_TRAVERSAL else 0
  if (view is ViewGroup) {
    for (index in 0 until view.childCount) {
      flags = flags or collectBackdropTraversalNodes(
        view.getChildAt(index),
        skipGlassHosts,
        traversalNodes,
        unsafeNodes,
        scrollViews,
      )
    }
  }
  if ((flags and BACKDROP_NEEDS_TRAVERSAL) != 0) traversalNodes.add(view)
  if ((flags and BACKDROP_HAS_UNSAFE) != 0) unsafeNodes.add(view)
  return flags
}

/**
 * Walks large unclipped wrappers inside a [ScrollView] (e.g. LegendList's content/items views)
 * and rejects rows outside the glass layer's clip rect before calling [View.draw], cutting
 * backdrop display-list recording from every mounted row down to only the 1–2 intersecting rows.
 */
private fun drawClippedScrollChildren(
  group: ViewGroup,
  canvas: Canvas,
  viewportW: Int,
  viewportH: Int,
  padPx: Float,
  depth: Int,
) {
  for (index in 0 until group.childCount) {
    val child = group.getChildAt(index)
    if (child.visibility != View.VISIBLE || child.alpha <= 0f) continue
    val cw = child.width
    val ch = child.height
    if (cw <= 0 || ch <= 0) continue

    val identityMatrix = child.matrix.isIdentity
    if (identityMatrix && canvas.quickReject(
        child.left - padPx,
        child.top - padPx,
        child.right + padPx,
        child.bottom + padPx,
      )) {
      continue
    }

    val checkpoint = canvas.save()
    canvas.translate(child.left.toFloat(), child.top.toFloat())
    if (!identityMatrix) {
      canvas.concat(child.matrix)
      if (canvas.quickReject(-padPx, -padPx, cw + padPx, ch + padPx)) {
        canvas.restoreToCount(checkpoint)
        continue
      }
    }

    if (child.alpha < 1f) {
      canvas.saveLayerAlpha(0f, 0f, cw.toFloat(), ch.toFloat(), (child.alpha * 255).toInt())
    }

    val canRecurse =
      child is ViewGroup &&
        depth < 3 &&
        !child.clipToOutline &&
        child.childCount > 0 &&
        (ch > viewportH || cw > viewportW || child.childCount >= 8) &&
        !isBackdropScrollContainer(child)

    if (canRecurse) {
      val childGroup = child as ViewGroup
      if (childGroup.clipChildren) {
        canvas.clipRect(0, 0, cw, ch)
      }
      childGroup.clipBounds?.let(canvas::clipRect)
      childGroup.background?.draw(canvas)
      val sx = childGroup.scrollX
      val sy = childGroup.scrollY
      if (sx != 0 || sy != 0) {
        canvas.translate(-sx.toFloat(), -sy.toFloat())
      }
      drawClippedScrollChildren(childGroup, canvas, viewportW, viewportH, padPx, depth + 1)
    } else {
      child.clipBounds?.let(canvas::clipRect)
      val sx = child.scrollX
      val sy = child.scrollY
      if (sx != 0 || sy != 0) {
        canvas.translate(-sx.toFloat(), -sy.toFloat())
      }
      child.draw(canvas)
    }
    canvas.restoreToCount(checkpoint)
  }
}

/**
 * Draws [view] into a backdrop canvas in [view]'s local frame while isolating edge-overscrolling
 * scroll containers in a fresh per-frame [RenderNode] (so Android 12+ stretch overscroll stretches
 * the sampled list 1:1 with the screen without sticking a full-screen offscreen layer mid-scroll)
 * and skipping hardware-surface views ([WebView], [SurfaceView], [TextureView]), nested glass
 * hosts, and off-clip subtrees.
 */
private fun drawViewSafely(
  view: View,
  canvas: Canvas,
  traversalNodes: Set<View>,
  unsafeNodes: Set<View>,
  skipGlassHosts: Boolean,
  childCullPadPx: Float,
) {
  if (view.visibility != View.VISIBLE || view.alpha <= 0f) return
  if (view.width <= 0 || view.height <= 0) return
  if (skipGlassHosts && BackdropFrameCoordinator.isGlassHost(view)) return
  if (isBackdropUnsafeView(view)) {
    view.background?.draw(canvas)
    return
  }
  val isScroll = isBackdropScrollContainer(view)
  val clipsSelf = isScroll || view !is ViewGroup || view.clipChildren
  if (clipsSelf && canvas.quickReject(0f, 0f, view.width.toFloat(), view.height.toFloat())) {
    return
  }
  // Safe scroll containers: mid-scroll clip-cull children directly into the glass layer (zero
  // full-screen offscreen FBO and skipping off-clip rows). At an overscroll edge, isolate in a
  // fresh per-frame RenderNode so Android 12+ EdgeEffect stretch applies 1:1 without leaking.
  if (isScroll && view !in unsafeNodes) {
    if (isAtScrollEdge(view) && Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q && canvas.isHardwareAccelerated) {
      canvas.drawRenderNode(BackdropFrameCoordinator.obtainEdgeScrollRenderNode(view))
    } else {
      canvas.clipRect(0, 0, view.width, view.height)
      view.clipBounds?.let(canvas::clipRect)
      view.background?.draw(canvas)
      val group = view as ViewGroup
      if (group.clipToPadding &&
        (group.paddingLeft != 0 || group.paddingTop != 0 || group.paddingRight != 0 || group.paddingBottom != 0)
      ) {
        canvas.clipRect(
          group.paddingLeft,
          group.paddingTop,
          group.width - group.paddingRight,
          group.height - group.paddingBottom,
        )
      }
      val scrollX = view.scrollX
      val scrollY = view.scrollY
      if (scrollX != 0 || scrollY != 0) {
        canvas.translate(-scrollX.toFloat(), -scrollY.toFloat())
      }
      drawClippedScrollChildren(group, canvas, view.width, view.height, childCullPadPx, depth = 0)
    }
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
    if (skipGlassHosts && BackdropFrameCoordinator.isGlassHost(child)) continue
    val identityMatrix = child.matrix.isIdentity
    val childClips = isBackdropScrollContainer(child) || child !is ViewGroup || child.clipChildren
    if (identityMatrix && childClips && canvas.quickReject(
        child.left.toFloat(),
        child.top.toFloat(),
        child.right.toFloat(),
        child.bottom.toFloat(),
      )) {
      continue
    }
    val childCheckpoint = canvas.save()
    canvas.translate(child.left.toFloat(), child.top.toFloat())
    if (!identityMatrix) {
      canvas.concat(child.matrix)
      if (childClips && canvas.quickReject(0f, 0f, child.width.toFloat(), child.height.toFloat())) {
        canvas.restoreToCount(childCheckpoint)
        continue
      }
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
    drawViewSafely(child, canvas, traversalNodes, unsafeNodes, skipGlassHosts, childCullPadPx)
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
fun HyperGlass(enabled: Boolean = true, content: @Composable () -> Unit) {
  val view = LocalView.current
  val backdrop = remember(view) { ViewBehindBackdrop(view) }
  DisposableEffect(backdrop, enabled) {
    if (enabled) backdrop.attach() else backdrop.detach()
    onDispose { backdrop.detach() }
  }
  HyperGlassProvider(if (enabled) backdrop else null, content)
}

/** [HyperGlass] for glass that opens in its own window, sampling this host's whole window. */
@Composable
fun HyperWindowGlass(enabled: Boolean = true, content: @Composable () -> Unit) {
  val view = LocalView.current
  val backdrop = remember(view) { WindowBackdrop(view) }
  DisposableEffect(backdrop, enabled) {
    if (enabled) backdrop.attach() else backdrop.detach()
    onDispose { backdrop.detach() }
  }
  HyperGlassProvider(if (enabled) backdrop else null, content)
}

@Composable
private fun HyperGlassProvider(backdrop: Backdrop?, content: @Composable () -> Unit) {
  CompositionLocalProvider(
    LocalTeakMaterialSpec provides HyperGlassSpec,
    LocalTeakBackdrop provides backdrop,
    content = content,
  )
}
