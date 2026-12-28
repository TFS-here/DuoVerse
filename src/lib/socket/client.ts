"use client";

import { io, type Socket } from "socket.io-client";
import {
  CONTRACT_VERSION,
  MatchEndedAckSchema,
  MessageDeliveredAckBatchSchema,
  MessageDeliveredAckSchema,
  REALTIME_NAMESPACE,
  type MatchEndedAckDTO,
  type MessageDeliveredAckBatchDTO,
  type MessageDeliveredAckDTO,
  type SocketAck,
} from "@duoverse/contracts";
import { env, isMockMode } from "@/lib/env";

/**
 * Single Socket.IO client boundary for DuoVerse (`src/lib/socket/`).
 * Feature components must NEVER instantiate `io(...)` directly.
 *
 * Auth: relies strictly on HttpOnly session cookies (`withCredentials: true`).
 * Never stores tokens in localStorage. Remains a no-op adapter in mock mode.
 */

export type SocketConnectionStatus = "mock" | "disconnected" | "connecting" | "connected" | "error";

export interface SocketClientAdapter {
  readonly status: SocketConnectionStatus;
  connect(): void;
  disconnect(): void;
  on<TPayload>(event: string, listener: (payload: TPayload) => void): () => void;
  emit<TPayload>(event: string, payload: TPayload): void;
  emitWithAck<TPayload, TResult>(
    event: string,
    payload: TPayload,
    timeoutMs?: number,
  ): Promise<SocketAck<TResult>>;
  /** Sends a validated `match:ended_ack` receipt strictly containing `{ eventId, deliveryAttemptId }`. */
  sendMatchEndedAck(ack: MatchEndedAckDTO): void;
  /** Sends a validated `message:delivered_ack` strictly containing `{ eventId, deliveryAttemptId }`. */
  sendMessageDeliveredAck(ack: MessageDeliveredAckDTO): void;
  /** Sends a validated `message:delivered_ack_batch` (max 50 seqs per chunk). */
  sendMessageDeliveredAckBatch(payload: MessageDeliveredAckBatchDTO): Promise<SocketAck<unknown>>;
  onStatusChange(listener: (status: SocketConnectionStatus) => void): () => void;
}

export function createMockSocketAdapter(): SocketClientAdapter {
  return {
    status: "mock",
    connect() {
      // Intentionally no-op in mock mode.
    },
    disconnect() {
      // Intentionally no-op in mock mode.
    },
    on() {
      return () => {};
    },
    emit() {
      // Intentionally no-op in mock mode.
    },
    async emitWithAck<TPayload, TResult>(
      event: string,
      payload: TPayload,
    ): Promise<SocketAck<TResult>> {
      void event;
      void payload;
      return {
        ok: false,
        error: {
          code: "MOCK_MODE_ACTIVE",
          message: "Realtime Socket.IO is disabled while NEXT_PUBLIC_API_MODE=mock.",
          requestId: "mock",
        },
      };
    },
    sendMatchEndedAck() {
      // Intentionally no-op in mock mode.
    },
    sendMessageDeliveredAck() {
      // Intentionally no-op in mock mode.
    },
    async sendMessageDeliveredAckBatch() {
      return {
        ok: false,
        error: {
          code: "MOCK_MODE_ACTIVE",
          message: "Realtime Socket.IO is disabled while NEXT_PUBLIC_API_MODE=mock.",
          requestId: "mock",
        },
      };
    },
    onStatusChange() {
      return () => {};
    },
  };
}

