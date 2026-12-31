import { Injectable } from "@nestjs/common";
import { Prisma } from "@prisma/client";
import type { GameId } from "@duoverse/contracts";
import { RedisService } from "../cache/redis.service";
import { PrismaService } from "../database/prisma.service";
import { fromDbGameId, toDbGameId } from "../games/games.constants";
import {
  buildEmbeddedIdempotencyKey,
  CONTROL_DISCONNECT_CHANNEL,
  MATCHMAKING_SCAN_WINDOW,
  MAX_ROOM_RECORD_BYTES,
  REDIS_KEYS,
} from "./realtime.constants";
import type {
  CasSaveRoomInput,
  CasSaveRoomResult,
  CasTimerOp,
  ClearRevocationIntentResult,
  ControlDisconnectEvent,
  CreateRoomResult,
  DistributedTimerJob,
  DistributedTimerType,
  FinalizeVoiceIssuanceResult,
  QueueEnqueueResult,
  RealtimeKvStore,
  ReserveVoiceIssuanceResult,
  RevokeRoomVoiceOnlyResult,
  RoomInviteRecord,
  RoomInviteRepository,
  RoomVoiceRevocationIntent,
  ServerRoomRecord,
  VoiceRevocationEventType,
} from "./realtime.types";

/**
 * IMPORTANT ARCHITECTURAL GUARANTEE & LIMITATION:
 * Redis Lua scripts execute single-threadedly WITHOUT interleaving, but Redis does NOT
 * automatically roll back earlier writes if a later command errors or hits OOM.
 *
 * Therefore:
 *   1. ALL authoritative room state (`room`, `version`, `timerIntents`, bounded
 *      `idempotencyRecords`) lives inside ONE JSON value under `dv:room:<code>`.
 *   2. ALL input/type/size/JSON validations run BEFORE the single authoritative `SET`.
 *   3. Derived scheduling-index keys (`dv:timers:due`, `dv:timers:room:...`, `dv:timers:job:...`)
 *      are updated inside `pcall` AFTER the authoritative `SET` succeeds. If an index write
 *      fails (e.g. OOM or WRONGTYPE), the authoritative record remains 100% intact and the
 *      idempotent reconciliation worker rebuilds the missing ZSET entry later.
 *
 * TOPOLOGY NOTE: Touches keys outside one hash slot (`dv:timers:due`, `dv:user:room:...`).
 * Safe on standalone Redis & Sentinel primary-replica. NOT Redis Cluster compatible as written.
 */
const TIMER_INDEX_HELPERS = `
local ALLOWED_TYPES = {
  countdown = true,
  turn_timeout = true,
  memory_mismatch = true,
  disconnect_grace = true,
  bot_move = true,
}

local function key_type_is(key, expected)
  local t = redis.call("TYPE", key).ok
  return t == "none" or t == expected
end

local function validate_timer_ops_json(opsJson)
  if not opsJson or string.len(opsJson) == 0 then
    return true, nil
  end
  local ok, ops = pcall(cjson.decode, opsJson)
  if not ok or type(ops) ~= "table" then
    return false, nil
  end
  for _, item in ipairs(ops) do
    if type(item) ~= "table" or not ALLOWED_TYPES[item.type] then
      return false, nil
    end
    if item.op == "schedule" then
      if type(item.job) ~= "table" then return false, nil end
      if type(item.job.jobId) ~= "string" or string.len(item.job.jobId) == 0 then return false, nil end
      if type(item.job.dueAtMs) ~= "number" then return false, nil end
      if type(item.ttlSeconds) ~= "number" or item.ttlSeconds <= 0 then return false, nil end
    elseif item.op ~= "cancel" then
      return false, nil
    end
  end
  return true, ops
end

local function sync_timer_index(dueZset, roomCode, ops)
  if not ops then
    return true, nil
  end
  if not key_type_is(dueZset, "zset") then
    return false, "WRONG_TYPE_ZSET"
  end
  for _, item in ipairs(ops) do
    local pointerKey = "dv:timers:room:" .. roomCode .. ":" .. item.type
    if not key_type_is(pointerKey, "string") then
      return false, "WRONG_TYPE_POINTER"
    end
    local ok, err = pcall(function()
      local oldJobId = redis.call("GET", pointerKey)
      if item.op == "cancel" then
        if oldJobId then
          redis.call("ZREM", dueZset, oldJobId)
          redis.call("DEL", "dv:timers:job:" .. oldJobId)
          redis.call("DEL", pointerKey)
        end
      elseif item.op == "schedule" then
        local job = item.job
        local jobKey = "dv:timers:job:" .. job.jobId
        if not key_type_is(jobKey, "string") then
          error("WRONG_TYPE_JOB")
        end
        if oldJobId and oldJobId ~= job.jobId then
          redis.call("ZREM", dueZset, oldJobId)
          redis.call("DEL", "dv:timers:job:" .. oldJobId)
        end
        redis.call("SET", pointerKey, job.jobId, "EX", math.floor(item.ttlSeconds))
        redis.call("SET", jobKey, cjson.encode(job), "EX", math.floor(item.ttlSeconds))
        redis.call("ZADD", dueZset, job.dueAtMs, job.jobId)
      end
    end)
    if not ok then
      return false, tostring(err)
    end
  end
  return true, nil
end
`;

const CREATE_ROOM_IF_ABSENT_LUA =
  TIMER_INDEX_HELPERS +
  `
local roomKey = KEYS[1]
local dueZset = KEYS[2]
local roomCode = ARGV[1]
local roomJson = ARGV[2]
local roomTtlSeconds = tonumber(ARGV[3])
local maxBytes = tonumber(ARGV[4])
local timerOpsJson = ARGV[5]

if not roomTtlSeconds or roomTtlSeconds <= 0 or not maxBytes or maxBytes <= 0 then
  return {-2}
end
if #roomJson > maxBytes then
  return {-1}
end
if not key_type_is(roomKey, "string") then
  return {-3}
end
local jsonOk = pcall(cjson.decode, roomJson)
if not jsonOk then
  return {-2}
end
local opsOk, ops = validate_timer_ops_json(timerOpsJson)
if not opsOk then
  return {-2}
end

-- Single authoritative write (embeds initial timerIntents).
local created = redis.call("SET", roomKey, roomJson, "EX", math.floor(roomTtlSeconds), "NX")
if not created then
  return {0}
end

-- Derived scheduling index update (best-effort inside pcall; reconciled if degraded).
local idxOk, idxErr = sync_timer_index(dueZset, roomCode, ops)
if not idxOk then
  return {2, idxErr or "INDEX_DEGRADED"}
end
return {1}
`;

