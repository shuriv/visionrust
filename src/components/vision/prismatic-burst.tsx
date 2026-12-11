'use client'

import { useEffect, useRef, useState, type CSSProperties } from 'react'
import { Renderer, Program, Mesh, Camera, Geometry } from 'ogl'

export type PrismaticBurstAnimationType = 'rotate3d' | 'rotate' | 'pulse'

export interface PrismaticBurstProps {
  animationType?: PrismaticBurstAnimationType
  intensity?: number
  speed?: number
  distort?: number
  paused?: boolean
  offset?: { x: number; y: number }
  hoverDampness?: number
  rayCount?: number
  mixBlendMode?: CSSProperties['mixBlendMode']
  colors?: [string, string, string]
  color0?: string
  color1?: string
  color2?: string
  className?: string
  style?: CSSProperties
}

const VERT = /* glsl */ `
attribute vec2 position;
varying vec2 vUv;
void main() {
  vUv = position * 0.5 + 0.5;
  gl_Position = vec4(position, 0.0, 1.0);
}
`

const FRAG = /* glsl */ `
precision highp float;
varying vec2 vUv;
uniform float uTime;
uniform vec2 uResolution;
uniform vec2 uOffset;
uniform float uIntensity;
uniform float uSpeed;
uniform float uDistort;
uniform float uHover;
uniform vec3 uColor0;
uniform vec3 uColor1;
uniform vec3 uColor2;
uniform float uRayCount;
uniform float uAnimType;

mat2 rot(float a) { float s = sin(a), c = cos(a); return mat2(c, -s, s, c); }

float hash(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }

void main() {
  vec2 uv = (vUv - 0.5);
  uv.x *= uResolution.x / uResolution.y;

  uv += uOffset * 0.1;
  uv += (uHover - 0.5) * 0.06 * vec2(sin(uTime * 0.4), cos(uTime * 0.3));

  float t = uTime * uSpeed;

  vec2 p = uv;
  if (uAnimType > 0.5) {
    p = rot(t * 0.4) * p;
    vec2 q = rot(-t * 0.27 + uDistort) * (p.yx * vec2(1.0, -1.0));
    p = mix(p, q, 0.5);
  } else {
    p = rot(t * 0.4) * p;
  }

  float r = length(p);
  float a = atan(p.y, p.x);

  float ramp = 0.5 + 0.5 * sin(a * 3.0 + t * 0.8 + r * 6.0);
  float ramp2 = 0.5 + 0.5 * cos(a * 5.0 - t * 0.5 + r * 4.0);

  vec3 col = mix(uColor0, uColor1, ramp);
  col = mix(col, uColor2, ramp2 * ramp2);

  float rays = 0.0;
  if (uRayCount > 0.5) {
    float raysN = floor(uRayCount);
    rays = pow(0.5 + 0.5 * cos(a * raysN + t), 8.0);
  }

  float falloff = smoothstep(0.0, 0.9, r) * (1.0 - smoothstep(0.9, 1.5, r));
  falloff = pow(falloff, 1.4);

  if (uAnimType > 1.5) {
    falloff *= 0.7 + 0.3 * sin(t * 2.0);
  }

  col *= falloff * uIntensity;
  col += rays * uColor2 * 0.4 * uIntensity;

  float center = smoothstep(0.0, 0.45, r);
  col *= mix(0.05, 1.0, center);

  float g = (hash(vUv * uResolution) - 0.5) * 0.02;
  col += g;

  gl_FragColor = vec4(col, 1.0);
}
`

const DEFAULT_COLOR0 = '#ff6333'
const DEFAULT_COLOR1 = '#1537db'
const DEFAULT_COLOR2 = '#ffffff'

function hexToVec3(hex: string): [number, number, number] {
  const c = hex.replace('#', '').trim()
  const full =
    c.length === 3
      ? c
          .split('')
          .map((ch) => ch + ch)
          .join('')
      : c
  const r = parseInt(full.substring(0, 2), 16) / 255
  const g = parseInt(full.substring(2, 4), 16) / 255
  const b = parseInt(full.substring(4, 6), 16) / 255
  return [
    Number.isFinite(r) ? r : 0,
    Number.isFinite(g) ? g : 0,
    Number.isFinite(b) ? b : 0,
  ]
}

function animTypeToUniform(v?: PrismaticBurstAnimationType): number {
  if (v === 'pulse') return 2
  if (v === 'rotate3d') return 1
  return 0
}