function createLiveSocketAdapter(): SocketClientAdapter {
  const baseUrl = (env.socketUrl || env.apiBaseUrl).replace(/\/+$/, "");
  let socket: Socket | null = null;
  let status: SocketConnectionStatus = "disconnected";
  const statusListeners = new Set<(s: SocketConnectionStatus) => void>();

  const setStatus = (next: SocketConnectionStatus) => {
    status = next;
    for (const listener of statusListeners) listener(next);
  };

  const ensureSocket = (): Socket => {
    if (socket) return socket;
    socket = io(`${baseUrl}${REALTIME_NAMESPACE}`, {
      autoConnect: false,
      withCredentials: true,
      transports: ["websocket", "polling"],
      auth: { contractVersion: CONTRACT_VERSION },
      reconnection: true,
      reconnectionAttempts: 8,
      reconnectionDelay: 1_000,
      reconnectionDelayMax: 8_000,
    });

    socket.on("connect", () => setStatus("connected"));
    socket.on("disconnect", () => setStatus("disconnected"));
    socket.on("connect_error", () => setStatus("error"));
    return socket;
  };

  return {
    get status() {
      return status;
    },
    connect() {
      if (!baseUrl) {
        setStatus("error");
        return;
      }
      const s = ensureSocket();
      if (!s.connected) {
        setStatus("connecting");
        s.connect();
      }
    },
    disconnect() {
      if (socket) {
        socket.disconnect();
        setStatus("disconnected");
      }
    },
    on<TPayload>(event: string, listener: (payload: TPayload) => void) {
      const s = ensureSocket();
      const wrapped = (payload: TPayload) => listener(payload);
      s.on(event, wrapped as (...args: unknown[]) => void);
      return () => {
        s.off(event, wrapped as (...args: unknown[]) => void);
      };
    },
    emit<TPayload>(event: string, payload: TPayload) {
      ensureSocket().emit(event, payload);
    },
    emitWithAck<TPayload, TResult>(
      event: string,
      payload: TPayload,
      timeoutMs = 8_000,
    ): Promise<SocketAck<TResult>> {
      const s = ensureSocket();
      return new Promise((resolve) => {
        let settled = false;
        const timer = window.setTimeout(() => {
          if (settled) return;
          settled = true;
          resolve({
            ok: false,
            error: {
              code: "INTERNAL_ERROR",
              message: "The server took too long to respond.",
              requestId: "timeout",
            },
          });
        }, timeoutMs);

        s.emit(event, payload, (ack: SocketAck<TResult>) => {
          if (settled) return;
          settled = true;
          window.clearTimeout(timer);
          resolve(ack);
        });
      });
    },
    sendMatchEndedAck(ack: MatchEndedAckDTO) {
      const parsed = MatchEndedAckSchema.safeParse(ack);
      if (!parsed.success || !socket?.connected) return;
      socket.emit("match:ended_ack", parsed.data);
    },
    sendMessageDeliveredAck(ack: MessageDeliveredAckDTO) {
      const parsed = MessageDeliveredAckSchema.safeParse(ack);
      if (!parsed.success || !socket?.connected) return;
      socket.emit("message:delivered_ack", parsed.data);
    },
    async sendMessageDeliveredAckBatch(payload: MessageDeliveredAckBatchDTO) {
      const parsed = MessageDeliveredAckBatchSchema.safeParse(payload);
      if (!parsed.success) {
        return {
          ok: false,
          error: {
            code: "VALIDATION_ERROR",
            message: "Invalid delivery ACK batch payload.",
            requestId: "client",
          },
        };
      }
      if (!socket?.connected) {
        return {
          ok: false,
          error: {
            code: "OFFLINE",
            message: "Socket is not connected.",
            requestId: "client",
          },
        };
      }
      return new Promise((resolve) => {
        let settled = false;
        const timer = window.setTimeout(() => {
          if (settled) return;
          settled = true;
          resolve({
            ok: false,
            error: {
              code: "INTERNAL_ERROR",
              message: "Delivery ACK batch timed out.",
              requestId: "timeout",
            },
          });
        }, 8_000);
        socket!.emit("message:delivered_ack_batch", parsed.data, (ack: SocketAck<unknown>) => {
          if (settled) return;
          settled = true;
          window.clearTimeout(timer);
          resolve(ack);
        });
      });
    },
    onStatusChange(listener) {
      statusListeners.add(listener);
      listener(status);
      return () => {
        statusListeners.delete(listener);
      };
    },
  };
}

let singletonAdapter: SocketClientAdapter | null = null;

export function getRealtimeSocket(): SocketClientAdapter {
  if (!singletonAdapter) {
    singletonAdapter = isMockMode ? createMockSocketAdapter() : createLiveSocketAdapter();
  }
  return singletonAdapter;
}
