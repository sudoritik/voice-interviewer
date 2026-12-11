"use client";

import { useEffect, useRef, useState } from "react";
import { ConnectionState, Room, RoomEvent, Track } from "livekit-client";
import {
  INTERVIEW_TOPICS,
  type EvaluationResult,
  type InterviewReport,
  type InterviewTopic,
  type TopicFeedback,
} from "@voice-interviewer/shared";



const REPORT_TOPIC = "interview-report";

const END_INTERVIEW_TOPIC = "end-interview";


const END_REPORT_TIMEOUT_MS = 60_000;

const TOPIC_LABELS: Record<string, string> = {
  javascript: "JavaScript",
  react: "React",
  nodejs: "Node.js",
};

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function toStringList(value: unknown): string[] | null {
  if (!Array.isArray(value)) {
    return null;
  }
  return value
    .filter((item): item is string => typeof item === "string")
    .map((item) => item.trim())
    .filter((item) => item.length > 0);
}

function parseEvaluation(value: unknown): EvaluationResult | null {
  if (!isRecord(value)) {
    return null;
  }
  const score = value.overallScore;
  if (typeof score !== "number" || !Number.isFinite(score)) {
    return null;
  }
  const strengths = toStringList(value.strengths);
  const weaknesses = toStringList(value.weaknesses);
  const recommendations = toStringList(value.recommendations);
  if (!strengths || !weaknesses || !recommendations) {
    return null;
  }

  let topicFeedback: TopicFeedback[] = [];
  if (value.topicFeedback !== undefined) {
    if (!Array.isArray(value.topicFeedback)) {
      return null;
    }
    const topics = INTERVIEW_TOPICS as readonly string[];
    topicFeedback = value.topicFeedback.flatMap((entry) => {
      if (!isRecord(entry)) return [];
      const { topic, feedback } = entry;
      if (
        typeof topic !== "string" ||
        !topics.includes(topic) ||
        typeof feedback !== "string" ||
        feedback.trim().length === 0
      ) {
        return [];
      }
      return [{ topic: topic as TopicFeedback["topic"], feedback: feedback.trim() }];
    });
  }

  return {
    overallScore: Math.round(Math.min(100, Math.max(0, score))),
    strengths,
    weaknesses,
    recommendations,
    topicFeedback,
  };
}


export function parseInterviewReport(payload: Uint8Array): InterviewReport | null {
  let parsed: unknown;
  try {
    parsed = JSON.parse(new TextDecoder().decode(payload));
  } catch {
    return null;
  }
  if (!isRecord(parsed)) {
    return null;
  }
  if (typeof parsed.interviewId !== "string" || parsed.interviewId.length === 0) {
    return null;
  }
  if (
    typeof parsed.generatedAt !== "number" ||
    !Number.isFinite(parsed.generatedAt)
  ) {
    return null;
  }
  if (parsed.evaluationStatus !== "completed" && parsed.evaluationStatus !== "failed") {
    return null;
  }

  const evaluationError =
    typeof parsed.evaluationError === "string" && parsed.evaluationError.trim()
      ? parsed.evaluationError.trim()
      : undefined;

  if (parsed.evaluationStatus === "failed") {
    return {
      interviewId: parsed.interviewId,
      generatedAt: parsed.generatedAt,
      evaluationStatus: "failed",
      ...(evaluationError ? { evaluationError } : {}),
      evaluation: null,
    };
  }

  const evaluation = parseEvaluation(parsed.evaluation);
  if (!evaluation) {
    return null;
  }
  return {
    interviewId: parsed.interviewId,
    generatedAt: parsed.generatedAt,
    evaluationStatus: "completed",
    ...(evaluationError ? { evaluationError } : {}),
    evaluation,
  };
}

type TokenResponse = {
  url: string;
  roomName: string;
  identity: string;
  token: string;
};