const CAS_SAVE_ROOM_LUA =
  TIMER_INDEX_HELPERS +
  `
local roomKey = KEYS[1]
local dueZset = KEYS[2]
local pendingSetKey = KEYS[3]
local expectedVersion = tonumber(ARGV[1])
local nextRoomJson = ARGV[2]
local roomTtlSeconds = tonumber(ARGV[3])
local maxBytes = tonumber(ARGV[4])
local deleteRoom = ARGV[5] == "1"
local hasIdem = ARGV[6] == "1"
local embeddedIdemKey = ARGV[7]
local idemFingerprint = ARGV[8]
local nowMs = tonumber(ARGV[9]) or 0
local roomCode = ARGV[10]
local timerOpsJson = ARGV[11]
local clearCount = tonumber(ARGV[12]) or 0
local closeIntentJson = ARGV[13] or ""

-- 1. Pre-write validations (ZERO writes happen if any check fails)
if not expectedVersion or not roomTtlSeconds or roomTtlSeconds <= 0 or not maxBytes or maxBytes <= 0 then
  return {"invalid_input"}
end
if not key_type_is(roomKey, "string") then
  return {"wrong_type"}
end
local nextOk, nextRoom = pcall(cjson.decode, nextRoomJson)
if not nextOk or type(nextRoom) ~= "table" then
  return {"invalid_input"}
end
local opsOk, ops = validate_timer_ops_json(timerOpsJson)
if not opsOk then
  return {"invalid_input"}
end

local closeIntent = nil
if string.len(closeIntentJson) > 0 then
  local ciOk, ci = pcall(cjson.decode, closeIntentJson)
  if not ciOk or type(ci) ~= "table" then
    return {"invalid_input"}
  end
  closeIntent = ci
end

-- 2. Read & validate current authoritative room record
local rawCurrent = redis.call("GET", roomKey)
if not rawCurrent then
  return {"not_found"}
end
local curOk, current = pcall(cjson.decode, rawCurrent)
if not curOk or type(current) ~= "table" or tonumber(current.version) == nil then
  return {"corrupted_room"}
end

-- 3. Check embedded idempotency table against logical expiry BEFORE version check
if hasIdem and type(current.idempotencyRecords) == "table" then
  local existing = current.idempotencyRecords[embeddedIdemKey]
  if type(existing) == "table" and tonumber(existing.expiresAtMs or 0) > nowMs then
    if existing.fingerprint == idemFingerprint then
      return {"idempotent_hit", existing.responseJson}
    end
    return {"idempotency_conflict"}
  end
end

if tonumber(current.version) ~= expectedVersion then
  return {"version_conflict", rawCurrent}
end

-- 4. Preserve authoritative embedded voice metadata across ALL gameplay CAS writes!
local curEpoch = tonumber(current.voiceEpoch) or 1
local curVoiceStatus = current.voiceStatus or "open"
local curIntent = current.voiceRevocationIntent
if curIntent == cjson.null then curIntent = nil end
local curNeedsClose = current.needsCloseRevocation == true
local curReservations = nil
if type(current.voiceIssuanceReservations) == "table" then
  local pruned = {}
  local hasAny = false
  for k, v in pairs(current.voiceIssuanceReservations) do
    if type(v) == "table" and tonumber(v.expiresAtMs or 0) > nowMs then
      pruned[k] = v
      hasAny = true
    end
  end
  if hasAny then curReservations = pruned end
end

local pendingBlockIntentId = nil
local pendingBlockEventId = nil
local persistNoExpiry = false
local addPendingHint = false

if closeIntent ~= nil then
  -- M13.5 safe room close: NEVER blindly DEL dv:room:<code> before revocation bridges to PostgreSQL.
  nextRoom.status = "closed"
  nextRoom.voiceStatus = "closed"
  nextRoom.voiceIssuanceReservations = curReservations
  persistNoExpiry = true
  addPendingHint = true
  if curIntent ~= nil then
    if curIntent.eventType == "room_closed" then
      nextRoom.voiceEpoch = curEpoch
      nextRoom.voiceRevocationIntent = curIntent
      nextRoom.needsCloseRevocation = false
    else
      -- Preserve blocking intent untouched; defer room_closed until blocking intent clears!
      nextRoom.voiceEpoch = curEpoch
      nextRoom.voiceRevocationIntent = curIntent
      nextRoom.needsCloseRevocation = true
      pendingBlockIntentId = tostring(curIntent.intentId or "")
      pendingBlockEventId = tostring(curIntent.eventId or "")
    end
  else
    local nextEpoch = curEpoch + 1
    closeIntent.oldEpoch = curEpoch
    closeIntent.targetEpoch = nextEpoch
    closeIntent.eventId = "voice-revoke:room_closed:room:" .. roomCode .. ":e" .. tostring(curEpoch)
    nextRoom.voiceEpoch = nextEpoch
    nextRoom.voiceRevocationIntent = closeIntent
    nextRoom.needsCloseRevocation = false
  end
else
  nextRoom.voiceEpoch = curEpoch
  nextRoom.voiceStatus = curVoiceStatus
  nextRoom.voiceIssuanceReservations = curReservations
  nextRoom.voiceRevocationIntent = curIntent
  nextRoom.needsCloseRevocation = curNeedsClose
  if curIntent ~= nil or curNeedsClose then
    persistNoExpiry = true
  end
end

local encodedNext = cjson.encode(nextRoom)
if not (deleteRoom and closeIntent == nil) and #encodedNext > maxBytes then
  return {"record_too_large"}
end

-- 5. SINGLE authoritative write: commits room state + version + timerIntents + idempotency + voice metadata!
if deleteRoom and closeIntent == nil then
  redis.call("DEL", roomKey)
elseif persistNoExpiry then
  redis.call("SET", roomKey, encodedNext)
else
  redis.call("SET", roomKey, encodedNext, "EX", math.floor(roomTtlSeconds))
end

-- 6. Derived index updates (cannot lose authoritative state on OOM/WRONGTYPE)
if addPendingHint then
  pcall(function() redis.call("SADD", pendingSetKey, roomCode) end)
end
local idxOk, idxErr = sync_timer_index(dueZset, roomCode, ops)

local baseIdx = 14
for i = 0, clearCount - 1 do
  local userRoomKey = ARGV[baseIdx + i]
  if userRoomKey then
    pcall(function() redis.call("DEL", userRoomKey) end)
  end
end

if pendingBlockIntentId ~= nil then
  return {"closed_with_pending_intent", pendingBlockIntentId, pendingBlockEventId or ""}
end
if not idxOk then
  return {"ok_index_degraded", idxErr or "INDEX_DEGRADED"}
end
return {"ok"}
`;

