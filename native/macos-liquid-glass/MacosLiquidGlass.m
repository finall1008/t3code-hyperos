#import <AppKit/AppKit.h>
#import <QuartzCore/QuartzCore.h>
#import <stdint.h>

static inline void T3RunOnMainThreadSync(dispatch_block_t block) {
  if ([NSThread isMainThread]) {
    block();
  } else {
    dispatch_sync(dispatch_get_main_queue(), block);
  }
}

static inline NSColor *T3ColorFromRGB(uint32_t rgb) {
  CGFloat r = ((rgb >> 16) & 0xFF) / 255.0;
  CGFloat g = ((rgb >> 8) & 0xFF) / 255.0;
  CGFloat b = (rgb & 0xFF) / 255.0;
  return [NSColor colorWithSRGBRed:r green:g blue:b alpha:1.0];
}

// Layer 0: full-window backdrop matching the active web theme background, with an even-odd
// rounded-rect cutout strictly under the floating sidebar glass card so the desktop wallpaper
// and windows behind T3 Code refract directly through the sidebar glass.
@interface T3WindowBackdropView : NSView
@property (nonatomic, strong) CAShapeLayer *fillLayer;
@property (nonatomic, strong) NSColor *backdropColor;
@property (nonatomic, assign) NSRect cutoutRect;
@property (nonatomic, assign) CGFloat cutoutCornerRadius;
@property (nonatomic, assign) BOOL cutoutVisible;
- (void)refreshMaskPath;
@end

@implementation T3WindowBackdropView

- (instancetype)initWithFrame:(NSRect)frameRect {
  self = [super initWithFrame:frameRect];
  if (self) {
    CALayer *rootLayer = [CALayer layer];
    self.layer = rootLayer;
    self.wantsLayer = YES;
    self.autoresizingMask = NSViewWidthSizable | NSViewHeightSizable;
    _fillLayer = [CAShapeLayer layer];
    _fillLayer.fillRule = kCAFillRuleEvenOdd;
    _fillLayer.actions = @{
      @"path": [NSNull null],
      @"fillColor": [NSNull null],
      @"bounds": [NSNull null],
      @"position": [NSNull null],
    };
    [rootLayer addSublayer:_fillLayer];
  }
  return self;
}

- (BOOL)isOpaque {
  return NO;
}

- (NSView *)hitTest:(NSPoint)point {
  return nil;
}

- (void)layout {
  [super layout];
  [self refreshMaskPath];
}

- (void)setBackdropColor:(NSColor *)backdropColor {
  _backdropColor = backdropColor;
  [CATransaction begin];
  [CATransaction setDisableActions:YES];
  self.fillLayer.fillColor = backdropColor.CGColor;
  [CATransaction commit];
}

- (void)refreshMaskPath {
  CGRect bounds = self.bounds;
  if (CGRectIsEmpty(bounds)) {
    return;
  }

  CGMutablePathRef path = CGPathCreateMutable();
  CGPathAddRect(path, NULL, bounds);

  if (self.cutoutVisible && self.cutoutRect.size.width > 2.0 && self.cutoutRect.size.height > 2.0) {
    // Inset the cutout by 0.5pt so the glass card seals the edge cleanly with zero subpixel seam.
    CGRect hole = CGRectInset(NSRectToCGRect(self.cutoutRect), 0.5, 0.5);
    hole = CGRectIntersection(hole, bounds);
    if (!CGRectIsEmpty(hole) && hole.size.width > 1.0 && hole.size.height > 1.0) {
      CGFloat maxRadius = MIN(hole.size.width, hole.size.height) * 0.5;
      CGFloat radius = MAX(0.0, MIN(self.cutoutCornerRadius - 0.5, maxRadius));
      CGPathRef roundedHole = CGPathCreateWithRoundedRect(hole, radius, radius, NULL);
      CGPathAddPath(path, NULL, roundedHole);
      CGPathRelease(roundedHole);
    }
  }

  [CATransaction begin];
  [CATransaction setDisableActions:YES];
  self.fillLayer.frame = bounds;
  self.fillLayer.fillColor = self.backdropColor.CGColor;
  self.fillLayer.path = path;
  [CATransaction commit];

  CGPathRelease(path);
}

