"use client";

import * as THREE from "three";

/**
 * Builds a reusable procedural studio light-room environment via PMREMGenerator
 * (warm desk-lamp panel + cool slate rim + dark floor) with 0 KB HDR download.
 * Returns a fresh Texture per renderer so disposal remains isolated and leak-free.
 */
export function createStudioEnvironment(renderer: THREE.WebGLRenderer): {
  envTexture: THREE.Texture;
  dispose: () => void;
} {
  const pmrem = new THREE.PMREMGenerator(renderer);
  pmrem.compileEquirectangularShader();

  const envScene = new THREE.Scene();
  envScene.background = new THREE.Color(0x0e1014);

  // Overhead warm desk-lamp softbox
  const warmGeo = new THREE.PlaneGeometry(8, 8);
  const warmMat = new THREE.MeshBasicMaterial({
    color: new THREE.Color(0xffe0b2).multiplyScalar(2.1),
    side: THREE.DoubleSide,
  });
  const warmPanel = new THREE.Mesh(warmGeo, warmMat);
  warmPanel.position.set(4.5, 6, 3.5);
  warmPanel.lookAt(0, 0, 0);
  envScene.add(warmPanel);

  // Subtle cool teal rim strip opposite key light
  const coolGeo = new THREE.PlaneGeometry(10, 3);
  const coolMat = new THREE.MeshBasicMaterial({
    color: new THREE.Color(0x4dd0c4).multiplyScalar(1.15),
    side: THREE.DoubleSide,
  });
  const coolPanel = new THREE.Mesh(coolGeo, coolMat);
  coolPanel.position.set(-5.5, 3.5, -4);
  coolPanel.lookAt(0, 0, 0);
  envScene.add(coolPanel);

  // Soft ivory top fill card for clean metallic specular roll-off
  const fillGeo = new THREE.PlaneGeometry(9, 9);
  const fillMat = new THREE.MeshBasicMaterial({
    color: new THREE.Color(0xf4f2ec).multiplyScalar(0.55),
    side: THREE.DoubleSide,
  });
  const fillPanel = new THREE.Mesh(fillGeo, fillMat);
  fillPanel.position.set(-1, 8, 2);
  fillPanel.lookAt(0, 0, 0);
  envScene.add(fillPanel);

  // Warm brass floor bounce accent
  const bounceGeo = new THREE.PlaneGeometry(12, 12);
  const bounceMat = new THREE.MeshBasicMaterial({
    color: new THREE.Color(0x28211b),
    side: THREE.DoubleSide,
  });
  const bounce = new THREE.Mesh(bounceGeo, bounceMat);
  bounce.rotation.x = -Math.PI / 2;
  bounce.position.y = -4;
  envScene.add(bounce);

  const renderTarget = pmrem.fromScene(envScene, 0.04);

  // Dispose temporary studio geometry/materials immediately
  warmGeo.dispose();
  warmMat.dispose();
  coolGeo.dispose();
  coolMat.dispose();
  fillGeo.dispose();
  fillMat.dispose();
  bounceGeo.dispose();
  bounceMat.dispose();
  pmrem.dispose();

  return {
    envTexture: renderTarget.texture,
    dispose: () => {
      renderTarget.dispose();
    },
  };
}