const RESERVE_VOICE_ISSUANCE_LUA = `
local roomKey = KEYS[1]
local actorUid = ARGV[1]
local reservationId = ARGV[2]
local expectedEpoch = tonumber(ARGV[3]) or 0
local nowMs = tonumber(ARGV[4]) or 0
local ttlMs = tonumber(ARGV[5]) or 10000
local maxReservations = tonumber(ARGV[6]) or 8
local maxBytes = tonumber(ARGV[7]) or 65536

if string.len(actorUid) == 0 or string.len(reservationId) == 0 or ttlMs <= 0 or maxReservations <= 0 then
  return {"invalid_input"}
end
local raw = redis.call("GET", roomKey)
if not raw then return {"not_found"} end
local ok, room = pcall(cjson.decode, raw)
if not ok or type(room) ~= "table" then return {"invalid_input"} end

-- (a) Seated member check
local seatedUids = {}
local isSeated = false
if type(room.slots) == "table" then
  for i = 1, 2 do
    local s = room.slots[i]
    if type(s) == "table" and type(s.player) == "table" and type(s.player.uid) == "string" then
      table.insert(seatedUids, s.player.uid)
      if s.player.uid == actorUid then isSeated = true end
    end
  end
end
if not isSeated then return {"voice_forbidden"} end

-- (b) Eligible room status AND voiceStatus == "open"
local st = room.status
local eligibleStatus = st == "waiting" or st == "countdown" or st == "playing" or st == "reconnecting" or st == "result"
if not eligibleStatus then return {"room_not_eligible"} end
local vst = room.voiceStatus or "open"
if vst ~= "open" then return {"voice_revoked"} end

-- (c) Zero unresolved revocation intent or pending close revocation
local intent = room.voiceRevocationIntent
if intent ~= nil and intent ~= cjson.null then return {"voice_revocation_pending"} end
if room.needsCloseRevocation == true then return {"voice_revocation_pending"} end

-- (d) Current epoch match
local curEpoch = tonumber(room.voiceEpoch) or 1
if expectedEpoch > 0 and curEpoch ~= expectedEpoch then
  return {"version_conflict", tostring(curEpoch)}
end

-- (e) Prune expired reservations before checking capacity
local pruned = {}
local activeCount = 0
if type(room.voiceIssuanceReservations) == "table" then
  for k, v in pairs(room.voiceIssuanceReservations) do
    if type(v) == "table" and tonumber(v.expiresAtMs or 0) > nowMs then
      pruned[k] = v
      activeCount = activeCount + 1
    end
  end
end

-- (f) Reservation capacity (< 8)
if pruned[reservationId] == nil and activeCount >= maxReservations then
  return {"reservation_limit"}
end

local expiresAtMs = nowMs + ttlMs
pruned[reservationId] = { uid = actorUid, epoch = curEpoch, expiresAtMs = expiresAtMs }
room.voiceEpoch = curEpoch
room.voiceStatus = vst
room.voiceIssuanceReservations = pruned

local encoded = cjson.encode(room)
if #encoded > maxBytes then return {"record_too_large"} end
redis.call("SET", roomKey, encoded, "KEEPTTL")
return {"reserved", tostring(curEpoch), tostring(expiresAtMs), cjson.encode(seatedUids)}
`;

const FINALIZE_VOICE_ISSUANCE_LUA = `
local roomKey = KEYS[1]
local reservationId = ARGV[1]
local expectedEpoch = tonumber(ARGV[2]) or 0
local nowMs = tonumber(ARGV[3]) or 0

if string.len(reservationId) == 0 or expectedEpoch <= 0 then
  return {"invalid_input"}
end
local raw = redis.call("GET", roomKey)
if not raw then return {"not_found"} end
local ok, room = pcall(cjson.decode, raw)
if not ok or type(room) ~= "table" then return {"invalid_input"} end

if room.status == "closed" then return {"stale_or_revoked"} end
if (room.voiceStatus or "open") ~= "open" then return {"stale_or_revoked"} end
if room.voiceRevocationIntent ~= nil and room.voiceRevocationIntent ~= cjson.null then
  return {"stale_or_revoked"}
end
if room.needsCloseRevocation == true then return {"stale_or_revoked"} end
local curEpoch = tonumber(room.voiceEpoch) or 1
if curEpoch ~= expectedEpoch then
  return {"version_conflict", tostring(curEpoch)}
end
if type(room.voiceIssuanceReservations) ~= "table" then
  return {"stale_or_revoked"}
end
local entry = room.voiceIssuanceReservations[reservationId]
if type(entry) ~= "table" or tonumber(entry.expiresAtMs or 0) <= nowMs then
  return {"stale_or_revoked"}
end

local nextRes = {}
local hasAny = false
for k, v in pairs(room.voiceIssuanceReservations) do
  if k ~= reservationId and type(v) == "table" and tonumber(v.expiresAtMs or 0) > nowMs then
    nextRes[k] = v
    hasAny = true
  end
end
if hasAny then
  room.voiceIssuanceReservations = nextRes
else
  room.voiceIssuanceReservations = nil
end

local seatedUids = {}
if type(room.slots) == "table" then
  for i = 1, 2 do
    local s = room.slots[i]
    if type(s) == "table" and type(s.player) == "table" and type(s.player.uid) == "string" then
      table.insert(seatedUids, s.player.uid)
    end
  end
end

redis.call("SET", roomKey, cjson.encode(room), "KEEPTTL")
return {"committed", tostring(curEpoch), cjson.encode(seatedUids)}
`;

const CANCEL_VOICE_RESERVATION_LUA = `
local roomKey = KEYS[1]
local reservationId = ARGV[1]
if string.len(reservationId) == 0 then return {"noop"} end
local raw = redis.call("GET", roomKey)
if not raw then return {"not_found"} end
local ok, room = pcall(cjson.decode, raw)
if not ok or type(room) ~= "table" or type(room.voiceIssuanceReservations) ~= "table" then
  return {"noop"}
end
if room.voiceIssuanceReservations[reservationId] == nil then
  return {"noop"}
end
local nextRes = {}
local hasAny = false
for k, v in pairs(room.voiceIssuanceReservations) do
  if k ~= reservationId then
    nextRes[k] = v
    hasAny = true
  end
end
if hasAny then
  room.voiceIssuanceReservations = nextRes
else
  room.voiceIssuanceReservations = nil
end
redis.call("SET", roomKey, cjson.encode(room), "KEEPTTL")
return {"cancelled"}
`;