@end

// Layer 1 floating Liquid Glass island:
// 1. Behind-window NSVisualEffectView feeds live desktop wallpaper & underlying windows cleanly.
// 2. Native NSGlassEffectView (macOS 26+) applies optical refraction & specular edge highlights
//    without opaque gray tinting.
// 3. Real CALayer ambient shadow lifts the floating sidebar off the surrounding window canvas.
@interface T3SidebarGlassHostView : NSView
@property (nonatomic, strong) NSVisualEffectView *behindWindowView;
@property (nonatomic, strong, nullable) NSView *liquidGlassView;
@property (nonatomic, strong) CALayer *inactiveTintLayer;
@property (nonatomic, assign) BOOL usesLiquidGlass;
@property (nonatomic, assign) BOOL isDark;
@property (nonatomic, assign) BOOL isActive;
@property (nonatomic, assign) CGFloat cornerRadius;
- (instancetype)initWithFrame:(NSRect)frameRect cornerRadius:(CGFloat)cornerRadius;
- (void)applyDark:(BOOL)isDark active:(BOOL)isActive animated:(BOOL)animated;
- (void)updateCornerRadius:(CGFloat)cornerRadius;
- (void)refreshShadowPath;
@end

@implementation T3SidebarGlassHostView

- (instancetype)initWithFrame:(NSRect)frameRect cornerRadius:(CGFloat)cornerRadius {
  self = [super initWithFrame:frameRect];
  if (self) {
    CALayer *rootLayer = [CALayer layer];
    rootLayer.masksToBounds = NO;
    rootLayer.shadowColor = [NSColor blackColor].CGColor;
    rootLayer.actions = @{
      @"shadowPath": [NSNull null],
      @"bounds": [NSNull null],
      @"position": [NSNull null],
    };
    self.layer = rootLayer;
    self.wantsLayer = YES;
    _cornerRadius = cornerRadius;
    _usesLiquidGlass = NO;
    _isDark = YES;
    _isActive = YES;

    // Clipped behind-window material that samples live desktop wallpaper / windows behind T3 Code.
    NSVisualEffectView *behind = [[NSVisualEffectView alloc] initWithFrame:self.bounds];
    behind.autoresizingMask = NSViewWidthSizable | NSViewHeightSizable;
    behind.blendingMode = NSVisualEffectBlendingModeBehindWindow;
    behind.material = NSVisualEffectMaterialUnderWindowBackground;
    behind.state = NSVisualEffectStateFollowsWindowActiveState;
    behind.wantsLayer = YES;
    behind.layer.cornerRadius = cornerRadius;
    behind.layer.masksToBounds = YES;
    if (@available(macOS 10.15, *)) {
      behind.layer.cornerCurve = kCACornerCurveContinuous;
    }
    _behindWindowView = behind;
    [self addSubview:behind];

    if (@available(macOS 26.0, *)) {
      NSGlassEffectView *glass = [[NSGlassEffectView alloc] initWithFrame:self.bounds];
      glass.autoresizingMask = NSViewWidthSizable | NSViewHeightSizable;
      // Clear style with nil tint preserves crisp desktop refraction and specular rim lighting.
      glass.style = NSGlassEffectViewStyleClear;
      glass.tintColor = nil;
      glass.cornerRadius = cornerRadius;
      if (@available(macOS 27.0, *)) {
        glass.effectIsInteractive = NO;
      }
      _liquidGlassView = glass;
      _usesLiquidGlass = YES;
      [self addSubview:glass];
    } else {
      behind.material = NSVisualEffectMaterialSidebar;
    }

    // Subtle resign-key overlay that softens glass vibrancy when the window loses focus.
    _inactiveTintLayer = [CALayer layer];
    _inactiveTintLayer.frame = self.bounds;
    _inactiveTintLayer.cornerRadius = cornerRadius;
    if (@available(macOS 10.15, *)) {
      _inactiveTintLayer.cornerCurve = kCACornerCurveContinuous;
    }
    _inactiveTintLayer.masksToBounds = YES;
    _inactiveTintLayer.opacity = 0.0f;
    _inactiveTintLayer.zPosition = 5.0;
    [rootLayer addSublayer:_inactiveTintLayer];
  }
  return self;
}