function errorMessage(error: unknown, fallback: string): string {
  return error instanceof Error && error.message ? error.message : fallback;
}

async function fetchToken(topic: InterviewTopic | null): Promise<TokenResponse> {
  const response = await fetch("/api/livekit/token", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(topic ? { topic } : {}),
  });

  let data: unknown = null;
  try {
    data = await response.json();
  } catch {
  }

  if (!response.ok) {
    const message =
      typeof data === "object" &&
      data !== null &&
      "error" in data &&
      typeof (data as { error: unknown }).error === "string"
        ? (data as { error: string }).error
        : `Token request failed (HTTP ${response.status}).`;
    throw new Error(message);
  }

  if (
    typeof data !== "object" ||
    data === null ||
    typeof (data as TokenResponse).url !== "string" ||
    typeof (data as TokenResponse).roomName !== "string" ||
    typeof (data as TokenResponse).identity !== "string" ||
    typeof (data as TokenResponse).token !== "string"
  ) {
    throw new Error("Token endpoint returned an unexpected response.");
  }

  const tokenResponse = data as TokenResponse;
  if (
    !tokenResponse.url ||
    !tokenResponse.roomName ||
    !tokenResponse.identity ||
    !tokenResponse.token
  ) {
    throw new Error("Token endpoint returned an incomplete response.");
  }
  return tokenResponse;
}

