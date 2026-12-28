#import <AppKit/AppKit.h>
#import <QuartzCore/QuartzCore.h>
#import <errno.h>
#import <fcntl.h>
#import <math.h>
#import <objc/message.h>
#import <stdint.h>
#import <string.h>
#import <sys/socket.h>
#import <unistd.h>

#define T3_GLASS_EXPORT __attribute__((visibility("default")))

static inline void T3SetGlassEffectInteractive(NSView *glassView, BOOL interactive) {
  SEL selector = NSSelectorFromString(@"setEffectIsInteractive:");
  if ([glassView respondsToSelector:selector]) {
    ((void (*)(id, SEL, BOOL))objc_msgSend)(glassView, selector, interactive);
  }
}

typedef NS_ENUM(int32_t, T3GlassMaterialMode) {
  T3GlassMaterialModeLiquidRegular = 0,
  T3GlassMaterialModeLiquidClear = 1,
  T3GlassMaterialModeVibrancy = 2,
  T3GlassMaterialModeSolid = 3,
};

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

static inline CGFloat T3Clamp01(CGFloat value) {
  if (!isfinite(value)) {
    return 0.0;
  }
  return MAX(0.0, MIN(1.0, value));
}

static inline NSString *T3HexFromSRGB(CGFloat r, CGFloat g, CGFloat b) {
  unsigned int ri = (unsigned int)llround(T3Clamp01(r) * 255.0);
  unsigned int gi = (unsigned int)llround(T3Clamp01(g) * 255.0);
  unsigned int bi = (unsigned int)llround(T3Clamp01(b) * 255.0);
  return [NSString stringWithFormat:@"#%02x%02x%02x", ri, gi, bi];
}

static inline NSString *T3HexLighten(CGFloat r, CGFloat g, CGFloat b, CGFloat amount) {
  return T3HexFromSRGB(
    r + (1.0 - r) * amount,
    g + (1.0 - g) * amount,
    b + (1.0 - b) * amount
  );
}

static inline NSString *T3HexDarken(CGFloat r, CGFloat g, CGFloat b, CGFloat amount) {
  CGFloat scale = 1.0 - amount;
  return T3HexFromSRGB(r * scale, g * scale, b * scale);
}

static BOOL T3IsSystemDarkAppearance(void) {
  NSAppearance *effective = NSApp ? NSApp.effectiveAppearance : nil;
  if (effective) {
    NSAppearanceName match = [effective bestMatchFromAppearancesWithNames:@[
      NSAppearanceNameAqua,
      NSAppearanceNameDarkAqua,
    ]];
    if (match) {
      return [match isEqualToString:NSAppearanceNameDarkAqua];
    }
  }
  NSString *style = [[NSUserDefaults standardUserDefaults] stringForKey:@"AppleInterfaceStyle"];
  return style != nil && [style caseInsensitiveCompare:@"Dark"] == NSOrderedSame;
}

static NSString *T3SystemAccentName(void) {
  id rawValue = [[NSUserDefaults standardUserDefaults] objectForKey:@"AppleAccentColor"];
  if (!rawValue || rawValue == [NSNull null]) {
    return @"Multicolor";
  }
  if (![rawValue respondsToSelector:@selector(integerValue)]) {
    return @"Multicolor";
  }
  switch ([rawValue integerValue]) {
    case -1:
      return @"Graphite";
    case 0:
      return @"Red";
    case 1:
      return @"Orange";
    case 2:
      return @"Yellow";
    case 3:
      return @"Green";
    case 4:
      return @"Blue";
    case 5:
      return @"Purple";
    case 6:
      return @"Pink";
    default:
      return @"Multicolor";
  }
}

static NSData *T3BuildSystemPaletteJSONData(void) {
  BOOL isDark = T3IsSystemDarkAppearance();
  BOOL reduceTransparency = NSWorkspace.sharedWorkspace.accessibilityDisplayShouldReduceTransparency;
  BOOL increaseContrast = NSWorkspace.sharedWorkspace.accessibilityDisplayShouldIncreaseContrast;
  NSString *accentName = T3SystemAccentName();

  NSAppearance *resolveAppearance = [NSAppearance appearanceNamed:isDark ? NSAppearanceNameDarkAqua
                                                                         : NSAppearanceNameAqua];
  __block NSColor *srgbAccent = nil;
  if (resolveAppearance) {
    [resolveAppearance performAsCurrentDrawingAppearance:^{
      srgbAccent = [[NSColor controlAccentColor] colorUsingColorSpace:[NSColorSpace sRGBColorSpace]];
    }];
  } else {
    srgbAccent = [[NSColor controlAccentColor] colorUsingColorSpace:[NSColorSpace sRGBColorSpace]];
  }
  if (!srgbAccent) {
    srgbAccent = [NSColor colorWithSRGBRed:0.0 green:0.478 blue:1.0 alpha:1.0];
  }

  CGFloat r = 0.0, g = 0.478, b = 1.0, a = 1.0;
  [srgbAccent getRed:&r green:&g blue:&b alpha:&a];

  NSDictionary *payload = @{
    @"accent": T3HexFromSRGB(r, g, b),
    @"accentLight1": T3HexLighten(r, g, b, 0.22),
    @"accentLight2": T3HexLighten(r, g, b, 0.48),
    @"accentLight3": T3HexLighten(r, g, b, 0.76),
    @"accentDark1": T3HexDarken(r, g, b, 0.18),
    @"accentDark2": T3HexDarken(r, g, b, 0.38),
    @"accentDark3": T3HexDarken(r, g, b, 0.58),
    @"accentName": accentName,
    @"isDark": @(isDark),
    @"reduceTransparency": @(reduceTransparency),
    @"increaseContrast": @(increaseContrast),
  };

  NSError *error = nil;
  NSData *data = [NSJSONSerialization dataWithJSONObject:payload options:0 error:&error];
  if (error || !data) {
    return nil;
  }
  return data;
}

