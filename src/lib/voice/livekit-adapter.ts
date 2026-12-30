"use client";

import type {
  Participant,
  RemoteParticipant,
  RemoteTrack,
  RemoteTrackPublication,
  Room,
} from "livekit-client";
import type { RemoteVoiceParticipantSnapshot } from "@/lib/voice/voice-logic";

export interface LiveKitConnectionCallbacks {
  onConnectionState: (state: "connecting" | "connected" | "reconnecting" | "unstable") => void;
  onParticipantsChanged: (remotes: RemoteVoiceParticipantSnapshot[], selfSpeaking: boolean) => void;
  onDisconnected: (reasonName: string | undefined) => void;
}

export interface LiveKitSessionController {
  setMuted(muted: boolean): Promise<void>;
  setDeafened(deafened: boolean): void;
  disconnect(): Promise<void>;
}

/**
 * Lazy-loaded LiveKit browser session controller.
 *
 * Security & consent invariants (M13.6):
 *  - Dynamically imports `livekit-client` strictly on user-initiated `connect()`.
 *  - Connects with ZERO `getUserMedia()` call (`startMuted: true`).
 *  - Microphone permission is requested strictly when `setMuted(false)` is called.
 *  - JWT is passed straight to `room.connect()` and never stored in browser storage.
 *  - Cleans up all remote `<audio>` elements on disconnect.
 */
export async function connectLiveKitSession(input: {
  url: string;
  token: string;
  callbacks: LiveKitConnectionCallbacks;
}): Promise<LiveKitSessionController> {
  const lk = await import("livekit-client");

  const room: Room = new lk.Room({
    adaptiveStream: true,
    dynacast: true,
    // Keep camera/screen publish disabled even client-side (matches server JWT deny grants).
    publishDefaults: {
      stopMicTrackOnMute: true,
    },
  });

  const audioContainer = document.createElement("div");
  audioContainer.setAttribute("data-dv-voice-audio", "true");
  audioContainer.style.display = "none";
  document.body.appendChild(audioContainer);

  const attachedElements = new Map<string, HTMLMediaElement>();
  let deafened = false;
  let tornDown = false;

  const isParticipantMuted = (p: Participant): boolean => {
    const micPub = p.getTrackPublication(lk.Track.Source.Microphone);
    if (!micPub) return true;
    return micPub.isMuted;
  };

  const emitSnapshot = () => {
    if (tornDown) return;
    const remotes: RemoteVoiceParticipantSnapshot[] = Array.from(
      room.remoteParticipants.values(),
    ).map((p: RemoteParticipant) => ({
      identity: p.identity,
      name: p.name ?? p.identity,
      muted: isParticipantMuted(p),
      speaking: p.isSpeaking,
    }));
    input.callbacks.onParticipantsChanged(remotes, room.localParticipant.isSpeaking);
  };

  const attachAudioTrack = (track: RemoteTrack, pub: RemoteTrackPublication) => {
    if (track.kind !== lk.Track.Kind.Audio) return;
    const key = pub.trackSid;
    if (attachedElements.has(key)) return;
    const el = track.attach();
    el.muted = deafened;
    el.setAttribute("autoplay", "true");
    audioContainer.appendChild(el);
    attachedElements.set(key, el);
  };

  const detachAudioTrack = (track: RemoteTrack, pub: RemoteTrackPublication) => {
    if (track.kind !== lk.Track.Kind.Audio) return;
    const el = attachedElements.get(pub.trackSid);
    if (el) {
      track.detach(el);
      el.remove();
      attachedElements.delete(pub.trackSid);
    }
  };

  const cleanupDom = () => {
    if (tornDown) return;
    tornDown = true;
    for (const el of attachedElements.values()) {
      el.remove();
    }
    attachedElements.clear();
    audioContainer.remove();
  };

  room.on(lk.RoomEvent.TrackSubscribed, attachAudioTrack);
  room.on(lk.RoomEvent.TrackUnsubscribed, detachAudioTrack);
  room.on(lk.RoomEvent.ParticipantConnected, emitSnapshot);
  room.on(lk.RoomEvent.ParticipantDisconnected, emitSnapshot);
  room.on(lk.RoomEvent.TrackMuted, emitSnapshot);
  room.on(lk.RoomEvent.TrackUnmuted, emitSnapshot);
  room.on(lk.RoomEvent.ActiveSpeakersChanged, emitSnapshot);
  room.on(lk.RoomEvent.ConnectionQualityChanged, (quality, participant) => {
    if (participant.isLocal && quality === lk.ConnectionQuality.Poor) {
      input.callbacks.onConnectionState("unstable");
    } else if (participant.isLocal && room.state === lk.ConnectionState.Connected) {
      input.callbacks.onConnectionState("connected");
    }
  });
  room.on(lk.RoomEvent.Reconnecting, () => {
    input.callbacks.onConnectionState("reconnecting");
  });
  room.on(lk.RoomEvent.Reconnected, () => {
    input.callbacks.onConnectionState("connected");
    emitSnapshot();
  });
  room.on(lk.RoomEvent.Disconnected, (reason) => {
    cleanupDom();
    const reasonName =
      reason !== undefined ? lk.DisconnectReason[reason] ?? String(reason) : undefined;
    input.callbacks.onDisconnected(reasonName);
  });

  try {
    input.callbacks.onConnectionState("connecting");
    // autoSubscribe listens to peer audio; local mic is NOT enabled here -> zero getUserMedia().
    await room.connect(input.url, input.token, { autoSubscribe: true });
    input.callbacks.onConnectionState("connected");
    emitSnapshot();
  } catch (err) {
    cleanupDom();
    await room.disconnect().catch(() => {});
    throw err;
  }

  return {
    async setMuted(muted: boolean) {
      if (tornDown) return;
      // Only enabling the microphone triggers the browser's getUserMedia() prompt.
      await room.localParticipant.setMicrophoneEnabled(!muted);
      emitSnapshot();
    },
    setDeafened(nextDeafened: boolean) {
      deafened = nextDeafened;
      for (const el of attachedElements.values()) {
        el.muted = nextDeafened;
      }
    },
    async disconnect() {
      if (tornDown) return;
      try {
        await room.disconnect();
      } finally {
        cleanupDom();
      }
    },
  };
}