export default function LiveKitRoom() {
  const [connectionState, setConnectionState] = useState<ConnectionState>(
    ConnectionState.Disconnected,
  );
  const [roomName, setRoomName] = useState<string | null>(null);
  const [identity, setIdentity] = useState<string | null>(null);
  const [micEnabled, setMicEnabled] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [isBusy, setIsBusy] = useState(false);
  const [report, setReport] = useState<InterviewReport | null>(null);
  const [topic, setTopic] = useState<InterviewTopic | null>(null);
  const [agentPresent, setAgentPresent] = useState(false);
  const [interviewerSpeaking, setInterviewerSpeaking] = useState(false);
  const [endingInterview, setEndingInterview] = useState(false);
  const [endTimedOut, setEndTimedOut] = useState(false);
  const endingRef = useRef(false);
  const endTimeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const reportRef = useRef<InterviewReport | null>(null);
  const [interviewCompleted, setInterviewCompleted] = useState(false);
  const completedRef = useRef(false);

  const clearEnding = () => {
    endingRef.current = false;
    setEndingInterview(false);
    setEndTimedOut(false);
    if (endTimeoutRef.current !== null) {
      clearTimeout(endTimeoutRef.current);
      endTimeoutRef.current = null;
    }
  };

  const roomRef = useRef<Room | null>(null);

  const audioContainerRef = useRef<HTMLDivElement | null>(null);

  const clearRemoteAudioElements = () => {
    audioContainerRef.current?.replaceChildren();
  };

  const isConnected = connectionState === ConnectionState.Connected;
  const canConnect =
    !isBusy && connectionState === ConnectionState.Disconnected;

  const handleConnect = async () => {
    if (roomRef.current || isBusy) return;

    setError(null);
    setReport(null);
    reportRef.current = null;
    completedRef.current = false;
    setInterviewCompleted(false);
    clearEnding();
    setIsBusy(true);
    setConnectionState(ConnectionState.Connecting);

    let room: Room | null = null;
    try {
      const credentials = await fetchToken(topic);

      room = new Room();
      roomRef.current = room;

      room.on(RoomEvent.ConnectionStateChanged, (state) => {
        setConnectionState(state);
        if (state === ConnectionState.Disconnected) {
          setMicEnabled(false);
          setAgentPresent(false);
          setInterviewerSpeaking(false);
          if (roomRef.current === room) {
            roomRef.current = null;
          }
        }
      });
      room.on(RoomEvent.Disconnected, () => {
        const wasEnding = endingRef.current;
        clearEnding();
        setConnectionState(ConnectionState.Disconnected);
        setMicEnabled(false);
        setAgentPresent(false);
        setInterviewerSpeaking(false);
        clearRemoteAudioElements();
        if (wasEnding) {
          setError(
            "Interview ended without feedback. The interviewer disconnected before sending a report.",
          );
        }
        if (roomRef.current === room) {
          roomRef.current = null;
        }
      });

      const activeRoom = room;
      activeRoom.on(RoomEvent.ParticipantConnected, () => {
        setAgentPresent(activeRoom.remoteParticipants.size > 0);
      });
      activeRoom.on(RoomEvent.ParticipantDisconnected, () => {
        setAgentPresent(activeRoom.remoteParticipants.size > 0);
        setInterviewerSpeaking(false);
        if (
          endingRef.current &&
          activeRoom.remoteParticipants.size === 0 &&
          !reportRef.current
        ) {
          clearEnding();
          setError(
            "Interview ended without feedback. The interviewer disconnected before sending a report.",
          );
        }
      });
      activeRoom.on(RoomEvent.ActiveSpeakersChanged, (speakers) => {
        const localIdentity = activeRoom.localParticipant?.identity;
        setInterviewerSpeaking(
          speakers.some((participant) => participant.identity !== localIdentity),
        );
      });

      room.on(RoomEvent.TrackSubscribed, (track) => {
        if (track.kind !== Track.Kind.Audio) return;
        const element = track.attach();
        element.autoplay = true;
        audioContainerRef.current?.appendChild(element);
      });
      room.on(RoomEvent.TrackUnsubscribed, (track) => {
        if (track.kind !== Track.Kind.Audio) return;
        for (const element of track.detach()) {
          element.remove();
        }
      });

      room.on(RoomEvent.DataReceived, (payload, _participant, _kind, topic) => {
        if (topic !== REPORT_TOPIC) return;
        if (completedRef.current) return;
        const parsedReport = parseInterviewReport(payload);
        if (!parsedReport) {
          console.warn(
            "[LiveKitRoom] ignored malformed interview-report payload",
          );
          return;
        }
        reportRef.current = parsedReport;
        setReport(parsedReport);
        completedRef.current = true;
        setInterviewCompleted(true);
        clearEnding();
        void handleDisconnect();
      });

      setRoomName(credentials.roomName);
      setIdentity(credentials.identity);

      await room.connect(credentials.url, credentials.token);

      try {
        await room.startAudio();
      } catch (audioError) {
        setError(
          `Connected, but browser audio playback could not be started: ${errorMessage(
            audioError,
            "autoplay was blocked",
          )}. If you cannot hear the other participant, click End interview, then Connect again.`,
        );
      }

      try {
        await room.localParticipant.setMicrophoneEnabled(true);
        setMicEnabled(room.localParticipant.isMicrophoneEnabled);
      } catch (micError) {
        setMicEnabled(false);
        setError(
          `Connected, but the microphone could not be enabled: ${errorMessage(
            micError,
            "permission was denied",
          )}. Allow microphone access, then use the microphone button.`,
        );
      }
    } catch (connectError) {
      setError(
        errorMessage(
          connectError,
          "Failed to connect to LiveKit. Please try again.",
        ),
      );
      setConnectionState(ConnectionState.Disconnected);
      setMicEnabled(false);
      setAgentPresent(false);
      setInterviewerSpeaking(false);
      clearRemoteAudioElements();
      setRoomName(null);
      setIdentity(null);

      if (room) {
        try {
          await room.disconnect();
        } catch {
        }
        if (roomRef.current === room) {
          roomRef.current = null;
        }
      }
    } finally {
      setIsBusy(false);
    }
  };

  const handleEndInterview = async () => {
    const room = roomRef.current;
    if (!room || isBusy || endingRef.current || completedRef.current) return;

    endingRef.current = true;
    setEndingInterview(true);
    setEndTimedOut(false);
    setError(null);
    try {
      const agent = [...room.remoteParticipants.values()].find(
        (participant) => participant.isAgent,
      );
      await room.localParticipant.publishData(
        new TextEncoder().encode(JSON.stringify({ action: "end_interview" })),
        {
          reliable: true,
          topic: END_INTERVIEW_TOPIC,
          ...(agent ? { destinationIdentities: [agent.identity] } : {}),
        },
      );
    } catch (publishError) {
      clearEnding();
      setError(
        `Could not ask the interviewer to end the interview: ${errorMessage(
          publishError,
          "send failed",
        )}. Use Disconnect to leave now.`,
      );
      return;
    }
    try {
      await room.localParticipant.setMicrophoneEnabled(false);
      setMicEnabled(room.localParticipant.isMicrophoneEnabled);
    } catch (micError) {
      console.warn(
        `[LiveKitRoom] could not disable microphone after end request: ${errorMessage(
          micError,
          "unknown error",
        )}`,
      );
    }
    endTimeoutRef.current = setTimeout(() => {
      setEndTimedOut(true);
    }, END_REPORT_TIMEOUT_MS);
  };

  const handleDisconnect = async () => {
    const room = roomRef.current;
    if (!room || isBusy) return;

    setError(null);
    setIsBusy(true);
    try {
      await room.disconnect();
    } catch (disconnectError) {
      setError(
        errorMessage(disconnectError, "Failed to disconnect from LiveKit."),
      );
    } finally {
      roomRef.current = null;
      clearEnding();
      clearRemoteAudioElements();
      setMicEnabled(false);
      setAgentPresent(false);
      setInterviewerSpeaking(false);
      setConnectionState(ConnectionState.Disconnected);
      setIsBusy(false);
    }
  };

  const handleToggleMicrophone = async () => {
    const room = roomRef.current;
    if (!room || !isConnected || isBusy) return;

    setError(null);
    setIsBusy(true);
    try {
      await room.localParticipant.setMicrophoneEnabled(!micEnabled);
      setMicEnabled(room.localParticipant.isMicrophoneEnabled);
    } catch (micError) {
      setMicEnabled(room.localParticipant.isMicrophoneEnabled);
      setError(
        `Microphone could not be ${micEnabled ? "enabled" : "disabled"}: ${errorMessage(
          micError,
          "please check microphone permission and try again",
        )}.`,
      );
    } finally {
      setIsBusy(false);
    }
  };

  useEffect(() => {
    return () => {
      const room = roomRef.current;
      roomRef.current = null;
      if (endTimeoutRef.current !== null) {
        clearTimeout(endTimeoutRef.current);
        endTimeoutRef.current = null;
      }
      if (room) {
        room.removeAllListeners();
        void room.disconnect().catch(() => undefined);
      }
    };
  }, []);

  const statusText = interviewCompleted
    ? "Interview complete"
    : endingInterview
      ? endTimedOut
        ? "Still waiting for feedback — you can disconnect now"
        : "Ending interview — waiting for feedback…"
    : connectionState === ConnectionState.Connecting
      ? "Connecting…"
      : connectionState === ConnectionState.Reconnecting ||
          connectionState === ConnectionState.SignalReconnecting
        ? "Reconnecting…"
        : !isConnected
          ? "Not connected"
          : interviewerSpeaking
            ? "Interviewer speaking"
            : agentPresent
              ? "Interviewer listening"
              : "Connected — waiting for interviewer";
  const statusDotClass = interviewerSpeaking
    ? "bg-white"
    : isConnected
      ? "bg-zinc-400"
      : connectionState === ConnectionState.Disconnected
        ? "bg-zinc-700"
        : "bg-zinc-500";

  return (
    <section
      aria-labelledby="livekit-heading"
      className="rounded-lg border border-zinc-800 bg-[#111111] p-6"
    >
      <h2 id="livekit-heading" className="text-lg font-semibold text-zinc-50">
        Interview session
      </h2>

      <fieldset className="mt-5" disabled={!canConnect}>
        <legend className="text-sm font-medium text-zinc-300">Topic</legend>
        <div className="mt-2 flex flex-wrap gap-2">
          {INTERVIEW_TOPICS.map((topicId) => (
            <button
              key={topicId}
              type="button"
              aria-pressed={topic === topicId}
              onClick={() => setTopic(topicId)}
              className={
                topic === topicId
                  ? "cursor-pointer rounded-md bg-white px-3 py-1.5 text-sm font-semibold text-zinc-950 transition hover:bg-zinc-200 disabled:cursor-not-allowed"
                  : "cursor-pointer rounded-md border border-zinc-700 bg-transparent px-3 py-1.5 text-sm font-medium text-zinc-300 transition hover:border-zinc-500 hover:text-white disabled:cursor-not-allowed"
              }
            >
              {TOPIC_LABELS[topicId]}
            </button>
          ))}
          <button
            type="button"
            aria-pressed={topic === null}
            onClick={() => setTopic(null)}
            className={
              topic === null
                ? "cursor-pointer rounded-md bg-white px-3 py-1.5 text-sm font-semibold text-zinc-950 transition hover:bg-zinc-200 disabled:cursor-not-allowed"
                : "cursor-pointer rounded-md border border-zinc-700 bg-transparent px-3 py-1.5 text-sm font-medium text-zinc-300 transition hover:border-zinc-500 hover:text-white disabled:cursor-not-allowed"
            }
          >
            Decide in conversation
          </button>
        </div>
      </fieldset>

      <p className="mt-5 flex items-center gap-2 text-sm text-zinc-300">
        <span aria-hidden="true" className={`h-2 w-2 rounded-full ${statusDotClass}`} />
        <span>
          Status: <strong className="font-semibold text-zinc-50">{statusText}</strong>
        </span>
      </p>
      {roomName ? (
        <p className="mt-1 text-xs text-zinc-400">
          Room: <code className="font-mono">{roomName}</code>
        </p>
      ) : null}
      {identity ? (
        <p className="mt-1 text-xs text-zinc-400">
          Identity: <code className="font-mono">{identity}</code>
        </p>
      ) : null}
      {error ? (
        <p
          role="alert"
          className="mt-4 rounded-md border border-zinc-700 bg-zinc-900 px-4 py-3 text-sm text-zinc-100"
        >
          {error}
        </p>
      ) : null}
      <div className="mt-5 flex flex-wrap gap-2">
        <button
          type="button"
          onClick={() => void handleConnect()}
          disabled={!canConnect}
          className="cursor-pointer rounded-md bg-white px-4 py-2 text-sm font-semibold text-zinc-950 transition hover:bg-zinc-200 focus-visible:ring-2 focus-visible:ring-white focus-visible:ring-offset-2 focus-visible:ring-offset-black focus-visible:outline-none disabled:cursor-not-allowed disabled:opacity-40"
        >
          Connect
        </button>
        {!interviewCompleted ? (
          <button
            type="button"
            onClick={() =>
              void (endingInterview && !endTimedOut
                ? undefined
                : endTimedOut || !isConnected
                  ? handleDisconnect()
                  : handleEndInterview())
            }
            disabled={
              (endingInterview && !endTimedOut) ||
              isBusy ||
              connectionState === ConnectionState.Disconnected
            }
            className="cursor-pointer rounded-md border border-zinc-700 bg-transparent px-4 py-2 text-sm font-medium text-zinc-200 transition hover:border-zinc-500 hover:text-white focus-visible:ring-2 focus-visible:ring-white focus-visible:ring-offset-2 focus-visible:ring-offset-black focus-visible:outline-none disabled:cursor-not-allowed disabled:opacity-40"
          >
            {endingInterview && !endTimedOut
              ? "Ending…"
              : endTimedOut
                ? "Disconnect now"
                : isConnected
                  ? "End interview"
                  : "Disconnect"}
          </button>
        ) : null}
        <button
          type="button"
          onClick={() => void handleToggleMicrophone()}
          disabled={isBusy || !isConnected}
          aria-pressed={micEnabled}
          className="cursor-pointer rounded-md border border-zinc-700 bg-transparent px-4 py-2 text-sm font-medium text-zinc-200 transition hover:border-zinc-500 hover:text-white focus-visible:ring-2 focus-visible:ring-white focus-visible:ring-offset-2 focus-visible:ring-offset-black focus-visible:outline-none disabled:cursor-not-allowed disabled:opacity-40"
        >
          {micEnabled ? "Disable microphone" : "Enable microphone"}
        </button>
      </div>
      {isConnected ? (
        <p className="mt-3 text-sm text-zinc-400">
          Microphone: {micEnabled ? "on" : "off"}
        </p>
      ) : null}
      {report ? (
        <section
          aria-labelledby="report-heading"
          className="mt-8 border-t border-zinc-800 pt-6"
        >
          <h3 id="report-heading" className="text-base font-semibold text-zinc-50">
            Interview feedback
          </h3>
          {report.evaluationStatus === "failed" ? (
            <p className="mt-3 rounded-md border border-zinc-700 bg-zinc-900 px-4 py-3 text-sm text-zinc-100">
              Evaluation could not be completed.
              {report.evaluationError ? ` ${report.evaluationError}` : ""}
            </p>
          ) : report.evaluation ? (
            <>
              <p className="mt-3 text-sm text-zinc-300">
                Overall score:{" "}
                <strong className="text-base font-semibold text-zinc-50">
                  {report.evaluation.overallScore}
                </strong>{" "}
                / 100
              </p>
              {report.evaluation.strengths.length > 0 ? (
                <>
                  <h4 className="mt-5 text-sm font-semibold text-zinc-100">Strengths</h4>
                  <ul className="mt-2 list-disc space-y-1 pl-5 text-sm text-zinc-300">
                    {report.evaluation.strengths.map((item, index) => (
                      <li key={index}>{item}</li>
                    ))}
                  </ul>
                </>
              ) : null}
              {report.evaluation.weaknesses.length > 0 ? (
                <>
                  <h4 className="mt-5 text-sm font-semibold text-zinc-100">Weaknesses</h4>
                  <ul className="mt-2 list-disc space-y-1 pl-5 text-sm text-zinc-300">
                    {report.evaluation.weaknesses.map((item, index) => (
                      <li key={index}>{item}</li>
                    ))}
                  </ul>
                </>
              ) : null}
              {report.evaluation.recommendations.length > 0 ? (
                <>
                  <h4 className="mt-5 text-sm font-semibold text-zinc-100">Recommendations</h4>
                  <ul className="mt-2 list-disc space-y-1 pl-5 text-sm text-zinc-300">
                    {report.evaluation.recommendations.map((item, index) => (
                      <li key={index}>{item}</li>
                    ))}
                  </ul>
                </>
              ) : null}
              {report.evaluation.topicFeedback.length > 0 ? (
                <>
                  <h4 className="mt-5 text-sm font-semibold text-zinc-100">Topic feedback</h4>
                  <ul className="mt-2 list-disc space-y-1 pl-5 text-sm text-zinc-300">
                    {report.evaluation.topicFeedback.map((entry, index) => (
                      <li key={index}>
                        <strong>{TOPIC_LABELS[entry.topic] ?? entry.topic}:</strong>{" "}
                        {entry.feedback}
                      </li>
                    ))}
                  </ul>
                </>
              ) : null}
            </>
          ) : null}
        </section>
      ) : null}
      
      <div ref={audioContainerRef} aria-hidden="true" />
    </section>
  );
}