const REVOKE_ROOM_VOICE_ONLY_LUA = `
local roomKey = KEYS[1]
local pendingSetKey = KEYS[2]
local roomCode = ARGV[1]
local intentId = ARGV[2]
local eventType = ARGV[3]
local parentEventId = ARGV[4] or ""
local targetUidsJson = ARGV[5]
local nowMs = tonumber(ARGV[6]) or 0
local maxBytes = tonumber(ARGV[7]) or 65536

local tOk, targetUids = pcall(cjson.decode, targetUidsJson)
if not tOk or type(targetUids) ~= "table" or #targetUids == 0 then
  return {"invalid_input"}
end
if string.len(intentId) == 0 or string.len(eventType) == 0 then
  return {"invalid_input"}
end

local raw = redis.call("GET", roomKey)
if not raw then return {"not_found"} end
local ok, room = pcall(cjson.decode, raw)
if not ok or type(room) ~= "table" then return {"invalid_input"} end

-- Verify every target UID is seated in slots[1..2]
local seated = {}
local allSeated = {}
if type(room.slots) == "table" then
  for i = 1, 2 do
    local s = room.slots[i]
    if type(s) == "table" and type(s.player) == "table" and type(s.player.uid) == "string" then
      seated[s.player.uid] = true
      table.insert(allSeated, s.player.uid)
    end
  end
end
for _, u in ipairs(targetUids) do
  if not seated[u] then return {"seat_mismatch"} end
end

local function same_string_set(a, b)
  if type(a) ~= "table" or type(b) ~= "table" or #a ~= #b then return false end
  local m = {}
  for _, v in ipairs(a) do m[v] = true end
  for _, v in ipairs(b) do if not m[v] then return false end end
  return true
end

local existingIntent = room.voiceRevocationIntent
if existingIntent ~= nil and existingIntent ~= cjson.null then
  local existingParent = tostring(existingIntent.parentEventId or "")
  local sameParent = existingParent == parentEventId
  if existingIntent.eventType == eventType and sameParent and (string.len(parentEventId) > 0 or same_string_set(existingIntent.targetUids, targetUids)) then
    -- Ensure non-expiring TTL in case of crash before PERSIST.
    redis.call("PERSIST", roomKey)
    pcall(function() redis.call("SADD", pendingSetKey, roomCode) end)
    return {"ok", "1", cjson.encode(existingIntent)}
  end
  return {"intent_conflict", tostring(existingIntent.intentId or ""), tostring(existingIntent.eventId or "")}
end

local oldEpoch = tonumber(room.voiceEpoch) or 1
local targetEpoch = oldEpoch + 1
room.voiceEpoch = targetEpoch
room.version = (tonumber(room.version) or 1) + 1
-- Leave room.status, room.match, room.deadlineIso, room.timerIntents untouched!
if room.voiceStatus ~= "closed" then
  if eventType == "session_revoked" then
    room.voiceStatus = room.voiceStatus or "open"
  else
    room.voiceStatus = "revoked"
  end
end

-- Prune expired reservations, preserve unexpired ones
if type(room.voiceIssuanceReservations) == "table" then
  local pruned = {}
  local hasAny = false
  for k, v in pairs(room.voiceIssuanceReservations) do
    if type(v) == "table" and tonumber(v.expiresAtMs or 0) > nowMs then
      pruned[k] = v
      hasAny = true
    end
  end
  if hasAny then room.voiceIssuanceReservations = pruned else room.voiceIssuanceReservations = nil end
end

local intentTargetUids = allSeated
if #intentTargetUids == 0 then intentTargetUids = targetUids end
local intent = {
  intentId = intentId,
  eventId = "voice-revoke:" .. eventType .. ":room:" .. roomCode .. ":e" .. tostring(oldEpoch),
  eventType = eventType,
  roomType = "room",
  roomRef = roomCode,
  oldEpoch = oldEpoch,
  targetEpoch = targetEpoch,
  targetUids = intentTargetUids,
  createdAtMs = nowMs,
}
if string.len(parentEventId) > 0 then
  intent.parentEventId = parentEventId
end
room.voiceRevocationIntent = intent

local encoded = cjson.encode(room)
if #encoded > maxBytes then return {"record_too_large"} end
-- Single authoritative SET with NO EX/PX TTL (verified TTL === -1).
redis.call("SET", roomKey, encoded)
pcall(function() redis.call("SADD", pendingSetKey, roomCode) end)
return {"ok", "0", cjson.encode(intent)}
`;

const CLEAR_REVOCATION_INTENT_LUA = `
local roomKey = KEYS[1]
local pendingSetKey = KEYS[2]
local roomCode = ARGV[1]
local expectedIntentId = ARGV[2]
local followupIntentId = ARGV[3]
local nowMs = tonumber(ARGV[4]) or 0
local restoreTtlSeconds = tonumber(ARGV[5]) or 7200

if string.len(expectedIntentId) == 0 or restoreTtlSeconds <= 0 then
  return {"invalid_input"}
end
local raw = redis.call("GET", roomKey)
if not raw then return {"not_found"} end
local ok, room = pcall(cjson.decode, raw)
if not ok or type(room) ~= "table" then return {"invalid_input"} end

local cur = room.voiceRevocationIntent
if cur == nil or cur == cjson.null or tostring(cur.intentId or "") ~= expectedIntentId then
  return {"noop_mismatch"}
end

if room.needsCloseRevocation == true then
  local oldEpoch = tonumber(room.voiceEpoch) or 1
  local targetEpoch = oldEpoch + 1
  local targetUids = cur.targetUids or {}
  if type(room.slots) == "table" then
    local seated = {}
    for i = 1, 2 do
      local s = room.slots[i]
      if type(s) == "table" and type(s.player) == "table" and type(s.player.uid) == "string" then
        table.insert(seated, s.player.uid)
      end
    end
    if #seated > 0 then targetUids = seated end
  end
  local followup = {
    intentId = followupIntentId,
    eventId = "voice-revoke:room_closed:room:" .. roomCode .. ":e" .. tostring(oldEpoch),
    eventType = "room_closed",
    roomType = "room",
    roomRef = roomCode,
    oldEpoch = oldEpoch,
    targetEpoch = targetEpoch,
    targetUids = targetUids,
    createdAtMs = nowMs,
  }
  room.voiceEpoch = targetEpoch
  room.voiceStatus = "closed"
  room.status = "closed"
  room.needsCloseRevocation = false
  room.voiceRevocationIntent = followup
  redis.call("SET", roomKey, cjson.encode(room))
  pcall(function() redis.call("SADD", pendingSetKey, roomCode) end)
  return {"followup_intent_promoted", cjson.encode(followup)}
end

room.voiceRevocationIntent = nil
redis.call("SET", roomKey, cjson.encode(room), "EX", math.floor(restoreTtlSeconds))
pcall(function() redis.call("SREM", pendingSetKey, roomCode) end)
return {"cleared", tostring(math.floor(restoreTtlSeconds))}
`;

const SET_MAX_LUA = `
local cur = tonumber(redis.call("GET", KEYS[1]) or "0") or 0
local nextVal = tonumber(ARGV[1])
if not nextVal or nextVal < 0 then
  return -1
end
if nextVal > cur then
  redis.call("SET", KEYS[1], tostring(math.floor(nextVal)))
  return math.floor(nextVal)
end
return math.floor(cur)
`;

