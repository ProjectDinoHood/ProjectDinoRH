import { useReducedMotion } from 'framer-motion';
import { useEffect, useRef } from 'react';
import * as THREE from 'three';

/**
 * GlyphGrid - full-screen animated shader background.
 * A drifting field of acid-lime tech glyphs flickering across black,
 * punched through with bold solid rectangles and lit by the cursor.
 * Ported from the glyph-grid.html reference.
 */

interface Props {
  className?: string;
  cells?: number;
  opacity?: number;
  interactive?: boolean;
  colBg?: string;
  colGlyph?: string;
  brightness?: number;
}

const MAX_RIP = 4;

const CONFIG = {
  colGlyph: '#c2f531',
  colBg: '#000000',
  cells: 62,
  glyphScale: 0.29,
  stroke: 0.02,
  flow: 0.77,
  regionScale: 0.125,
  densityScale: 0.105,
  gain: 1.67,
  bias: -0.28,
  blink: 1.5,
  blinkMix: 0.23,
  blockEvery: 8,
  blockThresh: 0.73,
  blockFlow: 0.46,
  spot: 0.15,
  spotGain: 1.21,
  rippleSpeed: 0.55,
  brightness: 1.12,
  mainAlpha: 1.08
};

function hexToVec3(hex: string) {
  const n = parseInt(hex.slice(1), 16);
  return new THREE.Vector3(
    ((n >> 16) & 255) / 255,
    ((n >> 8) & 255) / 255,
    (n & 255) / 255
  );
}

