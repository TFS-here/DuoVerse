"use client";

import { forwardRef, useEffect, useImperativeHandle, useRef, useState } from "react";
import * as THREE from "three";
import { UnrealBloomPass } from "three/examples/jsm/postprocessing/UnrealBloomPass.js";
import { disposeObjectTree } from "@/lib/3d/dispose";
import { createStudioEnvironment } from "@/lib/3d/environment";
import { createTabletopMaterials } from "@/lib/3d/materials";
import { resolveQualityProfile } from "@/lib/3d/quality";
import {
  buildLevelFruits,
  computeComboPoints,
  computeStarRating,
  FRUIT_DROP_WORLD,
  getFruitDropLevel,
  type BoosterKind,
  type FruitDropUndoSnapshot,
  type GeneratedFruitNode,
  type HandSkin,
} from "../../../../packages/game-engines/src/fruit-drop.ts";
import { loadFruitAssetBank, type FruitAssetBank } from "../assets";
import { FruitDropAudio } from "../audio";
import { createHandRigPool } from "../hand-rig";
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
  overflowSeconds: number;
  status: "loading" | "playing" | "cleared" | "failed";
  stars: 1 | 2 | 3;
  boosters: Record<BoosterKind, number>;
  canUndo: boolean;
}

export interface FruitDropSceneHandle {
  useBooster: (kind: BoosterKind) => void;
  restart: () => void;
  nextLevel: () => void;
}

interface FruitDropSceneProps {
  levelNumber: number;
  handSkin: HandSkin;
  muted: boolean;
  onHudChange: (snapshot: FruitDropHudSnapshot) => void;
  onLevelChange?: (level: number) => void;
}

interface FruitVisual {
  root: THREE.Group;
  model: THREE.Group;
  pickProxy: THREE.Mesh;
  peg: THREE.Mesh;
  iceMesh: THREE.Mesh | null;
  mysteryMesh: THREE.Mesh | null;
  squash: number;
  squashVel: number;
  tiltX: number;
  tiltY: number;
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

interface RippleFx {
  mesh: THREE.Mesh;
  mat: THREE.ShaderMaterial;
  active: boolean;
  elapsed: number;
  duration: number;
}

/**
 * Main interactive Fruit Drop 3D scene ("Midnight Tabletop Orchard").
 * Reuses DuoVerse's procedural studio PMREM environment, PBR materials, quality tiering,
 * `THREE.Timer`, layer-1 picking proxies, and `InstancedMesh` pooled bursts.
 */
export const FruitDropScene = forwardRef<FruitDropSceneHandle, FruitDropSceneProps>(
  function FruitDropScene({ levelNumber, handSkin, muted, onHudChange, onLevelChange }, ref) {
    const containerRef = useRef<HTMLDivElement>(null);
    const audioRef = useRef<FruitDropAudio | null>(null);
    const handSkinRef = useRef<HandSkin>(handSkin);
    const mutedRef = useRef<boolean>(muted);
    const onHudRef = useRef(onHudChange);
    const onLevelChangeRef = useRef(onLevelChange);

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
      onHudRef.current = onHudChange;
    }, [onHudChange]);

    useEffect(() => {
      onLevelChangeRef.current = onLevelChange;
    }, [onLevelChange]);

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

      const width = Math.max(1, container.clientWidth);
      const height = Math.max(1, container.clientHeight);
      renderer.setPixelRatio(Math.min(window.devicePixelRatio, quality.maxDpr));
      renderer.setSize(width, height);
      renderer.toneMapping = THREE.ACESFilmicToneMapping;
      renderer.toneMappingExposure = 1.18;
      renderer.shadowMap.enabled = quality.enableShadows;
      renderer.shadowMap.type = THREE.PCFShadowMap;

      if (quality.tier === "high") {
        const bloom = new UnrealBloomPass(new THREE.Vector2(width, height), 0.24, 0.38, 0.94);
        renderer.setEffects([bloom]);
      }

      const canvas = renderer.domElement;
      canvas.className = "block h-full w-full touch-none select-none";
      canvas.setAttribute("role", "img");
      canvas.setAttribute("aria-label", "Fruit Funnel 3D puzzle board");
      container.innerHTML = "";
      container.appendChild(canvas);