const ENQUEUE_OR_MATCH_LUA = `
local queueKey = KEYS[1]
local userTicketKey = KEYS[2]
local userRoomKey = KEYS[3]
local uid = ARGV[1]
local ticketId = ARGV[2]
local gameId = ARGV[3]
local nowMs = tonumber(ARGV[4])
local ttlSeconds = tonumber(ARGV[5])
local scanMax = tonumber(ARGV[6])
local excludeCsv = ARGV[7] or ""
local cutoffMs = nowMs - (ttlSeconds * 1000)

local excluded = {}
if string.len(excludeCsv) > 0 then
  for item in string.gmatch(excludeCsv, "[^,]+") do
    excluded[item] = true
  end
end

if redis.call("EXISTS", userRoomKey) == 1 then
  return {"already_in_room"}
end

if redis.call("EXISTS", userTicketKey) == 1 then
  return {"already_queued"}
end

local stale = redis.call("ZRANGEBYSCORE", queueKey, "-inf", cutoffMs)
for _, entry in ipairs(stale) do
  local sep = string.find(entry, ":")
  if sep then
    local staleUid = string.sub(entry, 1, sep - 1)
    redis.call("DEL", "dv:mm:user:" .. staleUid)
  end
  redis.call("ZREM", queueKey, entry)
end

local candidates = redis.call("ZRANGE", queueKey, 0, scanMax - 1, "WITHSCORES")
for i = 1, #candidates, 2 do
  local entry = candidates[i]
  local score = candidates[i + 1]
  local sep = string.find(entry, ":")
  if sep then
    local oppUid = string.sub(entry, 1, sep - 1)
    local oppTicket = string.sub(entry, sep + 1)
    local oppRoomKey = "dv:user:room:" .. oppUid
    if oppUid ~= uid and not excluded[oppUid] and redis.call("EXISTS", oppRoomKey) == 0 then
      redis.call("ZREM", queueKey, entry)
      redis.call("DEL", "dv:mm:user:" .. oppUid)
      return {"matched", oppUid, oppTicket, tostring(score)}
    end
  end
end

redis.call("ZADD", queueKey, nowMs, uid .. ":" .. ticketId)
redis.call("SET", userTicketKey, gameId .. ":" .. ticketId .. ":" .. nowMs, "EX", ttlSeconds)
return {"queued", ticketId}
`;

const SCHEDULE_TIMER_LUA = `
local dueZset = KEYS[1]
local pointerKey = KEYS[2]
local newJobKey = KEYS[3]
local newJobId = ARGV[1]
local dueAtMs = tonumber(ARGV[2])
local jobJson = ARGV[3]
local ttlSeconds = tonumber(ARGV[4])

local oldJobId = redis.call("GET", pointerKey)
if oldJobId and oldJobId ~= newJobId then
  redis.call("ZREM", dueZset, oldJobId)
  redis.call("DEL", "dv:timers:job:" .. oldJobId)
end

redis.call("SET", pointerKey, newJobId, "EX", ttlSeconds)
redis.call("SET", newJobKey, jobJson, "EX", ttlSeconds)
redis.call("ZADD", dueZset, dueAtMs, newJobId)
return "ok"
`;

const CLAIM_DUE_TIMERS_LUA = `
local dueZset = KEYS[1]
local nowMs = tonumber(ARGV[1])
local maxJobs = tonumber(ARGV[2])
local leaseMs = tonumber(ARGV[3])

local ids = redis.call("ZRANGEBYSCORE", dueZset, "-inf", nowMs, "LIMIT", 0, maxJobs)
local claimed = {}
for _, jobId in ipairs(ids) do
  local raw = redis.call("GET", "dv:timers:job:" .. jobId)
  if raw then
    redis.call("ZADD", dueZset, nowMs + leaseMs, jobId)
    table.insert(claimed, raw)
  else
    redis.call("ZREM", dueZset, jobId)
  end
end
return claimed
`;

function serializeTimerOps(timerOps?: CasTimerOp[]): string {
  if (!timerOps || timerOps.length === 0) return "";
  return JSON.stringify(
    timerOps.map((op) =>
      op.op === "cancel"
        ? { op: "cancel", type: op.type }
        : { op: "schedule", type: op.job.type, job: op.job, ttlSeconds: op.ttlSeconds },
    ),
  );
}

@Injectable()
export class RedisRealtimeKvStore implements RealtimeKvStore {
  constructor(private readonly redisService: RedisService) {}

  private async client() {
    const c = this.redisService.getClient();
    if (c.status === "wait") {
      await c.connect();
    }
    return c;
  }

  async addPresenceSession(uid: string, socketId: string, ttlSeconds: number): Promise<number> {
    const c = await this.client();
    const key = REDIS_KEYS.presenceSessions(uid);
    await c.sadd(key, socketId);
    await c.expire(key, ttlSeconds);
    return c.scard(key);
  }

  async removePresenceSession(uid: string, socketId: string): Promise<number> {
    const c = await this.client();
    const key = REDIS_KEYS.presenceSessions(uid);
    await c.srem(key, socketId);
    return c.scard(key);
  }

  async countPresenceSessions(uid: string): Promise<number> {
    const c = await this.client();
    return c.scard(REDIS_KEYS.presenceSessions(uid));
  }

  async setPresenceStatus(
    uid: string,
    status: "online" | "in_match" | "in_voice",
    ttlSeconds: number,
  ): Promise<void> {
    const c = await this.client();
    await c.set(REDIS_KEYS.presenceStatus(uid), status, "EX", ttlSeconds);
  }

  async getPresenceStatus(uid: string): Promise<"online" | "offline" | "in_match" | "in_voice"> {
    const c = await this.client();
    const val = await c.get(REDIS_KEYS.presenceStatus(uid));
    if (val === "online" || val === "in_match" || val === "in_voice") return val;
    return "offline";
  }

  async clearPresenceStatus(uid: string): Promise<void> {
    const c = await this.client();
    await c.del(REDIS_KEYS.presenceStatus(uid));
  }

  async getRoom(code: string): Promise<ServerRoomRecord | null> {
    const c = await this.client();
    const raw = await c.get(REDIS_KEYS.roomState(code));
    if (!raw) return null;
    try {
      return JSON.parse(raw) as ServerRoomRecord;
    } catch {
      return null;
    }
  }

  async createRoomIfAbsent(
    room: ServerRoomRecord,
    ttlSeconds: number,
    timerOps?: CasTimerOp[],
  ): Promise<CreateRoomResult> {
    const roomJson = JSON.stringify(room);
    if (Buffer.byteLength(roomJson, "utf8") > MAX_ROOM_RECORD_BYTES) {
      return { status: "record_too_large" };
    }
    const c = await this.client();
    const reply = (await c.eval(
      CREATE_ROOM_IF_ABSENT_LUA,
      2,
      REDIS_KEYS.roomState(room.code),
      REDIS_KEYS.timersDueZset(),
      room.code,
      roomJson,
      String(ttlSeconds),
      String(MAX_ROOM_RECORD_BYTES),
      serializeTimerOps(timerOps),
    )) as [number, string?];

    const code = reply[0];
    if (code === 1) return { status: "created" };
    if (code === 2) return { status: "created_index_degraded", reason: reply[1] ?? "INDEX_DEGRADED" };
    if (code === 0) return { status: "already_exists" };
    if (code === -1) return { status: "record_too_large" };
    if (code === -3) return { status: "wrong_type" };
    return { status: "invalid_input" };
  }