export function GlyphGrid({
  className = '',
  cells,
  opacity = 1,
  interactive = true,
  colBg,
  colGlyph,
  brightness
}: Props) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const reduceMotion = useReducedMotion();

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const cellCount = cells ?? CONFIG.cells;

    let renderer: THREE.WebGLRenderer;
    try {
      renderer = new THREE.WebGLRenderer({
        canvas,
        antialias: true,
        alpha: false
      });
    } catch {
      canvas.style.backgroundColor = colBg ?? CONFIG.colBg;
      return;
    }
    renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    renderer.setClearColor(0x000000, 1);
    const scene = new THREE.Scene();
    const camera = new THREE.Camera();

    const iTime = { value: 0 };
    const iResolution = { value: new THREE.Vector2(1, 1) };
    const iMouse = { value: new THREE.Vector2(-1, -1) };
    const iAlpha = { value: 0 };
    const iRipP = {
      value: Array.from({ length: MAX_RIP }, () => new THREE.Vector2(-1, -1))
    };
    const iRipR = { value: new Array<number>(MAX_RIP).fill(0) };
    const iRipA = { value: new Array<number>(MAX_RIP).fill(0) };

    const uniforms = {
      iTime,
      iResolution,
      iMouse,
      iAlpha,
      iCells: { value: cellCount },
      iRipP,
      iRipR,
      iRipA,
      uColGlyph: { value: hexToVec3(colGlyph ?? CONFIG.colGlyph) },
      uColBg: { value: hexToVec3(colBg ?? CONFIG.colBg) },
      uGlyphScale: { value: CONFIG.glyphScale },
      uStroke: { value: CONFIG.stroke },
      uFlow: { value: CONFIG.flow },
      uRegionScale: { value: CONFIG.regionScale },
      uDensityScale: { value: CONFIG.densityScale },
      uGain: { value: CONFIG.gain },
      uBias: { value: CONFIG.bias },
      uBlink: { value: CONFIG.blink },
      uBlinkMix: { value: CONFIG.blinkMix },
      uBlockEvery: { value: CONFIG.blockEvery },
      uBlockThresh: { value: CONFIG.blockThresh },
      uBlockFlow: { value: CONFIG.blockFlow },
      uSpot: { value: CONFIG.spot },
      uSpotGain: { value: CONFIG.spotGain },
      uBrightness: { value: brightness ?? CONFIG.brightness }
    };

    const material = new THREE.ShaderMaterial({
      uniforms,
      vertexShader: `void main(){ gl_Position = vec4(position, 1.0); }`,
      fragmentShader: `
        precision highp float;
        #define NGLYPH 8
        #define MAX_RIP ${MAX_RIP}
        uniform vec2 iResolution, iMouse;
        uniform float iTime, iAlpha, iCells;
        uniform vec2 iRipP[MAX_RIP];
        uniform float iRipR[MAX_RIP], iRipA[MAX_RIP];
        uniform vec3 uColGlyph, uColBg;
        uniform float uGlyphScale, uStroke, uFlow, uRegionScale, uDensityScale,
          uGain, uBias, uBlink, uBlinkMix, uBlockEvery, uBlockThresh, uBlockFlow,
          uSpot, uSpotGain, uBrightness;

        float hash21(vec2 p){
          p = fract(p * vec2(123.34, 345.45));
          p += dot(p, p + 34.345);
          return fract(p.x * p.y);
        }
        float vnoise(vec2 p){
          vec2 i = floor(p), f = fract(p);
          f = f * f * (3.0 - 2.0 * f);
          float a = hash21(i), b = hash21(i + vec2(1, 0)),
                c = hash21(i + vec2(0, 1)), d = hash21(i + vec2(1, 1));
          return mix(mix(a, b, f.x), mix(c, d, f.x), f.y);
        }
        float fbm(vec2 p){
          float s = 0.0, a = 0.5;
          for (int i = 0; i < 3; i++){ s += a * vnoise(p); p *= 2.0; a *= 0.5; }
          return s;
        }
        float sdSeg(vec2 p, vec2 a, vec2 b){
          vec2 pa = p - a, ba = b - a;
          float h = clamp(dot(pa, ba) / dot(ba, ba), 0.0, 1.0);
          return length(pa - ba * h);
        }
        float sdBox(vec2 p, vec2 b){ vec2 d = abs(p) - b; return length(max(d, 0.0)) + min(max(d.x, d.y), 0.0); }

        float glyph(int id, vec2 p, float R, float w, float aa){
          if (id == 0) return 1.0 - smoothstep(0.0, aa, length(p) - R * 0.42);
          if (id == 1) return 1.0 - smoothstep(0.0, aa, abs(length(p) - R) - w);
          if (id == 2){
            float r1 = 1.0 - smoothstep(0.0, aa, abs(length(p) - R) - w);
            float r2 = 1.0 - smoothstep(0.0, aa, abs(length(p) - R * 0.5) - w);
            float c = 1.0 - smoothstep(0.0, aa, length(p) - R * 0.18);
            return max(max(r1, r2), c);
          }
          if (id == 3){
            float d = min(sdSeg(p, vec2(-R, -R), vec2(R, R)), sdSeg(p, vec2(-R, R), vec2(R, -R)));
            return 1.0 - smoothstep(0.0, aa, d - w);
          }
          if (id == 4){
            float d = min(sdSeg(p, vec2(0.0, -R), vec2(0.0, R)), sdSeg(p, vec2(-R, 0.0), vec2(R, 0.0)));
            return 1.0 - smoothstep(0.0, aa, d - w);
          }
          if (id == 5) return 1.0 - smoothstep(0.0, aa, abs(sdBox(p, vec2(R))) - w);
          if (id == 6) return 1.0 - smoothstep(0.0, aa, sdBox(p, vec2(R * 0.78)));
          return 1.0 - smoothstep(0.0, aa, sdSeg(p, vec2(-R, -R), vec2(R, R)) - w);
        }

        void main(){
          vec2 res = iResolution;
          float cols = max(4.0, floor(iCells));
          float cellPx = res.x / cols;
          vec2 cell = floor(gl_FragCoord.xy / cellPx);
          vec2 local = fract(gl_FragCoord.xy / cellPx) - 0.5;
          vec2 cc = (cell + 0.5) * cellPx;
          float aa = 1.6 / cellPx;
          float t = iTime * uFlow;

          float field = fbm(cell * uDensityScale + vec2(t * 0.2, -t * 0.16)) * uGain + uBias;

          float md = distance(cc, iMouse * res);
          float spot = smoothstep(uSpot * res.x, 0.0, md);
          field += spot * uSpotGain;

          float ripple = 0.0;
          for (int i = 0; i < MAX_RIP; i++){
            float d = distance(cc, iRipP[i] * res);
            ripple += iRipA[i] * exp(-pow((d - iRipR[i] * res.x) / (cellPx * 1.5), 2.0));
          }
          field += ripple;
          field = clamp(field, 0.0, 1.0);

          float thS = hash21(cell + 3.0);
          float thT = hash21(cell + floor(t * uBlink) * 1.7 + 3.0);
          float th = mix(thS, thT, uBlinkMix);
          float on = step(th, field);

          vec2 bcell = floor(cell / max(1.0, uBlockEvery));
          float bnoise = fbm(bcell * 0.7 + vec2(iTime * uBlockFlow, -iTime * uBlockFlow * 0.5));
          float solid = step(uBlockThresh, bnoise);
          solid = max(solid, step(0.85, ripple));

          float region = fbm(cell * uRegionScale + vec2(-t * 0.1, t * 0.12));
          float gsel = clamp(region * 0.6 + hash21(cell * 1.7 + 1.0) * 0.4, 0.0, 0.999);
          int id = int(floor(gsel * float(NGLYPH)));
          float cov = glyph(id, local, uGlyphScale, uStroke, aa);

          float lit = max(solid, on * cov);
          vec3 col = mix(uColBg, uColGlyph, clamp(lit, 0.0, 1.0));
          col *= uBrightness * (1.0 + spot * 0.35 + ripple * 0.5);

          gl_FragColor = vec4(col * iAlpha, 1.0);
        }`
    });

    const geometry = new THREE.PlaneGeometry(2, 2);
    scene.add(new THREE.Mesh(geometry, material));

    const appearStart = performance.now();
    const mouse = new THREE.Vector2(-1, -1);
    const mouseTarget = new THREE.Vector2(-1, -1);
    const RIP_DUR = 1.9;
    let ripples: { start: number; x: number; y: number }[] = [];

    const onMove = (e: PointerEvent) => {
      mouseTarget.set(
        e.clientX / window.innerWidth,
        1 - e.clientY / window.innerHeight
      );
    };
    const onDown = (e: PointerEvent) => {
      ripples.push({
        start: performance.now() / 1000,
        x: e.clientX / window.innerWidth,
        y: 1 - e.clientY / window.innerHeight
      });
      if (ripples.length > MAX_RIP) ripples.shift();
    };
    if (interactive && !reduceMotion) {
      window.addEventListener('pointermove', onMove, { passive: true });
      window.addEventListener('pointerdown', onDown, { passive: true });
    }

    const resize = () => {
      const w = canvas.clientWidth || window.innerWidth;
      const h = canvas.clientHeight || window.innerHeight;
      const dpr = Math.min(window.devicePixelRatio, 2);
      renderer.setPixelRatio(dpr);
      renderer.setSize(w, h, false);
      iResolution.value.set(w * dpr, h * dpr);
    };
    window.addEventListener('resize', resize);
    resize();

    let raf = 0;
    let stopped = false;
    const render = () => {
      if (stopped) return;
      if (!reduceMotion) raf = requestAnimationFrame(render);
      const now = performance.now() / 1000;
      const elapsed = performance.now() - appearStart;
      iAlpha.value = reduceMotion
        ? CONFIG.mainAlpha
        : Math.max(0, Math.min(1, (elapsed - 150) / 1200)) * CONFIG.mainAlpha;
      mouse.lerp(mouseTarget, 0.12);

      ripples = ripples.filter((r) => now - r.start < RIP_DUR);
      const rp = iRipP.value;
      const rr = iRipR.value;
      const ra = iRipA.value;
      for (let i = 0; i < MAX_RIP; i++) {
        const ripple = ripples[i];
        const ripplePosition = rp[i];
        if (ripple && ripplePosition) {
          const st = now - ripple.start;
          ripplePosition.set(ripple.x, ripple.y);
          rr[i] = st * CONFIG.rippleSpeed;
          ra[i] = (1 - st / RIP_DUR) * 1.2;
        } else {
          ra[i] = 0;
          rr[i] = 0;
        }
      }
      iTime.value = now;
      iMouse.value.copy(mouse);
      try {
        renderer.render(scene, camera);
      } catch {
        stopped = true;
        cancelAnimationFrame(raf);
        canvas.style.backgroundColor = colBg ?? CONFIG.colBg;
      }
    };
    render();

    return () => {
      stopped = true;
      cancelAnimationFrame(raf);
      window.removeEventListener('resize', resize);
      if (interactive && !reduceMotion) {
        window.removeEventListener('pointermove', onMove);
        window.removeEventListener('pointerdown', onDown);
      }
      renderer.dispose();
      material.dispose();
      geometry.dispose();
    };
  }, [brightness, cells, colBg, colGlyph, interactive, reduceMotion]);

  return (
    <canvas
      ref={canvasRef}
      className={className}
      style={{ opacity, display: 'block', width: '100%', height: '100%' }}
      aria-hidden
    />
  );
}

export default GlyphGrid;