- (BOOL)isOpaque {
  return NO;
}

- (NSView *)hitTest:(NSPoint)point {
  return nil;
}

- (void)refreshShadowPath {
  CGRect bounds = self.bounds;
  if (CGRectIsEmpty(bounds) || !self.layer) {
    return;
  }
  CGFloat maxRadius = MIN(bounds.size.width, bounds.size.height) * 0.5;
  CGFloat radius = MAX(0.0, MIN(self.cornerRadius, maxRadius));
  CGPathRef path = CGPathCreateWithRoundedRect(bounds, radius, radius, NULL);
  self.layer.shadowPath = path;
  CGPathRelease(path);
}

- (void)layout {
  [super layout];
  [CATransaction begin];
  [CATransaction setDisableActions:YES];
  self.behindWindowView.frame = self.bounds;
  if (self.liquidGlassView) {
    self.liquidGlassView.frame = self.bounds;
  }
  self.inactiveTintLayer.frame = self.bounds;
  [self refreshShadowPath];
  [CATransaction commit];
}

- (void)updateCornerRadius:(CGFloat)cornerRadius {
  self.cornerRadius = cornerRadius;
  [CATransaction begin];
  [CATransaction setDisableActions:YES];
  if (self.behindWindowView.layer) {
    self.behindWindowView.layer.cornerRadius = cornerRadius;
  }
  if (@available(macOS 26.0, *)) {
    if ([self.liquidGlassView isKindOfClass:[NSGlassEffectView class]]) {
      ((NSGlassEffectView *)self.liquidGlassView).cornerRadius = cornerRadius;
    }
  }
  self.inactiveTintLayer.cornerRadius = cornerRadius;
  [self refreshShadowPath];
  [CATransaction commit];
}

- (void)applyDark:(BOOL)isDark active:(BOOL)isActive animated:(BOOL)animated {
  self.isDark = isDark;
  self.isActive = isActive;

  NSAppearance *appearance = [NSAppearance appearanceNamed:isDark ? NSAppearanceNameDarkAqua
                                                                  : NSAppearanceNameAqua];
  self.appearance = appearance;
  self.behindWindowView.appearance = appearance;
  if (self.liquidGlassView) {
    self.liquidGlassView.appearance = appearance;
  }

  // Use HUDWindow in dark mode for deep smoked-glass behind-window vibrancy (avoids washed-out gray),
  // and Sidebar material in light mode for crisp cool frosted depth.
  self.behindWindowView.material =
    isDark ? NSVisualEffectMaterialHUDWindow : NSVisualEffectMaterialSidebar;
  self.behindWindowView.state = isActive ? NSVisualEffectStateActive : NSVisualEffectStateInactive;

  if (@available(macOS 26.0, *)) {
    if ([self.liquidGlassView isKindOfClass:[NSGlassEffectView class]]) {
      NSGlassEffectView *glass = (NSGlassEffectView *)self.liquidGlassView;
      glass.style = NSGlassEffectViewStyleRegular;
      if (isActive) {
        glass.tintColor = isDark
          ? [NSColor colorWithSRGBRed:0.05 green:0.05 blue:0.07 alpha:0.54]
          : [NSColor colorWithSRGBRed:0.95 green:0.96 blue:0.99 alpha:0.18];
      } else {
        glass.tintColor = isDark
          ? [NSColor colorWithSRGBRed:0.09 green:0.09 blue:0.11 alpha:0.68]
          : [NSColor colorWithSRGBRed:0.95 green:0.95 blue:0.97 alpha:0.54];
      }
    }
  }

  CGColorRef inactiveColor = isDark
    ? [NSColor colorWithSRGBRed:0.10 green:0.10 blue:0.12 alpha:0.30].CGColor
    : [NSColor colorWithSRGBRed:0.96 green:0.96 blue:0.98 alpha:0.34].CGColor;
  float targetOpacity = (self.usesLiquidGlass && !isActive) ? 1.0f : 0.0f;

  // Ambient 3D floating elevation shadow around the rounded glass sidebar card.
  float shadowOpacity = isDark ? (isActive ? 0.44f : 0.24f) : (isActive ? 0.16f : 0.09f);
  CGFloat shadowRadius = isActive ? 16.0 : 10.0;
  CGSize shadowOffset = CGSizeMake(0.0, isActive ? -3.0 : -1.5);

  [CATransaction begin];
  [CATransaction setDisableActions:!animated];
  if (animated) {
    [CATransaction setAnimationDuration:0.18];
  }
  self.inactiveTintLayer.backgroundColor = inactiveColor;
  self.inactiveTintLayer.opacity = targetOpacity;
  self.layer.shadowOpacity = shadowOpacity;
  self.layer.shadowRadius = shadowRadius;
  self.layer.shadowOffset = shadowOffset;
  [self refreshShadowPath];
  [CATransaction commit];
}

