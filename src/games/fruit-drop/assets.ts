"use client";

import { createCuteFruitAssetBank, type CuteFruitBank } from "./cute-fruits";

export type FruitAssetBank = CuteFruitBank;

/**
 * Loads the adorable stylized procedural 3D fruit library ("Orchard Cuties"):
 * zero external downloads, instant startup, crisp 60fps.
 */
export async function loadFruitAssetBank(_anisotropy = 8): Promise<FruitAssetBank> {
  void _anisotropy;
  return createCuteFruitAssetBank();
}
