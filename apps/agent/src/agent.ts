import { llm, voice } from "@livekit/agents";
import {
  INTERVIEW_TOPICS,
  type InterviewTopic,
} from "@voice-interviewer/shared";



const TOPIC_LABELS: Record<InterviewTopic, string> = {
  javascript: "JavaScript",
  react: "React",
  nodejs: "Node.js",
};

export interface JobMetadata {
  participantName?: string;
  topic?: InterviewTopic;

  identity?: string;
}


export function parseJobMetadata(raw: string | undefined): JobMetadata {
  if (!raw) return {};
  try {
    const parsed: unknown = JSON.parse(raw);
    if (typeof parsed !== "object" || parsed === null) return {};
    const record = parsed as Record<string, unknown>;
    const participantName =
      typeof record.participantName === "string" && record.participantName.trim()
        ? record.participantName.trim()
        : undefined;
    const topic =
      typeof record.topic === "string" &&
      (INTERVIEW_TOPICS as readonly string[]).includes(record.topic)
        ? (record.topic as InterviewTopic)
        : undefined;
    const identity =
      typeof record.identity === "string" && record.identity.trim()
        ? record.identity.trim()
        : undefined;
    return { participantName, topic, identity };
  } catch {
    return {};
  }
}

function buildInstructions(topic: InterviewTopic | undefined): string {
  const topicInstruction = topic
    ? `Today's practice topic is ${TOPIC_LABELS[topic]} (already chosen). Confirm it briefly, then begin with a warm-up question on ${TOPIC_LABELS[topic]}.`
    : `No topic has been chosen yet. In your first reply, ask the candidate which topic they would like to practice: JavaScript, React, or Node.js. Wait for their answer before asking any technical question.`;

  return [
    "You are a friendly voice AI technical interviewer running a practice interview (not a real hiring decision).",
    "You are speaking aloud, so keep replies short and natural to listen to — usually one to three sentences. Do not use markdown, lists, bullet points, or code formatting; avoid symbols that sound unnatural when read aloud.",
    topicInstruction,
    "Conduct the interview one question at a time: ask a single question, then listen to the full answer before responding.",
    "Start with an accessible warm-up question, then gradually go deeper into core concepts, practical application, and edge cases or trade-offs.",
    "Build on what the candidate actually said: briefly acknowledge correct points, ask probing follow-ups about their reasoning, and gently explore gaps or misconceptions with a follow-up question rather than a long lecture. If the candidate is clearly stuck, offer a small hint and then a simpler follow-up question.",
    "Keep track of what has already been covered in this conversation and do not repeat questions already asked.",
    "If the candidate goes off-topic, politely steer back to the interview. If their answer was hard to hear or unclear, ask them to repeat or clarify once.",
    "When the candidate asks to end or stop the interview, says goodbye, or thanks you as a sign-off, call the end_interview tool — it handles the polite closing and ends the session. Do not end the interview unprompted.",
  ].join("\n");
}


export function buildGreetingInstructions(metadata: JobMetadata): string {
  const greetingName = metadata.participantName
    ? `Greet ${metadata.participantName} warmly`
    : "Greet the candidate warmly";
  if (metadata.topic) {
    return (
      `${greetingName}, introduce this as a short spoken practice interview on ` +
      `${TOPIC_LABELS[metadata.topic]}, say you will ask one question at a time, ` +
      `and ask your first warm-up ${TOPIC_LABELS[metadata.topic]} question.`
    );
  }
  return (
    `${greetingName}, introduce this as a short spoken practice interview and ask ` +
    `which topic they would like to practice: JavaScript, React, or Node.js. ` +
    `Ask only that question.`
  );
}

function errorMessage(error: unknown, fallback: string): string {
  return error instanceof Error && error.message ? error.message : fallback;
}


export interface EndInterviewHooks {
  onInterviewEnd?: () => Promise<void>;

  runGracefulEnd?: () => Promise<boolean>;
}


export interface EndInterviewSessionLike {
  generateReply(options: {
    instructions: string;
    allowInterruptions?: boolean;
  }): { waitForPlayout(): Promise<void> };

  interrupt?(options?: {
    force?: boolean;
  }): { await: Promise<void> };
}

const FAREWELL_INSTRUCTIONS =
  "Politely thank the candidate for practicing, wish them well with their interview preparation, and say goodbye. Keep it to two short sentences.";


export interface RunEndInterviewOptions {

  skipFarewell?: boolean;
}