  async casSaveRoom(input: CasSaveRoomInput): Promise<CasSaveRoomResult> {
    const maxBytes = input.maxBytes ?? MAX_ROOM_RECORD_BYTES;
    const nextRoomJson = JSON.stringify(input.nextRoom);
    if (!input.deleteRoom && Buffer.byteLength(nextRoomJson, "utf8") > maxBytes) {
      return { status: "record_too_large" };
    }

    const c = await this.client();
    const embeddedIdemKey = input.idempotency
      ? buildEmbeddedIdempotencyKey(
          input.idempotency.matchId,
          input.idempotency.actorUid,
          input.idempotency.idempotencyKey,
        )
      : "";
    const clearKeys = (input.clearActiveRoomUids ?? []).map((u) => REDIS_KEYS.userActiveRoom(u));

    const reply = (await c.eval(
      CAS_SAVE_ROOM_LUA,
      3,
      REDIS_KEYS.roomState(input.code),
      REDIS_KEYS.timersDueZset(),
      REDIS_KEYS.voiceRevokeIntentsPending(),
      String(input.expectedVersion),
      nextRoomJson,
      String(input.ttlSeconds),
      String(maxBytes),
      input.deleteRoom ? "1" : "0",
      input.idempotency ? "1" : "0",
      embeddedIdemKey,
      input.idempotency?.fingerprint ?? "",
      String(input.nowMs ?? Date.now()),
      input.code,
      serializeTimerOps(input.timerOps),
      String(clearKeys.length),
      input.closeRoomIntent ? JSON.stringify(input.closeRoomIntent) : "",
      ...clearKeys,
    )) as [string, string?, string?];

    if (reply[0] === "ok") return { status: "ok" };
    if (reply[0] === "ok_index_degraded") {
      return { status: "ok_index_degraded", reason: reply[1] ?? "INDEX_DEGRADED" };
    }
    if (reply[0] === "closed_with_pending_intent") {
      return {
        status: "closed_with_pending_intent",
        blockingIntentId: reply[1] ?? "",
        blockingEventId: reply[2] ?? "",
      };
    }
    if (reply[0] === "not_found") return { status: "not_found" };
    if (reply[0] === "record_too_large") return { status: "record_too_large" };
    if (reply[0] === "corrupted_room") return { status: "corrupted_room" };
    if (reply[0] === "wrong_type") return { status: "wrong_type" };
    if (reply[0] === "invalid_input") return { status: "invalid_input" };
    if (reply[0] === "idempotency_conflict") return { status: "idempotency_conflict" };
    if (reply[0] === "idempotent_hit") {
      return { status: "idempotent_hit", responseJson: reply[1] ?? "{}" };
    }
    if (reply[0] === "version_conflict") {
      return {
        status: "version_conflict",
        latestRoom: reply[1] ? (JSON.parse(reply[1]) as ServerRoomRecord) : null,
      };
    }
    return { status: "invalid_input" };
  }

  async scanRoomCodesBatch(
    cursor: string,
    count = 100,
  ): Promise<{ nextCursor: string; codes: string[] }> {
    const c = await this.client();
    const prefix = "dv:room:";
    const safeCount = Math.max(10, Math.min(500, Math.floor(count)));
    const [nextCursor, keys] = await c.scan(cursor, "MATCH", `${prefix}*`, "COUNT", safeCount);
    const codes: string[] = [];
    for (const k of keys) {
      if (k.startsWith(prefix)) codes.push(k.slice(prefix.length));
    }
    return { nextCursor, codes };
  }

  async listAllRoomCodes(limit?: number): Promise<string[]> {
    const codes: string[] = [];
    let cursor = "0";
    do {
      const batch = await this.scanRoomCodesBatch(cursor, 100);
      cursor = batch.nextCursor;
      for (const code of batch.codes) {
        codes.push(code);
        if (limit !== undefined && codes.length >= limit) {
          return codes;
        }
      }
    } while (cursor !== "0");
    return codes;
  }

  /**
   * Idempotently rebuilds derived timer ZSET/pointer/job entries from authoritative
   * `room.timerIntents`. Skips jobs already present in `dv:timers:due` so live leases are intact.
   */
  async syncTimerIndexForRoom(room: ServerRoomRecord): Promise<{ synced: number; skipped: number }> {
    const intents = room.timerIntents;
    if (!intents) return { synced: 0, skipped: 0 };
    const c = await this.client();
    let synced = 0;
    let skipped = 0;

    for (const [type, job] of Object.entries(intents) as Array<[DistributedTimerType, DistributedTimerJob | undefined]>) {
      if (!job) continue;
      const [existingScore, existingJob] = await Promise.all([
        c.zscore(REDIS_KEYS.timersDueZset(), job.jobId),
        c.get(REDIS_KEYS.timerJob(job.jobId)),
      ]);
      if (existingScore !== null && existingJob !== null) {
        skipped += 1;
        continue;
      }
      await this.scheduleTimer(job);
      synced += 1;
      void type;
    }
    return { synced, skipped };
  }

  async setUserActiveRoom(uid: string, code: string, ttlSeconds: number): Promise<void> {
    const c = await this.client();
    await c.set(REDIS_KEYS.userActiveRoom(uid), code, "EX", ttlSeconds);
  }

  async getUserActiveRoom(uid: string): Promise<string | null> {
    const c = await this.client();
    return c.get(REDIS_KEYS.userActiveRoom(uid));
  }

  async clearUserActiveRoom(uid: string): Promise<void> {
    const c = await this.client();
    await c.del(REDIS_KEYS.userActiveRoom(uid));
  }

  async enqueueOrMatch(input: {
    gameId: GameId;
    uid: string;
    ticketId: string;
    nowMs: number;
    ttlSeconds: number;
    excludeUids?: string[];
  }): Promise<QueueEnqueueResult> {
    const c = await this.client();
    const result = (await c.eval(
      ENQUEUE_OR_MATCH_LUA,
      3,
      REDIS_KEYS.queueZset(input.gameId),
      REDIS_KEYS.queueUserTicket(input.uid),
      REDIS_KEYS.userActiveRoom(input.uid),
      input.uid,
      input.ticketId,
      input.gameId,
      String(input.nowMs),
      String(input.ttlSeconds),
      String(MATCHMAKING_SCAN_WINDOW),
      (input.excludeUids ?? []).join(","),
    )) as [string, string?, string?, string?];

    if (result[0] === "already_in_room") return { status: "already_in_room" };
    if (result[0] === "already_queued") return { status: "already_queued" };
    if (result[0] === "matched") {
      return {
        status: "matched",
        opponentUid: result[1],
        opponentTicketId: result[2],
        opponentEnqueuedAtMs: result[3] ? Number(result[3]) : undefined,
      };
    }
    return { status: "queued", ticketId: input.ticketId };
  }

