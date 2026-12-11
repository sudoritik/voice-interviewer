import { randomUUID } from "node:crypto";
import { AGENT_NAME, INTERVIEW_TOPICS, type InterviewTopic } from "@voice-interviewer/shared";
import { auth } from "@/auth";
import {
  AccessToken,
  RoomAgentDispatch,
  RoomConfiguration,
} from "livekit-server-sdk";
import { NextResponse } from "next/server";



export const runtime = "nodejs";

const TOKEN_TTL = "1h";
const MAX_PARTICIPANT_NAME_LENGTH = 64;
const MAX_ROOM_NAME_LENGTH = 64;
const ROOM_NAME_PATTERN = /^[A-Za-z0-9][A-Za-z0-9_.\-]*$/;

function jsonError(message: string, status: number): NextResponse {
  return NextResponse.json(
    { error: message },
    { status, headers: { "Cache-Control": "no-store" } },
  );
}

type ValidatedName =
  | { name: string | undefined }
  | { error: string };

function validateOptionalName(
  value: unknown,
  field: string,
  pattern: RegExp,
  maxLength: number,
): ValidatedName {
  if (value === undefined) {
    return { name: undefined };
  }
  if (typeof value !== "string") {
    return { error: `"${field}" must be a string.` };
  }
  const trimmed = value.trim();
  if (
    trimmed.length === 0 ||
    trimmed.length > maxLength ||
    !pattern.test(trimmed)
  ) {
    return {
      error: `"${field}" must be 1-${maxLength} characters of letters, numbers, spaces, "_", ".", or "-" (leading with a letter or number for room names).`,
    };
  }
  return { name: trimmed };
}

export async function POST(request: Request): Promise<NextResponse> {
  const session = await auth();
  if (!session?.user) {
    return jsonError("Unauthorized", 401);
  }

  let bodyText: string;
  try {
    bodyText = await request.text();
  } catch {
    return jsonError("Could not read the request body.", 400);
  }

  let body: Record<string, unknown> = {};
  if (bodyText.trim() !== "") {
    let parsed: unknown;
    try {
      parsed = JSON.parse(bodyText);
    } catch {
      return jsonError("Request body must be valid JSON.", 400);
    }
    if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) {
      return jsonError("Request body must be a JSON object.", 400);
    }
    body = parsed as Record<string, unknown>;
  }

  let topic: InterviewTopic | undefined;
  if (body.topic !== undefined) {
    if (
      typeof body.topic !== "string" ||
      !(INTERVIEW_TOPICS as readonly string[]).includes(body.topic)
    ) {
      return jsonError(
        `"topic" must be one of: ${INTERVIEW_TOPICS.join(", ")}.`,
        400,
      );
    }
    topic = body.topic as InterviewTopic;
  }

  const roomNameResult = validateOptionalName(
    body.roomName,
    "roomName",
    ROOM_NAME_PATTERN,
    MAX_ROOM_NAME_LENGTH,
  );
  if ("error" in roomNameResult) {
    return jsonError(roomNameResult.error, 400);
  }

  const livekitUrl = process.env.LIVEKIT_URL?.trim();
  const apiKey = process.env.LIVEKIT_API_KEY?.trim();
  const apiSecret = process.env.LIVEKIT_API_SECRET?.trim();

  if (!livekitUrl || !apiKey || !apiSecret) {
    const missing = [
      !livekitUrl && "LIVEKIT_URL",
      !apiKey && "LIVEKIT_API_KEY",
      !apiSecret && "LIVEKIT_API_SECRET",
    ].filter((name): name is string => Boolean(name));
    return jsonError(
      `LiveKit is not configured on the server. Missing: ${missing.join(", ")}.`,
      500,
    );
  }

  let parsedUrl: URL;
  try {
    parsedUrl = new URL(livekitUrl);
  } catch {
    return jsonError("LIVEKIT_URL must be a valid ws:// or wss:// URL.", 500);
  }
  if (parsedUrl.protocol !== "ws:" && parsedUrl.protocol !== "wss:") {
    return jsonError("LIVEKIT_URL must be a valid ws:// or wss:// URL.", 500);
  }

  const identity = `candidate-${randomUUID()}`;
  const roomName = roomNameResult.name ?? `interview-${randomUUID()}`;
  const sessionName = session.user.name
    ?.replace(/\s+/g, " ")
    .trim()
    .slice(0, MAX_PARTICIPANT_NAME_LENGTH);
  const participantName = sessionName ? sessionName : "Candidate";

  try {
    const token = new AccessToken(apiKey, apiSecret, {
      identity,
      name: participantName,
      ttl: TOKEN_TTL,
    });
    token.addGrant({
      roomJoin: true,
      room: roomName,
      canPublish: true,
      canSubscribe: true,
      canPublishData: true,
    });
    token.roomConfig = new RoomConfiguration({
      agents: [
        new RoomAgentDispatch({
          agentName: AGENT_NAME,
          metadata: JSON.stringify({
            participantName,
            identity,
            ...(topic ? { topic } : {}),
          }),
        }),
      ],
    });

    const jwt = await token.toJwt();

    return NextResponse.json(
      {
        url: livekitUrl,
        roomName,
        identity,
        participantName,
        token: jwt,
      },
      { headers: { "Cache-Control": "no-store" } },
    );
  } catch (error) {
    console.error("Failed to create LiveKit token:", error);
    return jsonError("Failed to create a LiveKit token. Please try again.", 500);
  }
}
