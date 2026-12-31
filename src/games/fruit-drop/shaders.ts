"use client";

import * as THREE from "three";

/**
 * Custom GLSL ES 3.00 shaders for Fruit Drop 3D.
 * Always leaves `glslVersion` unset so Three.js aliases & tone-mapping chunks compile cleanly.
 */

export function createTapRippleMaterial(colorHex = 0xf0a44d): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    side: THREE.DoubleSide,
    uniforms: {
      uProgress: { value: 0 },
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
      uniform vec3 uColor;
      varying vec2 vUv;

      void main() {
        if (uProgress <= 0.001 || uProgress >= 0.999) discard;
        float dist = length(vUv - vec2(0.5)) * 2.0;
        float radius = mix(0.18, 0.98, uProgress);
        float ring = smoothstep(radius - 0.22, radius - 0.03, dist) * (1.0 - smoothstep(radius - 0.02, radius + 0.04, dist));
        float fade = 1.0 - smoothstep(0.45, 1.0, uProgress);
        float alpha = ring * fade * 0.92;
        if (alpha < 0.01) discard;
        gl_FragColor = vec4(uColor * (1.1 + (1.0 - uProgress) * 0.7), alpha);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }
    `,
  });
}

export function createFrostShellMaterial(): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    uniforms: {
      uTime: { value: 0 },
      uTint: { value: new THREE.Color(0x9ce9f7) },
    },
    vertexShader: /* glsl */ `
      varying vec3 vNormalView;
      varying vec3 vViewPos;
      varying vec3 vLocalPos;
      void main() {
        vLocalPos = position;
        vec4 mvPos = modelViewMatrix * vec4(position, 1.0);
        vViewPos = -mvPos.xyz;
        vNormalView = normalize(normalMatrix * normal);
        gl_Position = projectionMatrix * mvPos;
      }
    `,
    fragmentShader: /* glsl */ `
      uniform float uTime;
      uniform vec3 uTint;
      varying vec3 vNormalView;
      varying vec3 vViewPos;
      varying vec3 vLocalPos;

      void main() {
        vec3 n = normalize(vNormalView);
        vec3 v = normalize(vViewPos);
        float fresnel = pow(1.0 - max(dot(n, v), 0.0), 2.1);
        float glintWave = sin((vLocalPos.x + vLocalPos.y) * 9.0 + uTime * 2.2) * 0.5 + 0.5;
        float sparkle = smoothstep(0.88, 1.0, glintWave) * 0.35;
        vec3 col = mix(uTint * 0.88, vec3(0.95, 0.99, 1.0), fresnel * 0.72 + sparkle);
        float alpha = clamp(0.14 + fresnel * 0.42 + sparkle * 0.25, 0.0, 0.58);
        gl_FragColor = vec4(col, alpha);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }
    `,
  });
}

export function createMysterySwirlMaterial(): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    uniforms: {
      uTime: { value: 0 },
      uColorA: { value: new THREE.Color(0x4dd0c4) },
      uColorB: { value: new THREE.Color(0xf0a44d) },
      uColorC: { value: new THREE.Color(0xee8a8e) },
    },
    vertexShader: /* glsl */ `
      varying vec3 vNormalView;
      varying vec3 vViewPos;
      varying vec2 vUv;
      void main() {
        vUv = uv;
        vec4 mvPos = modelViewMatrix * vec4(position, 1.0);
        vViewPos = -mvPos.xyz;
        vNormalView = normalize(normalMatrix * normal);
        gl_Position = projectionMatrix * mvPos;
      }
    `,
    fragmentShader: /* glsl */ `
      uniform float uTime;
      uniform vec3 uColorA;
      uniform vec3 uColorB;
      uniform vec3 uColorC;
      varying vec3 vNormalView;
      varying vec3 vViewPos;
      varying vec2 vUv;

      void main() {
        vec3 n = normalize(vNormalView);
        vec3 v = normalize(vViewPos);
        float fresnel = pow(1.0 - max(dot(n, v), 0.0), 2.2);
        float swirl = sin(vUv.x * 12.566 + vUv.y * 8.0 + uTime * 1.4) * 0.5 + 0.5;
        float swirl2 = cos(vUv.x * 6.283 - vUv.y * 10.0 - uTime * 1.1) * 0.5 + 0.5;
        vec3 base = mix(vec3(0.24, 0.56, 0.54), vec3(0.84, 0.64, 0.34), swirl * 0.75);
        base = mix(base, uColorC * 0.85, swirl2 * 0.25);
        vec3 keyDir = normalize(vec3(-0.45, 0.72, 0.6));
        float diffuse = max(dot(n, keyDir), 0.0);
        float spec = pow(max(dot(n, normalize(keyDir + v)), 0.0), 18.0) * 0.32;
        vec3 col = base * (0.42 + diffuse * 0.62) + vec3(1.0, 0.94, 0.84) * (fresnel * 0.22 + spec);
        gl_FragColor = vec4(col, 1.0);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }
    `,
  });
}

export function createDangerRimMaterial(): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    uniforms: {
      uTime: { value: 0 },
      uIntensity: { value: 0 },
      uColor: { value: new THREE.Color(0xff6b6b) },
    },
    vertexShader: /* glsl */ `
      varying vec2 vUv;
      void main() {
        vUv = uv;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }
    `,
    fragmentShader: /* glsl */ `
      uniform float uTime;
      uniform float uIntensity;
      uniform vec3 uColor;
      varying vec2 vUv;

      void main() {
        float pulse = 0.55 + 0.45 * sin(uTime * 10.0);
        float dash = step(0.32, fract(vUv.x * 16.0 - uTime * 0.45));
        float alpha = mix(0.24, (0.45 + pulse * 0.48) * dash, uIntensity);
        vec3 col = mix(vec3(0.94, 0.64, 0.30), uColor * 1.4, uIntensity);
        gl_FragColor = vec4(col, alpha);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }
    `,
  });
}
