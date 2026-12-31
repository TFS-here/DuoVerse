"use client";

import { useEffect, useRef } from "react";
import * as THREE from "three";

interface Rose3DCanvasProps {
  /** Mutable 0..1 bloom progress driven by the GSAP timeline. */
  progressRef: React.MutableRefObject<{ value: number }>;
  /** Current pointer tilt target in normalized -1..1 space. */
  pointerRef: React.MutableRefObject<{ x: number; y: number; active: boolean }>;
  reduced: boolean;
}

const LOVE_TEXT = "I love you   I love you   I love you   I love you   ";

/** Bake a velvet crimson rose-petal texture etched with curved "I love you" calligraphy. */
function createPetalTextures(): { colorMap: THREE.CanvasTexture; bumpMap: THREE.CanvasTexture } {
  const size = 512;
  const colorCanvas = document.createElement("canvas");
  colorCanvas.width = size;
  colorCanvas.height = size;
  const ctx = colorCanvas.getContext("2d")!;

  const grad = ctx.createLinearGradient(0, size, 0, 0);
  grad.addColorStop(0.0, "#310412");
  grad.addColorStop(0.28, "#7e0e2c");
  grad.addColorStop(0.65, "#c91e49");
  grad.addColorStop(0.88, "#eb4d76");
  grad.addColorStop(1.0, "#ffc7d6");
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, size, size);

  // Soft darker velvet edges for sculptural depth
  const sideGrad = ctx.createRadialGradient(size * 0.5, size * 0.42, size * 0.08, size * 0.5, size * 0.5, size * 0.62);
  sideGrad.addColorStop(0, "rgba(255, 196, 214, 0.14)");
  sideGrad.addColorStop(0.7, "rgba(120, 12, 38, 0.06)");
  sideGrad.addColorStop(1, "rgba(28, 3, 10, 0.46)");
  ctx.fillStyle = sideGrad;
  ctx.fillRect(0, 0, size, size);

  // Bump canvas (grayscale scalar map)
  const bumpCanvas = document.createElement("canvas");
  bumpCanvas.width = size;
  bumpCanvas.height = size;
  const bCtx = bumpCanvas.getContext("2d")!;
  bCtx.fillStyle = "#808080";
  bCtx.fillRect(0, 0, size, size);

  // Subtle vertical velvet petal veins
  ctx.strokeStyle = "rgba(60, 4, 18, 0.2)";
  ctx.lineWidth = 2;
  bCtx.strokeStyle = "rgba(155, 155, 155, 0.35)";
  bCtx.lineWidth = 2;
  for (let i = -5; i <= 5; i++) {
    const endX = size * 0.5 + i * 44;
    ctx.beginPath();
    ctx.moveTo(size * 0.5, size * 1.02);
    ctx.quadraticCurveTo(size * 0.5 + i * 20, size * 0.52, endX, -8);
    ctx.stroke();

    bCtx.beginPath();
    bCtx.moveTo(size * 0.5, size * 1.02);
    bCtx.quadraticCurveTo(size * 0.5 + i * 20, size * 0.52, endX, -8);
    bCtx.stroke();
  }

  // Paint arched "I love you" calligraphy lines across the velvet surface
  const rows = 9;
  for (let r = 0; r < rows; r++) {
    const v = 0.09 + (r / (rows - 1)) * 0.78; // top rim -> lower base
    const y = v * size;
    const isLip = r === 0;
    const isUpper = r <= 2;
    const fontSize = isLip ? 31 : isUpper ? 27 : 24;

    ctx.save();
    bCtx.save();
    ctx.font = `italic ${isLip ? 700 : 600} ${fontSize}px Georgia, "Times New Roman", serif`;
    bCtx.font = `italic ${isLip ? 700 : 600} ${fontSize}px Georgia, "Times New Roman", serif`;
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    bCtx.textAlign = "center";
    bCtx.textBaseline = "middle";

    ctx.fillStyle = isLip
      ? "rgba(255, 240, 245, 0.96)"
      : isUpper
        ? "rgba(255, 212, 224, 0.84)"
        : "rgba(255, 178, 198, 0.68)";
    bCtx.fillStyle = isLip ? "#ededed" : "#c8c8c8";

    // Subtle upward bow along the petal curve
    const line = r % 2 === 0 ? LOVE_TEXT : "   " + LOVE_TEXT;
    const span = size * 0.96;
    const count = 28;
    for (let i = 0; i < count; i++) {
      const u = i / (count - 1);
      const x = size * 0.02 + u * span;
      const arch = Math.sin(u * Math.PI) * -22;
      const slope = -Math.cos(u * Math.PI) * 0.14;
      const ch = line[i % line.length]!;
      if (ch === " ") continue;

      ctx.save();
      ctx.translate(x, y + arch);
      ctx.rotate(slope);
      ctx.fillText(ch, 0, 0);
      ctx.restore();

      bCtx.save();
      bCtx.translate(x, y + arch);
      bCtx.rotate(slope);
      bCtx.fillText(ch, 0, 0);
      bCtx.restore();
    }
    ctx.restore();
    bCtx.restore();
  }

  const colorMap = new THREE.CanvasTexture(colorCanvas);
  colorMap.colorSpace = THREE.SRGBColorSpace;
  colorMap.anisotropy = 4;

  const bumpMap = new THREE.CanvasTexture(bumpCanvas);
  bumpMap.anisotropy = 4;

  return { colorMap, bumpMap };
}