  async requeueWaitingPlayer(input: {
    gameId: GameId;
    uid: string;
    ticketId: string;
    enqueuedAtMs: number;
    nowMs: number;
    ttlSeconds: number;
  }): Promise<void> {
    const remainingMs = input.enqueuedAtMs + input.ttlSeconds * 1_000 - input.nowMs;
    if (remainingMs <= 1_000) return;
    const remainingSec = Math.max(1, Math.ceil(remainingMs / 1_000));
    const c = await this.client();
    await c.zadd(REDIS_KEYS.queueZset(input.gameId), input.enqueuedAtMs, `${input.uid}:${input.ticketId}`);
    await c.set(
      REDIS_KEYS.queueUserTicket(input.uid),
      `${input.gameId}:${input.ticketId}:${input.enqueuedAtMs}`,
      "EX",
      remainingSec,
    );
  }

  async cancelQueue(uid: string): Promise<{ cancelled: boolean; gameId?: GameId }> {
    const c = await this.client();
    const raw = await c.get(REDIS_KEYS.queueUserTicket(uid));
    if (!raw) return { cancelled: false };
    const [gameId, ticketId] = raw.split(":") as [GameId, string];
    await c.zrem(REDIS_KEYS.queueZset(gameId), `${uid}:${ticketId}`);
    await c.del(REDIS_KEYS.queueUserTicket(uid));
    return { cancelled: true, gameId };
  }

  async getQueueEntry(
    uid: string,
  ): Promise<{ gameId: GameId; ticketId: string; enqueuedAtMs: number } | null> {
    const c = await this.client();
    const raw = await c.get(REDIS_KEYS.queueUserTicket(uid));
    if (!raw) return null;
    const [gameId, ticketId, ts] = raw.split(":");
    if (!gameId || !ticketId || !ts) return null;
    return { gameId: gameId as GameId, ticketId, enqueuedAtMs: Number(ts) };
  }

  async pruneStaleQueueEntries(
    gameId: GameId,
    nowMs: number,
    ttlSeconds: number,
  ): Promise<string[]> {
    const c = await this.client();
    const cutoff = nowMs - ttlSeconds * 1_000;
    const key = REDIS_KEYS.queueZset(gameId);
    const stale = await c.zrangebyscore(key, "-inf", cutoff);
    const timedOutUids: string[] = [];
    for (const entry of stale) {
      const uid = entry.split(":")[0];
      if (uid) {
        timedOutUids.push(uid);
        await c.del(REDIS_KEYS.queueUserTicket(uid));
      }
      await c.zrem(key, entry);
    }
    return timedOutUids;
  }

  async scheduleTimer(job: DistributedTimerJob): Promise<void> {
    const c = await this.client();
    const ttlSeconds = Math.max(60, Math.ceil((job.dueAtMs - Date.now()) / 1_000) + 120);
    await c.eval(
      SCHEDULE_TIMER_LUA,
      3,
      REDIS_KEYS.timersDueZset(),
      REDIS_KEYS.timerRoomPointer(job.roomCode, job.type),
      REDIS_KEYS.timerJob(job.jobId),
      job.jobId,
      String(job.dueAtMs),
      JSON.stringify(job),
      String(ttlSeconds),
    );
  }

  async cancelTimer(roomCode: string, type: DistributedTimerType): Promise<void> {
    const c = await this.client();
    const pointerKey = REDIS_KEYS.timerRoomPointer(roomCode, type);
    const jobId = await c.get(pointerKey);
    if (jobId) {
      await c.zrem(REDIS_KEYS.timersDueZset(), jobId);
      await c.del(REDIS_KEYS.timerJob(jobId));
      await c.del(pointerKey);
    }
  }

  async claimDueTimers(
    nowMs: number,
    limit: number,
    leaseMs: number,
  ): Promise<DistributedTimerJob[]> {
    const c = await this.client();
    const rawList = (await c.eval(
      CLAIM_DUE_TIMERS_LUA,
      1,
      REDIS_KEYS.timersDueZset(),
      String(nowMs),
      String(limit),
      String(leaseMs),
    )) as string[];
    return rawList.map((raw) => JSON.parse(raw) as DistributedTimerJob);
  }

  async completeTimer(jobId: string, roomCode: string, type: DistributedTimerType): Promise<void> {
    const c = await this.client();
    await c.zrem(REDIS_KEYS.timersDueZset(), jobId);
    await c.del(REDIS_KEYS.timerJob(jobId));
    const pointerKey = REDIS_KEYS.timerRoomPointer(roomCode, type);
    const currentPointer = await c.get(pointerKey);
    if (currentPointer === jobId) {
      await c.del(pointerKey);
    }
  }

  async publishControlDisconnect(event: ControlDisconnectEvent): Promise<void> {
    const c = await this.client();
    await c.publish(CONTROL_DISCONNECT_CHANNEL, JSON.stringify(event));
  }

  async getDuoEpochCache(duoId: string): Promise<number | null> {
    const c = await this.client();
    const raw = await c.get(REDIS_KEYS.voiceDuoEpoch(duoId));
    if (raw === null) return null;
    const num = Number(raw);
    return Number.isInteger(num) && num >= 1 ? num : null;
  }

  async setMaxEpoch(key: string, targetEpoch: number): Promise<number> {
    const c = await this.client();
    const val = (await c.eval(SET_MAX_LUA, 1, key, String(Math.floor(targetEpoch)))) as number;
    return Number(val);
  }

  async getRoomTtlSeconds(code: string): Promise<number> {
    const c = await this.client();
    return c.ttl(REDIS_KEYS.roomState(code));
  }

  async reserveVoiceIssuance(input: {
    code: string;
    actorUid: string;
    reservationId: string;
    expectedEpoch?: number;
    nowMs: number;
    ttlMs: number;
    maxReservations: number;
  }): Promise<ReserveVoiceIssuanceResult> {
    const c = await this.client();
    const reply = (await c.eval(
      RESERVE_VOICE_ISSUANCE_LUA,
      1,
      REDIS_KEYS.roomState(input.code),
      input.actorUid,
      input.reservationId,
      String(input.expectedEpoch ?? 0),
      String(input.nowMs),
      String(input.ttlMs),
      String(input.maxReservations),
      String(MAX_ROOM_RECORD_BYTES),
    )) as [string, string?, string?, string?];
    switch (reply[0]) {
      case "reserved":
        return {
          status: "reserved",
          epoch: Number(reply[1]),
          expiresAtMs: Number(reply[2]),
          seatedUids: reply[3] ? (JSON.parse(reply[3]) as string[]) : [],
        };
      case "not_found":
      case "voice_forbidden":
      case "room_not_eligible":
      case "voice_revoked":
      case "voice_revocation_pending":
      case "reservation_limit":
      case "record_too_large":
      case "wrong_type":
        return { status: reply[0] };
      case "version_conflict":
        return { status: "version_conflict", currentEpoch: Number(reply[1] ?? 1) };
      default:
        return { status: "invalid_input" };
    }
  }