      const scene = new THREE.Scene();
      const env = createStudioEnvironment(renderer);
      scene.environment = env.envTexture;
      scene.environmentIntensity = 1.08;

      const camera = new THREE.PerspectiveCamera(36, width / height, 0.1, 60);
      const fitCamera = (w: number, h: number) => {
        const aspect = Math.max(0.45, w / h);
        camera.aspect = aspect;
        const boardW = 8.4;
        const boardH = 10.6;
        const vFovRad = (camera.fov * Math.PI) / 180;
        const distH = boardH / (2 * Math.tan(vFovRad / 2));
        const distW = boardW / (2 * Math.tan(vFovRad / 2) * aspect);
        const dist = Math.max(distH, distW) * 1.06;
        camera.position.set(0, 0.18, dist);
        camera.lookAt(0, -0.05, 0);
        camera.updateProjectionMatrix();
      };
      fitCamera(width, height);

      // Lighting: warm key + soft front fill + cool teal rim (Midnight Tabletop Orchard)
      scene.add(new THREE.AmbientLight(0xf1f4fa, 0.72));
      const keyLight = new THREE.DirectionalLight(0xffe7c6, 2.85);
      keyLight.position.set(4.5, 6.8, 7.5);
      if (quality.enableShadows) {
        keyLight.castShadow = true;
        keyLight.shadow.mapSize.set(1024, 1024);
        keyLight.shadow.normalBias = 0.02;
        keyLight.shadow.camera.left = -5.5;
        keyLight.shadow.camera.right = 5.5;
        keyLight.shadow.camera.top = 6;
        keyLight.shadow.camera.bottom = -6;
        keyLight.shadow.camera.updateProjectionMatrix();
      }
      scene.add(keyLight);

      const frontFill = new THREE.DirectionalLight(0xeef3fa, 1.25);
      frontFill.position.set(-1.5, 1.8, 9.5);
      scene.add(frontFill);

      const rimLight = new THREE.DirectionalLight(0x6fe2d7, 1.15);
      rimLight.position.set(-5.2, 3.2, -3.5);
      scene.add(rimLight);

      const mats = createTabletopMaterials();
      let assets: FruitAssetBank | null = null;
      const handPool = createHandRigPool(scene);
      const frostMat = createFrostShellMaterial();
      const mysteryMat = createMysterySwirlMaterial();
      const dangerRimMat = createDangerRimMaterial();

      const stageGroup = new THREE.Group();
      scene.add(stageGroup);