static CGRect T3SnapFlushRectToBounds(CGRect rect, CGRect bounds) {
  CGFloat rightEdge = MIN(bounds.size.width, rect.origin.x + rect.size.width);
  CGFloat left = (rect.origin.x <= 1.0) ? 0.0 : rect.origin.x;
  CGFloat bottom = (rect.origin.y <= 1.0) ? 0.0 : rect.origin.y;
  CGFloat topEdge = rect.origin.y + rect.size.height;
  CGFloat top = (bounds.size.height - topEdge <= 1.0) ? bounds.size.height : MIN(bounds.size.height, topEdge);
  CGFloat width = MAX(0.0, rightEdge - left);
  CGFloat height = MAX(0.0, top - bottom);
  return CGRectMake(left, bottom, width, height);
}

// Layer 0: full-window backdrop matching the active web theme background, with an even-odd
// cutout strictly under the sidebar glass region so the desktop wallpaper and windows behind
// T3 Code refract directly through the sidebar glass.
@interface T3WindowBackdropView : NSView
@property (nonatomic, strong) CAShapeLayer *fillLayer;
@property (nonatomic, strong) NSColor *backdropColor;
@property (nonatomic, assign) NSRect cutoutRect;
@property (nonatomic, assign) CGFloat cutoutCornerRadius;
@property (nonatomic, assign) BOOL cutoutVisible;
@property (nonatomic, assign) BOOL cutoutFlush;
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
  (void)point;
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
    if (self.cutoutFlush) {
      // Flush mode: align cutout directly to top/left/bottom window edges and exact right edge.
      CGRect hole = T3SnapFlushRectToBounds(NSRectToCGRect(self.cutoutRect), bounds);
      hole = CGRectIntersection(hole, bounds);
      if (!CGRectIsEmpty(hole) && hole.size.width > 1.0 && hole.size.height > 1.0) {
        CGPathAddRect(path, NULL, hole);
      }
    } else {
      // Floating mode: inset the cutout by 0.5pt so the rounded glass card seals the edge cleanly.
      CGRect hole = CGRectInset(NSRectToCGRect(self.cutoutRect), 0.5, 0.5);
      hole = CGRectIntersection(hole, bounds);
      if (!CGRectIsEmpty(hole) && hole.size.width > 1.0 && hole.size.height > 1.0) {
        CGFloat maxRadius = MIN(hole.size.width, hole.size.height) * 0.5;
        CGFloat radius = MAX(0.0, MIN(self.cutoutCornerRadius - 0.5, maxRadius));
        if (radius > 0.0) {
          CGPathRef roundedHole = CGPathCreateWithRoundedRect(hole, radius, radius, NULL);
          CGPathAddPath(path, NULL, roundedHole);
          CGPathRelease(roundedHole);
        } else {
          CGPathAddRect(path, NULL, hole);
        }
      }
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

// Layer 1 Liquid Glass host supporting both flush edge-to-edge sidebar mode and floating rounded card mode:
// 1. Behind-window NSVisualEffectView feeds live desktop wallpaper & underlying windows.
// 2. Native NSGlassEffectView (macOS 26+) inside a clipping container applies optical refraction;
//    in flush mode it is outset and clipped so its perimeter rim stroke never frames the sidebar.
// 3. Ambient shadow is active only in floating mode and disabled in flush mode.
@interface T3SidebarGlassHostView : NSView
@property (nonatomic, strong) NSVisualEffectView *behindWindowView;
@property (nonatomic, strong) NSView *glassClipContainer;
@property (nonatomic, strong, nullable) NSView *liquidGlassView;
@property (nonatomic, strong) CALayer *vibrancyTintLayer;
@property (nonatomic, strong) CALayer *inactiveTintLayer;
@property (nonatomic, assign) BOOL usesLiquidGlass;
@property (nonatomic, assign) BOOL flushMode;
@property (nonatomic, assign) int32_t materialMode;
@property (nonatomic, assign) double tintStrength;
@property (nonatomic, assign) BOOL interactive;
@property (nonatomic, assign) BOOL isDark;
@property (nonatomic, assign) BOOL isActive;
@property (nonatomic, assign) CGFloat cornerRadius;
- (instancetype)initWithFrame:(NSRect)frameRect flushMode:(BOOL)flushMode cornerRadius:(CGFloat)cornerRadius;
- (void)applyDark:(BOOL)isDark
           active:(BOOL)isActive
     materialMode:(int32_t)materialMode
     tintStrength:(double)tintStrength
      interactive:(BOOL)interactive
         animated:(BOOL)animated;
- (void)updateFlushMode:(BOOL)flushMode cornerRadius:(CGFloat)cornerRadius;
- (void)refreshShadowPath;
@end

@implementation T3SidebarGlassHostView

- (instancetype)initWithFrame:(NSRect)frameRect flushMode:(BOOL)flushMode cornerRadius:(CGFloat)cornerRadius {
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
    _flushMode = flushMode;
    _cornerRadius = flushMode ? 0.0 : cornerRadius;
    _materialMode = T3GlassMaterialModeLiquidRegular;
    _tintStrength = 0.2;
    _interactive = NO;
    _usesLiquidGlass = NO;
    _isDark = YES;
    _isActive = YES;

    CGFloat effectiveRadius = _flushMode ? 0.0 : _cornerRadius;

    NSVisualEffectView *behind = [[NSVisualEffectView alloc] initWithFrame:self.bounds];
    behind.autoresizingMask = NSViewWidthSizable | NSViewHeightSizable;
    behind.blendingMode = NSVisualEffectBlendingModeBehindWindow;
    behind.material = NSVisualEffectMaterialUnderWindowBackground;
    behind.state = NSVisualEffectStateFollowsWindowActiveState;
    behind.wantsLayer = YES;
    behind.layer.cornerRadius = effectiveRadius;
    behind.layer.masksToBounds = YES;
    behind.layer.zPosition = 1.0;
    if (@available(macOS 10.15, *)) {
      behind.layer.cornerCurve = kCACornerCurveContinuous;
    }
    _behindWindowView = behind;
    [self addSubview:behind];

    NSView *clipContainer = [[NSView alloc] initWithFrame:self.bounds];
    clipContainer.wantsLayer = YES;
    clipContainer.clipsToBounds = _flushMode ? YES : NO;
    clipContainer.layer.masksToBounds = _flushMode ? YES : NO;
    clipContainer.layer.cornerRadius = 0.0;
    clipContainer.layer.zPosition = 2.0;
    _glassClipContainer = clipContainer;
    [self addSubview:clipContainer];

    if (@available(macOS 26.0, *)) {
      NSGlassEffectView *glass = [[NSGlassEffectView alloc] initWithFrame:clipContainer.bounds];
      glass.style = NSGlassEffectViewStyleRegular;
      glass.tintColor = nil;
      glass.cornerRadius = effectiveRadius;
      T3SetGlassEffectInteractive(glass, NO);
      _liquidGlassView = glass;
      _usesLiquidGlass = YES;
      [clipContainer addSubview:glass];
    } else {
      behind.material = NSVisualEffectMaterialSidebar;
      clipContainer.hidden = YES;
    }

    _vibrancyTintLayer = [CALayer layer];
    _vibrancyTintLayer.frame = self.bounds;
    _vibrancyTintLayer.cornerRadius = effectiveRadius;
    if (@available(macOS 10.15, *)) {
      _vibrancyTintLayer.cornerCurve = kCACornerCurveContinuous;
    }
    _vibrancyTintLayer.masksToBounds = YES;
    _vibrancyTintLayer.opacity = 0.0f;
    _vibrancyTintLayer.zPosition = 4.0;
    _vibrancyTintLayer.actions = @{
      @"bounds": [NSNull null],
      @"position": [NSNull null],
      @"cornerRadius": [NSNull null],
    };
    [rootLayer addSublayer:_vibrancyTintLayer];

    // Subtle resign-key overlay that softens glass vibrancy when the window loses focus.
    _inactiveTintLayer = [CALayer layer];
    _inactiveTintLayer.frame = self.bounds;
    _inactiveTintLayer.cornerRadius = effectiveRadius;
    if (@available(macOS 10.15, *)) {
      _inactiveTintLayer.cornerCurve = kCACornerCurveContinuous;
    }
    _inactiveTintLayer.masksToBounds = YES;
    _inactiveTintLayer.opacity = 0.0f;
    _inactiveTintLayer.zPosition = 5.0;
    _inactiveTintLayer.actions = @{
      @"bounds": [NSNull null],
      @"position": [NSNull null],
      @"cornerRadius": [NSNull null],
    };
    [rootLayer addSublayer:_inactiveTintLayer];
  }
  return self;
}

