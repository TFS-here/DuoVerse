import { Inject, Injectable } from "@nestjs/common";
import type { Presence, PresenceUpdateEventDTO } from "@duoverse/contracts";
import { SOCIAL_REPOSITORY } from "../social/social.constants";
import type { SocialRepository } from "../social/social.types";
import { PRESENCE_TTL_SECONDS, REALTIME_KV_STORE } from "./realtime.constants";
import type { RealtimeKvStore } from "./realtime.types";

/**
 * Redis-backed multi-session presence service.
 * - Tracks multiple sockets/tabs per user so closing one tab never marks the user offline.
 * - Strictly enforces `showOnlineStatus` and bidirectional block rules.
 * - Never broadcasts full user records or fabricates online status.
 */
@Injectable()
export class PresenceService {
  constructor(
    @Inject(REALTIME_KV_STORE) private readonly kv: RealtimeKvStore,
    @Inject(SOCIAL_REPOSITORY) private readonly socialRepo: SocialRepository,
  ) {}

  async handleConnect(
    uid: string,
    socketId: string,
    now = new Date(),
  ): Promise<{ recipients: string[]; event: PresenceUpdateEventDTO | null }> {
    const count = await this.kv.addPresenceSession(uid, socketId, PRESENCE_TTL_SECONDS);
    const current = await this.kv.getPresenceStatus(uid);
    const next: Exclude<Presence, "offline"> = current === "in_match" ? "in_match" : "online";
    await this.kv.setPresenceStatus(uid, next, PRESENCE_TTL_SECONDS);

    // Emit presence transition only when first session connects (avoid noisy multi-tab spam).
    if (count > 1) return { recipients: [], event: null };
    return this.buildAuthorizedBroadcast(uid, next, now);
  }

  async handleHeartbeat(uid: string, socketId: string): Promise<void> {
    await this.kv.addPresenceSession(uid, socketId, PRESENCE_TTL_SECONDS);
    const current = await this.kv.getPresenceStatus(uid);
    await this.kv.setPresenceStatus(
      uid,
      current === "offline" ? "online" : current,
      PRESENCE_TTL_SECONDS,
    );
  }

  async setInMatch(
    uid: string,
    inMatch: boolean,
    now = new Date(),
  ): Promise<{ recipients: string[]; event: PresenceUpdateEventDTO | null }> {
    const count = await this.kv.countPresenceSessions(uid);
    if (count === 0) {
      await this.kv.clearPresenceStatus(uid);
      return { recipients: [], event: null };
    }
    const next: Exclude<Presence, "offline"> = inMatch ? "in_match" : "online";
    await this.kv.setPresenceStatus(uid, next, PRESENCE_TTL_SECONDS);
    return this.buildAuthorizedBroadcast(uid, next, now);
  }

  async handleDisconnect(
    uid: string,
    socketId: string,
    now = new Date(),
  ): Promise<{ recipients: string[]; event: PresenceUpdateEventDTO | null }> {
    const remaining = await this.kv.removePresenceSession(uid, socketId);
    if (remaining > 0) {
      return { recipients: [], event: null };
    }
    await this.kv.clearPresenceStatus(uid);
    return this.buildAuthorizedBroadcast(uid, "offline", now);
  }

  /** Returns presence only when authorized (accepted friend, non-blocked, showOnlineStatus === true). */
  async getPresenceForViewer(viewerUid: string, targetUid: string): Promise<Presence | undefined> {
    if (viewerUid === targetUid) {
      return this.kv.getPresenceStatus(targetUid);
    }
    if (await this.socialRepo.isBlockedEitherWay(viewerUid, targetUid)) {
      return undefined;
    }
    if (!(await this.socialRepo.areFriends(viewerUid, targetUid))) {
      return undefined;
    }
    const settings = await this.socialRepo.getPrivacySettings(targetUid);
    if (!settings.showOnlineStatus) {
      return undefined;
    }
    return this.kv.getPresenceStatus(targetUid);
  }

  async getVisibleFriendPresenceSnapshot(
    viewerUid: string,
  ): Promise<Array<{ uid: string; presence: Presence }>> {
    const friendUids = await this.socialRepo.listFriendUids(viewerUid);
    const out: Array<{ uid: string; presence: Presence }> = [];
    for (const friendUid of friendUids) {
      const presence = await this.getPresenceForViewer(viewerUid, friendUid);
      if (presence) {
        out.push({ uid: friendUid, presence });
      }
    }
    return out;
  }

  private async buildAuthorizedBroadcast(
    uid: string,
    presence: Presence,
    now: Date,
  ): Promise<{ recipients: string[]; event: PresenceUpdateEventDTO | null }> {
    const settings = await this.socialRepo.getPrivacySettings(uid);
    if (!settings.showOnlineStatus) {
      return { recipients: [], event: null };
    }
    const friendUids = await this.socialRepo.listFriendUids(uid);
    const recipients: string[] = [];
    for (const friendUid of friendUids) {
      if (!(await this.socialRepo.isBlockedEitherWay(uid, friendUid))) {
        recipients.push(friendUid);
      }
    }
    return {
      recipients,
      event: {
        uid,
        presence,
        updatedAtIso: now.toISOString(),
      },
    };
  }
}