@end

@interface T3GlassWindowController : NSObject
@property (nonatomic, assign) uint64_t key;
@property (nonatomic, weak) NSView *contentView;
@property (nonatomic, weak) NSWindow *window;
@property (nonatomic, strong) T3WindowBackdropView *backdropView;
@property (nonatomic, strong) T3SidebarGlassHostView *glassHostView;
@property (nonatomic, assign) BOOL isDark;
@property (nonatomic, assign) BOOL isActive;
@property (nonatomic, assign) uint32_t backdropRgb;
@property (nonatomic, assign) BOOL sidebarVisible;
@property (nonatomic, assign) double cssX;
@property (nonatomic, assign) double cssY;
@property (nonatomic, assign) double cssWidth;
@property (nonatomic, assign) double cssHeight;
@property (nonatomic, assign) double cornerRadius;
@end

static NSMutableDictionary<NSNumber *, T3GlassWindowController *> *T3Controllers(void) {
  static NSMutableDictionary<NSNumber *, T3GlassWindowController *> *dict = nil;
  static dispatch_once_t onceToken;
  dispatch_once(&onceToken, ^{
    dict = [NSMutableDictionary dictionary];
  });
  return dict;
}

@implementation T3GlassWindowController

- (NSRect)convertedSidebarRect {
  NSView *contentView = self.contentView;
  if (!contentView) {
    return NSZeroRect;
  }
  CGFloat contentHeight = contentView.bounds.size.height;
  CGFloat y = contentView.isFlipped ? self.cssY : (contentHeight - self.cssY - self.cssHeight);
  return NSMakeRect(self.cssX, y, self.cssWidth, self.cssHeight);
}

- (void)applyGeometry {
  NSView *contentView = self.contentView;
  if (!contentView) {
    return;
  }

  BOOL visible = self.sidebarVisible && self.cssWidth >= 2.0 && self.cssHeight >= 2.0;
  NSRect rect = visible ? [self convertedSidebarRect] : NSZeroRect;

  [CATransaction begin];
  [CATransaction setDisableActions:YES];
  self.backdropView.frame = contentView.bounds;
  self.glassHostView.hidden = !visible;
  if (visible) {
    self.glassHostView.frame = rect;
    [self.glassHostView updateCornerRadius:self.cornerRadius];
  }
  self.backdropView.cutoutVisible = visible;
  self.backdropView.cutoutRect = rect;
  self.backdropView.cutoutCornerRadius = self.cornerRadius;
  [self.backdropView refreshMaskPath];
  [CATransaction commit];
}