- (BOOL)isOpaque {
  return NO;
}

- (NSView *)hitTest:(NSPoint)point {
  (void)point;
  return nil;
}

- (void)refreshShadowPath {
  CGRect bounds = self.bounds;
  if (!self.layer) {
    return;
  }
  if (self.flushMode || CGRectIsEmpty(bounds)) {
    self.layer.shadowOpacity = 0.0f;
    self.layer.shadowPath = NULL;
    return;
  }
  CGFloat maxRadius = MIN(bounds.size.width, bounds.size.height) * 0.5;
  CGFloat radius = MAX(0.0, MIN(self.cornerRadius, maxRadius));
  CGPathRef path = radius > 0.0
    ? CGPathCreateWithRoundedRect(bounds, radius, radius, NULL)
    : CGPathCreateWithRect(bounds, NULL);
  self.layer.shadowPath = path;
  CGPathRelease(path);
}

- (void)applyGlassLayout {
  CGRect bounds = self.bounds;
  CGFloat effectiveRadius = self.flushMode ? 0.0 : self.cornerRadius;

  self.behindWindowView.frame = bounds;
  if (self.behindWindowView.layer) {
    self.behindWindowView.layer.cornerRadius = effectiveRadius;
  }

  self.glassClipContainer.frame = bounds;
  self.glassClipContainer.clipsToBounds = self.flushMode ? YES : NO;
  if (self.glassClipContainer.layer) {
    self.glassClipContainer.layer.masksToBounds = self.flushMode ? YES : NO;
    self.glassClipContainer.layer.cornerRadius = 0.0;
  }

  if (self.liquidGlassView) {
    if (self.flushMode) {
      // Outset NSGlassEffectView inside the clipping container so its built-in perimeter
      // stroke falls outside the clipped bounds and never renders as an outer sidebar frame.
      self.liquidGlassView.frame = CGRectMake(
        -2.0,
        -2.0,
        bounds.size.width + 4.0,
        bounds.size.height + 4.0
      );
    } else {
      self.liquidGlassView.frame = bounds;
    }
    if (@available(macOS 26.0, *)) {
      if ([self.liquidGlassView isKindOfClass:[NSGlassEffectView class]]) {
        ((NSGlassEffectView *)self.liquidGlassView).cornerRadius = effectiveRadius;
      }
    }
  }

  self.vibrancyTintLayer.frame = bounds;
  self.vibrancyTintLayer.cornerRadius = effectiveRadius;
  self.inactiveTintLayer.frame = bounds;
  self.inactiveTintLayer.cornerRadius = effectiveRadius;
  [self refreshShadowPath];
}

