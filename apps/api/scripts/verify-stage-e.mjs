#!/usr/bin/env node
/**
 * Live M13.5 Stage E verification runner against deployed DuoVerse staging + LiveKit Cloud.
 *
 * Usage (run in your own private terminal — never share secrets in chat):
 *   BETA_SEED_PASSWORD=... node apps/api/scripts/verify-stage-e.mjs
 *
 * Optional flags:
 *   --base-url=https://duoverse-iodt.onrender.com
 *   --skip-livekit-sdk   (skips direct RoomServiceClient checks using apps/api/.env)
 *
 * Security guarantees:
 *  - Never prints passwords, session cookies, CSRF tokens, API keys/secrets, or raw JWTs.
 *  - Cleans up created LiveKit Cloud room and logs out both synthetic sessions in finally.
 */

import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = dirname(fileURLToPath(import.meta.url));
const API_DIR = resolve(__dirname, "..");
const ROOT_DIR = resolve(API_DIR, "..", "..");
const requireFromApi = createRequire(resolve(API_DIR, "package.json"));
const requireFromRoot = createRequire(resolve(ROOT_DIR, "package.json"));

const { io } = requireFromRoot("socket.io-client");
const { RoomServiceClient } = requireFromApi("livekit-server-sdk");

const STAGING_LIVEKIT_URL = "wss://duoverse-staging-qkj1q6on.livekit.cloud";
const EMAIL_A = "beta-a@duoverse.test";
const EMAIL_B = "beta-b@duoverse.test";

const args = process.argv.slice(2);
const baseArg = args.find((a) => a.startsWith("--base-url="));
const BASE_URL = (baseArg ? baseArg.slice("--base-url=".length) : "https://duoverse-iodt.onrender.com").replace(/\/+$/, "");
const SKIP_LK_SDK = args.includes("--skip-livekit-sdk");