- (void)applyAppearanceAnimated:(BOOL)animated {
  NSWindow *window = self.window;
  if (window) {
    window.appearance = [NSAppearance appearanceNamed:self.isDark ? NSAppearanceNameDarkAqua
                                                                  : NSAppearanceNameAqua];
  }
  self.backdropView.backdropColor = T3ColorFromRGB(self.backdropRgb);
  [self.glassHostView applyDark:self.isDark active:self.isActive animated:animated];
}

- (void)handleWindowDidBecomeKey:(NSNotification *)note {
  (void)note;
  self.isActive = YES;
  [self applyAppearanceAnimated:YES];
}

- (void)handleWindowDidResignKey:(NSNotification *)note {
  (void)note;
  self.isActive = NO;
  [self applyAppearanceAnimated:YES];
}

- (void)handleWindowDidResize:(NSNotification *)note {
  (void)note;
  [self applyGeometry];
}

- (void)handleWindowWillClose:(NSNotification *)note {
  (void)note;
  [self detach];
  [T3Controllers() removeObjectForKey:@(self.key)];
}

- (void)detach {
  [[NSNotificationCenter defaultCenter] removeObserver:self];
  [self.glassHostView removeFromSuperview];
  [self.backdropView removeFromSuperview];
  self.glassHostView = nil;
  self.backdropView = nil;
}

@end

int32_t t3_glass_capabilities(void) {
  int32_t flags = 1; // Native backdrop + vibrancy available.
  if (@available(macOS 26.0, *)) {
    flags |= 2; // NSGlassEffectView available.
  }
  if (@available(macOS 27.0, *)) {
    flags |= 4; // macOS 27 interactive glass API available.
  }
  return flags;
}

int32_t t3_glass_attach(uint64_t contentViewPtr, int32_t isDark, uint32_t backdropRgb) {
  if (contentViewPtr == 0) {
    return 0;
  }

  __block int32_t result = 0;
  T3RunOnMainThreadSync(^{
    NSView *contentView = (__bridge NSView *)(void *)(uintptr_t)contentViewPtr;
    if (!contentView || ![contentView isKindOfClass:[NSView class]]) {
      return;
    }
    NSWindow *window = contentView.window;
    if (!window) {
      return;
    }

    NSNumber *mapKey = @(contentViewPtr);
    T3GlassWindowController *existing = T3Controllers()[mapKey];
    if (existing) {
      existing.isDark = isDark != 0;
      existing.backdropRgb = backdropRgb;
      [existing applyAppearanceAnimated:NO];
      result = 1;
      return;
    }

    window.opaque = NO;
    window.backgroundColor = [NSColor clearColor];

    // Hide Electron's default empty NSVisualEffectView created by vibrancy so our
    // cutout backdrop + floating glass island control behind-window blending precisely.
    NSView *firstContentSubview = nil;
    for (NSView *subview in contentView.subviews) {
      if ([subview isKindOfClass:[NSVisualEffectView class]] &&
          ![subview isKindOfClass:[T3WindowBackdropView class]] &&
          ![subview isKindOfClass:[T3SidebarGlassHostView class]]) {
        if (subview.subviews.count == 0) {
          subview.hidden = YES;
        } else if (firstContentSubview == nil) {
          firstContentSubview = subview;
        }
      } else if (firstContentSubview == nil &&
                 ![subview isKindOfClass:[T3WindowBackdropView class]] &&
                 ![subview isKindOfClass:[T3SidebarGlassHostView class]]) {
        firstContentSubview = subview;
      }
    }

    T3GlassWindowController *controller = [[T3GlassWindowController alloc] init];
    controller.key = contentViewPtr;
    controller.contentView = contentView;
    controller.window = window;
    controller.isDark = isDark != 0;
    controller.isActive = window.isKeyWindow || [NSApp isActive];
    controller.backdropRgb = backdropRgb;
    controller.sidebarVisible = NO;
    controller.cornerRadius = 16.0;

    T3WindowBackdropView *backdrop = [[T3WindowBackdropView alloc] initWithFrame:contentView.bounds];
    T3SidebarGlassHostView *glassHost = [[T3SidebarGlassHostView alloc] initWithFrame:NSZeroRect
                                                                         cornerRadius:16.0];
    glassHost.hidden = YES;

    // Strict non-negative layer order: backdrop (0) < floating glass + shadow (1) < Chromium (10).
    contentView.wantsLayer = YES;
    backdrop.layer.zPosition = 0.0;
    glassHost.layer.zPosition = 1.0;

    if (firstContentSubview) {
      [contentView addSubview:backdrop positioned:NSWindowBelow relativeTo:firstContentSubview];
      [contentView addSubview:glassHost positioned:NSWindowAbove relativeTo:backdrop];
    } else {
      [contentView addSubview:backdrop positioned:NSWindowBelow relativeTo:nil];
      [contentView addSubview:glassHost positioned:NSWindowAbove relativeTo:backdrop];
    }

    for (NSView *subview in contentView.subviews) {
      if (subview != backdrop && subview != glassHost) {
        if (subview.wantsLayer && subview.layer) {
          subview.layer.zPosition = 10.0;
        }
      }
    }

    controller.backdropView = backdrop;
    controller.glassHostView = glassHost;
    [controller applyAppearanceAnimated:NO];
    [controller applyGeometry];

    NSNotificationCenter *nc = [NSNotificationCenter defaultCenter];
    [nc addObserver:controller
           selector:@selector(handleWindowDidBecomeKey:)
               name:NSWindowDidBecomeKeyNotification
             object:window];
    [nc addObserver:controller
           selector:@selector(handleWindowDidResignKey:)
               name:NSWindowDidResignKeyNotification
             object:window];
    [nc addObserver:controller
           selector:@selector(handleWindowDidResize:)
               name:NSWindowDidResizeNotification
             object:window];
    [nc addObserver:controller
           selector:@selector(handleWindowWillClose:)
               name:NSWindowWillCloseNotification
             object:window];

    T3Controllers()[mapKey] = controller;
    result = 1;
  });
  return result;
}