- (void)layout {
  [super layout];
  [CATransaction begin];
  [CATransaction setDisableActions:YES];
  [self applyGlassLayout];
  [CATransaction commit];
}

- (void)updateFlushMode:(BOOL)flushMode cornerRadius:(CGFloat)cornerRadius {
  BOOL modeChanged = (self.flushMode != flushMode);
  self.flushMode = flushMode;
  self.cornerRadius = flushMode ? 0.0 : cornerRadius;
  [CATransaction begin];
  [CATransaction setDisableActions:YES];
  [self applyGlassLayout];
  if (modeChanged) {
    if (flushMode) {
      self.layer.shadowOpacity = 0.0f;
      self.layer.shadowRadius = 0.0;
      self.layer.shadowOffset = CGSizeZero;
    } else {
      self.layer.shadowOpacity = self.isDark
        ? (self.isActive ? 0.44f : 0.24f)
        : (self.isActive ? 0.16f : 0.09f);
      self.layer.shadowRadius = self.isActive ? 16.0 : 10.0;
      self.layer.shadowOffset = CGSizeMake(0.0, self.isActive ? -3.0 : -1.5);
    }
  }
  [CATransaction commit];
}

- (void)applyDark:(BOOL)isDark
           active:(BOOL)isActive
     materialMode:(int32_t)materialMode
     tintStrength:(double)tintStrength
      interactive:(BOOL)interactive
         animated:(BOOL)animated {
  self.isDark = isDark;
  self.isActive = isActive;
  self.materialMode = materialMode;
  self.tintStrength = T3Clamp01(tintStrength);
  self.interactive = interactive;

  NSAppearance *appearance = [NSAppearance appearanceNamed:isDark ? NSAppearanceNameDarkAqua
                                                                  : NSAppearanceNameAqua];
  self.appearance = appearance;
  self.behindWindowView.appearance = appearance;
  self.glassClipContainer.appearance = appearance;
  if (self.liquidGlassView) {
    self.liquidGlassView.appearance = appearance;
  }

  BOOL showLiquidGlass =
    self.usesLiquidGlass &&
    (materialMode == T3GlassMaterialModeLiquidRegular ||
     materialMode == T3GlassMaterialModeLiquidClear);
  self.glassClipContainer.hidden = !showLiquidGlass;

  if (materialMode == T3GlassMaterialModeLiquidClear && showLiquidGlass) {
    self.behindWindowView.material = NSVisualEffectMaterialUnderWindowBackground;
  } else {
    self.behindWindowView.material =
      isDark ? NSVisualEffectMaterialHUDWindow : NSVisualEffectMaterialSidebar;
  }
  self.behindWindowView.state = isActive ? NSVisualEffectStateActive : NSVisualEffectStateInactive;

  CGFloat t = self.tintStrength;

  if (@available(macOS 26.0, *)) {
    if ([self.liquidGlassView isKindOfClass:[NSGlassEffectView class]]) {
      NSGlassEffectView *glass = (NSGlassEffectView *)self.liquidGlassView;
      BOOL isClear = (materialMode == T3GlassMaterialModeLiquidClear);
      glass.style = isClear ? NSGlassEffectViewStyleClear : NSGlassEffectViewStyleRegular;
      T3SetGlassEffectInteractive(glass, interactive);

      if (isActive && t <= 0.001 && !isDark) {
        glass.tintColor = nil;
      } else if (isClear) {
        CGFloat alpha = isActive
          ? (isDark ? (0.20 + t * 0.45) : (t * 0.40))
          : (isDark ? MIN(0.80, 0.32 + t * 0.45) : MIN(0.70, t * 0.40 + 0.16));
        glass.tintColor = isDark
          ? [NSColor colorWithSRGBRed:(isActive ? 0.05 : 0.09)
                                green:(isActive ? 0.05 : 0.09)
                                 blue:(isActive ? 0.07 : 0.11)
                                alpha:alpha]
          : [NSColor colorWithSRGBRed:0.95
                                green:(isActive ? 0.96 : 0.95)
                                 blue:(isActive ? 0.99 : 0.97)
                                alpha:alpha];
      } else {
        CGFloat alpha = isActive
          ? (isDark ? (0.42 + t * 0.48) : (0.10 + t * 0.55))
          : (isDark ? MIN(0.92, 0.56 + t * 0.36) : MIN(0.85, 0.28 + t * 0.55));
        glass.tintColor = isDark
          ? [NSColor colorWithSRGBRed:(isActive ? 0.05 : 0.09)
                                green:(isActive ? 0.05 : 0.09)
                                 blue:(isActive ? 0.07 : 0.11)
                                alpha:alpha]
          : [NSColor colorWithSRGBRed:0.95
                                green:(isActive ? 0.96 : 0.95)
                                 blue:(isActive ? 0.99 : 0.97)
                                alpha:alpha];
      }
    }
  }

  CGColorRef vibrancyColor = nil;
  float vibrancyOpacity = 0.0f;
  if (!showLiquidGlass && t > 0.001) {
    CGFloat alpha = isDark ? (t * 0.35) : (t * 0.28);
    vibrancyColor = isDark
      ? [NSColor colorWithSRGBRed:0.05 green:0.05 blue:0.07 alpha:alpha].CGColor
      : [NSColor colorWithSRGBRed:0.95 green:0.96 blue:0.99 alpha:alpha].CGColor;
    vibrancyOpacity = 1.0f;
  }

  CGColorRef inactiveColor = isDark
    ? [NSColor colorWithSRGBRed:0.10 green:0.10 blue:0.12 alpha:0.30].CGColor
    : [NSColor colorWithSRGBRed:0.96 green:0.96 blue:0.98 alpha:0.34].CGColor;
  float inactiveOpacity = (showLiquidGlass && !isActive) ? 1.0f : 0.0f;

  // Ambient floating shadow is active only in floating mode.
  float shadowOpacity = self.flushMode
    ? 0.0f
    : (isDark ? (isActive ? 0.44f : 0.24f) : (isActive ? 0.16f : 0.09f));
  CGFloat shadowRadius = self.flushMode ? 0.0 : (isActive ? 16.0 : 10.0);
  CGSize shadowOffset = self.flushMode ? CGSizeZero : CGSizeMake(0.0, isActive ? -3.0 : -1.5);

  [CATransaction begin];
  [CATransaction setDisableActions:!animated];
  if (animated) {
    [CATransaction setAnimationDuration:0.18];
  }
  self.vibrancyTintLayer.backgroundColor = vibrancyColor;
  self.vibrancyTintLayer.opacity = vibrancyOpacity;
  self.inactiveTintLayer.backgroundColor = inactiveColor;
  self.inactiveTintLayer.opacity = inactiveOpacity;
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
@property (nonatomic, assign) double sidebarCornerRadius;
@property (nonatomic, assign) int32_t materialMode;
@property (nonatomic, assign) BOOL flushSidebar;
@property (nonatomic, assign) double tintStrength;
@property (nonatomic, assign) double configCornerRadius;
@property (nonatomic, assign) BOOL hasConfigCornerRadius;
@property (nonatomic, assign) BOOL interactive;
- (void)applyGeometry;
- (void)applyAppearanceAnimated:(BOOL)animated;
- (void)detach;
@end

static NSMutableDictionary<NSNumber *, T3GlassWindowController *> *T3Controllers(void) {
  static NSMutableDictionary<NSNumber *, T3GlassWindowController *> *dict = nil;
  static dispatch_once_t onceToken;
  dispatch_once(&onceToken, ^{
    dict = [NSMutableDictionary dictionary];
  });
  return dict;
}

static void T3RefreshAllControllersForAccessibility(void) {
  for (T3GlassWindowController *controller in [T3Controllers().allValues copy]) {
    [controller applyGeometry];
    [controller applyAppearanceAnimated:NO];
  }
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

- (BOOL)effectiveFlushMode {
  return self.flushSidebar || (self.cssX <= 0.5 && self.sidebarCornerRadius <= 0.5);
}

- (CGFloat)effectiveCornerRadiusForFlush:(BOOL)isFlush {
  if (isFlush) {
    return 0.0;
  }
  double chosen = self.hasConfigCornerRadius
    ? self.configCornerRadius
    : (self.sidebarCornerRadius > 0.0 ? self.sidebarCornerRadius : 16.0);
  if (!isfinite(chosen)) {
    return 16.0;
  }
  return MAX(0.0, MIN(28.0, chosen));
}

- (void)applyGeometry {
  NSView *contentView = self.contentView;
  if (!contentView) {
    return;
  }

  BOOL reduceTransparency = NSWorkspace.sharedWorkspace.accessibilityDisplayShouldReduceTransparency;
  BOOL solidFallback = (self.materialMode == T3GlassMaterialModeSolid) || reduceTransparency;
  BOOL visible = !solidFallback && self.sidebarVisible && self.cssWidth >= 2.0 && self.cssHeight >= 2.0;
  BOOL isFlush = [self effectiveFlushMode];
  CGFloat effectiveRadius = [self effectiveCornerRadiusForFlush:isFlush];

  NSRect rect = visible ? [self convertedSidebarRect] : NSZeroRect;
  if (visible && isFlush) {
    rect = NSRectFromCGRect(T3SnapFlushRectToBounds(NSRectToCGRect(rect), NSRectToCGRect(contentView.bounds)));
  }

  [CATransaction begin];
  [CATransaction setDisableActions:YES];
  self.backdropView.frame = contentView.bounds;
  self.glassHostView.hidden = !visible;
  if (visible) {
    self.glassHostView.frame = rect;
    [self.glassHostView updateFlushMode:isFlush cornerRadius:effectiveRadius];
  }
  self.backdropView.cutoutVisible = visible;
  self.backdropView.cutoutFlush = isFlush;
  self.backdropView.cutoutRect = rect;
  self.backdropView.cutoutCornerRadius = effectiveRadius;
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
  [self.glassHostView applyDark:self.isDark
                         active:self.isActive
                   materialMode:self.materialMode
                   tintStrength:self.tintStrength
                    interactive:self.interactive
                       animated:animated];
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

- (void)handleAccessibilityDisplayOptionsDidChange:(NSNotification *)note {
  (void)note;
  [self applyGeometry];
  [self applyAppearanceAnimated:NO];
}

- (void)detach {
  [[NSNotificationCenter defaultCenter] removeObserver:self];
  [[[NSWorkspace sharedWorkspace] notificationCenter] removeObserver:self];
  [self.glassHostView removeFromSuperview];
  [self.backdropView removeFromSuperview];
  self.glassHostView = nil;
  self.backdropView = nil;
}

@end

@interface T3SystemPaletteObserver : NSObject
@property (nonatomic, assign) int readFd;
@property (nonatomic, assign) int writeFd;
@property (nonatomic, assign) BOOL lastReduceTransparency;
+ (instancetype)sharedObserver;
- (int)ensureEventFd;
@end

@implementation T3SystemPaletteObserver

+ (instancetype)sharedObserver {
  static T3SystemPaletteObserver *instance = nil;
  static dispatch_once_t onceToken;
  dispatch_once(&onceToken, ^{
    instance = [[T3SystemPaletteObserver alloc] init];
  });
  return instance;
}

- (instancetype)init {
  self = [super init];
  if (self) {
    _readFd = -1;
    _writeFd = -1;
    _lastReduceTransparency = NO;
  }
  return self;
}

- (int)ensureEventFd {
  if (self.readFd >= 0) {
    return self.readFd;
  }

  int fds[2] = {-1, -1};
  if (socketpair(AF_UNIX, SOCK_STREAM, 0, fds) != 0) {
    return -1;
  }

  (void)fcntl(fds[0], F_SETFD, FD_CLOEXEC);
  (void)fcntl(fds[1], F_SETFD, FD_CLOEXEC);

  int writeFlags = fcntl(fds[1], F_GETFL, 0);
  if (writeFlags >= 0) {
    (void)fcntl(fds[1], F_SETFL, writeFlags | O_NONBLOCK);
  }
  int noSigPipe = 1;
  (void)setsockopt(fds[1], SOL_SOCKET, SO_NOSIGPIPE, &noSigPipe, sizeof(noSigPipe));

  self.readFd = fds[0];
  self.writeFd = fds[1];
  self.lastReduceTransparency =
    NSWorkspace.sharedWorkspace.accessibilityDisplayShouldReduceTransparency;

  NSNotificationCenter *nc = [NSNotificationCenter defaultCenter];
  [nc addObserver:self
         selector:@selector(handleSystemChange:)
             name:NSSystemColorsDidChangeNotification
           object:nil];
#pragma clang diagnostic push
#pragma clang diagnostic ignored "-Wdeprecated-declarations"
  [nc addObserver:self
         selector:@selector(handleSystemChange:)
             name:NSControlTintDidChangeNotification
           object:nil];
#pragma clang diagnostic pop

  NSNotificationCenter *wsNc = [[NSWorkspace sharedWorkspace] notificationCenter];
  [wsNc addObserver:self
           selector:@selector(handleSystemChange:)
               name:NSWorkspaceAccessibilityDisplayOptionsDidChangeNotification
             object:nil];

  NSDistributedNotificationCenter *distNc = [NSDistributedNotificationCenter defaultCenter];
  [distNc addObserver:self
             selector:@selector(handleSystemChange:)
                 name:@"AppleInterfaceThemeChangedNotification"
               object:nil];

  return self.readFd;
}

- (void)emitPaletteEvent {
  BOOL currentReduceTransparency =
    NSWorkspace.sharedWorkspace.accessibilityDisplayShouldReduceTransparency;
  if (currentReduceTransparency != self.lastReduceTransparency) {
    self.lastReduceTransparency = currentReduceTransparency;
    T3RefreshAllControllersForAccessibility();
  }

  if (self.writeFd < 0) {
    return;
  }

  NSData *jsonData = T3BuildSystemPaletteJSONData();
  if (!jsonData || jsonData.length == 0) {
    return;
  }

  NSMutableData *line = [NSMutableData dataWithCapacity:jsonData.length + 1];
  [line appendData:jsonData];
  const char newline = '\n';
  [line appendBytes:&newline length:1];

  const uint8_t *bytes = (const uint8_t *)line.bytes;
  size_t total = line.length;
  size_t offset = 0;
  while (offset < total) {
    ssize_t written = write(self.writeFd, bytes + offset, total - offset);
    if (written > 0) {
      offset += (size_t)written;
    } else if (written < 0 && errno == EINTR) {
      continue;
    } else {
      break;
    }
  }
}

- (void)handleSystemChange:(NSNotification *)note {
  (void)note;
  if ([NSThread isMainThread]) {
    [self emitPaletteEvent];
  } else {
    dispatch_async(dispatch_get_main_queue(), ^{
      [self emitPaletteEvent];
    });
  }
}

@end

T3_GLASS_EXPORT int32_t t3_glass_capabilities(void) {
  int32_t flags = 1; // Bit 0: native backdrop + vibrancy available.
  if (@available(macOS 26.0, *)) {
    flags |= 2; // Bit 1: macOS 26 NSGlassEffectView available.
  }
  if ([NSProcessInfo processInfo].operatingSystemVersion.majorVersion >= 27) {
    flags |= 4; // Bit 2: macOS 27 interactive glass API available.
  }
  flags |= 8;  // Bit 3: live system accent palette available.
  flags |= 16; // Bit 4: native haptics available.
  return flags;
}

T3_GLASS_EXPORT int32_t t3_glass_attach(uint64_t contentViewPtr, int32_t isDark, uint32_t backdropRgb) {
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
      [existing applyGeometry];
      result = 1;
      return;
    }

    window.opaque = NO;
    window.backgroundColor = [NSColor clearColor];

    // Hide Electron's default empty NSVisualEffectView created by vibrancy so our
    // cutout backdrop + sidebar glass host control behind-window blending precisely.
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
    controller.sidebarCornerRadius = 0.0;
    controller.materialMode = T3GlassMaterialModeLiquidRegular;
    controller.flushSidebar = YES;
    controller.tintStrength = 0.2;
    controller.configCornerRadius = 16.0;
    controller.hasConfigCornerRadius = NO;
    controller.interactive = NO;

    T3WindowBackdropView *backdrop = [[T3WindowBackdropView alloc] initWithFrame:contentView.bounds];
    T3SidebarGlassHostView *glassHost = [[T3SidebarGlassHostView alloc] initWithFrame:NSZeroRect
                                                                            flushMode:YES
                                                                         cornerRadius:0.0];
    glassHost.hidden = YES;

    // Strict non-negative layer order: backdrop (0) < glass host (1) < Chromium (10).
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

    NSNotificationCenter *wsNc = [[NSWorkspace sharedWorkspace] notificationCenter];
    [wsNc addObserver:controller
             selector:@selector(handleAccessibilityDisplayOptionsDidChange:)
                 name:NSWorkspaceAccessibilityDisplayOptionsDidChangeNotification
               object:nil];

    T3Controllers()[mapKey] = controller;
    result = 1;
  });
  return result;
}

