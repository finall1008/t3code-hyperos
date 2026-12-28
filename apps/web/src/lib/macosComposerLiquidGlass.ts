/** Snell's Law convex-squircle progressive Liquid Glass SVG filter matched 1:1 to composer size. */

import { observeResize } from "./observeResize";

export const COMPOSER_GLASS_FILTER_ID = "t3-macos-composer-liquid-glass";

const SVG_NS = "http://www.w3.org/2000/svg";
const COMPOSER_RADIUS = 22;
const COMPOSER_BEVEL_WIDTH = 18;
const COMPOSER_GLASS_THICKNESS = 36;
const COMPOSER_REFRACTIVE_INDEX = 1.5;
const COMPOSER_PROFILE_SAMPLES = 128;
const COMPOSER_SCALE_RATIO = 0.62;
const COMPOSER_SPECULAR_ANGLE = -Math.PI / 3;
const COMPOSER_RIM_BLUR_STD_DEV = 2.8;
const COMPOSER_MID_BLUR_STD_DEV = 9;
const COMPOSER_CENTER_BLUR_STD_DEV = 22;
// Three-stage progressive frost: curved refractive lip -> mid bevel blur -> deep frosted center.
const MID_FROST_START_PX = 2;
const MID_FROST_END_PX = 18;
const CENTER_FROST_START_PX = 10;
const CENTER_FROST_END_PX = 34;
const SIZE_QUANTUM_PX = 4;
const MAX_CACHE_ENTRIES = 16;

interface CachedGlassMaps {
  readonly displacementUrl: string;
  readonly specularUrl: string;
  readonly midMaskUrl: string;
  readonly centerMaskUrl: string;
  readonly maxDisplacement: number;
}

const mapsCache = new Map<string, CachedGlassMaps>();
let cachedProfile: { readonly values: readonly number[]; readonly maxDisplacement: number } | null =
  null;

/** Convex squircle cross-section: y = (1 - (1 - x)^4)^(1/4) (matches Apple iOS/macOS 26 bezels). */
function convexSquircleSurface(x: number): number {
  const clamped = Math.max(0, Math.min(1, x));
  const oneMinusX = 1 - clamped;
  return Math.pow(Math.max(0, 1 - oneMinusX * oneMinusX * oneMinusX * oneMinusX), 0.25);
}

/** C² quintic ramp (zero 1st and 2nd derivatives at endpoints) to avoid Mach-band creases. */
function smootherstep(edge0: number, edge1: number, x: number): number {
  const span = edge1 - edge0;
  if (span <= 0) return x >= edge1 ? 1 : 0;
  const t = Math.max(0, Math.min(1, (x - edge0) / span));
  return t * t * t * (t * (t * 6 - 15) + 10);
}

/**
 * Computes the 1D radial displacement profile along the curved glass bezel via Snell's Law
 * (air n1=1.0 -> glass n2=refractiveIndex) for orthogonal incident light.
 */
function getSnellRefractionProfile(): {
  readonly values: readonly number[];
  readonly maxDisplacement: number;
} {
  if (cachedProfile !== null) return cachedProfile;

  const eta = 1 / COMPOSER_REFRACTIVE_INDEX;
  const refract = (nx: number, ny: number): readonly [number, number] | null => {
    const dot = ny;
    const k = 1 - eta * eta * (1 - dot * dot);
    if (k < 0) return null;
    const sq = Math.sqrt(k);
    const factor = eta * dot + sq;
    return [-factor * nx, eta - factor * ny];
  };

  const values: number[] = [];
  let maxDisplacement = 0;

  for (let i = 0; i < COMPOSER_PROFILE_SAMPLES; i += 1) {
    const x = i / COMPOSER_PROFILE_SAMPLES;
    const y = convexSquircleSurface(x);
    const delta = x < 1 ? 1e-4 : -1e-4;
    const derivative = (convexSquircleSurface(x + delta) - y) / delta;
    const norm = Math.hypot(derivative, 1);
    const nx = -derivative / norm;
    const ny = -1 / norm;
    const refracted = refract(nx, ny);
    let displacement = 0;
    if (refracted !== null && Math.abs(refracted[1]) > 1e-6) {
      const opticalHeight = y * COMPOSER_BEVEL_WIDTH + COMPOSER_GLASS_THICKNESS;
      displacement = refracted[0] * (opticalHeight / refracted[1]);
    }
    values.push(displacement);
    const abs = Math.abs(displacement);
    if (abs > maxDisplacement) maxDisplacement = abs;
  }

  cachedProfile = {
    values,
    maxDisplacement: maxDisplacement > 1e-4 ? maxDisplacement : 1,
  };
  return cachedProfile;
}