export default function PrismaticBurst(props: PrismaticBurstProps) {
  const {
    animationType = 'rotate3d',
    intensity = 1.0,
    speed = 0.3,
    distort = 0,
    rayCount = 0,
    mixBlendMode = 'lighten',
    colors,
    color0,
    color1,
    color2,
    className,
    style,
    offset,
  } = props

  const canvasRef = useRef<HTMLCanvasElement>(null)
  const [mountId, setMountId] = useState(0)
  const propsRef = useRef<PrismaticBurstProps>(props)
  useEffect(() => {
    propsRef.current = props
  })

  useEffect(() => {
    const canvas = canvasRef.current
    if (!canvas) return

    const c0 = color0 ?? colors?.[0] ?? DEFAULT_COLOR0
    const c1 = color1 ?? colors?.[1] ?? DEFAULT_COLOR1
    const c2 = color2 ?? colors?.[2] ?? DEFAULT_COLOR2

    const renderer = new Renderer({
      canvas,
      alpha: false,
      antialias: true,
      dpr: Math.min(
        typeof window !== 'undefined' && window.devicePixelRatio
          ? window.devicePixelRatio
          : 1,
        2,
      ),
    })
    const gl = renderer.gl
    gl.clearColor(0, 0, 0, 1)

    const camera = new Camera(gl, { fov: 45 })
    camera.position.z = 1

    const geometry = new Geometry(gl, {
      position: { size: 2, data: new Float32Array([-1, -1, 3, -1, -1, 3]) },
    })

    const program = new Program(gl, {
      vertex: VERT,
      fragment: FRAG,
      uniforms: {
        uTime: { value: 0 },
        uResolution: { value: [1, 1] },
        uOffset: { value: [offset?.x ?? 0, offset?.y ?? 0] },
        uIntensity: { value: intensity },
        uSpeed: { value: speed },
        uDistort: { value: distort },
        uHover: { value: 0 },
        uColor0: { value: hexToVec3(c0) },
        uColor1: { value: hexToVec3(c1) },
        uColor2: { value: hexToVec3(c2) },
        uRayCount: { value: rayCount },
        uAnimType: { value: animTypeToUniform(animationType) },
      },
    })

    const mesh = new Mesh(gl, { geometry, program, frustumCulled: false })

    const resize = () => {
      const parent = canvas.parentElement
      let w: number
      let h: number
      if (parent) {
        const pr = parent.getBoundingClientRect()
        w = pr.width || canvas.clientWidth || 1
        h = pr.height || canvas.clientHeight || 1
      } else {
        w = canvas.clientWidth || window.innerWidth || 1
        h = canvas.clientHeight || window.innerHeight || 1
      }
      renderer.setSize(w, h)
      program.uniforms.uResolution.value = [w, h]
      camera.perspective({ aspect: w / h })
    }
    resize()
    const ro = new ResizeObserver(resize)
    if (canvas.parentElement) ro.observe(canvas.parentElement)
    ro.observe(canvas)

    const reducedMotionQuery = window.matchMedia('(prefers-reduced-motion: reduce)')
    let prefersReduced = reducedMotionQuery.matches
    const onMotionChange = (e: MediaQueryListEvent) => {
      prefersReduced = e.matches
    }
    reducedMotionQuery.addEventListener('change', onMotionChange)

    let raf = 0
    let hidden = document.visibilityState === 'hidden'
    let elapsed = 0
    let lastTs = performance.now()

    const renderFrame = (now: number) => {
      const p = propsRef.current
      program.uniforms.uIntensity.value = p.intensity ?? 1
      program.uniforms.uSpeed.value = p.speed ?? 0.3
      program.uniforms.uDistort.value = p.distort ?? 0
      program.uniforms.uAnimType.value = animTypeToUniform(p.animationType)
      program.uniforms.uRayCount.value = p.rayCount ?? 0
      program.uniforms.uColor0.value = hexToVec3(
        p.color0 ?? p.colors?.[0] ?? DEFAULT_COLOR0,
      )
      program.uniforms.uColor1.value = hexToVec3(
        p.color1 ?? p.colors?.[1] ?? DEFAULT_COLOR1,
      )
      program.uniforms.uColor2.value = hexToVec3(
        p.color2 ?? p.colors?.[2] ?? DEFAULT_COLOR2,
      )

      const dt = Math.min(0.1, (now - lastTs) / 1000)
      lastTs = now
      if (!(p.paused ?? false) && !prefersReduced) {
        elapsed += dt
        program.uniforms.uTime.value = elapsed
      }
      renderer.render({ scene: mesh, camera })
    }

    const loop = (now: number) => {
      if (hidden) {
        raf = 0
        return
      }
      raf = requestAnimationFrame(loop)
      renderFrame(now)
    }

    // Pause GPU shader completely when hidden in system tray or background tab.
    const onVisibility = () => {
      hidden = document.visibilityState === 'hidden'
      if (!hidden && raf === 0) {
        lastTs = performance.now()
        raf = requestAnimationFrame(loop)
      } else if (hidden && raf !== 0) {
        cancelAnimationFrame(raf)
        raf = 0
      }
    }
    document.addEventListener('visibilitychange', onVisibility)

    if (!hidden) {
      raf = requestAnimationFrame(loop)
    }

    return () => {
      if (raf) cancelAnimationFrame(raf)
      document.removeEventListener('visibilitychange', onVisibility)
      reducedMotionQuery.removeEventListener('change', onMotionChange)
      ro.disconnect()
      geometry?.remove()
      program?.remove()
      const loseExt = gl.getExtension('WEBGL_lose_context')
      loseExt?.loseContext?.()
      setMountId((m) => m + 1)
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  return (
    <canvas
      key={mountId}
      ref={canvasRef}
      className={className}
      aria-hidden="true"
      style={{
        position: 'absolute',
        inset: 0,
        width: '100%',
        height: '100%',
        display: 'block',
        mixBlendMode,
        pointerEvents: 'none',
        ...style,
      }}
    />
  )
}