T3_GLASS_EXPORT int32_t t3_glass_set_config(
  uint64_t contentViewPtr,
  int32_t materialMode,
  int32_t flushSidebar,
  double tintStrength,
  double cornerRadius,
  int32_t interactive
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

    int32_t clampedMode =
      (materialMode >= T3GlassMaterialModeLiquidRegular &&
       materialMode <= T3GlassMaterialModeSolid)
        ? materialMode
        : T3GlassMaterialModeLiquidRegular;
    double clampedTint = isfinite(tintStrength) ? MAX(0.0, MIN(1.0, tintStrength)) : 0.2;
    double clampedRadius = isfinite(cornerRadius) ? MAX(0.0, MIN(28.0, cornerRadius)) : 16.0;

    controller.materialMode = clampedMode;
    controller.flushSidebar = flushSidebar != 0;
    controller.tintStrength = clampedTint;
    controller.configCornerRadius = clampedRadius;
    controller.hasConfigCornerRadius = YES;
    controller.interactive = interactive != 0;

    [controller applyGeometry];
    [controller applyAppearanceAnimated:NO];
    result = 1;
  });
  return result;
}

T3_GLASS_EXPORT int32_t t3_glass_update_sidebar(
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
    controller.cssX = isfinite(x) ? x : 0.0;
    controller.cssY = isfinite(y) ? y : 0.0;
    controller.cssWidth = isfinite(width) ? width : 0.0;
    controller.cssHeight = isfinite(height) ? height : 0.0;
    controller.sidebarCornerRadius = isfinite(cornerRadius) ? MAX(0.0, cornerRadius) : 0.0;
    controller.sidebarVisible = visible != 0;
    [controller applyGeometry];
    result = 1;
  });
  return result;
}

