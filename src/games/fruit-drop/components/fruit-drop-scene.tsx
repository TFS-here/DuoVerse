"use client";

import { forwardRef, useEffect, useImperativeHandle, useRef, useState } from "react";
import * as THREE from "three";
import { RoundedBoxGeometry } from "three/examples/jsm/geometries/RoundedBoxGeometry.js";
import { UnrealBloomPass } from "three/examples/jsm/postprocessing/UnrealBloomPass.js";
import { disposeObjectTree } from "@/lib/3d/dispose";
import { createStudioEnvironment } from "@/lib/3d/environment";
import { resolveQualityProfile } from "@/lib/3d/quality";
import {
  buildLevelFruits,
  computeComboPoints,
  computeStarRating,
  findAdjacentTrayMatchIndex,
  FRUIT_DROP_TRAY_CAPACITY,
  FRUIT_DROP_WORLD,
  FRUIT_META,
  getFruitDropLevel,
  getStackSlotY,
  removeAdjacentTrayPair,
  tryPushOntoStack,
  type BoosterKind,
  type FruitDropUndoSnapshot,
  type GeneratedFruitNode,
  type HandSkin,
} from "../../../../packages/game-engines/src/fruit-drop.ts";
import { loadFruitAssetBank, type FruitAssetBank } from "../assets";
import { FruitDropAudio } from "../audio";
import { createHandRigPool } from "../hand-rig";
import { createOrchardCabinetMaterials } from "../orchard-materials";
import { ensureRapierReady, FruitDropPhysicsWorld, type SimFruitBody } from "../physics";
import {
  createDangerRimMaterial,
  createFrostShellMaterial,
  createMysterySwirlMaterial,
  createTapRippleMaterial,
} from "../shaders";
import { FruitDropFallback } from "./fruit-drop-fallback";

export interface FruitDropHudSnapshot {
  level: number;
  title: string;
  theme: string;
  score: number;
  combo: number;
  comboMax: number;
  remainingFruits: number;
  totalFruits: number;
  trayCount: number;
  trayCapacity: number;
  trayColors: string[];
  overflowSeconds: number;
  status: "loading" | "playing" | "cleared" | "failed";
  stars: 1 | 2 | 3;
  boosters: Record<BoosterKind, number>;
  canUndo: boolean;
}

export interface FruitHoverInfo {
  label: string;
  color: string;
  detail: string | null;
}

export type FruitZoomMode = "close" | "full";

export interface FruitDropSceneHandle {
  useBooster: (kind: BoosterKind) => void;
  restart: () => void;
  nextLevel: () => void;
}

interface FruitDropSceneProps {
  levelNumber: number;
  handSkin: HandSkin;
  muted: boolean;
  zoomMode: FruitZoomMode;
  onHudChange: (snapshot: FruitDropHudSnapshot) => void;
  onLevelChange?: (level: number) => void;
  onHoverFruit?: (info: FruitHoverInfo | null) => void;
}

interface FruitVisual {
  root: THREE.Group;
  model: THREE.Group;
  pickProxy: THREE.Mesh;
  shadowDisc: THREE.Mesh;
  iceMesh: THREE.Mesh | null;
  mysteryMesh: THREE.Mesh | null;
  squash: number;
  squashVel: number;
  hoverAmt: number;
}

interface ActiveMatchAnim {
  aId: string;
  bId: string;
  midX: number;
  midY: number;
  aStartX: number;
  aStartY: number;
  bStartX: number;
  bStartY: number;
  elapsed: number;
  duration: number;
  color: THREE.Color;
}

interface Droplet {
  active: boolean;
  life: number;
  maxLife: number;
  x: number;
  y: number;
  z: number;
  vx: number;
  vy: number;
  vz: number;
  scale: number;
  color: THREE.Color;
}

interface DustMote {
  x: number;
  y: number;
  z: number;
  speedX: number;
  speedY: number;
  phase: number;
  scale: number;
}

interface RippleFx {
  mesh: THREE.Mesh;
  mat: THREE.ShaderMaterial;
  active: boolean;
  elapsed: number;
  duration: number;
}

/**
 * Main interactive Fruit Drop 3D scene ("Sunlit Orchard Terrace & Artisan Honey-Oak Cabinet").
 * - Transparent WebGL canvas composited cleanly over `orchard-backdrop.jpg`.
 * - Intimate zoomed PC diorama camera (`FOV 28°` landscape, `34°` portrait) with smart vertical
 *   auto-pan, mouse-wheel zoom, `Close / Full` toggle, and damped pointer parallax.
 * - Photorealistic `1024px` WebP scanned Poly Haven fruits with `MeshPhysicalMaterial` boost.
 */