/** Bake emerald botanical leaf texture etched with delicate "I love you" lettering. */
function createLeafTexture(): THREE.CanvasTexture {
  const w = 512;
  const h = 256;
  const canvas = document.createElement("canvas");
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext("2d")!;

  const grad = ctx.createLinearGradient(0, h * 0.5, w, h * 0.5);
  grad.addColorStop(0.0, "#143d2c");
  grad.addColorStop(0.45, "#287655");
  grad.addColorStop(0.85, "#4ab385");
  grad.addColorStop(1.0, "#7ee2b6");
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, w, h);

  // Midrib & side veins
  ctx.strokeStyle = "rgba(182, 250, 220, 0.35)";
  ctx.lineWidth = 4;
  ctx.beginPath();
  ctx.moveTo(0, h * 0.5);
  ctx.lineTo(w, h * 0.5);
  ctx.stroke();

  ctx.lineWidth = 2;
  for (let i = 1; i <= 5; i++) {
    const x = i * (w / 6);
    ctx.beginPath();
    ctx.moveTo(x, h * 0.5);
    ctx.quadraticCurveTo(x + 28, h * 0.25, x + 64, h * 0.08);
    ctx.stroke();
    ctx.beginPath();
    ctx.moveTo(x, h * 0.5);
    ctx.quadraticCurveTo(x + 28, h * 0.75, x + 64, h * 0.92);
    ctx.stroke();
  }

  ctx.font = 'italic 600 22px Georgia, "Times New Roman", serif';
  ctx.fillStyle = "rgba(218, 255, 238, 0.65)";
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  ctx.fillText("I love you   I love you   I love you", w * 0.5, h * 0.32);
  ctx.fillText("I love you   I love you   I love you", w * 0.5, h * 0.68);

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 4;
  return tex;
}

/**
 * Builds a single cupped, outward-reflexing rose petal geometry pivoted at (0,0,0).
 */
function createRosePetalGeometry(
  width: number,
  height: number,
  cupDepth: number,
  lipCurl: number,
  ruffle: number,
): THREE.BufferGeometry {
  const segX = 16;
  const segY = 20;
  const geo = new THREE.PlaneGeometry(width, height, segX, segY);
  const pos = geo.attributes.position as THREE.BufferAttribute;

  for (let i = 0; i < pos.count; i++) {
    const rawX = pos.getX(i);
    const rawY = pos.getY(i);
    // Normalize u in [-1, 1], v in [0, 1] from base to lip
    const u = rawX / (width * 0.5);
    const v = (rawY + height * 0.5) / height;

    // Heart/spoon rose petal silhouette width profile
    const shapeTaper =
      Math.pow(Math.sin(Math.min(1, v * 0.98) * Math.PI), 0.58) * (0.34 + 0.86 * Math.pow(v, 0.42));
    // Soft rose lip point/notch at top center
    const lipPinch = v > 0.86 ? (1 - 0.14 * Math.pow(Math.abs(u), 1.6)) * (1 + 0.04 * (1 - Math.abs(u))) : 1;

    const x = u * (width * 0.5) * shapeTaper;
    const y = v * height * lipPinch;

    // Cupping inward around bud + reflex curl outward along upper edge
    const cup = cupDepth * (u * u) * Math.sin(v * Math.PI * 0.92);
    const curl = v > 0.58 ? lipCurl * Math.pow((v - 0.58) / 0.42, 2.0) * (1 - 0.25 * u * u) : 0;
    const edgeWave = ruffle * Math.sin(u * Math.PI * 2.1) * Math.pow(v, 1.8);
    // Subtle belly bulge toward camera/outward
    const belly = Math.sin(v * Math.PI) * cupDepth * 0.35;

    const z = cup - belly - curl + edgeWave;
    pos.setXYZ(i, x, y, z);
  }

  geo.computeVertexNormals();
  return geo;
}