T3_GLASS_EXPORT int32_t t3_glass_set_appearance(
  uint64_t contentViewPtr,
  int32_t isDark,
  uint32_t backdropRgb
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
    controller.isDark = isDark != 0;
    controller.backdropRgb = backdropRgb;
    [controller applyAppearanceAnimated:NO];
    result = 1;
  });
  return result;
}

T3_GLASS_EXPORT int32_t t3_glass_detach(uint64_t contentViewPtr) {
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

T3_GLASS_EXPORT int32_t t3_glass_get_system_palette(char *outBuf, int32_t outBufLen) {
  if (outBuf == NULL || outBufLen <= 1) {
    return 0;
  }

  __block int32_t bytesWritten = 0;
  T3RunOnMainThreadSync(^{
    NSData *jsonData = T3BuildSystemPaletteJSONData();
    if (!jsonData || jsonData.length == 0 || (NSInteger)jsonData.length >= outBufLen) {
      outBuf[0] = '\0';
      bytesWritten = 0;
      return;
    }
    memcpy(outBuf, jsonData.bytes, jsonData.length);
    outBuf[jsonData.length] = '\0';
    bytesWritten = (int32_t)jsonData.length;
  });
  return bytesWritten;
}

T3_GLASS_EXPORT int32_t t3_glass_palette_event_fd(void) {
  __block int32_t fd = -1;
  T3RunOnMainThreadSync(^{
    fd = (int32_t)[[T3SystemPaletteObserver sharedObserver] ensureEventFd];
  });
  return fd;
}

T3_GLASS_EXPORT int32_t t3_glass_perform_haptic(int32_t pattern) {
  NSHapticFeedbackPattern resolved;
  switch (pattern) {
    case 0:
      resolved = NSHapticFeedbackPatternGeneric;
      break;
    case 1:
      resolved = NSHapticFeedbackPatternAlignment;
      break;
    case 2:
      resolved = NSHapticFeedbackPatternLevelChange;
      break;
    default:
      return 0;
  }

  T3RunOnMainThreadSync(^{
    [[NSHapticFeedbackManager defaultPerformer]
      performFeedbackPattern:resolved
             performanceTime:NSHapticFeedbackPerformanceTimeNow];
  });
  return 1;
}
