import {
  AgentSessionEventTypes,
  type JobContext,
  ServerOptions,
  cli,
  defineAgent,
  voice,
} from "@livekit/agents";
import { AGENT_NAME, type InterviewTranscript } from "@voice-interviewer/shared";
import dotenv from "dotenv";
import { fileURLToPath } from "node:url";
import {
  createAgent,
  createGracefulEndRunner,
  isEndInterviewRequest,
  isExpectedCandidateSender,
  parseJobMetadata,
  buildGreetingInstructions,
  resolveExpectedCandidateIdentity,
  shouldCloseAfterToolsExecuted,
} from "./agent.js";
import {
  buildInterviewReport,
  createOpenRouterEvaluationLLM,
  publishInterviewReport,
} from "./evaluation.js";
import { createProviders, readProviderConfig } from "./providers.js";
import { createTranscriptCollector } from "./transcript.js";

dotenv.config({ path: ".env.local" });

let providerConfig: ReturnType<typeof readProviderConfig>;
try {
  providerConfig = readProviderConfig();
} catch (error) {
  console.error(
    `[agent] configuration error: ${error instanceof Error ? error.message : String(error)}`,
  );
  process.exit(1);
}

const AGENT_PARTICIPANT_KIND = 4;

function pipelineErrorMessage(error: unknown): string {
  if (error instanceof Error) return error.message;
  if (
    typeof error === "object" &&
    error !== null &&
    "error" in error &&
    (error as { error: unknown }).error instanceof Error
  ) {
    return ((error as { error: Error }).error).message;
  }
  return "unknown pipeline error";
}

export default defineAgent({
  entry: async (ctx: JobContext) => {
    const roomName = ctx.job.room?.name ?? ctx.room.name ?? "(unknown room)";
    const metadata = parseJobMetadata(ctx.job.metadata);
    console.log(
      `[agent] job ${ctx.job.id} assigned for room "${roomName}" ` +
        `(agent: ${ctx.job.agentName || AGENT_NAME}, ` +
        `topic: ${metadata.topic ?? "to be chosen with candidate"})`,
    );

    const providers = createProviders(providerConfig);
    const session = new voice.AgentSession({
      stt: providers.stt,
      llm: providers.llm,
      tts: providers.tts,
    });

    session.on(AgentSessionEventTypes.Error, (event) => {
      console.error(`[agent] pipeline error: ${pipelineErrorMessage(event.error)}`);
    });
    session.on(AgentSessionEventTypes.Close, (event) => {
      console.log(`[agent] session closed (reason: ${event.reason})`);
    });
    session.on(AgentSessionEventTypes.UserInputTranscribed, (event) => {
      if (event.isFinal) {
        console.log(
          `[agent] candidate speech transcribed (${event.transcript.length} chars, final)`,
        );
      }
    });

    const transcript = createTranscriptCollector();
    session.on(AgentSessionEventTypes.ConversationItemAdded, (event) => {
      const captured = transcript.add(event.item);
      if (captured) {
        console.log(
          `[agent] transcript message captured: role=${captured.role} ` +
            `chars=${captured.content.length} interrupted=${captured.interrupted}`,
        );
      }
    });

    let endRequested = false;
    const startedAt = Date.now();
    const onInterviewEnd = async (): Promise<void> => {
      const finalTranscript: InterviewTranscript = {
        interviewId: ctx.job.id,
        roomName,
        participantName: metadata.participantName ?? "Candidate",
        topic: metadata.topic ?? null,
        startedAt,
        endedAt: Date.now(),
        messages: transcript.messages(),
      };
      const report = await buildInterviewReport(
        finalTranscript,
        createOpenRouterEvaluationLLM(providerConfig),
      );
      endRequested = true;
      const candidateIdentity = ctx.room.remoteParticipants.values().next()
        .value?.identity;
      const localParticipant = ctx.room.localParticipant;
      if (!localParticipant) {
        console.error(
          "[agent] failed to publish interview report: agent no longer connected to the room",
        );
        return;
      }
      try {
        await publishInterviewReport(localParticipant, report, candidateIdentity);
        console.log(
          `[agent] interview report published: status=${report.evaluationStatus}`,
        );
      } catch {
        console.error("[agent] failed to publish interview report");
      }
    };

    session.on(AgentSessionEventTypes.FunctionToolsExecuted, (event) => {
      if (shouldCloseAfterToolsExecuted(event, endRequested)) {
        void session.close().catch(() => {
          console.error("[agent] session close failed");
        });
      }
    });

    const gracefulEnd = createGracefulEndRunner(session, { onInterviewEnd });

    ctx.room.on("dataReceived", (payload, participant, _kind, topic) => {
      if (!isEndInterviewRequest(topic, payload)) {
        return;
      }
      const resolution = resolveExpectedCandidateIdentity({
        metadataIdentity: metadata.identity,
        jobParticipantIdentity: ctx.job.participant?.identity,
        remoteParticipants: [...ctx.room.remoteParticipants.values()].map(
          (remote) => ({
            identity: remote.identity,
            isAgent: remote.info.kind === AGENT_PARTICIPANT_KIND,
          }),
        ),
      });
      if (
        !isExpectedCandidateSender(participant?.identity, resolution.identity)
      ) {
        console.warn(
          `[agent] ignored end-interview request from unexpected participant (identity source: ${resolution.source})`,
        );
        return;
      }
      void (async () => {
        const ran = await gracefulEnd.runSkippingFarewell();
        if (!ran) {
          return;
        }
        try {
          await session.close();
        } catch {
          console.error("[agent] session close failed");
        }
      })();
    });

    ctx.addShutdownCallback(async () => {
      console.log(`[agent] shutdown requested, leaving room "${roomName}"`);
      await session.close();
    });

    ctx.room.on("participantConnected", (participant) => {
      console.log(
        `[agent] participant connected: identity="${participant.identity}" ` +
          `name="${participant.name ?? "(no name)"}"`,
      );
    });
    ctx.room.on("participantDisconnected", (participant) => {
      console.log(
        `[agent] participant disconnected: identity="${participant.identity}" ` +
          `name="${participant.name ?? "(no name)"}"`,
      );
    });

    await session.start({
      agent: createAgent(metadata, {
        onInterviewEnd,
        runGracefulEnd: gracefulEnd.run,
      }),
      room: ctx.room,
      inputOptions: { closeOnDisconnect: true },
    });
    await ctx.connect();

    console.log(
      `[agent] joined room "${ctx.room.name ?? roomName}" ` +
        `as "${ctx.localParticipantIdentity}" ` +
        `(llm model: ${providerConfig.openRouterModel})`,
    );
    for (const participant of ctx.room.remoteParticipants.values()) {
      console.log(
        `[agent] participant already in room: identity="${participant.identity}" ` +
          `name="${participant.name ?? "(no name)"}"`,
      );
    }

    try {
      await session
        .generateReply({ instructions: buildGreetingInstructions(metadata) })
        .waitForPlayout();
    } catch (error) {
      console.error(
        `[agent] greeting failed: ${error instanceof Error ? error.message : String(error)}`,
      );
    }
  },
});

cli.runApp(
  new ServerOptions({
    agent: fileURLToPath(import.meta.url),
    agentName: AGENT_NAME,
    wsURL: process.env.LIVEKIT_URL,
    apiKey: process.env.LIVEKIT_API_KEY,
    apiSecret: process.env.LIVEKIT_API_SECRET,
  }),
);
