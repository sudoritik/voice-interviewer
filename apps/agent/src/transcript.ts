import type { TranscriptMessage } from "@voice-interviewer/shared";



export interface ConversationItemLike {
  id?: unknown;
  type?: unknown;
  role?: unknown;
  textContent?: unknown;
  interrupted?: unknown;
  createdAt?: unknown;
}


export function toTranscriptMessage(
  item: ConversationItemLike,
): TranscriptMessage | null {
  if (item.type !== "message") {
    return null;
  }
  if (item.role !== "user" && item.role !== "assistant") {
    return null;
  }
  if (typeof item.id !== "string" || item.id.length === 0) {
    return null;
  }
  if (typeof item.textContent !== "string" || item.textContent.trim().length === 0) {
    return null;
  }
  return {
    id: item.id,
    role: item.role,
    content: item.textContent,
    createdAt:
      typeof item.createdAt === "number" && Number.isFinite(item.createdAt)
        ? item.createdAt
        : 0,
    interrupted: item.interrupted === true,
  };
}

export interface TranscriptCollector {

  add(item: ConversationItemLike): TranscriptMessage | null;
  messages(): TranscriptMessage[];
  readonly size: number;
}


export function createTranscriptCollector(): TranscriptCollector {
  const byId = new Map<string, TranscriptMessage>();
  const ordered: TranscriptMessage[] = [];
  return {
    add(item: ConversationItemLike): TranscriptMessage | null {
      const message = toTranscriptMessage(item);
      if (!message) {
        return null;
      }
      const existing = byId.get(message.id);
      if (existing) {
        Object.assign(existing, message);
        return existing;
      }
      byId.set(message.id, message);
      ordered.push(message);
      return message;
    },
    messages(): TranscriptMessage[] {
      return ordered.map((message) => ({ ...message }));
    },
    get size(): number {
      return ordered.length;
    },
  };
}