int32_t t3_glass_update_sidebar(
  uint64_t contentViewPtr,
  double x,
  double y,
  double width,
  double height,
  double cornerRadius,
  int32_t visible
) {
  if (contentViewPtr == 0) {
    return 0;
  }

  __block int32_t result = 0;
  T3RunOnMainThreadSync(^{
    T3GlassWindowController *controller = T3Controllers()[@(contentViewPtr)];
    if (!controller) {
      return;
    }
    controller.cssX = x;
    controller.cssY = y;
    controller.cssWidth = width;
    controller.cssHeight = height;
    controller.cornerRadius = cornerRadius > 0.0 ? cornerRadius : 16.0;
    controller.sidebarVisible = visible != 0;
    [controller applyGeometry];
    result = 1;
  });
  return result;
}

int32_t t3_glass_set_appearance(uint64_t contentViewPtr, int32_t isDark, uint32_t backdropRgb) {
  if (contentViewPtr == 0) {
    return 0;
  }

  __block int32_t result = 0;
  T3RunOnMainThreadSync(^{
    T3GlassWindowController *controller = T3Controllers()[@(contentViewPtr)];
    if (!controller) {
      return;
    }
    controller.isDark = isDark != 0;
    controller.backdropRgb = backdropRgb;
    [controller applyAppearanceAnimated:NO];
    result = 1;
  });
  return result;
}

int32_t t3_glass_detach(uint64_t contentViewPtr) {
  if (contentViewPtr == 0) {
    return 0;
  }

  __block int32_t result = 0;
  T3RunOnMainThreadSync(^{
    NSNumber *mapKey = @(contentViewPtr);
    T3GlassWindowController *controller = T3Controllers()[mapKey];
    if (!controller) {
      return;
    }
    [controller detach];
    [T3Controllers() removeObjectForKey:mapKey];
    result = 1;
  });
  return result;
}