function readDotEnvKey(envPath, key) {
  try {
    const raw = readFileSync(envPath, "utf8");
    const re = new RegExp(`^\\s*${key}\\s*=\\s*(.*?)\\s*$`);
    for (const line of raw.split(/\r?\n/)) {
      const m = re.exec(line);
      if (m) return (m[1] ?? "").replace(/^['"]|['"]$/g, "");
    }
  } catch {
    // Ignore missing .env
  }
  return "";
}

function decodeJwtPayload(jwt) {
  const parts = jwt.split(".");
  assert.equal(parts.length, 3, "JWT must have 3 segments");
  const payloadJson = Buffer.from(parts[1], "base64url").toString("utf8");
  return JSON.parse(payloadJson);
}

class CookieClient {
  constructor(origin) {
    this.origin = origin;
    this.cookies = new Map();
  }

  cookieHeader() {
    return Array.from(this.cookies.entries())
      .map(([k, v]) => `${k}=${v}`)
      .join("; ");
  }

  absorbSetCookies(headers) {
    const list =
      typeof headers.getSetCookie === "function"
        ? headers.getSetCookie()
        : headers.get("set-cookie")
          ? [headers.get("set-cookie")]
          : [];
    for (const sc of list) {
      const first = sc.split(";")[0];
      const eq = first.indexOf("=");
      if (eq <= 0) continue;
      const name = first.slice(0, eq).trim();
      const value = first.slice(eq + 1).trim();
      if (!value) {
        this.cookies.delete(name);
      } else {
        this.cookies.set(name, value);
      }
    }
  }

  async req(method, path, { body, origin = this.origin, csrf = this.cookies.get("dv_csrf") } = {}) {
    const headers = {};
    if (origin !== null) headers["Origin"] = origin;
    const cookie = this.cookieHeader();
    if (cookie) headers["Cookie"] = cookie;
    if (body !== undefined) headers["Content-Type"] = "application/json";
    if (csrf !== null && csrf !== undefined && ["POST", "PUT", "PATCH", "DELETE"].includes(method)) {
      headers["X-CSRF-Token"] = csrf;
    }
    const res = await fetch(`${this.origin}${path}`, {
      method,
      headers,
      body: body !== undefined ? JSON.stringify(body) : undefined,
    });
    this.absorbSetCookies(res.headers);
    const text = await res.text();
    let json = null;
    try {
      json = text ? JSON.parse(text) : null;
    } catch {
      json = null;
    }
    return { status: res.status, headers: res.headers, json, text };
  }
}

function assertVideoGrant(video, expectedRoomName) {
  assert.ok(video && typeof video === "object", "JWT must contain video grant object");
  assert.equal(video.room, expectedRoomName, "grant.room mismatch");
  assert.equal(video.roomJoin, true, "grant.roomJoin must be true");
  assert.equal(video.roomCreate, false, "grant.roomCreate must be false");
  assert.equal(video.roomList, false, "grant.roomList must be false");
  assert.equal(video.roomAdmin, false, "grant.roomAdmin must be false");
  assert.equal(video.canPublish, true, "grant.canPublish must be true");
  assert.deepEqual(video.canPublishSources, ["microphone"], "grant.canPublishSources must be ['microphone']");
  assert.equal(video.canPublishData, false, "grant.canPublishData must be false");
  assert.equal(video.canSubscribe, true, "grant.canSubscribe must be true");
  assert.equal(video.roomRecord, false, "grant.roomRecord must be false");
  assert.equal(video.ingressAdmin, false, "grant.ingressAdmin must be false");
  assert.equal(video.agent, false, "grant.agent must be false");
  assert.equal(video.canManageAgentSession, false, "grant.canManageAgentSession must be false");
  assert.equal(video.canUpdateOwnMetadata, false, "grant.canUpdateOwnMetadata must be false");
  assert.equal(video.canSubscribeMetrics, false, "grant.canSubscribeMetrics must be false");
  assert.ok(
    video.canReceiveSensitiveData === undefined ||
      (Array.isArray(video.canReceiveSensitiveData) && video.canReceiveSensitiveData.length === 0),
    "grant.canReceiveSensitiveData must be empty/omitted",
  );
  assert.equal(video.hidden, false, "grant.hidden must be false");
  assert.equal(video.recorder, false, "grant.recorder must be false");
  assert.equal(video.destinationRoom, undefined, "grant.destinationRoom must be omitted");
}

async function waitForSocketConnect(client) {
  return new Promise((resolvePromise, rejectPromise) => {
    const socket = io(`${BASE_URL}/realtime`, {
      transports: ["websocket"],
      reconnection: false,
      timeout: 15_000,
      extraHeaders: {
        Origin: BASE_URL,
        Cookie: client.cookieHeader(),
      },
      auth: {
        contractVersion: "v1",
      },
    });
    const timer = setTimeout(() => {
      socket.disconnect();
      rejectPromise(new Error("Socket.IO websocket connect timeout"));
    }, 16_000);
    socket.once("connect", () => {
      clearTimeout(timer);
      resolvePromise(socket);
    });
    socket.once("connect_error", (err) => {
      clearTimeout(timer);
      socket.disconnect();
      rejectPromise(new Error(`Socket.IO connect_error: ${err.message}`));
    });
  });
}

async function main() {
  const password = process.env.BETA_SEED_PASSWORD ?? "";
  if (!password) {
    console.error("Aborted: BETA_SEED_PASSWORD is required.");
    process.exit(1);
  }

  const results = [];
  const pass = (id, detail) => {
    results.push({ id, status: "PASS", detail });
    console.log(`[PASS] ${id}: ${detail}`);
  };

  const clientA = new CookieClient(BASE_URL);
  const clientB = new CookieClient(BASE_URL);
  let loggedInA = false;
  let loggedInB = false;
  let socketA = null;
  let createdRoomName = null;
  let roomService = null;

  try {
    // 1. CSRF cookie checks
    const csrfA = await clientA.req("GET", "/api/v1/auth/csrf");
    const csrfB = await clientB.req("GET", "/api/v1/auth/csrf");
    assert.equal(csrfA.status, 200);
    assert.equal(csrfB.status, 200);
    const scA = (csrfA.headers.getSetCookie?.() ?? []).join(" | ");
    assert.match(scA, /dv_csrf=/);
    assert.match(scA, /SameSite=Lax/i);
    assert.match(scA, /Secure/i);
    pass("E-01a", "GET /api/v1/auth/csrf issues Secure SameSite=Lax dv_csrf cookie");

    // 2. Login both synthetic verified accounts
    const loginA = await clientA.req("POST", "/api/v1/auth/login", { body: { email: EMAIL_A, password } });
    const loginB = await clientB.req("POST", "/api/v1/auth/login", { body: { email: EMAIL_B, password } });
    assert.equal(loginA.status, 200, `Login A failed: HTTP ${loginA.status} ${loginA.json?.error?.code ?? ""}`);
    assert.equal(loginB.status, 200, `Login B failed: HTTP ${loginB.status} ${loginB.json?.error?.code ?? ""}`);
    loggedInA = true;
    loggedInB = true;

    const uidA = loginA.json?.user?.uid;
    const uidB = loginB.json?.user?.uid;
    assert.ok(uidA && uidB, "Login responses must return player UIDs");
    const loginScA = (loginA.headers.getSetCookie?.() ?? []).join(" | ");
    assert.match(loginScA, /dv_session=[^;]+;.*HttpOnly/i, "dv_session must be HttpOnly");
    pass("E-01b", `Both synthetic beta accounts logged in (${uidA}, ${uidB}); dv_session HttpOnly verified`);

    // 3. Verify active Duo
    const duoRes = await clientA.req("GET", "/api/v1/duo");
    assert.equal(duoRes.status, 200);
    const duoId = duoRes.json?.active?.duoId;
    assert.ok(duoId, "Synthetic accounts must have an active Duo relationship");
    pass("E-01c", `Active Duo confirmed (duoId=${duoId})`);

    // 4. CSRF & Origin enforcement on mutating voice endpoint
    const badOrigin = await clientA.req("POST", `/api/v1/parties/duo:${duoId}/voice-token`, {
      origin: "https://evil.example",
      body: {},
    });
    if (badOrigin.status === 403 && badOrigin.json?.error?.code === "ORIGIN_DENIED") {
      pass("E-01d-origin", "Origin denied (403 ORIGIN_DENIED) enforced on voice-token");
    } else {
      results.push({ id: "E-01d-origin", status: "FAIL", detail: `Expected 403 ORIGIN_DENIED, got HTTP ${badOrigin.status} ${badOrigin.json?.error?.code ?? ""}` });
      console.log(`[FAIL] E-01d-origin: Expected 403 ORIGIN_DENIED, got HTTP ${badOrigin.status} ${badOrigin.json?.error?.code ?? ""}`);
    }
    const badCsrf = await clientA.req("POST", `/api/v1/parties/duo:${duoId}/voice-token`, {
      csrf: "invalid-token",
      body: {},
    });
    assert.equal(badCsrf.status, 403);
    assert.equal(badCsrf.json?.error?.code, "CSRF_INVALID");
    pass("E-01d-csrf", "Invalid CSRF (403 CSRF_INVALID) enforced on voice-token");

    // 5. Socket.IO live WebSocket upgrade check
    socketA = await waitForSocketConnect(clientA);
    assert.equal(socketA.io.engine.transport.name, "websocket");
    pass("E-02", "Socket.IO /realtime connected over WebSocket transport via Render+Caddy");

    // 6. Live mintVoiceToken for BOTH Duo partners + 19-field VideoGrant decode
    const tokA = await clientA.req("POST", `/api/v1/parties/duo:${duoId}/voice-token`, { body: {} });
    assert.equal(
      tokA.status,
      200,
      `mintVoiceToken A failed: HTTP ${tokA.status} ${tokA.json?.error?.code ?? ""} ${tokA.json?.error?.message ?? ""}`,
    );
    const tokB = await clientB.req("POST", `/api/v1/parties/duo:${duoId}/voice-token`, { body: {} });
    assert.equal(
      tokB.status,
      200,
      `mintVoiceToken B failed: HTTP ${tokB.status} ${tokB.json?.error?.code ?? ""} ${tokB.json?.error?.message ?? ""}`,
    );

    assert.equal(tokA.json.url, STAGING_LIVEKIT_URL, `Render returned LIVEKIT_URL=${tokA.json.url} instead of ${STAGING_LIVEKIT_URL}`);
    assert.equal(tokB.json.url, STAGING_LIVEKIT_URL, `Render returned LIVEKIT_URL=${tokB.json.url} instead of ${STAGING_LIVEKIT_URL}`);
    assert.equal(tokA.json.roomType, "duo");
    assert.equal(tokA.json.roomRef, duoId);
    assert.equal(tokA.json.expiresInSeconds, 300);
    assert.equal(tokA.json.startMuted, true);
    assert.equal(tokA.json.roomName, tokB.json.roomName, "Both partners must get same active epoch room");
    assert.equal(tokA.json.roomName, `dv-duo-${duoId}-e${tokA.json.epoch}`);
    createdRoomName = tokA.json.roomName;

    const claimsA = decodeJwtPayload(tokA.json.token);
    const claimsB = decodeJwtPayload(tokB.json.token);
    assert.equal(claimsA.sub, uidA);
    assert.equal(claimsB.sub, uidB);
    assert.equal(claimsA.exp - (claimsA.nbf ?? claimsA.iat), 300, "JWT lifetime must be 300s");
    assert.equal(claimsB.exp - (claimsB.nbf ?? claimsB.iat), 300, "JWT lifetime must be 300s");
    assertVideoGrant(claimsA.video, createdRoomName);
    assertVideoGrant(claimsB.video, createdRoomName);
    pass("E-03", `Minted Duo tokens for ${createdRoomName}; all 19 VideoGrant fields + 300s TTL verified (JWT redacted)`);

    // 7. Unauthorized party / admin / unsigned webhook checks
    const fakeDuo = await clientA.req("POST", "/api/v1/parties/duo:00000000-0000-4000-8000-000000000000/voice-token", {
      body: {},
    });
    assert.ok(fakeDuo.status === 403 || fakeDuo.status === 404, `Expected 403/404, got ${fakeDuo.status}`);
    const adminBlocked = await fetch(`${BASE_URL}/api/v1/admin/voice-revocations/test-id/replay`, {
      method: "POST",
    });
    assert.equal(adminBlocked.status, 404);
    const unsignedWebhook = await fetch(`${BASE_URL}/api/v1/voice/webhook`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: "{}",
    });
    assert.equal(unsignedWebhook.status, 401);
    pass("E-04", `Non-member Duo rejected (${fakeDuo.status}), Caddy admin blocked (404), unsigned webhook rejected (401)`);

    // 8. Optional direct LiveKit Cloud RoomServiceClient checks (room exists, revokeTokenTs window)
    if (!SKIP_LK_SDK) {
      const lkUrl = (process.env.LIVEKIT_URL || readDotEnvKey(resolve(API_DIR, ".env"), "LIVEKIT_URL")).trim();
      const lkKey = (process.env.LIVEKIT_API_KEY || readDotEnvKey(resolve(API_DIR, ".env"), "LIVEKIT_API_KEY")).trim();
      const lkSecret = (process.env.LIVEKIT_API_SECRET || readDotEnvKey(resolve(API_DIR, ".env"), "LIVEKIT_API_SECRET")).trim();

      if (lkUrl !== STAGING_LIVEKIT_URL || !lkKey || !lkSecret) {
        console.log("[SKIP] E-05/E-06: apps/api/.env LIVEKIT_URL is not DuoVerse-Staging or key/secret unset.");
      } else {
        const httpHost = lkUrl.replace(/^wss:\/\//i, "https://").replace(/^ws:\/\//i, "http://");
        roomService = new RoomServiceClient(httpHost, lkKey, lkSecret);

        const rooms = await roomService.listRooms([createdRoomName]);
        assert.ok(rooms.some((r) => r.name === createdRoomName), "Room must exist on LiveKit Cloud");
        pass("E-05", `LiveKit Cloud confirmed room ${createdRoomName} exists (auto-create=false respected)`);

        // Confirm out-of-window revokeTokenTs (>60s) is rejected OR document actual Cloud behavior
        const tooOldTs = BigInt(Math.floor(Date.now() / 1000) - 180);
        try {
          await roomService.removeParticipant(createdRoomName, uidA, { revokeTokenTs: tooOldTs });
          console.log("[INFO] E-06a: Out-of-window revokeTokenTs succeeded (participant not in room or Cloud accepted).");
        } catch (err) {
          const msg = err instanceof Error ? err.message : String(err);
          console.log(`[INFO] E-06a: Out-of-window revokeTokenTs error -> ${msg.slice(0, 120)}`);
        }

        const nowTs = BigInt(Math.floor(Date.now() / 1000));
        try {
          await roomService.removeParticipant(createdRoomName, uidA, { revokeTokenTs: nowTs });
          pass("E-06b", "removeParticipant with current revokeTokenTs succeeded");
        } catch (err) {
          const msg = err instanceof Error ? err.message : String(err);
          if (/not found|does not exist/i.test(msg)) {
            pass("E-06b", "removeParticipant(bigint revokeTokenTs) reached LiveKit Cloud cleanly (participant not joined)");
          } else {
            throw err;
          }
        }
      }
    }

    const failed = results.filter((r) => r.status === "FAIL").length;
    const passed = results.filter((r) => r.status === "PASS").length;
    console.log(`\nStage E automated summary: ${passed} PASS, ${failed} FAIL (0 secrets printed).`);
    console.log("Note: Live audio join/reconnect/eviction requires a WebRTC participant (lk room join or M13.6 livekit-client).");
    if (failed > 0) process.exitCode = 1;
  } finally {
    if (socketA) {
      socketA.disconnect();
    }
    if (roomService && createdRoomName) {
      try {
        await roomService.deleteRoom(createdRoomName);
        console.log(`[CLEANUP] Deleted LiveKit room ${createdRoomName}`);
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        if (!/not found|does not exist/i.test(msg)) {
          console.warn(`[CLEANUP] deleteRoom warning: ${msg.slice(0, 120)}`);
        }
      }
    }
    if (loggedInA) {
      await clientA.req("POST", "/api/v1/auth/logout", { body: {} }).catch(() => {});
    }
    if (loggedInB) {
      await clientB.req("POST", "/api/v1/auth/logout", { body: {} }).catch(() => {});
    }
  }
}

main().catch((err) => {
  const msg = err instanceof Error ? err.message : String(err);
  console.error(`[FAIL] ${msg}`);
  process.exit(1);
});