export const FruitDropScene = forwardRef<FruitDropSceneHandle, FruitDropSceneProps>(
  function FruitDropScene(
    { levelNumber, handSkin, muted, zoomMode, onHudChange, onLevelChange, onHoverFruit },
    ref,
  ) {
    const containerRef = useRef<HTMLDivElement>(null);
    const audioRef = useRef<FruitDropAudio | null>(null);
    const handSkinRef = useRef<HandSkin>(handSkin);
    const mutedRef = useRef<boolean>(muted);
    const zoomModeRef = useRef<FruitZoomMode>(zoomMode);
    const resetWheelZoomRef = useRef<() => void>(() => {});
    const onHudRef = useRef(onHudChange);
    const onLevelChangeRef = useRef(onLevelChange);
    const onHoverFruitRef = useRef(onHoverFruit);

    const actionsRef = useRef<FruitDropSceneHandle>({
      useBooster: () => {},
      restart: () => {},
      nextLevel: () => {},
    });

    const [fallbackMode, setFallbackMode] = useState<boolean>(
      () => resolveQualityProfile().tier === "fallback",
    );

    useEffect(() => {
      handSkinRef.current = handSkin;
    }, [handSkin]);

    useEffect(() => {
      mutedRef.current = muted;
      audioRef.current?.setMuted(muted);
    }, [muted]);

    useEffect(() => {
      zoomModeRef.current = zoomMode;
      resetWheelZoomRef.current();
    }, [zoomMode]);

    useEffect(() => {
      onHudRef.current = onHudChange;
    }, [onHudChange]);

    useEffect(() => {
      onLevelChangeRef.current = onLevelChange;
    }, [onLevelChange]);

    useEffect(() => {
      onHoverFruitRef.current = onHoverFruit;
    }, [onHoverFruit]);

    useImperativeHandle(ref, () => ({
      useBooster: (kind) => actionsRef.current.useBooster(kind),
      restart: () => actionsRef.current.restart(),
      nextLevel: () => actionsRef.current.nextLevel(),
    }));

    useEffect(() => {
      const container = containerRef.current;
      if (!container || fallbackMode) return;

      const quality = resolveQualityProfile();
      if (quality.tier === "fallback") {
        const id = window.requestAnimationFrame(() => setFallbackMode(true));
        return () => window.cancelAnimationFrame(id);
      }

      let disposed = false;
      const audio = new FruitDropAudio();
      audioRef.current = audio;
      audio.setMuted(mutedRef.current);

      let renderer: THREE.WebGLRenderer;
      try {
        renderer = new THREE.WebGLRenderer({
          antialias: quality.antialias,
          alpha: true,
          powerPreference: quality.tier === "high" ? "high-performance" : "default",
          ...(quality.tier === "high" ? { outputBufferType: THREE.HalfFloatType } : {}),
        });
      } catch {
        audio.dispose();
        const id = window.requestAnimationFrame(() => setFallbackMode(true));
        return () => window.cancelAnimationFrame(id);
      }

      const initW = Math.max(1, container.clientWidth);
      const initH = Math.max(1, container.clientHeight);
      renderer.setPixelRatio(Math.min(window.devicePixelRatio, quality.maxDpr));
      renderer.setSize(initW, initH);
      renderer.toneMapping = THREE.ACESFilmicToneMapping;
      renderer.toneMappingExposure = 1.12;
      renderer.shadowMap.enabled = quality.enableShadows;
      renderer.shadowMap.type = THREE.PCFShadowMap;

      if (quality.tier === "high") {
        // Ultra-restrained bloom: only match sparks & energy flashes > 1.0 glow (zero glare on brass/glass)
        const bloom = new UnrealBloomPass(new THREE.Vector2(initW, initH), 0.08, 0.22, 1.02);
        renderer.setEffects([bloom]);
      }

      const maxAnisotropy = Math.min(8, renderer.capabilities.getMaxAnisotropy());
      const canvas = renderer.domElement;
      canvas.className = "block h-full w-full touch-none select-none";
      canvas.setAttribute("role", "img");
      canvas.setAttribute("aria-label", "Fruit Funnel 3D puzzle board");
      container.innerHTML = "";
      container.appendChild(canvas);

      const scene = new THREE.Scene();
      const env = createStudioEnvironment(renderer);
      scene.environment = env.envTexture;
      scene.environmentIntensity = 1.05;

      // Narrow cinematic diorama lens: makes fruits 2.3x–2.6x larger on PC with flattering perspective
      const camera = new THREE.PerspectiveCamera(initW >= initH ? 28 : 34, initW / initH, 0.5, 80);
      let viewW = initW;
      let viewH = initH;
      let wheelZoomMult = 1.0;
      resetWheelZoomRef.current = () => {
        wheelZoomMult = 1.0;
      };

      const computeCameraTargets = (w: number, h: number, mode: FruitZoomMode) => {
        const aspect = Math.max(0.45, w / h);
        const isLandscape = aspect >= 1.08;
        const fov = isLandscape ? 28 : 34;
        const vFovRad = (fov * Math.PI) / 180;
        const fullH = 11.75;
        const fullW = 9.0;
        const distH = fullH / (2 * Math.tan(vFovRad / 2));
        const distW = fullW / (2 * Math.tan(vFovRad / 2) * aspect);
        const distFull = Math.max(distH, distW);
        // Tight "full" fills ~96% of PC screen height with zero clipped rows; "close" zooms ~1.3x into active rack
        const baseDist = isLandscape && mode === "close" ? distFull * 0.78 : distFull;
        const clampedDist = Math.max(distFull * 0.64, Math.min(distFull * 1.18, baseDist * wheelZoomMult));
        return { fov, aspect, isLandscape, distFull, targetDist: clampedDist };
      };

      const initCam = computeCameraTargets(initW, initH, zoomModeRef.current);
      camera.fov = initCam.fov;
      camera.aspect = initCam.aspect;
      camera.position.set(0, 1.05, initCam.targetDist);
      camera.lookAt(0, 0.35, 0);
      camera.updateProjectionMatrix();

      // Golden-hour natural orchard lighting matched to upper-left sunbeams in `orchard-backdrop.jpg`
      scene.add(new THREE.HemisphereLight(0xeef6ff, 0x5c6940, 0.94));

      const sunKey = new THREE.DirectionalLight(0xfff0d2, 2.95);
      sunKey.position.set(-4.2, 6.8, 9.6);
      if (quality.enableShadows) {
        sunKey.castShadow = true;
        sunKey.shadow.mapSize.set(2048, 2048);
        sunKey.shadow.radius = 3.6;
        sunKey.shadow.normalBias = 0.025;
        sunKey.shadow.bias = -0.0002;
        sunKey.shadow.camera.left = -7.5;
        sunKey.shadow.camera.right = 7.5;
        sunKey.shadow.camera.top = 7.5;
        sunKey.shadow.camera.bottom = -7.5;
        sunKey.shadow.camera.updateProjectionMatrix();
      }
      scene.add(sunKey);

      const frontFill = new THREE.DirectionalLight(0xf6f0e4, 0.96);
      frontFill.position.set(2.4, 1.5, 9.2);
      scene.add(frontFill);

      const skyRim = new THREE.DirectionalLight(0x9ee8dc, 1.15);
      skyRim.position.set(5.4, 3.8, -3.2);
      scene.add(skyRim);

      // Soft subtle pit uplight (low candela so slats behind glass stay crisp with zero cream hotspot)
      const pitBounce = new THREE.PointLight(0xffdca8, 2.8, 5.5, 2);
      pitBounce.position.set(0, -3.75, 0.45);
      scene.add(pitBounce);

      const rackBounce = new THREE.PointLight(0xffe2b5, 24, 9.5, 2);
      rackBounce.position.set(-1.4, 4.9, 2.0);
      scene.add(rackBounce);

      const orchardMats = createOrchardCabinetMaterials(quality.tier === "high");
      let assets: FruitAssetBank | null = null;
      const handPool = createHandRigPool(scene, quality.enableShadows);
      const frostMat = createFrostShellMaterial();
      const mysteryMat = createMysterySwirlMaterial();
      const dangerRimMat = createDangerRimMaterial();

      const stageGroup = new THREE.Group();
      scene.add(stageGroup);

      // Hover targeting brass halo ring
      const hoverHaloGeo = new THREE.TorusGeometry(FRUIT_DROP_WORLD.fruitRadius * 1.32, 0.026, 12, 36);
      const hoverHaloMat = new THREE.MeshBasicMaterial({
        color: 0xf7cf74,
        transparent: true,
        opacity: 0.9,
        depthWrite: false,
      });
      const hoverHalo = new THREE.Mesh(hoverHaloGeo, hoverHaloMat);
      hoverHalo.visible = false;
      hoverHalo.position.z = 0.44;
      scene.add(hoverHalo);

      // Pooled juice & frost burst droplets (`InstancedMesh`)
      const maxParticles = quality.tier === "high" ? 130 : 48;
      const dropletGeo = new THREE.IcosahedronGeometry(0.088, 1);
      const dropletMat = new THREE.MeshStandardMaterial({
        color: 0xffffff,
        roughness: 0.22,
        metalness: 0.06,
      });
      const dropletMesh = new THREE.InstancedMesh(dropletGeo, dropletMat, maxParticles);
      dropletMesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
      dropletMesh.frustumCulled = false;
      dropletMesh.count = 0;
      scene.add(dropletMesh);

      const droplets: Droplet[] = Array.from({ length: maxParticles }, () => ({
        active: false,
        life: 0,
        maxLife: 0.6,
        x: 0,
        y: 0,
        z: 0,
        vx: 0,
        vy: 0,
        vz: 0,
        scale: 1,
        color: new THREE.Color(0xffffff),
      }));

      // Golden orchard pollen dust motes drifting across the warm sunbeams (high tier only)
      const moteCount = quality.tier === "high" ? 34 : 0;
      const moteGeo = new THREE.SphereGeometry(0.032, 8, 6);
      const moteMat = new THREE.MeshBasicMaterial({
        color: 0xffeec2,
        transparent: true,
        opacity: 0.46,
        depthWrite: false,
      });
      const moteMesh = moteCount > 0 ? new THREE.InstancedMesh(moteGeo, moteMat, moteCount) : null;
      const motes: DustMote[] = [];
      if (moteMesh) {
        moteMesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
        moteMesh.frustumCulled = false;
        for (let i = 0; i < moteCount; i += 1) {
          motes.push({
            x: (Math.random() - 0.5) * 11.5,
            y: (Math.random() - 0.5) * 10.5,
            z: 0.9 + Math.random() * 2.4,
            speedX: 0.08 + Math.random() * 0.09,
            speedY: -0.05 - Math.random() * 0.07,
            phase: Math.random() * Math.PI * 2,
            scale: 0.45 + Math.random() * 1.1,
          });
        }
        scene.add(moteMesh);
      }

      // Expanding shader ripple FX pool
      const rippleGeo = new THREE.PlaneGeometry(1.5, 1.5);
      const ripples: RippleFx[] = Array.from({ length: 6 }, () => {
        const mat = createTapRippleMaterial(0xf0b150);
        const mesh = new THREE.Mesh(rippleGeo, mat);
        mesh.visible = false;
        mesh.position.z = 0.52;
        scene.add(mesh);
        return { mesh, mat, active: false, elapsed: 0, duration: 0.42 };
      });

      const spawnRipple = (x: number, y: number, colorHex: number, size = 1.0, dur = 0.42) => {
        const fx = ripples.find((r) => !r.active) ?? ripples[0]!;
        fx.active = true;
        fx.elapsed = 0;
        fx.duration = dur;
        fx.mesh.visible = true;
        fx.mesh.position.set(x, y, 0.52);
        fx.mesh.scale.setScalar(size);
        fx.mat.uniforms.uProgress!.value = 0.01;
        fx.mat.uniforms.uColor!.value.setHex(colorHex);
      };

      const spawnBurst = (x: number, y: number, color: THREE.Color, count = 14) => {
        let spawned = 0;
        for (const d of droplets) {
          if (d.active) continue;
          const angle = Math.random() * Math.PI * 2;
          const spd = 1.4 + Math.random() * 3.8;
          d.active = true;
          d.life = 0;
          d.maxLife = 0.45 + Math.random() * 0.35;
          d.x = x;
          d.y = y;
          d.z = 0.25 + (Math.random() - 0.5) * 0.35;
          d.vx = Math.cos(angle) * spd;
          d.vy = Math.sin(angle) * spd + 1.5;
          d.vz = (Math.random() - 0.5) * 1.8;
          d.scale = 0.55 + Math.random() * 0.9;
          d.color.copy(color);
          spawned += 1;
          if (spawned >= count) break;
        }
      };

      // Shared geometries for hanging mounts, fruit extras, and cabinet hardware
      const pickGeo = new THREE.SphereGeometry(FRUIT_DROP_WORLD.fruitRadius * 1.24, 12, 10);
      const pickMat = new THREE.MeshBasicMaterial({ visible: false });
      const iceGeo = new RoundedBoxGeometry(0.74, 0.72, 0.74, 3, 0.15);
      const mysteryGeo = new THREE.SphereGeometry(FRUIT_DROP_WORLD.fruitRadius * 1.16, 22, 18);
      const ropeGeo = new THREE.CylinderGeometry(0.036, 0.036, 1, 8);
      const ropeMat = new THREE.MeshStandardMaterial({
        color: 0xe6af53,
        roughness: 0.48,
        metalness: 0.4,
      });

      // Curved antique brass J-hook & visible top eyelet ring anchored flush to back slat wall (`z = -0.66`)
      const hookCurve = new THREE.CatmullRomCurve3([
        new THREE.Vector3(0, 0.44, -0.67),
        new THREE.Vector3(0, 0.48, -0.22),
        new THREE.Vector3(0, 0.42, -0.05),
        new THREE.Vector3(0, 0.34, -0.1),
      ]);
      const hookTubeGeo = new THREE.TubeGeometry(hookCurve, 12, 0.025, 8, false);
      const hookWasherGeo = new THREE.CylinderGeometry(0.085, 0.095, 0.045, 16);
      hookWasherGeo.rotateX(Math.PI / 2);
      const hookEyeGeo = new THREE.TorusGeometry(0.068, 0.018, 8, 18);
      const leafPinGeo = new THREE.SphereGeometry(0.062, 10, 8);
      leafPinGeo.scale(1.6, 0.72, 0.25);
      const shadowDiscGeo = new THREE.PlaneGeometry(1.06, 1.06);

      // Corner bracket & rivet geometries
      const cornerPlateGeo = new RoundedBoxGeometry(0.54, 0.54, 0.12, 2, 0.04);
      const rivetGeo = new THREE.SphereGeometry(0.046, 10, 8);
      rivetGeo.scale(1, 1, 0.5);

      // Translucent pouring juice column wave inside the vertical glass cylinder on match
      const juiceSplashGeo = new THREE.CylinderGeometry(0.49, 0.49, 1.35, 24);
      const juiceSplashMat = new THREE.MeshBasicMaterial({
        color: 0xffffff,
        transparent: true,
        opacity: 0,
        depthWrite: false,
      });
      const juiceSplashMesh = new THREE.Mesh(juiceSplashGeo, juiceSplashMat);
      juiceSplashMesh.position.set(0, FRUIT_DROP_WORLD.pitFloorY + 0.85, 0);
      juiceSplashMesh.visible = false;
      scene.add(juiceSplashMesh);
      let juiceSplashTimer = 0;
      let dangerBarMesh: THREE.Mesh | null = null;

      // Live level & 4-slot tray state
      interface UndoState {
        nodes: FruitDropUndoSnapshot[];
        trayIds: string[];
        score: number;
      }
      interface DelayedRelease {
        id: string;
        sideBias: number;
        timer: number;
      }
      let activeLevel = levelNumber;
      let physics: FruitDropPhysicsWorld | null = null;
      const visuals = new Map<string, FruitVisual>();
      const pickProxies: THREE.Mesh[] = [];
      const railMeshes: THREE.Mesh[] = [];
      const ropeMeshes = new Map<string, THREE.Mesh>();
      const levelOwnedGeos: THREE.BufferGeometry[] = [];
      const matchAnims: ActiveMatchAnim[] = [];
      const delayedReleases: DelayedRelease[] = [];
      let trayIds: string[] = [];
      let pendingMatchTimer = 0;
      let overflowAnimId: string | null = null;
      let overflowAnimTimer = 0;
      const undoStack: UndoState[] = [];
      let totalFruits = 0;
      let score = 0;
      let combo = 0;
      let comboMax = 0;
      let lastMatchTime = -999;
      let overflowTimer = 0;
      let overflowEverTriggered = false;
      let status: FruitDropHudSnapshot["status"] = "loading";
      let boosters: Record<BoosterKind, number> = { magnet: 2, shuffle: 2, bomb: 1, undo: 3 };
      let shakeIntensity = 0;
      let worldElapsed = 0;

      // Pointer parallax & hover state
      let hoveredFruitId: string | null = null;
      let pointerNormX = 0;
      let pointerNormY = 0;
      let smoothParallaxX = 0;
      let smoothParallaxY = 0;
      let smoothDist = initCam.targetDist;
      let smoothLookY = 0.22;
      let lastActionFocusY = 2.6;
      let lastActionTime = -10;
      let maxSlotY = 4.2;

      const emitHud = () => {
        const spec = getFruitDropLevel(activeLevel);
        const remainingFruits = physics
          ? [...physics.fruits.values()].filter((f) => !f.removed && !f.matching).length
          : 0;
        const remainingBoosters =
          boosters.magnet + boosters.shuffle + boosters.bomb + boosters.undo;
        const trayColors = trayIds
          .map((tid) => physics?.fruits.get(tid))
          .filter((f): f is SimFruitBody => Boolean(f && !f.removed && !f.matching))
          .map((f) => FRUIT_META[f.fruitId].color);
        onHudRef.current({
          level: spec.level,
          title: spec.title,
          theme: spec.theme,
          score,
          combo,
          comboMax,
          remainingFruits,
          totalFruits,
          trayCount: trayColors.length,
          trayCapacity: FRUIT_DROP_TRAY_CAPACITY,
          trayColors,
          overflowSeconds: overflowTimer,
          status,
          stars: computeStarRating(overflowEverTriggered, comboMax, remainingBoosters),
          boosters: { ...boosters },
          canUndo: undoStack.length > 0 && status === "playing",
        });
      };

      const setHovered = (fruitId: string | null) => {
        if (hoveredFruitId === fruitId) return;
        hoveredFruitId = fruitId;
        if (!fruitId || !physics) {
          canvas.style.cursor = "default";
          onHoverFruitRef.current?.(null);
          return;
        }
        const f = physics.fruits.get(fruitId);
        if (!f || f.released || f.removed || f.matching) {
          hoveredFruitId = null;
          canvas.style.cursor = "default";
          onHoverFruitRef.current?.(null);
          return;
        }
        canvas.style.cursor = "pointer";
        if (f.mysteryHidden) {
          onHoverFruitRef.current?.({
            label: "Mystery Fruit",
            color: "#e6af53",
            detail: "Tap to drop & reveal",
          });
          return;
        }
        const meta = FRUIT_META[f.fruitId];
        const detail =
          f.iceHitsRemaining > 0
            ? "Frozen · Tap twice"
            : f.ropePartnerId
              ? "Roped pair"
              : null;
        onHoverFruitRef.current?.({
          label: meta.label,
          color: meta.color,
          detail,
        });
      };

      const clearStage = () => {
        setHovered(null);
        if (physics) {
          physics.free();
          physics = null;
        }
        visuals.clear();
        pickProxies.length = 0;
        railMeshes.length = 0;
        ropeMeshes.clear();
        matchAnims.length = 0;
        delayedReleases.length = 0;
        trayIds = [];
        pendingMatchTimer = 0;
        overflowAnimId = null;
        overflowAnimTimer = 0;
        juiceSplashMesh.visible = false;
        juiceSplashTimer = 0;
        while (stageGroup.children.length > 0) {
          stageGroup.remove(stageGroup.children[0]!);
        }
        while (levelOwnedGeos.length > 0) {
          levelOwnedGeos.pop()?.dispose();
        }
      };

      const trackLevelGeo = <T extends THREE.BufferGeometry>(g: T): T => {
        levelOwnedGeos.push(g);
        return g;
      };

      const addRoundedBeam = (
        x1: number,
        y1: number,
        x2: number,
        y2: number,
        thickness: number,
        depth: number,
        mat: THREE.Material,
        withBrassStrip = false,
      ) => {
        const len = Math.hypot(x2 - x1, y2 - y1);
        const angle = Math.atan2(y2 - y1, x2 - x1);
        const radius = Math.min(0.055, thickness * 0.28, depth * 0.28);
        const group = new THREE.Group();
        group.position.set((x1 + x2) / 2, (y1 + y2) / 2, 0);
        group.rotation.z = angle;

        const mesh = new THREE.Mesh(
          trackLevelGeo(new RoundedBoxGeometry(len, thickness, depth, 2, radius)),
          mat,
        );
        mesh.castShadow = quality.enableShadows;
        mesh.receiveShadow = true;
        group.add(mesh);

        if (withBrassStrip) {
          const strip = new THREE.Mesh(
            trackLevelGeo(new THREE.BoxGeometry(len - 0.08, 0.036, depth * 0.88)),
            orchardMats.brass,
          );
          strip.position.y = thickness * 0.49;
          group.add(strip);
        }

        group.matrixAutoUpdate = false;
        group.updateMatrix();
        stageGroup.add(group);
      };

      const addCornerBracket = (x: number, y: number, z: number) => {
        const plate = new THREE.Mesh(cornerPlateGeo, orchardMats.brassAccent);
        plate.position.set(x, y, z);
        stageGroup.add(plate);
        const sx = x >= 0 ? -1 : 1;
        const sy = y >= 0 ? -1 : 1;
        [
          [sx * 0.14, sy * 0.14],
          [-sx * 0.14, sy * 0.14],
          [sx * 0.14, -sy * 0.14],
        ].forEach(([ox, oy]) => {
          const r = new THREE.Mesh(rivetGeo, orchardMats.brass);
          r.position.set(x + ox!, y + oy!, z + 0.068);
          stageGroup.add(r);
        });
      };

      const buildVisualForNode = (node: GeneratedFruitNode) => {
        if (!assets) return;
        const root = new THREE.Group();
        root.position.set(node.x, node.y, 0);

        const model = assets.buildFruitMesh(node.fruitId, node.radius, quality.enableShadows);
        root.add(model);

        // Visible antique brass J-hook + washer + top hanging eyelet peeking cleanly above each fruit
        const hookGroup = new THREE.Group();
        hookGroup.position.set(node.x, node.y, 0);
        const hookTube = new THREE.Mesh(hookTubeGeo, orchardMats.brass);
        const washer = new THREE.Mesh(hookWasherGeo, orchardMats.brassAccent);
        washer.position.set(0, 0.44, -0.66);
        const eyelet = new THREE.Mesh(hookEyeGeo, orchardMats.brass);
        eyelet.position.set(0, 0.43, -0.05);
        const leaf = new THREE.Mesh(leafPinGeo, orchardMats.leafPin);
        leaf.position.set(0.095, 0.49, -0.63);
        leaf.rotation.z = 0.55;
        hookGroup.add(hookTube, washer, eyelet, leaf);
        stageGroup.add(hookGroup);

        // Grounding contact shadow disc behind hanging fruit
        const shadowDisc = new THREE.Mesh(shadowDiscGeo, orchardMats.contactShadowMat);
        shadowDisc.position.set(node.x + 0.09, node.y - 0.1, -0.65);
        stageGroup.add(shadowDisc);

        let iceMesh: THREE.Mesh | null = null;
        if (node.iceHitsRemaining > 0) {
          iceMesh = new THREE.Mesh(iceGeo, frostMat);
          root.add(iceMesh);
        }

        let mysteryMesh: THREE.Mesh | null = null;
        if (node.mysteryHidden) {
          mysteryMesh = new THREE.Mesh(mysteryGeo, mysteryMat);
          model.visible = false;
          root.add(mysteryMesh);
        }

        const pickProxy = new THREE.Mesh(pickGeo, pickMat);
        pickProxy.layers.enable(1);
        pickProxy.userData.fruitId = node.id;
        root.add(pickProxy);
        pickProxies.push(pickProxy);

        stageGroup.add(root);
        visuals.set(node.id, {
          root,
          model,
          pickProxy,
          shadowDisc,
          iceMesh,
          mysteryMesh,
          squash: 0,
          squashVel: 0,
          hoverAmt: 0,
        });
      };

      const syncRopeMeshes = () => {
        if (!physics) return;
        const drawn = new Set<string>();
        for (const f of physics.fruits.values()) {
          if (!f.ropePartnerId) continue;
          const pairKey =
            f.id < f.ropePartnerId ? `${f.id}|${f.ropePartnerId}` : `${f.ropePartnerId}|${f.id}`;
          if (drawn.has(pairKey)) continue;
          drawn.add(pairKey);

          const partner = physics.fruits.get(f.ropePartnerId);
          let mesh = ropeMeshes.get(pairKey);
          if (!partner || f.released || partner.released || f.removed || partner.removed) {
            if (mesh) mesh.visible = false;
            continue;
          }
          if (!mesh) {
            mesh = new THREE.Mesh(ropeGeo, ropeMat);
            stageGroup.add(mesh);
            ropeMeshes.set(pairKey, mesh);
          }
          mesh.visible = true;
          const dx = partner.currX - f.currX;
          const dy = partner.currY - f.currY;
          const len = Math.hypot(dx, dy);
          mesh.position.set((f.currX + partner.currX) / 2, (f.currY + partner.currY) / 2, -0.06);
          mesh.scale.set(1, Math.max(0.01, len), 1);
          mesh.rotation.z = Math.atan2(dy, dx) - Math.PI / 2;
        }
      };

      const rebuildWorldFromNodes = (specLevel: number, nodes: GeneratedFruitNode[]) => {
        clearStage();
        const spec = getFruitDropLevel(specLevel);
        physics = new FruitDropPhysicsWorld(spec, nodes);

        const { halfWidth, pitHalfWidth, pitFloorY, pitMouthY, topY, overflowLineY } = FRUIT_DROP_WORLD;
        const fullCabH = topY - pitFloorY + 0.8;
        const fullCabW = halfWidth * 2 + 0.9;
        const cabCenterY = (topY + pitFloorY) / 2 + 0.12;

        // Warm fluted honey-oak vertical slat back panel (huge figure-ground contrast for all 8 fruits)
        const backPlate = new THREE.Mesh(
          trackLevelGeo(new RoundedBoxGeometry(halfWidth * 2 + 0.56, fullCabH - 0.12, 0.22, 2, 0.05)),
          orchardMats.oakSlats,
        );
        // Push honey-oak slat back wall behind the 0.60m cylindrical tube so zero brass ring clips the wall!
        backPlate.position.set(0, cabCenterY, -0.78);
        backPlate.receiveShadow = true;
        backPlate.matrixAutoUpdate = false;
        backPlate.updateMatrix();
        stageGroup.add(backPlate);

        // Deep chamfered oiled walnut outer cabinet crown & bottom terrace ledge
        const topCrown = new THREE.Mesh(
          trackLevelGeo(new RoundedBoxGeometry(fullCabW + 0.36, 0.42, 1.18, 3, 0.09)),
          orchardMats.walnutFrame,
        );
        topCrown.position.set(0, topY + 0.26, -0.05);
        topCrown.castShadow = quality.enableShadows;
        topCrown.receiveShadow = true;
        topCrown.matrixAutoUpdate = false;
        topCrown.updateMatrix();
        stageGroup.add(topCrown);

        // Brass crown accent rail
        const topBrassTrim = new THREE.Mesh(
          trackLevelGeo(new RoundedBoxGeometry(fullCabW + 0.18, 0.075, 0.1, 2, 0.025)),
          orchardMats.brass,
        );
        topBrassTrim.position.set(0, topY + 0.11, 0.52);
        stageGroup.add(topBrassTrim);

        // Grounded wide timber terrace ledge beneath the vertical glass tube
        const baseLedge = new THREE.Mesh(
          trackLevelGeo(new RoundedBoxGeometry(halfWidth * 2 + 1.2, 0.38, 1.9, 3, 0.08)),
          orchardMats.walnutFrame,
        );
        baseLedge.position.set(0, pitFloorY - 0.22, 0.08);
        baseLedge.castShadow = quality.enableShadows;
        baseLedge.receiveShadow = true;
        baseLedge.matrixAutoUpdate = false;
        baseLedge.updateMatrix();
        stageGroup.add(baseLedge);

        // Sweeping walnut funnel walls guiding rolling fruits straight into the 1-fruit-wide vertical glass tube (`x = 0`)
        const tubeH = pitMouthY - pitFloorY;
        const tubeCenterY = (pitMouthY + pitFloorY) / 2;
        addRoundedBeam(-halfWidth - 0.18, topY + 0.15, -halfWidth - 0.18, 0.72, 0.3, 1.0, orchardMats.walnutFrame);
        addRoundedBeam(halfWidth + 0.18, topY + 0.15, halfWidth + 0.18, 0.72, 0.3, 1.0, orchardMats.walnutFrame);
        addRoundedBeam(-halfWidth, 0.72, -pitHalfWidth - 0.06, pitMouthY, 0.24, 0.94, orchardMats.walnutFrame, true);
        addRoundedBeam(halfWidth, 0.72, pitHalfWidth + 0.06, pitMouthY, 0.24, 0.94, orchardMats.walnutFrame, true);

        // 2 Top Antique brass corner brackets with screw rivets
        addCornerBracket(-halfWidth - 0.08, topY + 0.06, 0.5);
        addCornerBracket(halfWidth + 0.08, topY + 0.06, 0.5);

        // Turned antique brass base saucer + collar holding the glass cylinder
        const baseSaucer = new THREE.Mesh(
          trackLevelGeo(new THREE.CylinderGeometry(0.76, 0.86, 0.16, 32)),
          orchardMats.brassAccent,
        );
        baseSaucer.position.set(0, pitFloorY + 0.04, 0);
        baseSaucer.castShadow = quality.enableShadows;
        baseSaucer.receiveShadow = true;
        stageGroup.add(baseSaucer);

        const baseCollar = new THREE.Mesh(
          trackLevelGeo(new THREE.TorusGeometry(0.57, 0.045, 12, 36)),
          orchardMats.brass,
        );
        baseCollar.rotation.x = Math.PI / 2;
        baseCollar.position.set(0, pitFloorY + 0.12, 0);
        stageGroup.add(baseCollar);

        // Crystal-clear 1-column cylindrical glass tube (zero side space!)
        const glassTube = new THREE.Mesh(
          trackLevelGeo(new THREE.CylinderGeometry(0.55, 0.55, tubeH, 32, 1, true)),
          orchardMats.glassFront,
        );
        glassTube.position.set(0, tubeCenterY, 0);
        stageGroup.add(glassTube);

        // Thin bright specular highlight streak along left side of curved glass
        const glintStrip = new THREE.Mesh(
          trackLevelGeo(new THREE.PlaneGeometry(0.065, tubeH - 0.14)),
          orchardMats.glassRim,
        );
        glintStrip.position.set(-0.34, tubeCenterY, 0.44);
        glintStrip.rotation.y = -0.42;
        stageGroup.add(glintStrip);

        // Brass lip ring framing the narrow top mouth (4-fruit overflow threshold)
        const topLipRing = new THREE.Mesh(
          trackLevelGeo(new THREE.TorusGeometry(0.56, 0.042, 12, 36)),
          orchardMats.brass,
        );
        topLipRing.rotation.x = Math.PI / 2;
        topLipRing.position.set(0, pitMouthY, 0);
        stageGroup.add(topLipRing);

        // 3 delicate etched brass measurement tick rings marking heights 1, 2, 3 inside the tube
        for (let tick = 1; tick < FRUIT_DROP_TRAY_CAPACITY; tick += 1) {
          const ty = getStackSlotY(tick - 1) + FRUIT_DROP_WORLD.slotStepY * 0.5;
          const tickRing = new THREE.Mesh(
            trackLevelGeo(new THREE.TorusGeometry(0.56, 0.014, 8, 32, Math.PI)),
            orchardMats.brassAccent,
          );
          tickRing.rotation.x = Math.PI / 2;
          tickRing.position.set(0, ty, 0);
          stageGroup.add(tickRing);
        }

        // Overflow danger rim bar right across the narrow glass mouth (hidden at 0-2/4 so brass lip reads continuous!)
        const dangerBar = new THREE.Mesh(
          trackLevelGeo(new THREE.PlaneGeometry(pitHalfWidth * 2 + 0.14, 0.085)),
          dangerRimMat,
        );
        dangerBar.position.set(0, overflowLineY + 0.01, 0.6);
        dangerBar.visible = false;
        dangerBarMesh = dangerBar;
        stageGroup.add(dangerBar);

        // Level sloped chutes with inlaid brass glide strips
        for (const ramp of spec.ramps) {
          addRoundedBeam(
            ramp.x1,
            ramp.y1,
            ramp.x2,
            ramp.y2,
            ramp.thickness,
            0.9,
            ramp.style === "brass" ? orchardMats.brass : orchardMats.walnutFrame,
            ramp.style === "walnut",
          );
        }

        // Turned brass bumper pegs with inner walnut rivet caps
        const bumperGeo = trackLevelGeo(new THREE.CylinderGeometry(1, 1, 0.9, 22));
        bumperGeo.rotateX(Math.PI / 2);
        const bumperCapGeo = trackLevelGeo(new THREE.CylinderGeometry(0.45, 0.45, 0.95, 16));
        bumperCapGeo.rotateX(Math.PI / 2);
        for (const peg of spec.pegs) {
          const mesh = new THREE.Mesh(bumperGeo, orchardMats.brass);
          mesh.scale.set(peg.radius, peg.radius, 1);
          mesh.position.set(peg.x, peg.y, 0);
          mesh.castShadow = quality.enableShadows;
          stageGroup.add(mesh);

          const cap = new THREE.Mesh(bumperCapGeo, orchardMats.walnutFrame);
          cap.scale.set(peg.radius, peg.radius, 1);
          cap.position.set(peg.x, peg.y, 0);
          stageGroup.add(cap);
        }

        // Moving kinematic brass rails
        for (const rail of spec.movingRails) {
          const mesh = new THREE.Mesh(
            trackLevelGeo(
              new RoundedBoxGeometry(rail.halfWidth * 2, rail.halfHeight * 2, 0.9, 2, 0.045),
            ),
            orchardMats.brass,
          );
          mesh.position.set(rail.baseX, rail.y, 0);
          mesh.castShadow = quality.enableShadows;
          stageGroup.add(mesh);
          railMeshes.push(mesh);
        }

        for (const node of nodes) {
          buildVisualForNode(node);
        }
        syncRopeMeshes();
      };

      const startLevel = (nextLvl: number, preserveScore = false) => {
        const spec = getFruitDropLevel(nextLvl);
        activeLevel = spec.level;
        const nodes = buildLevelFruits(spec);
        totalFruits = nodes.length;
        if (!preserveScore) score = 0;
        combo = 0;
        comboMax = 0;
        overflowTimer = 0;
        overflowEverTriggered = false;
        maxSlotY = nodes.reduce((m, n) => Math.max(m, n.y), 3.55);
        lastActionFocusY = maxSlotY;
        undoStack.length = 0;
        boosters = { ...spec.boosters };
        status = "playing";
        rebuildWorldFromNodes(spec.level, nodes);
        emitHud();
      };

      const saveUndoSnapshot = () => {
        if (!physics) return;
        const nodes: FruitDropUndoSnapshot[] = [];
        const traySet = new Set(trayIds);
        for (const f of physics.fruits.values()) {
          if (f.removed || f.matching) continue;
          // Save unreleased rack fruits and captured tray fruits cleanly
          if (f.released && !f.inTray) continue;
          nodes.push({
            id: f.id,
            x: f.currX,
            y: f.currY,
            fruitId: f.fruitId,
            modifier: f.modifier,
            iceHitsRemaining: f.iceHitsRemaining,
            ropePartnerId: f.ropePartnerId,
            mysteryHidden: f.mysteryHidden,
            inTray: traySet.has(f.id),
          });
        }
        undoStack.push({ nodes, trayIds: [...trayIds], score });
        if (undoStack.length > 8) undoStack.shift();
      };

      const triggerFruitReleaseImmediate = (f: SimFruitBody, sideBias: number) => {
        if (!physics || f.removed || f.released) return;
        const vis = visuals.get(f.id);
        if (vis) {
          vis.shadowDisc.visible = false;
          spawnBurst(f.currX, f.currY, new THREE.Color(0xc99c68), 6);
        }
        physics.releaseFruit(f.id, sideBias);
        if (f.ropePartnerId) {
          const partner = physics.fruits.get(f.ropePartnerId);
          if (partner && !partner.released && !partner.removed) {
            // Release roped partner slightly later so fruits enter slots sequentially cleanly
            delayedReleases.push({ id: partner.id, sideBias: -sideBias, timer: 0.24 });
          }
          syncRopeMeshes();
        }
      };

      const startMatchPair = (a: SimFruitBody, b: SimFruitBody) => {
        if (!physics || a.removed || b.removed || a.matching || b.matching) return;
        physics.freezeForMatch(a.id);
        physics.freezeForMatch(b.id);
        trayIds = trayIds.filter((tid) => tid !== a.id && tid !== b.id);
        const nowSec = worldElapsed;
        combo = nowSec - lastMatchTime <= 2.8 ? combo + 1 : 1;
        lastMatchTime = nowSec;
        comboMax = Math.max(comboMax, combo);
        score += computeComboPoints(combo);
        shakeIntensity = Math.min(0.14, 0.045 + combo * 0.016);
        lastActionFocusY = (a.currY + b.currY) / 2;
        lastActionTime = worldElapsed;
        audio.playMatch(combo);

        matchAnims.push({
          aId: a.id,
          bId: b.id,
          midX: (a.currX + b.currX) / 2,
          midY: (a.currY + b.currY) / 2,
          aStartX: a.currX,
          aStartY: a.currY,
          bStartX: b.currX,
          bStartY: b.currY,
          elapsed: 0,
          duration: 0.22,
          color: assets ? assets.getJuiceColor(a.fruitId) : new THREE.Color(0xffffff),
        });
        emitHud();
      };

      const checkAndTriggerAdjacentTrayMatch = (): boolean => {
        if (!physics || matchAnims.length > 0) return false;
        const trayItems = trayIds
          .map((tid) => physics!.fruits.get(tid))
          .filter((f): f is SimFruitBody => Boolean(f && !f.removed && !f.matching));
        const res = removeAdjacentTrayPair(trayItems);
        if (!res) return false;
        startMatchPair(res.matched[0], res.matched[1]);
        return true;
      };

      const removeFruitVisual = (id: string) => {
        if (hoveredFruitId === id) setHovered(null);
        const vis = visuals.get(id);
        if (vis) {
          stageGroup.remove(vis.root);
          stageGroup.remove(vis.shadowDisc);
          const idx = pickProxies.indexOf(vis.pickProxy);
          if (idx !== -1) pickProxies.splice(idx, 1);
          visuals.delete(id);
        }
        physics?.removeFruit(id);
      };

      const useBooster = (kind: BoosterKind) => {
        if (!physics || status !== "playing" || boosters[kind] <= 0) return;
        audio.unlock();

        if (kind === "undo") {
          const snap = undoStack.pop();
          if (!snap) return;
          boosters.undo -= 1;
          const nodes: GeneratedFruitNode[] = snap.nodes.map((s) => ({
            ...s,
            radius: FRUIT_DROP_WORLD.fruitRadius,
          }));
          totalFruits = Math.max(totalFruits, nodes.length);
          score = snap.score;
          overflowTimer = 0;
          rebuildWorldFromNodes(activeLevel, nodes);
          trayIds = snap.trayIds.filter((tid) => Boolean(physics?.fruits.get(tid)));
          trayIds.forEach((tid, slotIdx) => {
            const tx = 0;
            const ty = getStackSlotY(slotIdx);
            physics?.placeRestoredInTray(tid, tx, ty);
            const vis = visuals.get(tid);
            if (vis) {
              vis.shadowDisc.visible = false;
              vis.root.position.set(tx, ty, 0);
              if (vis.iceMesh) vis.iceMesh.visible = false;
              if (vis.mysteryMesh) {
                vis.mysteryMesh.visible = false;
                vis.model.visible = true;
              }
            }
          });
          syncRopeMeshes();
          emitHud();
          return;
        }

        if (kind === "shuffle") {
          if (!assets) return;
          boosters.shuffle -= 1;
          physics.shuffleFruitTypes();
          for (const f of physics.fruits.values()) {
            if (f.removed || f.matching || f.inTray) continue;
            const vis = visuals.get(f.id);
            if (!vis) continue;
            vis.root.remove(vis.model);
            vis.model = assets.buildFruitMesh(f.fruitId, f.radius, quality.enableShadows);
            vis.model.visible = !f.mysteryHidden;
            vis.root.add(vis.model);
            vis.squash = 0.25;
          }
          audio.playFlick("tongs");
          emitHud();
          return;
        }

        if (kind === "magnet" || kind === "bomb") {
          const pair = physics.findAnyRemainingPair(trayIds);
          if (!pair) return;
          boosters[kind] -= 1;
          const [a, b] = pair;
          [a, b].forEach((f) => {
            f.mysteryHidden = false;
            const v = visuals.get(f.id);
            if (v) {
              v.shadowDisc.visible = false;
              if (v.iceMesh) {
                v.iceMesh.visible = false;
                f.iceHitsRemaining = 0;
              }
              if (v.mysteryMesh) {
                v.mysteryMesh.visible = false;
                v.model.visible = true;
              }
            }
          });
          if (kind === "bomb") {
            spawnRipple((a.currX + b.currX) / 2, (a.currY + b.currY) / 2, 0xf0b150, 1.85, 0.5);
          }
          startMatchPair(a, b);
          pendingMatchTimer = 0.26;
          syncRopeMeshes();
          emitHud();
        }
      };

      actionsRef.current = {
        useBooster,
        restart: () => startLevel(activeLevel, false),
        nextLevel: () => {
          const next = Math.min(12, activeLevel + 1);
          onLevelChangeRef.current?.(next);
          startLevel(next, true);
        },
      };

      // --- Pointer picking, PC hover lift, parallax & wheel zoom ---
      const raycaster = new THREE.Raycaster();
      raycaster.layers.set(1);
      const pointerNdc = new THREE.Vector2();

      const updatePointerNdc = (event: PointerEvent) => {
        const rect = canvas.getBoundingClientRect();
        pointerNdc.set(
          ((event.clientX - rect.left) / rect.width) * 2 - 1,
          -((event.clientY - rect.top) / rect.height) * 2 + 1,
        );
        pointerNormX = pointerNdc.x;
        pointerNormY = pointerNdc.y;
      };

      const handlePointerMove = (event: PointerEvent) => {
        updatePointerNdc(event);
        if (!physics || status !== "playing" || event.pointerType === "touch") {
          setHovered(null);
          return;
        }
        raycaster.setFromCamera(pointerNdc, camera);
        const hits = raycaster.intersectObjects(pickProxies, false);
        const hitId = hits[0]?.object.userData.fruitId as string | undefined;
        setHovered(hitId ?? null);
      };

      const handlePointerLeave = () => {
        pointerNormX = 0;
        pointerNormY = 0;
        setHovered(null);
      };

      const handlePointerDown = (event: PointerEvent) => {
        if (!physics || status !== "playing") return;
        audio.unlock();
        updatePointerNdc(event);
        raycaster.setFromCamera(pointerNdc, camera);
        const hits = raycaster.intersectObjects(pickProxies, false);
        const hitId = hits[0]?.object.userData.fruitId as string | undefined;
        if (!hitId) return;

        const fruit = physics.fruits.get(hitId);
        if (!fruit || fruit.released || fruit.removed || fruit.matching) return;

        setHovered(null);
        lastActionFocusY = fruit.currY;
        lastActionTime = worldElapsed;

        const vis = visuals.get(hitId);
        if (vis) {
          vis.squash = 0.28;
          vis.squashVel = -1.6;
        }
        spawnRipple(
          fruit.currX,
          fruit.currY,
          fruit.iceHitsRemaining > 0 ? 0x9ce9f7 : 0xf0b150,
          1.0,
          0.36,
        );

        // Ice-coated fruit: 1st tap shatters frost, 2nd releases!
        if (fruit.iceHitsRemaining > 0) {
          fruit.iceHitsRemaining -= 1;
          if (vis?.iceMesh) vis.iceMesh.visible = false;
          spawnBurst(fruit.currX, fruit.currY, new THREE.Color(0x9ce9f7), 16);
          audio.playIceShatter();
          handPool.trigger(fruit.currX, fruit.currY, handSkinRef.current, () => {});
          return;
        }

        saveUndoSnapshot();
        audio.playFlick(handSkinRef.current);
        const sideBias = fruit.currX >= 0 ? -1 : 1;
        handPool.trigger(fruit.currX, fruit.currY, handSkinRef.current, () => {
          triggerFruitReleaseImmediate(fruit, sideBias);
        });
      };

      const handleWheel = (event: WheelEvent) => {
        event.preventDefault();
        wheelZoomMult = Math.max(0.76, Math.min(1.38, wheelZoomMult + event.deltaY * 0.00055));
      };

      canvas.addEventListener("pointermove", handlePointerMove);
      canvas.addEventListener("pointerleave", handlePointerLeave);
      canvas.addEventListener("pointerdown", handlePointerDown);
      canvas.addEventListener("wheel", handleWheel, { passive: false });

      const resizeObserver = new ResizeObserver(() => {
        if (disposed) return;
        viewW = Math.max(1, container.clientWidth);
        viewH = Math.max(1, container.clientHeight);
        renderer.setSize(viewW, viewH);
        const nextCam = computeCameraTargets(viewW, viewH, zoomModeRef.current);
        camera.fov = nextCam.fov;
        camera.aspect = nextCam.aspect;
        camera.updateProjectionMatrix();
      });
      resizeObserver.observe(container);

      const timer = new THREE.Timer();
      timer.connect(document);
      const dummy = new THREE.Object3D();

      void Promise.all([ensureRapierReady(), loadFruitAssetBank(maxAnisotropy)])
        .then(([, loadedAssets]) => {
          if (disposed) return;
          assets = loadedAssets;
          startLevel(levelNumber, false);
          return renderer.compileAsync(scene, camera).catch(() => {});
        })
        .then(() => {
          if (disposed) return;
          renderer.setAnimationLoop(() => {
            if (disposed) return;
            timer.update();
            const deltaSec = Math.min(timer.getDelta(), 0.05);
            const elapsedSec = timer.getElapsed();
            worldElapsed = elapsedSec;

            frostMat.uniforms.uTime!.value = elapsedSec;
            mysteryMat.uniforms.uTime!.value = elapsedSec;
            dangerRimMat.uniforms.uTime!.value = elapsedSec;

            handPool.update(deltaSec);

            // Process staggered roped-partner drops
            for (let i = delayedReleases.length - 1; i >= 0; i -= 1) {
              const dr = delayedReleases[i]!;
              dr.timer -= deltaSec;
              if (dr.timer <= 0) {
                delayedReleases.splice(i, 1);
                const pf = physics?.fruits.get(dr.id);
                if (pf && !pf.released && !pf.removed) {
                  const pVis = visuals.get(pf.id);
                  if (pVis) pVis.shadowDisc.visible = false;
                  physics?.releaseFruit(pf.id, dr.sideBias);
                  spawnRipple(pf.currX, pf.currY, 0xf0b150, 0.9, 0.35);
                }
              }
            }

            let activePitCount = trayIds.length;
            if (physics) {
              const alpha = physics.step(deltaSec, {
                onWallClack: (speed) => audio.playClack(speed),
                onMysteryReveal: (f) => {
                  const v = visuals.get(f.id);
                  if (v && v.mysteryMesh) {
                    v.mysteryMesh.visible = false;
                    v.model.visible = true;
                    v.squash = 0.25;
                    spawnRipple(f.currX, f.currY, 0xee8a8e, 0.92, 0.35);
                  }
                },
              });

              physics.movingRails.forEach((rb, idx) => {
                const m = railMeshes[idx];
                if (m) m.position.set(rb.x, rb.y, 0);
              });

              // Capture falling fruits reaching the mouth of the narrow 1-column vertical glass tube (`x = 0`)
              if (status === "playing") {
                const entries = physics.getTrayEntryCandidates();
                for (const entrant of entries) {
                  const stackItems = trayIds
                    .map((tid) => physics!.fruits.get(tid))
                    .filter((x): x is SimFruitBody => Boolean(x && !x.removed && !x.matching));
                  // Wait briefly if a pair is currently popping so players never lose unfairly mid-juice
                  if (
                    stackItems.length >= FRUIT_DROP_TRAY_CAPACITY &&
                    (matchAnims.length > 0 || findAdjacentTrayMatchIndex(stackItems) !== -1)
                  ) {
                    continue;
                  }
                  const pushed = tryPushOntoStack(stackItems, entrant, FRUIT_DROP_TRAY_CAPACITY);
                  if (pushed.outcome === "overflow") {
                    // 5th fruit does NOT match the top fruit -> OVERFLOW LOSE!
                    physics.captureIntoTray(entrant.id);
                    overflowAnimId = entrant.id;
                    overflowAnimTimer = 0;
                    overflowEverTriggered = true;
                    overflowTimer = 1;
                    status = "failed";
                    dangerRimMat.uniforms.uIntensity!.value = 1;
                    if (dangerBarMesh) dangerBarMesh.visible = true;
                    audio.playFail();
                    emitHud();
                    break;
                  }
                  if (pushed.outcome === "rescue_match") {
                    // Option B Rescue! 5th fruit matches top (slot 4) -> BOTH burst into juice at the rim (4/4 -> 3/4)!
                    physics.captureIntoTray(entrant.id);
                    entrant.currX = 0;
                    entrant.currY = FRUIT_DROP_WORLD.pitMouthY + 0.16;
                    const vis = visuals.get(entrant.id);
                    if (vis) {
                      if (vis.mysteryMesh) {
                        vis.mysteryMesh.visible = false;
                        vis.model.visible = true;
                      }
                      vis.squash = 0.28;
                      vis.squashVel = -1.6;
                    }
                    startMatchPair(pushed.matchedTop, pushed.incoming);
                    pendingMatchTimer = 0.22;
                    emitHud();
                    continue;
                  }
                  // Normal stack drop onto the vertical tube column
                  physics.captureIntoTray(entrant.id);
                  trayIds = pushed.stack.map((s) => s.id);
                  const vis = visuals.get(entrant.id);
                  if (vis) {
                    if (vis.mysteryMesh) {
                      vis.mysteryMesh.visible = false;
                      vis.model.visible = true;
                    }
                    vis.squash = 0.26;
                    vis.squashVel = -1.5;
                  }
                  audio.playClack(3.2);
                  // Let the player clearly see the consecutive pair kiss vertically before turning to juice
                  pendingMatchTimer = 0.18;
                  emitHud();
                }

                // Trigger consecutive vertical juice match (and gravity cascades!) after settle delay
                if (matchAnims.length === 0 && pendingMatchTimer > 0) {
                  pendingMatchTimer -= deltaSec;
                  if (pendingMatchTimer <= 0) {
                    const matched = checkAndTriggerAdjacentTrayMatch();
                    if (matched) pendingMatchTimer = 0.22;
                  }
                }

                // Rim danger glow: calm/hidden 0-2/4, amber warning 3/4, coral pulse 4/4!
                const targetDanger =
                  trayIds.length >= 4 ? 0.85 : trayIds.length === 3 ? 0.34 : 0;
                dangerRimMat.uniforms.uIntensity!.value = targetDanger;
                if (dangerBarMesh) dangerBarMesh.visible = targetDanger > 0.05;
              }

              activePitCount = trayIds.length;
              const slotDamp = 1 - Math.exp(-14.5 * deltaSec);
              trayIds.forEach((tid, slotIdx) => {
                const f = physics!.fruits.get(tid);
                if (!f || f.removed || f.matching) return;
                const tx = 0;
                const ty = getStackSlotY(slotIdx);
                f.currX += (tx - f.currX) * slotDamp;
                f.currY += (ty - f.currY) * slotDamp;
                // Smoothly turn cute face upright (+Z) once settled inside the glass tube!
                f.currAngle += (0 - f.currAngle) * slotDamp;
                f.prevX = f.currX;
                f.prevY = f.currY;
                f.prevAngle = f.currAngle;
              });

              if (overflowAnimId) {
                overflowAnimTimer += deltaSec;
                const of = physics.fruits.get(overflowAnimId);
                if (of) {
                  const lift = Math.sin(Math.min(1, overflowAnimTimer * 2.5) * Math.PI) * 0.45;
                  of.currY = FRUIT_DROP_WORLD.pitMouthY + 0.32 + lift;
                  of.prevY = of.currY;
                }
              }

              for (const f of physics.fruits.values()) {
                if (f.removed || f.matching) continue;
                const vis = visuals.get(f.id);
                if (!vis) continue;
                const ix = f.inTray ? f.currX : f.prevX + (f.currX - f.prevX) * alpha;
                const iy = f.inTray ? f.currY : f.prevY + (f.currY - f.prevY) * alpha;
                const ia = f.inTray ? f.currAngle : f.prevAngle + (f.currAngle - f.prevAngle) * alpha;
                const isHovered = !f.released && hoveredFruitId === f.id;
                const hoverTarget = isHovered ? 1 : 0;
                vis.hoverAmt += (hoverTarget - vis.hoverAmt) * (1 - Math.exp(-16 * deltaSec));

                vis.root.position.set(ix, iy + vis.hoverAmt * 0.045, vis.hoverAmt * 0.22);
                vis.model.rotation.z = ia;
                vis.model.rotation.y = vis.hoverAmt * 0.16;

                if (Math.abs(vis.squash) > 0.002 || Math.abs(vis.squashVel) > 0.002) {
                  vis.squashVel += -vis.squash * 190 * deltaSec;
                  vis.squashVel *= Math.pow(0.08, deltaSec);
                  vis.squash += vis.squashVel * deltaSec;
                }
                const baseHover = 1 + vis.hoverAmt * 0.085;
                const sx = baseHover * (1 + vis.squash * 0.55);
                const sy = baseHover * (1 - vis.squash * 0.55);
                vis.model.scale.set(sx, sy, sx);

                if (isHovered) {
                  hoverHalo.visible = true;
                  hoverHalo.position.set(ix, iy + vis.hoverAmt * 0.045, 0.44);
                  const pulse = 1 + Math.sin(elapsedSec * 5.2) * 0.045;
                  hoverHalo.scale.setScalar(pulse);
                }
              }

              if (!hoveredFruitId) hoverHalo.visible = false;
            }

            // Animate active magnetic pair matches
            for (let i = matchAnims.length - 1; i >= 0; i -= 1) {
              const anim = matchAnims[i]!;
              anim.elapsed += deltaSec;
              const p = Math.min(1, anim.elapsed / anim.duration);
              const ease = p * p;
              const visA = visuals.get(anim.aId);
              const visB = visuals.get(anim.bId);
              if (visA) {
                visA.root.position.set(
                  anim.aStartX + (anim.midX - anim.aStartX) * ease,
                  anim.aStartY + (anim.midY - anim.aStartY) * ease,
                  0.16,
                );
                visA.root.scale.setScalar(1 + Math.sin(p * Math.PI) * 0.28 - p * 0.35);
              }
              if (visB) {
                visB.root.position.set(
                  anim.bStartX + (anim.midX - anim.bStartX) * ease,
                  anim.bStartY + (anim.midY - anim.bStartY) * ease,
                  0.16,
                );
                visB.root.scale.setScalar(1 + Math.sin(p * Math.PI) * 0.28 - p * 0.35);
              }
              if (p >= 1) {
                spawnBurst(anim.midX, anim.midY, anim.color, quality.tier === "high" ? 26 : 14);
                spawnRipple(anim.midX, anim.midY, anim.color.getHex(), 1.55, 0.52);
                // Pour translucent colored juice column straight down inside the glass cylinder!
                juiceSplashMesh.visible = true;
                juiceSplashMesh.position.set(0, Math.min(FRUIT_DROP_WORLD.pitMouthY - 0.7, anim.midY), 0);
                juiceSplashMat.color.copy(anim.color);
                juiceSplashTimer = 0.58;
                removeFruitVisual(anim.aId);
                removeFruitVisual(anim.bId);
                matchAnims.splice(i, 1);
                pendingMatchTimer = 0.22;

                const remaining = physics
                  ? [...physics.fruits.values()].filter((f) => !f.removed && !f.matching).length
                  : 0;
                if (remaining === 0 && status === "playing") {
                  status = "cleared";
                  audio.playLevelClear();
                }
                emitHud();
              }
            }

            // Pour & drain translucent juice wave smoothly down the vertical tube
            if (juiceSplashTimer > 0) {
              juiceSplashTimer = Math.max(0, juiceSplashTimer - deltaSec);
              const jp = juiceSplashTimer / 0.58;
              juiceSplashMat.opacity = jp * 0.54;
              juiceSplashMesh.position.y = Math.max(
                FRUIT_DROP_WORLD.pitFloorY + 0.38,
                juiceSplashMesh.position.y - 2.2 * deltaSec,
              );
              juiceSplashMesh.scale.set(1, 0.45 + jp * 0.85, 1);
              if (juiceSplashTimer <= 0) juiceSplashMesh.visible = false;
            }

            // Update pooled InstancedMesh droplets
            let activeDrops = 0;
            for (const d of droplets) {
              if (!d.active) continue;
              d.life += deltaSec;
              if (d.life >= d.maxLife) {
                d.active = false;
                continue;
              }
              d.vy -= 9.8 * deltaSec;
              d.x += d.vx * deltaSec;
              d.y += d.vy * deltaSec;
              d.z += d.vz * deltaSec;
              const fade = 1 - d.life / d.maxLife;
              dummy.position.set(d.x, d.y, d.z);
              dummy.rotation.set(d.life * 6, d.life * 4, 0);
              dummy.scale.setScalar(d.scale * fade);
              dummy.updateMatrix();
              dropletMesh.setMatrixAt(activeDrops, dummy.matrix);
              dropletMesh.setColorAt(activeDrops, d.color);
              activeDrops += 1;
            }
            dropletMesh.count = activeDrops;
            if (activeDrops > 0) {
              dropletMesh.instanceMatrix.needsUpdate = true;
              if (dropletMesh.instanceColor) dropletMesh.instanceColor.needsUpdate = true;
            }

            // Drift golden orchard pollen motes slowly along sunbeam angle
            if (moteMesh) {
              for (let i = 0; i < motes.length; i += 1) {
                const m = motes[i]!;
                m.x += m.speedX * deltaSec;
                m.y += m.speedY * deltaSec + Math.sin(elapsedSec * 0.9 + m.phase) * 0.04 * deltaSec;
                if (m.x > 6.2) m.x = -6.2;
                if (m.y < -5.5) m.y = 5.5;
                const twinkle = 0.72 + Math.sin(elapsedSec * 1.8 + m.phase) * 0.28;
                dummy.position.set(m.x, m.y, m.z);
                dummy.rotation.set(0, 0, 0);
                dummy.scale.setScalar(m.scale * twinkle);
                dummy.updateMatrix();
                moteMesh.setMatrixAt(i, dummy.matrix);
              }
              moteMesh.instanceMatrix.needsUpdate = true;
            }

            // Update expanding shader ripples
            for (const fx of ripples) {
              if (!fx.active) continue;
              fx.elapsed += deltaSec;
              const p = Math.min(1, fx.elapsed / fx.duration);
              fx.mat.uniforms.uProgress!.value = p;
              if (p >= 1) {
                fx.active = false;
                fx.mesh.visible = false;
              }
            }

            // Intimate damped 3/4 camera zoom, smart vertical auto-pan & subtle pointer parallax
            const camSpec = computeCameraTargets(viewW, viewH, zoomModeRef.current);
            const damp = 1 - Math.exp(-5.0 * deltaSec);
            smoothDist += (camSpec.targetDist - smoothDist) * damp;

            const isClosePc = camSpec.isLandscape && zoomModeRef.current === "close";
            const visibleH = 2 * smoothDist * Math.tan((camSpec.fov * Math.PI) / 360);
            const maxPanY = Math.max(0, (10.5 - visibleH) * 0.52);

            let desiredLookY = camSpec.isLandscape ? -0.18 : 0.22;
            if (isClosePc && maxPanY > 0.08) {
              const recentWeight = Math.max(0, 1 - (worldElapsed - lastActionTime) / 3.0);
              // Keep the highest hanging fruit row cleanly inside the top viewport margin on tall levels
              const topSafeLookY = Math.min(0.22 + maxPanY, maxSlotY + 0.78 - visibleH * 0.5);
              const pitBias = activePitCount >= 2 ? 0.22 - maxPanY * 0.5 : topSafeLookY;
              const focusBase = lastActionFocusY * 0.35 * recentWeight + pitBias * (1 - recentWeight);
              const cursorPan = pointerNormY * maxPanY * 0.65;
              desiredLookY = Math.max(
                0.22 - maxPanY,
                Math.min(0.22 + maxPanY, Math.max(topSafeLookY - (activePitCount >= 2 ? maxPanY : 0), focusBase) + cursorPan),
              );
            }
            smoothLookY += (desiredLookY - smoothLookY) * (1 - Math.exp(-3.4 * deltaSec));

            const pTargetX = camSpec.isLandscape ? pointerNormX * 0.42 : 0;
            const pTargetY = camSpec.isLandscape ? pointerNormY * 0.18 : 0;
            smoothParallaxX += (pTargetX - smoothParallaxX) * damp;
            smoothParallaxY += (pTargetY - smoothParallaxY) * damp;

            let shakeX = 0;
            let shakeY = 0;
            if (shakeIntensity > 0.002) {
              shakeX = (Math.random() - 0.5) * shakeIntensity;
              shakeY = (Math.random() - 0.5) * shakeIntensity;
              shakeIntensity *= Math.pow(0.015, deltaSec);
            }

            camera.position.set(
              smoothParallaxX + shakeX,
              smoothLookY + (camSpec.isLandscape ? 0.52 : 0.22) + smoothParallaxY + shakeY,
              smoothDist,
            );
            camera.lookAt(smoothParallaxX * 0.15, smoothLookY, 0);

            renderer.render(scene, camera);
          });
        })
        .catch(() => {
          if (!disposed) setFallbackMode(true);
        });

      return () => {
        disposed = true;
        renderer.setAnimationLoop(null);
        canvas.removeEventListener("pointermove", handlePointerMove);
        canvas.removeEventListener("pointerleave", handlePointerLeave);
        canvas.removeEventListener("pointerdown", handlePointerDown);
        canvas.removeEventListener("wheel", handleWheel);
        resizeObserver.disconnect();
        clearStage();
        handPool.dispose();
        assets?.dispose();
        orchardMats.dispose();
        frostMat.dispose();
        mysteryMat.dispose();
        dangerRimMat.dispose();
        hoverHaloGeo.dispose();
        hoverHaloMat.dispose();
        dropletGeo.dispose();
        dropletMat.dispose();
        moteGeo.dispose();
        moteMat.dispose();
        rippleGeo.dispose();
        ripples.forEach((r) => r.mat.dispose());
        pickGeo.dispose();
        pickMat.dispose();
        iceGeo.dispose();
        mysteryGeo.dispose();
        ropeGeo.dispose();
        ropeMat.dispose();
        hookTubeGeo.dispose();
        hookWasherGeo.dispose();
        hookEyeGeo.dispose();
        leafPinGeo.dispose();
        shadowDiscGeo.dispose();
        cornerPlateGeo.dispose();
        rivetGeo.dispose();
        juiceSplashGeo.dispose();
        juiceSplashMat.dispose();
        timer.dispose();
        env.dispose();
        audio.dispose();
        audioRef.current = null;
        disposeObjectTree(scene);
        renderer.dispose();
        renderer.forceContextLoss();
      };
    }, [fallbackMode, levelNumber]);

    if (fallbackMode) {
      return (
        <FruitDropFallback
          levelNumber={levelNumber}
          onHudChange={onHudChange}
          onLevelChange={onLevelChange}
        />
      );
    }

    return <div ref={containerRef} className="relative h-full w-full overflow-hidden" />;
  },
);
