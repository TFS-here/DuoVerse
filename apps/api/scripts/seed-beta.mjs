#!/usr/bin/env node
/**
 * Safe, idempotent synthetic beta account seeder for DuoVerse staging/closed-beta.
 *
 * Usage (run in your own private terminal — never pass passwords in chat):
 *   BETA_SEED_PASSWORD=... node apps/api/scripts/seed-beta.mjs --confirm-staging
 *   Optional flag: --reset-password  (updates existing beta accounts' password hash)
 *
 * Guarantees:
 *  - Zero hardcoded passwords or secrets in source code.
 *  - Never prints DATABASE_URL, passwords, or hashes.
 *  - Refuses to run without --confirm-staging.
 *  - Never alters an existing user's immutable UID or resets an existing Duo's voiceEpoch.
 */

import { randomBytes } from "node:crypto";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = dirname(fileURLToPath(import.meta.url));
const API_DIR = resolve(__dirname, "..");
const requireFromApi = createRequire(resolve(API_DIR, "package.json"));

const { PrismaClient } = requireFromApi("@prisma/client");
const { hash } = requireFromApi("@node-rs/argon2");

const UID_ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
const ARGON2ID_OPTIONS = {
  algorithm: 2, // Argon2id
  memoryCost: 19_456,
  timeCost: 2,
  parallelism: 1,
};

const BETA_ACCOUNTS = [
  {
    email: "beta-a@duoverse.test",
    nickname: "BetaAlpha",
    birthDate: new Date("1998-05-15T00:00:00.000Z"),
    avatarJson: {
      bg: "#3D3178",
      skin: "#C68642",
      hair: "#241936",
      outfit: "#8B6DF0",
      hairStyle: "short",
      accessory: "none",
    },
  },
  {
    email: "beta-b@duoverse.test",
    nickname: "BetaBravo",
    birthDate: new Date("1999-08-20T00:00:00.000Z"),
    avatarJson: {
      bg: "#4A2C6B",
      skin: "#E0AC69",
      hair: "#1F1630",
      outfit: "#E882B4",
      hairStyle: "long",
      accessory: "none",
    },
  },
];

function generatePlayerUid() {
  const bytes = randomBytes(8);
  let chars = "";
  for (let i = 0; i < 8; i += 1) {
    const byte = bytes[i] ?? 0;
    chars += UID_ALPHABET[byte % UID_ALPHABET.length] ?? "A";
  }
  return `DV-${chars.slice(0, 4)}-${chars.slice(4, 8)}`;
}

function orderUidPair(a, b) {
  return a < b ? [a, b] : [b, a];
}