function buildRoundedRectMaps(
  width: number,
  height: number,
  radius: number,
  bezelWidth: number,
  dpr: number,
): CachedGlassMaps | null {
  const key = `${width}x${height}:${radius}:${bezelWidth}:${dpr}`;
  const existing = mapsCache.get(key);
  if (existing) {
    mapsCache.delete(key);
    mapsCache.set(key, existing);
    return existing;
  }

  try {
    const pixelW = Math.max(2, Math.round(width * dpr));
    const pixelH = Math.max(2, Math.round(height * dpr));
    const canvas = document.createElement("canvas");
    canvas.width = pixelW;
    canvas.height = pixelH;
    const ctx = canvas.getContext("2d");
    if (!ctx) return null;

    const { values: profile, maxDisplacement } = getSnellRefractionProfile();
    const minSide = Math.min(width, height);
    const effectiveRadius = Math.min(radius, Math.floor(minSide / 2));
    const effectiveBezel = Math.min(bezelWidth, effectiveRadius);
    const effectiveMidEnd = Math.min(MID_FROST_END_PX, minSide * 0.32);
    const effectiveCenterEnd = Math.max(
      effectiveMidEnd,
      Math.min(CENTER_FROST_END_PX, minSide * 0.46),
    );

    const rPx = effectiveRadius * dpr;
    const bPx = effectiveBezel * dpr;
    const rSq = rPx * rPx;
    const outerRSq = (rPx + dpr) * (rPx + dpr);
    const innerR = Math.max(0, rPx - bPx);
    const innerRSq = innerR * innerR;
    const halfW = pixelW / 2;
    const halfH = pixelH / 2;
    const midStartPx = MID_FROST_START_PX * dpr;
    const midEndPx = effectiveMidEnd * dpr;
    const centerStartPx = Math.min(CENTER_FROST_START_PX, effectiveCenterEnd - 2) * dpr;
    const centerEndPx = effectiveCenterEnd * dpr;

    // 1. Snell displacement map (neutral = R:128, G:128, B:0, A:255)
    const dispImage = ctx.createImageData(pixelW, pixelH);
    new Uint32Array(dispImage.data.buffer).fill(0xff008080);
    const dispData = dispImage.data;

    // 2. Directional Fresnel specular rim map
    const specImage = ctx.createImageData(pixelW, pixelH);
    const specData = specImage.data;
    const lightX = Math.cos(COMPOSER_SPECULAR_ANGLE);
    const lightY = Math.sin(COMPOSER_SPECULAR_ANGLE);
    const outerEdgeSpan = Math.sqrt(outerRSq) - rPx;
    const rimFeather = Math.max(1, 2.0 * dpr);

    // 3. Progressive mid-bevel and deep-center frost masks
    const midImage = ctx.createImageData(pixelW, pixelH);
    const midData = midImage.data;
    const centerImage = ctx.createImageData(pixelW, pixelH);
    const centerData = centerImage.data;

    for (let y = 0; y < pixelH; y += 1) {
      const py = y + 0.5;
      const isTop = py < rPx;
      const isBottom = py > pixelH - rPx;
      const dy = isTop ? py - rPx : isBottom ? py - (pixelH - rPx) : 0;
      const dySq = dy * dy;

      const ay = Math.abs(py - halfH);
      const qy = ay - (halfH - rPx);
      const my = qy > 0 ? qy : 0;

      for (let x = 0; x < pixelW; x += 1) {
        const idx = (y * pixelW + x) * 4;
        const px = x + 0.5;

        // Exact inward distance from rounded-rect boundary for C² progressive frost feathering
        const ax = Math.abs(px - halfW);
        const qx = ax - (halfW - rPx);
        const mx = qx > 0 ? qx : 0;
        const inwardDist = -(Math.hypot(mx, my) + Math.min(Math.max(qx, qy), 0) - rPx);

        if (inwardDist > midStartPx) {
          const midWeight = smootherstep(midStartPx, midEndPx, inwardDist);
          midData[idx] = 255;
          midData[idx + 1] = 255;
          midData[idx + 2] = 255;
          midData[idx + 3] = Math.round(midWeight * 255);
        }

        if (inwardDist > centerStartPx) {
          const centerWeight = smootherstep(centerStartPx, centerEndPx, inwardDist);
          centerData[idx] = 255;
          centerData[idx + 1] = 255;
          centerData[idx + 2] = 255;
          centerData[idx + 3] = Math.round(centerWeight * 255);
        }

        const isLeft = px < rPx;
        const isRight = px > pixelW - rPx;
        const dx = isLeft ? px - rPx : isRight ? px - (pixelW - rPx) : 0;
        const distSq = dx * dx + dySq;

        if (distSq > outerRSq || distSq < innerRSq || distSq < 1e-6) continue;

        const dist = Math.sqrt(distSq);
        const aa = distSq < rSq ? 1 : Math.max(0, 1 - (dist - rPx) / outerEdgeSpan);
        const distFromEdge = Math.max(0, rPx - dist);
        const nx = dx / dist;
        const ny = dy / dist;

        const sampleIndex = Math.min(
          profile.length - 1,
          Math.max(0, Math.floor((distFromEdge / bPx) * profile.length)),
        );
        const mag = profile[sampleIndex] ?? 0;
        const ux = (-nx * mag) / maxDisplacement;
        const uy = (-ny * mag) / maxDisplacement;

        dispData[idx] = Math.max(0, Math.min(255, Math.round(128 + ux * 127 * aa)));
        dispData[idx + 1] = Math.max(0, Math.min(255, Math.round(128 + uy * 127 * aa)));
        dispData[idx + 2] = 0;
        dispData[idx + 3] = 255;

        const rimT = 1 - Math.min(1, distFromEdge / rimFeather);
        if (rimT > 0) {
          const rimProfile = Math.sqrt(Math.max(0, 1 - (1 - rimT) * (1 - rimT)));
          const dot = Math.abs(nx * lightX - ny * lightY);
          const coefficient = dot * rimProfile;
          const alpha = Math.round(255 * coefficient * coefficient * aa);
          specData[idx] = 255;
          specData[idx + 1] = 255;
          specData[idx + 2] = 255;
          specData[idx + 3] = alpha;
        }
      }
    }

    ctx.putImageData(dispImage, 0, 0);
    const displacementUrl = canvas.toDataURL("image/png");

    ctx.clearRect(0, 0, pixelW, pixelH);
    ctx.putImageData(specImage, 0, 0);
    const specularUrl = canvas.toDataURL("image/png");

    ctx.clearRect(0, 0, pixelW, pixelH);
    ctx.putImageData(midImage, 0, 0);
    const midMaskUrl = canvas.toDataURL("image/png");

    ctx.clearRect(0, 0, pixelW, pixelH);
    ctx.putImageData(centerImage, 0, 0);
    const centerMaskUrl = canvas.toDataURL("image/png");

    const result: CachedGlassMaps = {
      displacementUrl,
      specularUrl,
      midMaskUrl,
      centerMaskUrl,
      maxDisplacement,
    };
    if (mapsCache.size >= MAX_CACHE_ENTRIES) {
      const oldestKey = mapsCache.keys().next().value;
      if (oldestKey !== undefined) mapsCache.delete(oldestKey);
    }
    mapsCache.set(key, result);
    return result;
  } catch {
    return null;
  }
}