/** Builds a curved tapered rose leaflet geometry pivoted at base (0,0,0) pointing along +X. */
function createLeafletGeometry(length: number, width: number): THREE.BufferGeometry {
  const geo = new THREE.PlaneGeometry(length, width, 16, 10);
  const pos = geo.attributes.position as THREE.BufferAttribute;

  for (let i = 0; i < pos.count; i++) {
    const u = (pos.getX(i) + length * 0.5) / length; // 0 base -> 1 tip
    const v = pos.getY(i) / (width * 0.5); // -1 .. 1

    const taper = Math.pow(Math.sin(Math.min(1, u) * Math.PI), 0.72) * (1 - u * 0.18);
    const x = u * length;
    const y = -Math.pow(u, 1.8) * length * 0.18 + Math.abs(v) * width * 0.06 * Math.sin(u * Math.PI);
    const z = v * (width * 0.5) * taper;
    pos.setXYZ(i, x, y, z);
  }

  geo.computeVertexNormals();
  return geo;
}

export function Rose3DCanvas({ progressRef, pointerRef, reduced }: Rose3DCanvasProps) {
  const containerRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const container = containerRef.current;
    if (!container) return;

    const width = Math.max(1, container.clientWidth);
    const height = Math.max(1, container.clientHeight);

    const scene = new THREE.Scene();

    const camera = new THREE.PerspectiveCamera(34, width / height, 0.1, 40);
    camera.position.set(0, 0.9, 6.2);
    camera.lookAt(0, -0.15, 0);

    let renderer: THREE.WebGLRenderer;
    try {
      renderer = new THREE.WebGLRenderer({
        antialias: true,
        alpha: true,
        powerPreference: "high-performance",
      });
    } catch {
      return;
    }

    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    renderer.setSize(width, height, false);
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 1.15;
    renderer.domElement.style.width = "100%";
    renderer.domElement.style.height = "100%";
    renderer.domElement.style.display = "block";
    container.appendChild(renderer.domElement);

    // Velvet studio lighting rig
    scene.add(new THREE.HemisphereLight(0xffdae5, 0x1a0910, 0.95));

    const keyLight = new THREE.DirectionalLight(0xfff1e6, 2.3);
    keyLight.position.set(2.8, 4.4, 4.6);
    scene.add(keyLight);

    const rimLight = new THREE.DirectionalLight(0xff4f7e, 2.1);
    rimLight.position.set(-3.2, 2.4, -3.6);
    scene.add(rimLight);

    const backFill = new THREE.DirectionalLight(0xf6b888, 0.9);
    backFill.position.set(3.0, 1.0, -3.2);
    scene.add(backFill);

    const heartLight = new THREE.PointLight(0xffb48e, 1.6, 3.6);
    heartLight.position.set(0, 0.95, 0.18);
    scene.add(heartLight);

    // Baked textures & shared materials (zero per-frame canvas work!)
    const { colorMap: petalColor, bumpMap: petalBump } = createPetalTextures();
    const leafTex = createLeafTexture();

    const petalMat = new THREE.MeshPhysicalMaterial({
      map: petalColor,
      bumpMap: petalBump,
      bumpScale: 0.022,
      roughness: 0.6,
      metalness: 0,
      sheen: 0.95,
      sheenColor: new THREE.Color(0xff9eb8),
      sheenRoughness: 0.52,
      emissive: new THREE.Color(0x3a0515),
      emissiveIntensity: 0.34,
      side: THREE.DoubleSide,
    });

    const innerPetalMat = petalMat.clone();
    innerPetalMat.color = new THREE.Color(0xffdce6);
    innerPetalMat.emissiveIntensity = 0.48;

    const stemMat = new THREE.MeshStandardMaterial({
      color: 0x2f8760,
      roughness: 0.58,
      metalness: 0.04,
    });

    const leafMat = new THREE.MeshStandardMaterial({
      map: leafTex,
      roughness: 0.52,
      metalness: 0.04,
      side: THREE.DoubleSide,
    });

    // Root rose turntable group
    const roseRoot = new THREE.Group();
    roseRoot.position.set(0, -0.08, 0);
    scene.add(roseRoot);

    const headGroup = new THREE.Group();
    headGroup.position.set(0, 0.52, 0);
    // Slight romantic bow toward the viewer so the layered spiral bud faces forward!
    headGroup.rotation.x = 0.42;
    roseRoot.add(headGroup);

    // Reusable petal geometries across tiers (keeps GPU memory tiny)
    const geoCore = createRosePetalGeometry(0.48, 0.62, 0.24, 0.14, 0.015);
    const geoInner = createRosePetalGeometry(0.68, 0.84, 0.28, 0.22, 0.024);
    const geoMid = createRosePetalGeometry(0.88, 1.0, 0.31, 0.32, 0.032);
    const geoOuter = createRosePetalGeometry(1.06, 1.12, 0.32, 0.42, 0.044);

    interface AnimatedPetal {
      pivot: THREE.Group;
      closedTilt: number;
      openTilt: number;
      start: number;
      end: number;
      baseY: number;
      openRadius: number;
      angle: number;
    }

    const petals: AnimatedPetal[] = [];
    const GOLDEN_ANGLE = 2.399963229728653; // 137.508 deg
    const totalPetals = 24;

    for (let i = 0; i < totalPetals; i++) {
      const f = i / (totalPetals - 1);
      const angle = i * GOLDEN_ANGLE;
      const pivot = new THREE.Group();

      const geo = f < 0.22 ? geoCore : f < 0.48 ? geoInner : f < 0.76 ? geoMid : geoOuter;
      const mesh = new THREE.Mesh(geo, f < 0.32 ? innerPetalMat : petalMat);
      // Local petal starts facing -Z outward when placed around +Z/+X ring
      mesh.rotation.y = Math.PI;
      pivot.add(mesh);

      const closedRadius = 0.05 + f * 0.14;
      const openRadius = 0.07 + Math.pow(f, 1.15) * 0.34;
      const baseY = -f * 0.14 + 0.06;

      pivot.position.set(
        Math.sin(angle) * closedRadius,
        baseY,
        Math.cos(angle) * closedRadius,
      );
      pivot.rotation.order = "YXZ";
      pivot.rotation.y = angle;

      const closedTilt = 0.06 + f * 0.18;
      const openTilt = 0.14 + Math.pow(f, 0.92) * 1.16;
      pivot.rotation.x = closedTilt;

      headGroup.add(pivot);
      petals.push({
        pivot,
        closedTilt,
        openTilt,
        start: 0.04 + f * 0.46,
        end: Math.min(1, 0.46 + f * 0.46),
        baseY,
        openRadius,
        angle,
      });
    }

    // Small receptacle cup underneath the blossom
    const cupGeo = new THREE.SphereGeometry(0.22, 16, 12);
    cupGeo.scale(1, 1.25, 1);
    const cup = new THREE.Mesh(cupGeo, stemMat);
    cup.position.set(0, -0.22, 0);
    headGroup.add(cup);

    // 5 curved botanical sepals hugging the rose hip
    const sepalGeo = createLeafletGeometry(0.68, 0.24);
    const sepals: THREE.Group[] = [];
    for (let i = 0; i < 5; i++) {
      const a = (i / 5) * Math.PI * 2 + 0.2;
      const pivot = new THREE.Group();
      pivot.position.set(Math.sin(a) * 0.16, -0.2, Math.cos(a) * 0.16);
      pivot.rotation.order = "YXZ";
      pivot.rotation.y = a - Math.PI / 2;
      pivot.rotation.z = -1.1;
      const mesh = new THREE.Mesh(sepalGeo, leafMat);
      pivot.add(mesh);
      headGroup.add(pivot);
      sepals.push(pivot);
    }

    // Sweeping curved 3D S-stem
    const stemCurve = new THREE.CatmullRomCurve3([
      new THREE.Vector3(0, 0.34, -0.1),
      new THREE.Vector3(-0.08, -0.35, -0.02),
      new THREE.Vector3(0.08, -1.15, 0.08),
      new THREE.Vector3(-0.06, -2.05, 0.0),
    ]);
    const stemGeo = new THREE.TubeGeometry(stemCurve, 28, 0.055, 10, false);
    const stemMesh = new THREE.Mesh(stemGeo, stemMat);
    roseRoot.add(stemMesh);

    // Two delicate thorns
    const thornGeo = new THREE.ConeGeometry(0.042, 0.15, 8);
    const thorn1 = new THREE.Mesh(thornGeo, stemMat);
    thorn1.position.set(0.05, -0.68, 0.04);
    thorn1.rotation.z = -1.2;
    roseRoot.add(thorn1);

    const thorn2 = new THREE.Mesh(thornGeo, stemMat);
    thorn2.position.set(-0.06, -1.32, 0.07);
    thorn2.rotation.z = 1.2;
    roseRoot.add(thorn2);

    // Two compound leaf sprigs (left & right)
    const leafletMainGeo = createLeafletGeometry(0.95, 0.48);
    const leafletSideGeo = createLeafletGeometry(0.62, 0.34);

    const leftSprig = new THREE.Group();
    leftSprig.position.set(-0.01, -0.82, 0.03);
    leftSprig.rotation.set(0.12, Math.PI + 0.28, -0.22);
    const lMain = new THREE.Mesh(leafletMainGeo, leafMat);
    const lSideA = new THREE.Mesh(leafletSideGeo, leafMat);
    lSideA.position.set(0.24, 0.04, 0.02);
    lSideA.rotation.set(0.15, 0.55, 0.18);
    leftSprig.add(lMain, lSideA);
    roseRoot.add(leftSprig);

    const rightSprig = new THREE.Group();
    rightSprig.position.set(0.05, -1.16, 0.07);
    rightSprig.rotation.set(-0.08, -0.26, -0.28);
    const rMain = new THREE.Mesh(leafletMainGeo, leafMat);
    const rSideA = new THREE.Mesh(leafletSideGeo, leafMat);
    rSideA.position.set(0.24, -0.02, -0.02);
    rSideA.rotation.set(-0.15, -0.58, 0.14);
    rightSprig.add(rMain, rSideA);
    roseRoot.add(rightSprig);

    // Single-draw-call floating golden/blush ambient embers
    const moteCount = 42;
    const motePos = new Float32Array(moteCount * 3);
    const moteCol = new Float32Array(moteCount * 3);
    const cBlush = new THREE.Color(0xff9eb8);
    const cGold = new THREE.Color(0xf8cf9e);
    for (let i = 0; i < moteCount; i++) {
      const r1 = ((i * 9301 + 49297) % 233280) / 233280;
      const r2 = ((i * 2311 + 17891) % 233280) / 233280;
      const r3 = ((i * 5113 + 7717) % 233280) / 233280;
      motePos[i * 3] = (r1 - 0.5) * 4.4;
      motePos[i * 3 + 1] = (r2 - 0.42) * 3.8;
      motePos[i * 3 + 2] = (r3 - 0.5) * 2.6;
      const col = i % 3 === 0 ? cGold : cBlush;
      moteCol[i * 3] = col.r;
      moteCol[i * 3 + 1] = col.g;
      moteCol[i * 3 + 2] = col.b;
    }
    const moteGeo = new THREE.BufferGeometry();
    moteGeo.setAttribute("position", new THREE.BufferAttribute(motePos, 3));
    moteGeo.setAttribute("color", new THREE.BufferAttribute(moteCol, 3));
    const moteMat = new THREE.PointsMaterial({
      size: 0.055,
      vertexColors: true,
      transparent: true,
      opacity: 0.55,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
    });
    const motes = new THREE.Points(moteGeo, moteMat);
    scene.add(motes);

    const applyPose = (elapsed: number, progress: number, tiltX: number, tiltY: number) => {
      for (const p of petals) {
        const t = Math.min(1, Math.max(0, (progress - p.start) / Math.max(0.01, p.end - p.start)));
        const eased = 1 - Math.pow(1 - t, 3);
        p.pivot.rotation.x = p.closedTilt + (p.openTilt - p.closedTilt) * eased;
        const r = 0.05 + (p.openRadius - 0.05) * eased;
        p.pivot.position.set(Math.sin(p.angle) * r, p.baseY, Math.cos(p.angle) * r);
      }

      const sepalGrow = Math.min(1, Math.max(0, (progress - 0.35) / 0.45));
      for (const s of sepals) {
        s.rotation.z = -1.25 + sepalGrow * 0.65;
      }

      const sprigGrow = Math.min(1, Math.max(0, (progress - 0.45) / 0.45));
      const leafScale = 0.01 + 0.99 * (1 - Math.pow(1 - sprigGrow, 3));
      leftSprig.scale.setScalar(leafScale);
      rightSprig.scale.setScalar(leafScale);
      stemMesh.scale.y = Math.max(0.01, Math.min(1, progress * 1.4));

      // Graceful slow turntable + subtle interactive tilt
      const spin = reduced ? 0.25 : elapsed * 0.26;
      roseRoot.rotation.y = spin + tiltX * 0.55;
      headGroup.rotation.x = 0.44 + tiltY * 0.25 + (reduced ? 0 : Math.sin(elapsed * 0.7) * 0.04);
      heartLight.intensity = (0.7 + progress * 1.2) * (reduced ? 1 : 0.92 + Math.sin(elapsed * 1.6) * 0.08);

      motes.rotation.y = reduced ? 0 : elapsed * 0.06;
      moteMat.opacity = reduced ? 0.32 : Math.min(0.58, Math.max(0, (progress - 0.25) * 0.75));
    };

    const onResize = () => {
      const w = Math.max(1, container.clientWidth);
      const h = Math.max(1, container.clientHeight);
      camera.aspect = w / h;
      camera.updateProjectionMatrix();
      renderer.setSize(w, h, false);
      if (reduced) {
        applyPose(0, 1, 0, 0);
        renderer.render(scene, camera);
      }
    };
    window.addEventListener("resize", onResize);

    // Pre-compile shaders so frame 1 is silky smooth
    renderer.compile(scene, camera);

    if (reduced) {
      applyPose(0, 1, 0, 0);
      renderer.render(scene, camera);
    }

    let rafId = 0;
    const startTime = performance.now();
    let curTiltX = 0;
    let curTiltY = 0;

    const animate = (now: number) => {
      const elapsed = (now - startTime) * 0.001;
      const ptr = pointerRef.current;
      const targetX = ptr.active ? ptr.x : 0;
      const targetY = ptr.active ? ptr.y : 0;
      curTiltX += (targetX - curTiltX) * 0.06;
      curTiltY += (targetY - curTiltY) * 0.06;

      applyPose(elapsed, progressRef.current.value, curTiltX, curTiltY);
      renderer.render(scene, camera);
      rafId = window.requestAnimationFrame(animate);
    };

    if (!reduced) {
      rafId = window.requestAnimationFrame(animate);
    }

    return () => {
      if (rafId) window.cancelAnimationFrame(rafId);
      window.removeEventListener("resize", onResize);

      geoCore.dispose();
      geoInner.dispose();
      geoMid.dispose();
      geoOuter.dispose();
      cupGeo.dispose();
      sepalGeo.dispose();
      stemGeo.dispose();
      thornGeo.dispose();
      leafletMainGeo.dispose();
      leafletSideGeo.dispose();
      moteGeo.dispose();

      petalColor.dispose();
      petalBump.dispose();
      leafTex.dispose();

      petalMat.dispose();
      innerPetalMat.dispose();
      stemMat.dispose();
      leafMat.dispose();
      moteMat.dispose();

      renderer.dispose();
      if (renderer.domElement.parentNode === container) {
        container.removeChild(renderer.domElement);
      }
    };
  }, [progressRef, pointerRef, reduced]);

  return (
    <div
      ref={containerRef}
      role="img"
      aria-label="A blooming 3D crimson velvet rose whose petals and leaves are written with repeating I love you text."
      className="h-full w-full"
    />
  );
}
