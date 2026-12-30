import type { NotificationItemDTO } from "@duoverse/contracts";
import type { NotificationItem } from "@/types";

export function formatShortRelativeTime(iso: string, nowMs = Date.now()): string {
  const ts = Date.parse(iso);
  if (Number.isNaN(ts)) return "";
  const diffSec = Math.max(0, Math.floor((nowMs - ts) / 1_000));
  if (diffSec < 60) return "Just now";
  const diffMin = Math.floor(diffSec / 60);
  if (diffMin < 60) return `${diffMin}m ago`;
  const diffHr = Math.floor(diffMin / 60);
  if (diffHr < 24) return `${diffHr}h ago`;
  const diffDay = Math.floor(diffHr / 24);
  if (diffDay < 30) return `${diffDay}d ago`;
  return new Date(ts).toISOString().slice(0, 10);
}

export function mapNotificationDtoToItem(dto: NotificationItemDTO): NotificationItem {
  return {
    id: dto.id,
    type: dto.type,
    title: dto.title,
    subtitle: dto.subtitle,
    timestampLabel: formatShortRelativeTime(dto.createdAtIso),
    read: dto.read,
    actor: dto.actor,
    roomCode: dto.roomCode,
    roomClosed: dto.roomClosed,
    requestId: dto.requestId,
  };
}

/** Extracts a validated 6-char room code from a room_invite notification (supports legacy subtitle). */
export function extractRoomCodeFromInvite(item: {
  roomCode?: string;
  subtitle?: string;
}): string | null {
  if (item.roomCode && /^[A-Z0-9]{6}$/i.test(item.roomCode.trim())) {
    return item.roomCode.trim().toUpperCase();
  }
  const match = /\bRoom\s+([A-Z0-9]{6})\b/i.exec(item.subtitle ?? "");
  return match?.[1] ? match[1].toUpperCase() : null;
}
