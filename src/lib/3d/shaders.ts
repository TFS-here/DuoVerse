"use client";

import * as THREE from "three";

/**
 * Radial expanding metallic win-ripple overlay shader (GLSL ES 3.00).
 * Always includes tonemapping_fragment & colorspace_fragment with glslVersion unset.
 */
export function createWinRippleMaterial(colorHex = 0xf0a44d): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    uniforms: {
      uProgress: { value: 0 },
      uOrigin: { value: new THREE.Vector2(0.5, 0.5) },
      uColor: { value: new THREE.Color(colorHex) },
    },
    vertexShader: /* glsl */ `
      varying vec2 vUv;
      void main() {
        vUv = uv;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }
    `,
    fragmentShader: /* glsl */ `
      uniform float uProgress;
      uniform vec2 uOrigin;
      uniform vec3 uColor;
      varying vec2 vUv;

      void main() {
        if (uProgress <= 0.001 || uProgress >= 0.999) discard;
        float dist = distance(vUv, uOrigin);
        float radius = uProgress * 0.95;
        float ring = smoothstep(radius - 0.12, radius, dist) * (1.0 - smoothstep(radius, radius + 0.05, dist));
        float innerWash = (1.0 - smoothstep(0.0, radius, dist)) * 0.18;
        float fade = 1.0 - smoothstep(0.55, 1.0, uProgress);
        float alpha = (ring * 0.72 + innerWash) * fade;
        gl_FragColor = vec4(uColor, alpha);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }
    `,
  });
}

/**
 * Subtle warm Fresnel rim shader for the Duo interlocking rings medallion.
 */
export function createDuoFresnelRingMaterial(
  baseHex: number,
  rimHex: number,
  streakFactor: number,
): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    uniforms: {
      uBaseColor: { value: new THREE.Color(baseHex) },
      uRimColor: { value: new THREE.Color(rimHex) },
      uStreak: { value: Math.max(0, Math.min(1, streakFactor)) },
    },
    vertexShader: /* glsl */ `
      varying vec3 vNormalView;
      varying vec3 vViewPos;
      void main() {
        vec4 mvPos = modelViewMatrix * vec4(position, 1.0);
        vViewPos = -mvPos.xyz;
        vNormalView = normalize(normalMatrix * normal);
        gl_Position = projectionMatrix * mvPos;
      }
    `,
    fragmentShader: /* glsl */ `
      uniform vec3 uBaseColor;
      uniform vec3 uRimColor;
      uniform float uStreak;
      varying vec3 vNormalView;
      varying vec3 vViewPos;

      void main() {
        vec3 n = normalize(vNormalView);
        vec3 v = normalize(vViewPos);
        vec3 keyDir = normalize(vec3(0.55, 0.75, 0.45));
        float ndl = max(dot(n, keyDir), 0.0);
        float diff = 0.28 + ndl * 0.78;
        vec3 halfVec = normalize(keyDir + v);
        float spec = pow(max(dot(n, halfVec), 0.0), 36.0) * 0.65;
        float fresnel = pow(1.0 - max(dot(n, v), 0.0), 2.8);
        vec3 color = uBaseColor * diff + uRimColor * (fresnel * (0.28 + uStreak * 0.42) + spec * 0.5);
        gl_FragColor = vec4(color, 1.0);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }
    `,
  });
}