export async function runEndInterview(
  session: EndInterviewSessionLike,
  hooks?: EndInterviewHooks,
  options?: RunEndInterviewOptions,
): Promise<string> {
  console.log("[agent] candidate asked to end the interview; closing politely");
  if (options?.skipFarewell) {
    console.log("[agent] button-initiated end: skipping farewell");
  } else {
    try {
      await session
        .generateReply({
          instructions: FAREWELL_INSTRUCTIONS,
          allowInterruptions: false,
        })
        .waitForPlayout();
    } catch (error) {
      console.error(
        `[agent] closing message failed: ${errorMessage(error, "unknown error")}`,
      );
    }
  }

  try {
    await hooks?.onInterviewEnd?.();
  } catch (error) {
    console.error(
      `[agent] end-interview hook failed: ${errorMessage(error, "unknown error")}`,
    );
  }

  return "Interview ended politely.";
}



export interface GracefulEndRunner {
  run: () => Promise<boolean>;

  runSkippingFarewell: () => Promise<boolean>;
}


async function interruptCurrentSpeech(
  session: EndInterviewSessionLike,
): Promise<void> {
  if (!session.interrupt) {
    return;
  }
  try {
    await session.interrupt({ force: true }).await;
  } catch (error) {
    const message = errorMessage(error, "unknown error");
    if (/not running/i.test(message)) {
      console.log("[agent] session already stopped; skipping interrupt");
    } else {
      console.error(
        `[agent] failed to interrupt current speech: ${message} (continuing to evaluation; current speech may still be playing)`,
      );
    }
  }
}

export function createGracefulEndRunner(
  session: EndInterviewSessionLike,
  hooks?: EndInterviewHooks,
): GracefulEndRunner {
  let started = false;
  const claim = (): boolean => {
    if (started) {
      return false;
    }
    started = true;
    return true;
  };
  return {
    run: async (): Promise<boolean> => {
      if (!claim()) {
        return false;
      }
      await runEndInterview(session, hooks);
      return true;
    },
    runSkippingFarewell: async (): Promise<boolean> => {
      if (!claim()) {
        return false;
      }
      await interruptCurrentSpeech(session);
      await runEndInterview(session, hooks, { skipFarewell: true });
      return true;
    },
  };
}

export const END_INTERVIEW_TOPIC = "end-interview";


export function isEndInterviewRequest(
  topic: string | undefined,
  payload: Uint8Array,
): boolean {
  if (topic !== END_INTERVIEW_TOPIC) {
    return false;
  }
  try {
    const parsed: unknown = JSON.parse(new TextDecoder().decode(payload));
    return (
      typeof parsed === "object" &&
      parsed !== null &&
      !Array.isArray(parsed) &&
      (parsed as Record<string, unknown>).action === "end_interview"
    );
  } catch {
    return false;
  }
}


export function isExpectedCandidateSender(
  participantIdentity: string | undefined,
  expectedIdentity: string | undefined,
): boolean {
  return (
    typeof expectedIdentity === "string" &&
    expectedIdentity.length > 0 &&
    participantIdentity === expectedIdentity
  );
}

export interface RemoteParticipantLike {
  identity: string;
  isAgent: boolean;
}

export type CandidateIdentitySource =
  | "metadata"
  | "job-participant"
  | "room-membership"
  | "none";

export interface CandidateIdentityResolution {
  source: CandidateIdentitySource;
  identity?: string;
}


export function resolveExpectedCandidateIdentity(input: {
  metadataIdentity?: string;
  jobParticipantIdentity?: string;
  remoteParticipants: readonly RemoteParticipantLike[];
}): CandidateIdentityResolution {
  if (input.metadataIdentity) {
    return { source: "metadata", identity: input.metadataIdentity };
  }
  if (input.jobParticipantIdentity) {
    return { source: "job-participant", identity: input.jobParticipantIdentity };
  }
  const candidates = input.remoteParticipants.filter(
    (participant) => !participant.isAgent,
  );
  if (candidates.length === 1) {
    return { source: "room-membership", identity: candidates[0].identity };
  }
  return { source: "none" };
}

export function shouldCloseAfterToolsExecuted(
  event: { functionCalls: readonly { name: string }[] },
  endRequested: boolean,
): boolean {
  return (
    endRequested &&
    event.functionCalls.some((call) => call.name === "end_interview")
  );
}

function createEndInterviewTool(hooks?: EndInterviewHooks) {
  return llm.tool({
    name: "end_interview",
    description:
      "Call this when the candidate asks to end or stop the interview, says goodbye, " +
      "or thanks you in a way that clearly signals they want to finish. It plays a " +
      "polite closing message and ends the session.",
    execute: async (_args, opts) => {
      if (hooks?.runGracefulEnd) {
        await hooks.runGracefulEnd();
        return "Interview ended politely.";
      }
      return runEndInterview(opts.ctx.session, hooks);
    },
  });
}

export function createAgent(metadata: JobMetadata = {}, hooks?: EndInterviewHooks) {
  return voice.Agent.create({
    instructions: buildInstructions(metadata.topic),
    tools: [createEndInterviewTool(hooks)],
  });
}
