"use client";

import RAPIER from "@dimforge/rapier2d-compat";
import {
  computeMovingRailX,
  FRUIT_DROP_WORLD,
  type FruitDropLevelSpec,
  type FruitId,
  type FruitModifier,
  type GeneratedFruitNode,
} from "../../../packages/game-engines/src/fruit-drop.ts";

/**
 * Fixed-step 2D XY physics simulation powered by `@dimforge/rapier2d-compat`.
 * Fruits hang on the upper rack, roll realistically down the sloped walnut/brass chutes,
 * and once they reach the mouth of the compact 4-slot glass vessel (`inTray = true`)
 * they are captured out of Rapier so strict slot-order & adjacent-pair juice rules apply cleanly.
 */

export interface SimFruitBody {
  id: string;
  fruitId: FruitId;
  radius: number;
  modifier: FruitModifier;
  iceHitsRemaining: number;
  ropePartnerId: string | null;
  mysteryHidden: boolean;
  released: boolean;
  inTray: boolean;
  matching: boolean;
  removed: boolean;
  body: RAPIER.RigidBody | null;
  collider: RAPIER.Collider | null;
  prevX: number;
  prevY: number;
  prevAngle: number;
  currX: number;
  currY: number;
  currAngle: number;
}

export interface MovingRailBody {
  specIdx: number;
  body: RAPIER.RigidBody;
  x: number;
  y: number;
}

export interface PhysicsContactCallback {
  onWallClack: (speed: number) => void;
  onMysteryReveal: (fruit: SimFruitBody) => void;
}

const FIXED_STEP = 1 / 60;
const GRAVITY_Y = -12.6;

let rapierReadyPromise: Promise<void> | null = null;

export function ensureRapierReady(): Promise<void> {
  if (!rapierReadyPromise) {
    rapierReadyPromise = RAPIER.init();
  }
  return rapierReadyPromise;
}

export class FruitDropPhysicsWorld {
  readonly world: RAPIER.World;
  readonly eventQueue: RAPIER.EventQueue;
  readonly fruits = new Map<string, SimFruitBody>();
  readonly colliderToFruitId = new Map<number, string>();
  readonly movingRails: MovingRailBody[] = [];
  private accumulator = 0;
  private simTimeSec = 0;
  private levelSpec: FruitDropLevelSpec;

  constructor(spec: FruitDropLevelSpec, nodes: GeneratedFruitNode[]) {
    this.levelSpec = spec;
    this.world = new RAPIER.World({ x: 0, y: GRAVITY_Y });
    this.eventQueue = new RAPIER.EventQueue(true);

    this.buildStaticFunnel(spec);
    this.buildMovingRails(spec);
    this.spawnFruits(nodes);
  }

  private addSegmentWall(x1: number, y1: number, x2: number, y2: number, thickness: number): void {
    const dx = x2 - x1;
    const dy = y2 - y1;
    const len = Math.hypot(dx, dy);
    if (len < 0.01) return;
    const angle = Math.atan2(dy, dx);
    const body = this.world.createRigidBody(
      RAPIER.RigidBodyDesc.fixed()
        .setTranslation((x1 + x2) / 2, (y1 + y2) / 2)
        .setRotation(angle),
    );
    this.world.createCollider(
      RAPIER.ColliderDesc.cuboid(len / 2, thickness / 2)
        .setFriction(0.24)
        .setRestitution(0.22),
      body,
    );
  }

  private buildStaticFunnel(spec: FruitDropLevelSpec): void {
    const { halfWidth, pitHalfWidth, pitFloorY, pitMouthY, topY } = FRUIT_DROP_WORLD;

    // Outer left/right safety walls
    this.addSegmentWall(-halfWidth - 0.14, topY, -halfWidth - 0.14, 0.72, 0.28);
    this.addSegmentWall(halfWidth + 0.14, topY, halfWidth + 0.14, 0.72, 0.28);

    // Tapered funnel walls guiding every rolling fruit straight into the 4-slot glass vessel mouth
    this.addSegmentWall(-halfWidth, 0.72, -pitHalfWidth, pitMouthY, 0.22);
    this.addSegmentWall(halfWidth, 0.72, pitHalfWidth, pitMouthY, 0.22);

    // Safety bottom catch floor beneath vessel mouth (fruits are normally captured at mouth Y first)
    this.addSegmentWall(-pitHalfWidth - 0.2, pitFloorY - 0.12, pitHalfWidth + 0.2, pitFloorY - 0.12, 0.24);

    // Level-specific sloped ramps
    for (const ramp of spec.ramps) {
      this.addSegmentWall(ramp.x1, ramp.y1, ramp.x2, ramp.y2, ramp.thickness);
    }

    // Round brass bumper pegs
    for (const peg of spec.pegs) {
      const body = this.world.createRigidBody(
        RAPIER.RigidBodyDesc.fixed().setTranslation(peg.x, peg.y),
      );
      this.world.createCollider(
        RAPIER.ColliderDesc.ball(peg.radius).setRestitution(0.45).setFriction(0.18),
        body,
      );
    }
  }