function quantizeDimension(px: number): number {
  return Math.max(32, Math.round(px / SIZE_QUANTUM_PX) * SIZE_QUANTUM_PX);
}

/**
 * Mounts and maintains the dual-zone Snell's Law Liquid Glass SVG filter synchronized to the
 * active composer dimensions and light/dark appearance.
 */
export function attachMacosComposerLiquidGlass(): () => void {
  if (typeof document === "undefined") return () => {};

  const existing = document.getElementById(COMPOSER_GLASS_FILTER_ID)?.closest("svg");
  existing?.remove();

  const svg = document.createElementNS(SVG_NS, "svg");
  svg.setAttribute("aria-hidden", "true");
  svg.setAttribute("width", "0");
  svg.setAttribute("height", "0");
  svg.setAttribute("color-interpolation-filters", "sRGB");
  svg.style.cssText = "position:fixed;top:0;left:0;width:0;height:0;pointer-events:none;";

  const defs = document.createElementNS(SVG_NS, "defs");
  const filter = document.createElementNS(SVG_NS, "filter");
  filter.setAttribute("id", COMPOSER_GLASS_FILTER_ID);
  filter.setAttribute("color-interpolation-filters", "sRGB");

  // 1. Crisp outer bezel refraction branch (Snell's Law convex squircle)
  const feRimBlur = document.createElementNS(SVG_NS, "feGaussianBlur");
  feRimBlur.setAttribute("in", "SourceGraphic");
  feRimBlur.setAttribute("stdDeviation", String(COMPOSER_RIM_BLUR_STD_DEV));
  feRimBlur.setAttribute("edgeMode", "duplicate");
  feRimBlur.setAttribute("result", "rim_soft");

  const feDispImage = document.createElementNS(SVG_NS, "feImage");
  feDispImage.setAttribute("x", "0");
  feDispImage.setAttribute("y", "0");
  feDispImage.setAttribute("preserveAspectRatio", "none");
  feDispImage.setAttribute("result", "displacement_map");

  const feDisp = document.createElementNS(SVG_NS, "feDisplacementMap");
  feDisp.setAttribute("in", "rim_soft");
  feDisp.setAttribute("in2", "displacement_map");
  feDisp.setAttribute("xChannelSelector", "R");
  feDisp.setAttribute("yChannelSelector", "G");
  feDisp.setAttribute("result", "displaced");

  // 2. Mid-bevel progressive blur bridging refracted edge smoothly into the frosted interior
  const feMidBlur = document.createElementNS(SVG_NS, "feGaussianBlur");
  feMidBlur.setAttribute("in", "displaced");
  feMidBlur.setAttribute("stdDeviation", String(COMPOSER_MID_BLUR_STD_DEV));
  feMidBlur.setAttribute("edgeMode", "duplicate");
  feMidBlur.setAttribute("result", "mid_frosted");

  const feMidMask = document.createElementNS(SVG_NS, "feImage");
  feMidMask.setAttribute("x", "0");
  feMidMask.setAttribute("y", "0");
  feMidMask.setAttribute("preserveAspectRatio", "none");
  feMidMask.setAttribute("result", "mid_mask");

  const feMaskedMid = document.createElementNS(SVG_NS, "feComposite");
  feMaskedMid.setAttribute("in", "mid_frosted");
  feMaskedMid.setAttribute("in2", "mid_mask");
  feMaskedMid.setAttribute("operator", "in");
  feMaskedMid.setAttribute("result", "mid_frosted_masked");

  const feWithMid = document.createElementNS(SVG_NS, "feBlend");
  feWithMid.setAttribute("in", "mid_frosted_masked");
  feWithMid.setAttribute("in2", "displaced");
  feWithMid.setAttribute("mode", "normal");
  feWithMid.setAttribute("result", "with_mid_frost");

  // 3. High-blur frosted center branch for crisp input & toolbar readability without an opaque inner cutout
  const feCenterBlur = document.createElementNS(SVG_NS, "feGaussianBlur");
  feCenterBlur.setAttribute("in", "SourceGraphic");
  feCenterBlur.setAttribute("stdDeviation", String(COMPOSER_CENTER_BLUR_STD_DEV));
  feCenterBlur.setAttribute("edgeMode", "duplicate");
  feCenterBlur.setAttribute("result", "frosted_center");

  const feCenterMask = document.createElementNS(SVG_NS, "feImage");
  feCenterMask.setAttribute("x", "0");
  feCenterMask.setAttribute("y", "0");
  feCenterMask.setAttribute("preserveAspectRatio", "none");
  feCenterMask.setAttribute("result", "center_mask");

  const feMaskedCenter = document.createElementNS(SVG_NS, "feComposite");
  feMaskedCenter.setAttribute("in", "frosted_center");
  feMaskedCenter.setAttribute("in2", "center_mask");
  feMaskedCenter.setAttribute("operator", "in");
  feMaskedCenter.setAttribute("result", "center_frosted_masked");

  const feDualGlass = document.createElementNS(SVG_NS, "feBlend");
  feDualGlass.setAttribute("in", "center_frosted_masked");
  feDualGlass.setAttribute("in2", "with_mid_frost");
  feDualGlass.setAttribute("mode", "normal");
  feDualGlass.setAttribute("result", "dual_glass");

  // 4. Subtle optical caustic rim + directional Fresnel specular sheen
  const feSaturate = document.createElementNS(SVG_NS, "feColorMatrix");
  feSaturate.setAttribute("in", "displaced");
  feSaturate.setAttribute("type", "saturate");
  feSaturate.setAttribute("values", "1.75");
  feSaturate.setAttribute("result", "displaced_saturated");

  const feSpecImage = document.createElementNS(SVG_NS, "feImage");
  feSpecImage.setAttribute("x", "0");
  feSpecImage.setAttribute("y", "0");
  feSpecImage.setAttribute("preserveAspectRatio", "none");
  feSpecImage.setAttribute("result", "specular_layer");

  const feSpecSat = document.createElementNS(SVG_NS, "feComposite");
  feSpecSat.setAttribute("in", "displaced_saturated");
  feSpecSat.setAttribute("in2", "specular_layer");
  feSpecSat.setAttribute("operator", "in");
  feSpecSat.setAttribute("result", "specular_saturated");

  const feSpecFade = document.createElementNS(SVG_NS, "feComponentTransfer");
  feSpecFade.setAttribute("in", "specular_layer");
  feSpecFade.setAttribute("result", "specular_faded");
  const feFuncA = document.createElementNS(SVG_NS, "feFuncA");
  feFuncA.setAttribute("type", "linear");
  feFuncA.setAttribute("slope", "0.30");
  feSpecFade.appendChild(feFuncA);

  const feBlendSat = document.createElementNS(SVG_NS, "feBlend");
  feBlendSat.setAttribute("in", "specular_saturated");
  feBlendSat.setAttribute("in2", "dual_glass");
  feBlendSat.setAttribute("mode", "normal");
  feBlendSat.setAttribute("result", "withSaturation");

  const feBlendSpec = document.createElementNS(SVG_NS, "feBlend");
  feBlendSpec.setAttribute("in", "specular_faded");
  feBlendSpec.setAttribute("in2", "withSaturation");
  feBlendSpec.setAttribute("mode", "normal");

  filter.append(
    feRimBlur,
    feDispImage,
    feDisp,
    feMidBlur,
    feMidMask,
    feMaskedMid,
    feWithMid,
    feCenterBlur,
    feCenterMask,
    feMaskedCenter,
    feDualGlass,
    feSaturate,
    feSpecImage,
    feSpecSat,
    feSpecFade,
    feBlendSat,
    feBlendSpec,
  );
  defs.appendChild(filter);
  svg.appendChild(defs);

  let disposed = false;
  let rafId = 0;
  let lastMapKey = "";
  let lastElementSizeKey = "";
  let lastDarkMode: boolean | null = null;
  let observedTarget: HTMLElement | null = null;
  let stopTargetResize: (() => void) | null = null;

  const ensureMounted = () => {
    if (document.body && !svg.isConnected) {
      document.body.appendChild(svg);
    }
  };

  const applyForDimensions = (rawWidth: number, rawHeight: number) => {
    const exactWidth = Math.max(32, Math.round(rawWidth));
    const exactHeight = Math.max(32, Math.round(rawHeight));
    const mapWidth = quantizeDimension(rawWidth);
    const mapHeight = quantizeDimension(rawHeight);
    const isDark = document.documentElement.classList.contains("dark");
    const dpr = Math.min(2, Math.max(1, Math.round(window.devicePixelRatio || 1)));
    const mapKey = `${mapWidth}x${mapHeight}:${dpr}`;
    const elementSizeKey = `${exactWidth}x${exactHeight}`;

    if (mapKey !== lastMapKey) {
      const maps = buildRoundedRectMaps(
        mapWidth,
        mapHeight,
        COMPOSER_RADIUS,
        COMPOSER_BEVEL_WIDTH,
        dpr,
      );
      if (!maps) return;
      lastMapKey = mapKey;

      feDispImage.setAttribute("href", maps.displacementUrl);
      feSpecImage.setAttribute("href", maps.specularUrl);
      feMidMask.setAttribute("href", maps.midMaskUrl);
      feCenterMask.setAttribute("href", maps.centerMaskUrl);
      feDisp.setAttribute("scale", (maps.maxDisplacement * COMPOSER_SCALE_RATIO).toFixed(2));
    }

    if (elementSizeKey !== lastElementSizeKey) {
      lastElementSizeKey = elementSizeKey;
      const widthAttr = String(exactWidth);
      const heightAttr = String(exactHeight);
      feDispImage.setAttribute("width", widthAttr);
      feDispImage.setAttribute("height", heightAttr);
      feSpecImage.setAttribute("width", widthAttr);
      feSpecImage.setAttribute("height", heightAttr);
      feMidMask.setAttribute("width", widthAttr);
      feMidMask.setAttribute("height", heightAttr);
      feCenterMask.setAttribute("width", widthAttr);
      feCenterMask.setAttribute("height", heightAttr);
    }

    if (lastDarkMode !== isDark) {
      lastDarkMode = isDark;
      feSaturate.setAttribute("values", isDark ? "1.45" : "1.75");
      feFuncA.setAttribute("slope", isDark ? "0.19" : "0.30");
    }
  };

  const findActiveComposerSurface = (): HTMLElement | null => {
    return (
      document.querySelector<HTMLElement>('[data-slot="composer-host"]') ??
      document.querySelector<HTMLElement>('[data-slot="composer-shell"]')
    );
  };

  const sync = () => {
    rafId = 0;
    if (disposed) return;
    ensureMounted();

    const target = findActiveComposerSurface();
    if (target !== observedTarget) {
      stopTargetResize?.();
      stopTargetResize = null;
      observedTarget = target;
      if (target) {
        stopTargetResize = observeResize(target, scheduleSync);
      }
    }

    if (target) {
      const rect = target.getBoundingClientRect();
      if (rect.width >= 32 && rect.height >= 32) {
        applyForDimensions(rect.width, rect.height);
        return;
      }
    }

    if (!lastMapKey) {
      applyForDimensions(720, 112);
    }
  };

  const scheduleSync = () => {
    if (disposed || rafId !== 0) return;
    rafId = window.requestAnimationFrame(sync);
  };

  const domObserver = new MutationObserver(scheduleSync);
  const attachObservers = () => {
    if (disposed) return;
    ensureMounted();
    if (document.body) {
      domObserver.observe(document.body, { childList: true, subtree: true });
    }
    sync();
  };

  const themeObserver = new MutationObserver(scheduleSync);
  themeObserver.observe(document.documentElement, {
    attributes: true,
    attributeFilter: ["class"],
  });

  window.addEventListener("resize", scheduleSync);
  if (document.readyState === "loading") {
    window.addEventListener("DOMContentLoaded", attachObservers, { once: true });
  } else {
    attachObservers();
  }

  return () => {
    disposed = true;
    if (rafId !== 0) window.cancelAnimationFrame(rafId);
    stopTargetResize?.();
    domObserver.disconnect();
    themeObserver.disconnect();
    window.removeEventListener("resize", scheduleSync);
    svg.remove();
  };
}