function readDatabaseUrlFromDotEnv(envPath) {
  try {
    const raw = readFileSync(envPath, "utf8");
    for (const line of raw.split(/\r?\n/)) {
      const match = /^\s*DATABASE_URL\s*=\s*(.+?)\s*$/.exec(line);
      if (match && match[1]) {
        return match[1].replace(/^['"]|['"]$/g, "");
      }
    }
  } catch {
    // Ignore missing .env file
  }
  return "";
}

async function main() {
  const args = new Set(process.argv.slice(2));
  if (!args.has("--confirm-staging")) {
    console.error("Aborted: pass --confirm-staging to seed synthetic staging beta accounts.");
    process.exit(1);
  }
  const resetPassword = args.has("--reset-password");

  const password = process.env.BETA_SEED_PASSWORD ?? "";
  if (password.length < 12) {
    console.error("Aborted: BETA_SEED_PASSWORD must be set and at least 12 characters long.");
    process.exit(1);
  }

  const databaseUrl =
    process.env.DATABASE_URL?.trim() || readDatabaseUrlFromDotEnv(resolve(API_DIR, ".env"));
  if (!databaseUrl || (!databaseUrl.startsWith("postgresql://") && !databaseUrl.startsWith("postgres://"))) {
    console.error("Aborted: valid DATABASE_URL not found in environment or apps/api/.env.");
    process.exit(1);
  }

  const prisma = new PrismaClient({
    datasources: { db: { url: databaseUrl } },
  });

  try {
    const now = new Date();
    const passwordHash = await hash(password, ARGON2ID_OPTIONS);
    const results = [];

    for (const spec of BETA_ACCOUNTS) {
      const existing = await prisma.user.findUnique({
        where: { email: spec.email },
        select: { id: true, uid: true, nickname: true, email: true, emailVerifiedAt: true },
      });

      if (existing) {
        await prisma.$transaction(async (tx) => {
          await tx.user.update({
            where: { id: existing.id },
            data: {
              emailVerifiedAt: existing.emailVerifiedAt ?? now,
              onboardingCompletedAt: now,
              suspendedAt: null,
              suspendedUntil: null,
              restrictedScope: null,
              restrictedUntil: null,
            },
          });
          await tx.userPrivacySettings.upsert({
            where: { userUid: existing.uid },
            create: {
              userUid: existing.uid,
              findableByNickname: true,
              friendRequestPolicy: "everyone",
              showOnlineStatus: true,
              readReceipts: true,
            },
            update: {},
          });
          if (resetPassword) {
            await tx.credential.upsert({
              where: { userId: existing.id },
              create: { userId: existing.id, passwordHash, passwordUpdatedAt: now },
              update: { passwordHash, passwordUpdatedAt: now },
            });
          } else {
            const cred = await tx.credential.findUnique({ where: { userId: existing.id } });
            if (!cred) {
              await tx.credential.create({
                data: { userId: existing.id, passwordHash, passwordUpdatedAt: now },
              });
            }
          }
        });
        results.push({ ...existing, created: false, passwordUpdated: resetPassword });
        continue;
      }

      const created = await prisma.$transaction(async (tx) => {
        let uid = generatePlayerUid();
        for (let attempt = 0; attempt < 5; attempt += 1) {
          const taken = await tx.user.findUnique({ where: { uid }, select: { id: true } });
          if (!taken) break;
          uid = generatePlayerUid();
        }
        const user = await tx.user.create({
          data: {
            uid,
            email: spec.email,
            role: "player",
            nickname: spec.nickname,
            bio: "Synthetic closed-beta test account.",
            coverId: "cosmic-orbits",
            avatarJson: spec.avatarJson,
            birthDate: spec.birthDate,
            emailVerifiedAt: now,
            onboardingCompletedAt: now,
            credential: {
              create: {
                passwordHash,
                passwordUpdatedAt: now,
              },
            },
            privacySettings: {
              create: {
                findableByNickname: true,
                friendRequestPolicy: "everyone",
                showOnlineStatus: true,
                readReceipts: true,
              },
            },
          },
          select: { id: true, uid: true, nickname: true, email: true },
        });
        return user;
      });
      results.push({ ...created, created: true, passwordUpdated: true });
    }

    const [userA, userB] = results;
    const [lowUid, highUid] = orderUidPair(userA.uid, userB.uid);

    const existingFriendship = await prisma.friendship.findUnique({
      where: { userLowUid_userHighUid: { userLowUid: lowUid, userHighUid: highUid } },
      select: { id: true },
    });
    let friendshipCreated = false;
    if (!existingFriendship) {
      await prisma.friendship.create({
        data: { userLowUid: lowUid, userHighUid: highUid },
      });
      friendshipCreated = true;
    }

    // Remove any mutual block rows so synthetic pair can immediately chat/duo-test.
    await prisma.blockRelationship.deleteMany({
      where: {
        OR: [
          { blockerUid: userA.uid, blockedUid: userB.uid },
          { blockerUid: userB.uid, blockedUid: userA.uid },
        ],
      },
    });

    const duoResult = await prisma.$transaction(async (tx) => {
      const existingActive = await tx.duoRelationship.findFirst({
        where: { userLowUid: lowUid, userHighUid: highUid, active: true },
        select: { id: true, active: true, voiceEpoch: true },
      });
      if (existingActive) {
        return { ...existingActive, created: false };
      }

      const slots = await tx.duoActiveSlot.findMany({
        where: { userUid: { in: [lowUid, highUid] } },
        select: { userUid: true, duoId: true },
      });
      if (slots.length > 0) {
        return { id: null, active: false, voiceEpoch: null, created: false, skippedDueToOtherDuo: true };
      }

      const duo = await tx.duoRelationship.create({
        data: {
          userLowUid: lowUid,
          userHighUid: highUid,
          active: true,
          streakDays: 0,
          voiceEpoch: 1,
        },
        select: { id: true, active: true, voiceEpoch: true },
      });
      await tx.duoActiveSlot.createMany({
        data: [
          { userUid: lowUid, duoId: duo.id },
          { userUid: highUid, duoId: duo.id },
        ],
      });
      return { ...duo, created: true };
    });

    console.log(
      JSON.stringify(
        {
          ok: true,
          userA: { email: userA.email, uid: userA.uid, nickname: userA.nickname, created: userA.created },
          userB: { email: userB.email, uid: userB.uid, nickname: userB.nickname, created: userB.created },
          friendshipCreated,
          duo: duoResult,
        },
        null,
        2,
      ),
    );
  } finally {
    await prisma.$disconnect();
  }
}

main().catch((err) => {
  // Never print raw Prisma error strings that might include URL details.
  const msg = err instanceof Error ? err.name : "UnknownError";
  const code = err && typeof err === "object" && "code" in err ? String(err.code) : "";
  console.error(`Seed failed (${msg}${code ? `:${code}` : ""}).`);
  process.exit(1);
});