  private buildMovingRails(spec: FruitDropLevelSpec): void {
    spec.movingRails.forEach((rail, specIdx) => {
      const body = this.world.createRigidBody(
        RAPIER.RigidBodyDesc.kinematicPositionBased().setTranslation(rail.baseX, rail.y),
      );
      this.world.createCollider(
        RAPIER.ColliderDesc.cuboid(rail.halfWidth, rail.halfHeight)
          .setFriction(0.22)
          .setRestitution(0.32),
        body,
      );
      this.movingRails.push({ specIdx, body, x: rail.baseX, y: rail.y });
    });
  }

  private spawnFruits(nodes: GeneratedFruitNode[]): void {
    for (const n of nodes) {
      const body = this.world.createRigidBody(
        RAPIER.RigidBodyDesc.fixed().setTranslation(n.x, n.y),
      );
      const collider = this.world.createCollider(
        RAPIER.ColliderDesc.ball(n.radius)
          .setRestitution(0.28)
          .setFriction(0.28)
          .setActiveEvents(RAPIER.ActiveEvents.COLLISION_EVENTS),
        body,
      );
      this.colliderToFruitId.set(collider.handle, n.id);
      this.fruits.set(n.id, {
        id: n.id,
        fruitId: n.fruitId,
        radius: n.radius,
        modifier: n.modifier,
        iceHitsRemaining: n.iceHitsRemaining,
        ropePartnerId: n.ropePartnerId,
        mysteryHidden: n.mysteryHidden,
        released: false,
        inTray: false,
        matching: false,
        removed: false,
        body,
        collider,
        prevX: n.x,
        prevY: n.y,
        prevAngle: 0,
        currX: n.x,
        currY: n.y,
        currAngle: 0,
      });
    }
  }

  /** Directly places a restored Undo fruit into the vessel without a Rapier body. */
  placeRestoredInTray(id: string, x: number, y: number): void {
    const f = this.fruits.get(id);
    if (!f || f.removed) return;
    if (f.collider) this.colliderToFruitId.delete(f.collider.handle);
    if (f.body) this.world.removeRigidBody(f.body);
    f.body = null;
    f.collider = null;
    f.released = true;
    f.inTray = true;
    f.mysteryHidden = false;
    f.iceHitsRemaining = 0;
    f.prevX = x;
    f.prevY = y;
    f.currX = x;
    f.currY = y;
    f.prevAngle = 0;
    f.currAngle = 0;
  }

  /** Captures a falling fruit out of Rapier once it enters the 4-slot glass vessel mouth. */
  captureIntoTray(id: string): SimFruitBody | null {
    const f = this.fruits.get(id);
    if (!f || f.removed || f.inTray || f.matching) return null;
    if (f.collider) this.colliderToFruitId.delete(f.collider.handle);
    if (f.body) this.world.removeRigidBody(f.body);
    f.body = null;
    f.collider = null;
    f.released = true;
    f.inTray = true;
    f.mysteryHidden = false;
    return f;
  }

  /** Converts a stuck hanging fruit into a dynamic rigid body with a crisp flick impulse. */
  releaseFruit(id: string, sideBias: number): SimFruitBody | null {
    const f = this.fruits.get(id);
    if (!f || f.released || f.removed || f.matching || !f.body || !f.collider) return null;

    const pos = f.body.translation();
    this.world.removeRigidBody(f.body);
    this.colliderToFruitId.delete(f.collider.handle);

    const dynBody = this.world.createRigidBody(
      RAPIER.RigidBodyDesc.dynamic()
        .setTranslation(pos.x, pos.y)
        .setLinearDamping(0.22)
        .setAngularDamping(0.32),
    );
    const dynCol = this.world.createCollider(
      RAPIER.ColliderDesc.ball(f.radius)
        .setDensity(1.0)
        .setRestitution(0.26)
        .setFriction(0.26)
        .setActiveEvents(RAPIER.ActiveEvents.COLLISION_EVENTS),
      dynBody,
    );

    const knockX = sideBias * 0.4 + (Math.random() - 0.5) * 0.2;
    dynBody.setLinvel({ x: knockX, y: -1.35 }, true);
    dynBody.setAngvel(sideBias * -4.0, true);

    f.body = dynBody;
    f.collider = dynCol;
    f.released = true;
    f.prevX = pos.x;
    f.prevY = pos.y;
    f.currX = pos.x;
    f.currY = pos.y;
    f.prevAngle = 0;
    f.currAngle = 0;
    this.colliderToFruitId.set(dynCol.handle, f.id);
    return f;
  }