  async finalizeVoiceIssuance(input: {
    code: string;
    reservationId: string;
    expectedEpoch: number;
    nowMs: number;
  }): Promise<FinalizeVoiceIssuanceResult> {
    const c = await this.client();
    const reply = (await c.eval(
      FINALIZE_VOICE_ISSUANCE_LUA,
      1,
      REDIS_KEYS.roomState(input.code),
      input.reservationId,
      String(input.expectedEpoch),
      String(input.nowMs),
    )) as [string, string?, string?];
    if (reply[0] === "committed") {
      return {
        status: "committed",
        epoch: Number(reply[1]),
        seatedUids: reply[2] ? (JSON.parse(reply[2]) as string[]) : [],
      };
    }
    if (reply[0] === "version_conflict") {
      return { status: "version_conflict", currentEpoch: Number(reply[1] ?? 1) };
    }
    if (reply[0] === "not_found" || reply[0] === "stale_or_revoked") {
      return { status: reply[0] };
    }
    return { status: "invalid_input" };
  }

  async cancelVoiceReservation(code: string, reservationId: string): Promise<void> {
    const c = await this.client();
    await c.eval(CANCEL_VOICE_RESERVATION_LUA, 1, REDIS_KEYS.roomState(code), reservationId);
  }

  async revokeRoomVoiceOnly(input: {
    code: string;
    intentId: string;
    eventType: VoiceRevocationEventType;
    parentEventId?: string;
    targetUids: string[];
    nowMs: number;
  }): Promise<RevokeRoomVoiceOnlyResult> {
    const c = await this.client();
    const reply = (await c.eval(
      REVOKE_ROOM_VOICE_ONLY_LUA,
      2,
      REDIS_KEYS.roomState(input.code),
      REDIS_KEYS.voiceRevokeIntentsPending(),
      input.code,
      input.intentId,
      input.eventType,
      input.parentEventId ?? "",
      JSON.stringify(input.targetUids),
      String(input.nowMs),
      String(MAX_ROOM_RECORD_BYTES),
    )) as [string, string?, string?];
    if (reply[0] === "ok") {
      return {
        status: "ok",
        idempotent: reply[1] === "1",
        intent: JSON.parse(reply[2]!) as RoomVoiceRevocationIntent,
        ttlPersisted: true,
      };
    }
    if (reply[0] === "intent_conflict") {
      return {
        status: "intent_conflict",
        blockingIntentId: reply[1] ?? "",
        blockingEventId: reply[2] ?? "",
      };
    }
    if (reply[0] === "not_found" || reply[0] === "seat_mismatch" || reply[0] === "record_too_large") {
      return { status: reply[0] };
    }
    return { status: "invalid_input" };
  }

  async clearRevocationIntent(input: {
    code: string;
    expectedIntentId: string;
    followupIntentId: string;
    nowMs: number;
    restoreTtlSeconds: number;
  }): Promise<ClearRevocationIntentResult> {
    const c = await this.client();
    const reply = (await c.eval(
      CLEAR_REVOCATION_INTENT_LUA,
      2,
      REDIS_KEYS.roomState(input.code),
      REDIS_KEYS.voiceRevokeIntentsPending(),
      input.code,
      input.expectedIntentId,
      input.followupIntentId,
      String(input.nowMs),
      String(input.restoreTtlSeconds),
    )) as [string, string?];
    if (reply[0] === "cleared") {
      return { status: "cleared", restoredTtlSeconds: Number(reply[1] ?? input.restoreTtlSeconds) };
    }
    if (reply[0] === "followup_intent_promoted") {
      return {
        status: "followup_intent_promoted",
        intent: JSON.parse(reply[1]!) as RoomVoiceRevocationIntent,
      };
    }
    if (reply[0] === "noop_mismatch" || reply[0] === "not_found") {
      return { status: reply[0] };
    }
    return { status: "invalid_input" };
  }

  async listPendingRevokeHintCodes(): Promise<string[]> {
    const c = await this.client();
    return c.smembers(REDIS_KEYS.voiceRevokeIntentsPending());
  }

  async removePendingRevokeHint(code: string): Promise<void> {
    const c = await this.client();
    await c.srem(REDIS_KEYS.voiceRevokeIntentsPending(), code);
  }
}

@Injectable()
export class PrismaRoomInviteRepository implements RoomInviteRepository {
  constructor(private readonly prisma: PrismaService) {}

  async createInvite(input: {
    roomCode: string;
    gameId: GameId;
    inviterUid: string;
    targetUid: string;
    expiresAt: Date;
  }): Promise<{ ok: true; record: RoomInviteRecord } | { ok: false; reason: "duplicate_pending" }> {
    try {
      const row = await this.prisma.roomInvite.create({
        data: {
          roomCode: input.roomCode,
          gameId: toDbGameId(input.gameId),
          inviterUid: input.inviterUid,
          targetUid: input.targetUid,
          expiresAt: input.expiresAt,
        },
      });
      return {
        ok: true,
        record: {
          id: row.id,
          roomCode: row.roomCode,
          gameId: fromDbGameId(row.gameId),
          inviterUid: row.inviterUid,
          targetUid: row.targetUid,
          status: row.status,
          expiresAt: row.expiresAt,
          resolvedAt: row.resolvedAt,
          createdAt: row.createdAt,
        },
      };
    } catch (error) {
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002") {
        return { ok: false, reason: "duplicate_pending" };
      }
      throw error;
    }
  }

  async findInviteById(id: string): Promise<RoomInviteRecord | null> {
    const row = await this.prisma.roomInvite.findUnique({ where: { id } });
    if (!row) return null;
    return {
      id: row.id,
      roomCode: row.roomCode,
      gameId: fromDbGameId(row.gameId),
      inviterUid: row.inviterUid,
      targetUid: row.targetUid,
      status: row.status,
      expiresAt: row.expiresAt,
      resolvedAt: row.resolvedAt,
      createdAt: row.createdAt,
    };
  }

  async resolveInvite(
    id: string,
    expectedStatus: "pending",
    nextStatus: "accepted" | "declined" | "cancelled" | "expired",
    now: Date,
  ): Promise<boolean> {
    const res = await this.prisma.roomInvite.updateMany({
      where: { id, status: expectedStatus },
      data: { status: nextStatus, resolvedAt: now },
    });
    return res.count === 1;
  }
}