      // Particle pool (`InstancedMesh`, frustumCulled=false + DynamicDrawUsage to avoid empty-bounds culling)
      const maxParticles = quality.tier === "high" ? 120 : 48;
      const dropletGeo = new THREE.IcosahedronGeometry(0.085, 0);
      const dropletMat = new THREE.MeshStandardMaterial({
        color: 0xffffff,
        roughness: 0.25,
        metalness: 0.08,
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

      // Ripple ring FX pool
      const rippleGeo = new THREE.PlaneGeometry(1.4, 1.4);
      const ripples: RippleFx[] = Array.from({ length: 6 }, () => {
        const mat = createTapRippleMaterial(0xf0a44d);
        const mesh = new THREE.Mesh(rippleGeo, mat);
        mesh.visible = false;
        mesh.position.z = 0.48;
        scene.add(mesh);
        return { mesh, mat, active: false, elapsed: 0, duration: 0.42 };
      });

      const spawnRipple = (x: number, y: number, colorHex: number, size = 1.0, dur = 0.42) => {
        const fx = ripples.find((r) => !r.active) ?? ripples[0]!;
        fx.active = true;
        fx.elapsed = 0;
        fx.duration = dur;
        fx.mesh.visible = true;
        fx.mesh.position.set(x, y, 0.48);
        fx.mesh.scale.setScalar(size);
        fx.mat.uniforms.uProgress!.value = 0.01;
        fx.mat.uniforms.uColor!.value.setHex(colorHex);
      };

      const spawnBurst = (x: number, y: number, color: THREE.Color, count = 14) => {
        let spawned = 0;
        for (const d of droplets) {
          if (d.active) continue;
          const angle = Math.random() * Math.PI * 2;
          const spd = 1.4 + Math.random() * 3.6;
          d.active = true;
          d.life = 0;
          d.maxLife = 0.45 + Math.random() * 0.35;
          d.x = x;
          d.y = y;
          d.z = 0.25 + (Math.random() - 0.5) * 0.35;
          d.vx = Math.cos(angle) * spd;
          d.vy = Math.sin(angle) * spd + 1.4;
          d.vz = (Math.random() - 0.5) * 1.8;
          d.scale = 0.55 + Math.random() * 0.9;
          d.color.copy(color);
          spawned += 1;
          if (spawned >= count) break;
        }
      };

      // Shared geometries for fruit extras
      const pickGeo = new THREE.SphereGeometry(FRUIT_DROP_WORLD.fruitRadius * 1.18, 12, 10);
      const pickMat = new THREE.MeshBasicMaterial({ visible: false });
      const pegGeo = new THREE.CylinderGeometry(0.055, 0.065, 0.55, 10);
      pegGeo.rotateX(Math.PI / 2);
      const iceGeo = new THREE.BoxGeometry(0.84, 0.84, 0.84);
      const mysteryGeo = new THREE.SphereGeometry(FRUIT_DROP_WORLD.fruitRadius * 1.05, 20, 16);
      const ropeGeo = new THREE.CylinderGeometry(0.036, 0.036, 1, 8);
      const ropeMat = new THREE.MeshStandardMaterial({
        color: 0xf0a44d,
        roughness: 0.55,
        metalness: 0.35,
      });

      const glassMat =
        quality.tier === "high"
          ? new THREE.MeshPhysicalMaterial({
              color: 0xc2e6ec,
              transparent: true,
              opacity: 0.28,
              roughness: 0.14,
              metalness: 0.05,
              transmission: 0.55,
              thickness: 0.18,
              ior: 1.45,
              depthWrite: false,
            })
          : new THREE.MeshStandardMaterial({
              color: 0x8ccad4,
              transparent: true,
              opacity: 0.22,
              roughness: 0.2,
              metalness: 0.1,
              depthWrite: false,
            });

      // Live level state
      let activeLevel = levelNumber;
      let physics: FruitDropPhysicsWorld | null = null;
      const visuals = new Map<string, FruitVisual>();
      const pickProxies: THREE.Mesh[] = [];
      const railMeshes: THREE.Mesh[] = [];
      const ropeMeshes = new Map<string, THREE.Mesh>();
      const levelOwnedGeos: THREE.BufferGeometry[] = [];
      const matchAnims: ActiveMatchAnim[] = [];
      const undoStack: FruitDropUndoSnapshot[][] = [];
      let totalFruits = 0;
      let score = 0;
      let combo = 0;
      let comboMax = 0;
      let lastMatchTime = -999;
      let overflowTimer = 0;
      let overflowEverTriggered = false;
      let lastOverflowBeep = -1;
      let status: FruitDropHudSnapshot["status"] = "loading";
      let boosters: Record<BoosterKind, number> = { magnet: 2, shuffle: 2, bomb: 1, undo: 3 };
      let shakeIntensity = 0;
      let worldElapsed = 0;

      const emitHud = () => {
        const spec = getFruitDropLevel(activeLevel);
        const remainingFruits = physics
          ? [...physics.fruits.values()].filter((f) => !f.removed && !f.matching).length
          : 0;
        const remainingBoosters =
          boosters.magnet + boosters.shuffle + boosters.bomb + boosters.undo;
        onHudRef.current({
          level: spec.level,
          title: spec.title,
          theme: spec.theme,
          score,
          combo,
          comboMax,
          remainingFruits,
          totalFruits,
          overflowSeconds: overflowTimer,
          status,
          stars: computeStarRating(overflowEverTriggered, comboMax, remainingBoosters),
          boosters: { ...boosters },
          canUndo: undoStack.length > 0 && status === "playing",
        });
      };

      const clearStage = () => {
        if (physics) {
          physics.free();
          physics = null;
        }
        visuals.clear();
        pickProxies.length = 0;
        railMeshes.length = 0;
        ropeMeshes.clear();
        matchAnims.length = 0;
        while (stageGroup.children.length > 0) {
          const child = stageGroup.children[0]!;
          stageGroup.remove(child);
        }
        while (levelOwnedGeos.length > 0) {
          levelOwnedGeos.pop()?.dispose();
        }
      };

      const trackLevelGeo = <T extends THREE.BufferGeometry>(g: T): T => {
        levelOwnedGeos.push(g);
        return g;
      };

      const addStaticBeam = (
        x1: number,
        y1: number,
        x2: number,
        y2: number,
        thickness: number,
        depth: number,
        mat: THREE.Material,
      ) => {
        const len = Math.hypot(x2 - x1, y2 - y1);
        const angle = Math.atan2(y2 - y1, x2 - x1);
        const mesh = new THREE.Mesh(trackLevelGeo(new THREE.BoxGeometry(len, thickness, depth)), mat);
        mesh.position.set((x1 + x2) / 2, (y1 + y2) / 2, 0);
        mesh.rotation.z = angle;
        mesh.castShadow = quality.enableShadows;
        mesh.receiveShadow = true;
        mesh.matrixAutoUpdate = false;
        mesh.updateMatrix();
        stageGroup.add(mesh);
      };

      const buildVisualForNode = (node: GeneratedFruitNode) => {
        if (!assets) return;
        const root = new THREE.Group();
        root.position.set(node.x, node.y, 0);

        const model = assets.buildFruitMesh(node.fruitId, node.radius, quality.enableShadows);
        root.add(model);

        const peg = new THREE.Mesh(pegGeo, mats.brass);
        peg.position.set(node.x, node.y, -0.26);
        stageGroup.add(peg);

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
          peg,
          iceMesh,
          mysteryMesh,
          squash: 0,
          squashVel: 0,
          tiltX: 0,
          tiltY: 0,
        });
      };