  /** Shuffles only unreleased rack fruit types so fruits already inside the 4-slot tray never shift unfairly. */
  shuffleFruitTypes(): void {
    const active = [...this.fruits.values()].filter(
      (f) => !f.removed && !f.matching && !f.inTray && !f.released,
    );
    const types = active.map((f) => f.fruitId);
    for (let i = types.length - 1; i > 0; i -= 1) {
      const j = Math.floor(Math.random() * (i + 1));
      const tmp = types[i]!;
      types[i] = types[j]!;
      types[j] = tmp;
    }
    active.forEach((f, idx) => {
      f.fruitId = types[idx]!;
    });
  }

  /** Permanently removes a fruit rigid body (if still in Rapier) and marks it removed. */
  removeFruit(id: string): void {
    const f = this.fruits.get(id);
    if (!f || f.removed) return;
    f.removed = true;
    if (f.collider) this.colliderToFruitId.delete(f.collider.handle);
    if (f.body) this.world.removeRigidBody(f.body);
    f.body = null;
    f.collider = null;
  }

  /** Freezes a matching fruit briefly while the juice splash animation plays. */
  freezeForMatch(id: string): void {
    const f = this.fruits.get(id);
    if (!f || f.removed) return;
    f.matching = true;
    if (f.collider) this.colliderToFruitId.delete(f.collider.handle);
    if (f.body) this.world.removeRigidBody(f.body);
    f.body = null;
    f.collider = null;
  }

  /** Fixed-step update returning interpolation factor `alpha` in [0, 1). */
  step(deltaSec: number, callbacks?: PhysicsContactCallback): number {
    this.accumulator += Math.min(deltaSec, 0.1);

    while (this.accumulator >= FIXED_STEP) {
      this.simTimeSec += FIXED_STEP;

      for (const railBody of this.movingRails) {
        const spec = this.levelSpec.movingRails[railBody.specIdx]!;
        const nx = computeMovingRailX(spec, this.simTimeSec);
        railBody.x = nx;
        railBody.body.setNextKinematicTranslation({ x: nx, y: railBody.y });
      }

      this.world.step(this.eventQueue);

      for (const f of this.fruits.values()) {
        if (f.removed || !f.released || f.inTray || f.matching || !f.body) continue;
        f.prevX = f.currX;
        f.prevY = f.currY;
        f.prevAngle = f.currAngle;
        const t = f.body.translation();
        f.currX = t.x;
        f.currY = t.y;
        f.currAngle = f.body.rotation();

        if (f.mysteryHidden && f.currY < 0.7) {
          f.mysteryHidden = false;
          callbacks?.onMysteryReveal(f);
        }
      }

      if (callbacks) {
        this.eventQueue.drainCollisionEvents((hA, hB, started) => {
          if (!started) return;
          const idA = this.colliderToFruitId.get(hA);
          const idB = this.colliderToFruitId.get(hB);
          const fA = idA ? this.fruits.get(idA) : undefined;
          const fB = idB ? this.fruits.get(idB) : undefined;
          if (fA?.released && fA.mysteryHidden) {
            fA.mysteryHidden = false;
            callbacks.onMysteryReveal(fA);
          }
          if (fB?.released && fB.mysteryHidden) {
            fB.mysteryHidden = false;
            callbacks.onMysteryReveal(fB);
          }
          const active = fA?.released ? fA : fB?.released ? fB : undefined;
          if (active?.body) {
            const v = active.body.linvel();
            callbacks.onWallClack(Math.hypot(v.x, v.y));
          }
        });
      }

      this.accumulator -= FIXED_STEP;
    }

    return this.accumulator / FIXED_STEP;
  }

  /** Returns falling fruits that just entered the mouth of the 4-slot glass vessel. */
  getTrayEntryCandidates(): SimFruitBody[] {
    const out: SimFruitBody[] = [];
    for (const f of this.fruits.values()) {
      if (!f.released || f.inTray || f.removed || f.matching) continue;
      if (f.currY <= FRUIT_DROP_WORLD.pitMouthY + 0.14) {
        out.push(f);
      }
    }
    return out.sort((a, b) => a.currY - b.currY);
  }

  /** Finds a matching pair, preferring to rescue a fruit already waiting inside the 4-slot vessel. */
  findAnyRemainingPair(trayIds: readonly string[] = []): [SimFruitBody, SimFruitBody] | null {
    const candidates = [...this.fruits.values()].filter((f) => !f.removed && !f.matching);

    // Priority 1: match any fruit currently trapped inside the 4-slot tray!
    for (const tid of trayIds) {
      const trayFruit = this.fruits.get(tid);
      if (!trayFruit || trayFruit.removed || trayFruit.matching) continue;
      const partner = candidates.find(
        (c) => c.id !== trayFruit.id && c.fruitId === trayFruit.fruitId,
      );
      if (partner) return [trayFruit, partner];
    }

    // Priority 2: any matching pair left on the board
    const byType = new Map<FruitId, SimFruitBody>();
    for (const f of candidates) {
      const existing = byType.get(f.fruitId);
      if (existing) return [existing, f];
      byType.set(f.fruitId, f);
    }
    return null;
  }

  free(): void {
    this.eventQueue.free();
    this.world.free();
  }
}