      const syncRopeMeshes = () => {
        if (!physics) return;
        const drawn = new Set<string>();
        for (const f of physics.fruits.values()) {
          if (!f.ropePartnerId) continue;
          const pairKey = f.id < f.ropePartnerId ? `${f.id}|${f.ropePartnerId}` : `${f.ropePartnerId}|${f.id}`;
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
            mesh.position.z = -0.05;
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

        // Backing board (deep slate/walnut frame behind the rack)
        const backPlate = new THREE.Mesh(
          trackLevelGeo(
            new THREE.BoxGeometry(halfWidth * 2 + 0.56, topY - pitFloorY + 0.65, 0.2),
          ),
          mats.slate,
        );
        backPlate.position.set(0, (topY + pitFloorY) / 2 + 0.1, -0.58);
        backPlate.receiveShadow = true;
        backPlate.matrixAutoUpdate = false;
        backPlate.updateMatrix();
        stageGroup.add(backPlate);

        const outerFrameBottom = new THREE.Mesh(
          trackLevelGeo(new THREE.BoxGeometry(pitHalfWidth * 2 + 0.8, 0.28, 1.05)),
          mats.walnut,
        );
        outerFrameBottom.position.set(0, pitFloorY - 0.14, 0);
        outerFrameBottom.receiveShadow = true;
        outerFrameBottom.matrixAutoUpdate = false;
        outerFrameBottom.updateMatrix();
        stageGroup.add(outerFrameBottom);

        // Side & funnel guide rails
        addStaticBeam(-halfWidth - 0.14, topY, -halfWidth - 0.14, 0.72, 0.22, 0.85, mats.walnut);
        addStaticBeam(halfWidth + 0.14, topY, halfWidth + 0.14, 0.72, 0.22, 0.85, mats.walnut);
        addStaticBeam(-halfWidth, 0.72, -pitHalfWidth, pitMouthY, 0.2, 0.9, mats.walnut);
        addStaticBeam(halfWidth, 0.72, pitHalfWidth, pitMouthY, 0.2, 0.9, mats.walnut);
        addStaticBeam(-pitHalfWidth - 0.1, pitMouthY, -pitHalfWidth - 0.1, pitFloorY, 0.2, 0.96, mats.brass);
        addStaticBeam(pitHalfWidth + 0.1, pitMouthY, pitHalfWidth + 0.1, pitFloorY, 0.2, 0.96, mats.brass);

        // Frosted smoked-glass pit front panel
        const glassH = pitMouthY - pitFloorY + 0.52;
        const glassFront = new THREE.Mesh(
          trackLevelGeo(new THREE.BoxGeometry(pitHalfWidth * 2, glassH, 0.08)),
          glassMat,
        );
        glassFront.position.set(0, pitFloorY + glassH / 2 - 0.02, 0.44);
        glassFront.matrixAutoUpdate = false;
        glassFront.updateMatrix();
        stageGroup.add(glassFront);

        // Overflow danger line bar across pit mouth
        const dangerBar = new THREE.Mesh(
          trackLevelGeo(new THREE.PlaneGeometry(pitHalfWidth * 2 + 0.16, 0.11)),
          dangerRimMat,
        );
        dangerBar.position.set(0, overflowLineY, 0.5);
        stageGroup.add(dangerBar);

        // Level ramps & brass trim
        for (const ramp of spec.ramps) {
          addStaticBeam(
            ramp.x1,
            ramp.y1,
            ramp.x2,
            ramp.y2,
            ramp.thickness,
            0.86,
            ramp.style === "brass" ? mats.brass : mats.walnut,
          );
        }

        // Brass bumper pegs
        const bumperGeo = trackLevelGeo(new THREE.CylinderGeometry(1, 1, 0.88, 18));
        bumperGeo.rotateX(Math.PI / 2);
        for (const peg of spec.pegs) {
          const mesh = new THREE.Mesh(bumperGeo, mats.brass);
          mesh.scale.set(peg.radius, peg.radius, 1);
          mesh.position.set(peg.x, peg.y, 0);
          mesh.castShadow = quality.enableShadows;
          mesh.matrixAutoUpdate = false;
          mesh.updateMatrix();
          stageGroup.add(mesh);
        }

        // Moving kinematic brass rails
        for (const rail of spec.movingRails) {
          const mesh = new THREE.Mesh(
            trackLevelGeo(
              new THREE.BoxGeometry(rail.halfWidth * 2, rail.halfHeight * 2, 0.88),
            ),
            mats.brass,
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
        lastOverflowBeep = -1;
        undoStack.length = 0;
        boosters = { ...spec.boosters };
        status = "playing";
        rebuildWorldFromNodes(spec.level, nodes);
        emitHud();
      };

      const saveUndoSnapshot = () => {
        if (!physics) return;
        const snap: FruitDropUndoSnapshot[] = [];
        for (const f of physics.fruits.values()) {
          if (f.removed || f.matching || f.released) continue;
          snap.push({
            id: f.id,
            x: f.currX,
            y: f.currY,
            fruitId: f.fruitId,
            modifier: f.modifier,
            iceHitsRemaining: f.iceHitsRemaining,
            ropePartnerId: f.ropePartnerId,
            mysteryHidden: f.mysteryHidden,
          });
        }
        undoStack.push(snap);
        if (undoStack.length > 8) undoStack.shift();
      };

      const triggerFruitReleaseImmediate = (f: SimFruitBody, sideBias: number) => {
        if (!physics || f.removed || f.released) return;
        const vis = visuals.get(f.id);
        if (vis) {
          vis.peg.visible = false;
          spawnBurst(f.currX, f.currY, new THREE.Color(0xb88f64), 5);
        }
        physics.releaseFruit(f.id, sideBias);
        if (f.ropePartnerId) {
          const partner = physics.fruits.get(f.ropePartnerId);
          if (partner && !partner.released && !partner.removed) {
            const pVis = visuals.get(partner.id);
            if (pVis) pVis.peg.visible = false;
            physics.releaseFruit(partner.id, -sideBias);
            spawnRipple(partner.currX, partner.currY, 0xf0a44d, 0.85, 0.35);
          }
          syncRopeMeshes();
        }
      };

      const startMatchPair = (a: SimFruitBody, b: SimFruitBody) => {
        if (!physics || a.removed || b.removed || a.matching || b.matching) return;
        physics.freezeForMatch(a.id);
        physics.freezeForMatch(b.id);
        const nowSec = worldElapsed;
        combo = nowSec - lastMatchTime <= 2.4 ? combo + 1 : 1;
        lastMatchTime = nowSec;
        comboMax = Math.max(comboMax, combo);
        score += computeComboPoints(combo);
        shakeIntensity = Math.min(0.14, 0.045 + combo * 0.015);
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
          duration: 0.2,
          color: assets ? assets.getJuiceColor(a.fruitId) : new THREE.Color(0xffffff),
        });
        emitHud();
      };

      const removeFruitVisual = (id: string) => {
        const vis = visuals.get(id);
        if (vis) {
          stageGroup.remove(vis.root);
          stageGroup.remove(vis.peg);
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
          const nodes: GeneratedFruitNode[] = snap.map((s) => ({
            ...s,
            radius: FRUIT_DROP_WORLD.fruitRadius,
          }));
          totalFruits = Math.max(totalFruits, nodes.length);
          overflowTimer = 0;
          rebuildWorldFromNodes(activeLevel, nodes);
          emitHud();
          return;
        }

        if (kind === "shuffle") {
          if (!assets) return;
          boosters.shuffle -= 1;
          physics.shuffleFruitTypes();
          for (const f of physics.fruits.values()) {
            if (f.removed || f.matching) continue;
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
          const pair = physics.findAnyRemainingPair();
          if (!pair) return;
          boosters[kind] -= 1;
          const [a, b] = pair;
          [a, b].forEach((f) => {
            f.mysteryHidden = false;
            const v = visuals.get(f.id);
            if (v) {
              v.peg.visible = false;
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
            spawnRipple((a.currX + b.currX) / 2, (a.currY + b.currY) / 2, 0xf0a44d, 1.8, 0.5);
          }
          startMatchPair(a, b);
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

      // --- Pointer picking on dedicated layer 1 ---
      const raycaster = new THREE.Raycaster();
      raycaster.layers.set(1);
      const pointerNdc = new THREE.Vector2();

      const handlePointerDown = (event: PointerEvent) => {
        if (!physics || status !== "playing") return;
        audio.unlock();
        const rect = canvas.getBoundingClientRect();
        pointerNdc.set(
          ((event.clientX - rect.left) / rect.width) * 2 - 1,
          -((event.clientY - rect.top) / rect.height) * 2 + 1,
        );
        raycaster.setFromCamera(pointerNdc, camera);
        const hits = raycaster.intersectObjects(pickProxies, false);
        const hitId = hits[0]?.object.userData.fruitId as string | undefined;
        if (!hitId) return;

        const fruit = physics.fruits.get(hitId);
        if (!fruit || fruit.released || fruit.removed || fruit.matching) return;

        const vis = visuals.get(hitId);
        if (vis) {
          vis.squash = 0.28;
          vis.squashVel = -1.6;
        }
        spawnRipple(fruit.currX, fruit.currY, fruit.iceHitsRemaining > 0 ? 0x9ce9f7 : 0x4dd0c4, 0.95, 0.36);

        // Ice-coated fruit: 1st tap shatters frost, 2nd drops!
        if (fruit.iceHitsRemaining > 0) {
          fruit.iceHitsRemaining -= 1;
          if (vis?.iceMesh) {
            vis.iceMesh.visible = false;
          }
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

      canvas.addEventListener("pointerdown", handlePointerDown);

      // Resize handler
      const resizeObserver = new ResizeObserver(() => {
        if (disposed) return;
        const w = Math.max(1, container.clientWidth);
        const h = Math.max(1, container.clientHeight);
        renderer.setSize(w, h);
        fitCamera(w, h);
      });
      resizeObserver.observe(container);

      const timer = new THREE.Timer();
      timer.connect(document);

      const dummy = new THREE.Object3D();

      void Promise.all([ensureRapierReady(), loadFruitAssetBank()])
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

            if (physics) {
              const alpha = physics.step(deltaSec, {
                onWallClack: (speed) => audio.playClack(speed),
                onMysteryReveal: (f) => {
                  const v = visuals.get(f.id);
                  if (v && v.mysteryMesh) {
                    v.mysteryMesh.visible = false;
                    v.model.visible = true;
                    v.squash = 0.25;
                    spawnRipple(f.currX, f.currY, 0xee8a8e, 0.9, 0.35);
                  }
                },
              });

              // Sync moving rail meshes
              physics.movingRails.forEach((rb, idx) => {
                const m = railMeshes[idx];
                if (m) m.position.set(rb.x, rb.y, 0);
              });

              // Sync interpolated fruit meshes + poke squash-and-stretch spring
              for (const f of physics.fruits.values()) {
                if (f.removed || f.matching) continue;
                const vis = visuals.get(f.id);
                if (!vis) continue;
                const ix = f.prevX + (f.currX - f.prevX) * alpha;
                const iy = f.prevY + (f.currY - f.prevY) * alpha;
                const ia = f.prevAngle + (f.currAngle - f.prevAngle) * alpha;
                vis.root.position.set(ix, iy, 0);
                vis.model.rotation.z = ia;

                // Damped spring back to 1.0 scale
                if (Math.abs(vis.squash) > 0.002 || Math.abs(vis.squashVel) > 0.002) {
                  vis.squashVel += -vis.squash * 190 * deltaSec;
                  vis.squashVel *= Math.pow(0.08, deltaSec);
                  vis.squash += vis.squashVel * deltaSec;
                  const sx = 1 + vis.squash * 0.55;
                  const sy = 1 - vis.squash * 0.55;
                  vis.model.scale.set(sx, sy, sx);
                } else {
                  vis.model.scale.setScalar(1);
                }
              }

              // Check pair matches in the pit
              if (status === "playing") {
                const pair = physics.findTouchingPair();
                if (pair) startMatchPair(pair[0], pair[1]);

                // Overflow danger timer
                if (physics.isOverflowing()) {
                  overflowTimer += deltaSec;
                  const secInt = Math.floor(overflowTimer);
                  if (secInt !== lastOverflowBeep) {
                    lastOverflowBeep = secInt;
                    overflowEverTriggered = true;
                    audio.playOverflowTick();
                  }
                  if (overflowTimer >= FRUIT_DROP_WORLD.overflowFailSeconds) {
                    status = "failed";
                    audio.playFail();
                    emitHud();
                  }
                } else {
                  overflowTimer = Math.max(0, overflowTimer - deltaSec * 1.8);
                  lastOverflowBeep = -1;
                }
                dangerRimMat.uniforms.uIntensity!.value = Math.min(
                  1,
                  overflowTimer / FRUIT_DROP_WORLD.overflowFailSeconds,
                );
              }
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
                  0.12,
                );
                visA.root.scale.setScalar(1 + Math.sin(p * Math.PI) * 0.25 - p * 0.35);
              }
              if (visB) {
                visB.root.position.set(
                  anim.bStartX + (anim.midX - anim.bStartX) * ease,
                  anim.bStartY + (anim.midY - anim.bStartY) * ease,
                  0.12,
                );
                visB.root.scale.setScalar(1 + Math.sin(p * Math.PI) * 0.25 - p * 0.35);
              }
              if (p >= 1) {
                spawnBurst(anim.midX, anim.midY, anim.color, quality.tier === "high" ? 18 : 10);
                spawnRipple(anim.midX, anim.midY, anim.color.getHex(), 1.35, 0.46);
                removeFruitVisual(anim.aId);
                removeFruitVisual(anim.bId);
                matchAnims.splice(i, 1);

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

            // Subtle camera shake on combo pops
            if (shakeIntensity > 0.002) {
              camera.position.x = (Math.random() - 0.5) * shakeIntensity;
              camera.position.y = 0.18 + (Math.random() - 0.5) * shakeIntensity;
              shakeIntensity *= Math.pow(0.015, deltaSec);
            } else {
              camera.position.x = 0;
              camera.position.y = 0.18;
            }

            renderer.render(scene, camera);
          });
        })
        .catch(() => {
          if (!disposed) setFallbackMode(true);
        });

      return () => {
        disposed = true;
        renderer.setAnimationLoop(null);
        canvas.removeEventListener("pointerdown", handlePointerDown);
        resizeObserver.disconnect();
        clearStage();
        handPool.dispose();
        assets?.dispose();
        mats.dispose();
        frostMat.dispose();
        mysteryMat.dispose();
        dangerRimMat.dispose();
        dropletGeo.dispose();
        dropletMat.dispose();
        rippleGeo.dispose();
        ripples.forEach((r) => r.mat.dispose());
        pickGeo.dispose();
        pickMat.dispose();
        pegGeo.dispose();
        iceGeo.dispose();
        mysteryGeo.dispose();
        ropeGeo.dispose();
        ropeMat.dispose();
        glassMat.dispose();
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
