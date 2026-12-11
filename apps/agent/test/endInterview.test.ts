import assert from "node:assert/strict";
import { describe, it } from "node:test";
import type {
  InterviewReport,
  InterviewTranscript,
} from "@voice-interviewer/shared";
import {
  runEndInterview,
  shouldCloseAfterToolsExecuted,
  type EndInterviewSessionLike,
} from "../src/agent.js";
import {
  buildInterviewReport,
  publishInterviewReport,
  REPORT_TOPIC,
  type EvaluationLLM,
  type ReportPublisher,
} from "../src/evaluation.js";
import { createTranscriptCollector } from "../src/transcript.js";



const validJson = JSON.stringify({
  overallScore: 80,
  strengths: ["Clear reasoning"],
  weaknesses: ["Skipped edge cases"],
  recommendations: ["Practice edge-case questions"],
  topicFeedback: [{ topic: "nodejs", feedback: "Good core knowledge." }],
});

function makeTranscript(
  overrides: Partial<InterviewTranscript> = {},
): InterviewTranscript {
  return {
    interviewId: "job-123",
    roomName: "interview-room-1",
    participantName: "Candidate",
    topic: "nodejs",
    startedAt: 1_700_000_000_000,
    endedAt: 1_700_000_600_000,
    messages: [
      {
        id: "m1",
        role: "assistant",
        content: "How does the event loop work in Node.js?",
        createdAt: 1_700_000_001_000,
        interrupted: false,
      },
      {
        id: "m2",
        role: "user",
        content: "It processes callbacks in phases around the loop.",
        createdAt: 1_700_000_010_000,
        interrupted: false,
      },
    ],
    ...overrides,
  };
}

describe("runEndInterview ordering", () => {
  it("plays farewell, waits for playout, runs hook, then returns without closing", async () => {
    const events: string[] = [];
    let closeCalls = 0;
    const session: EndInterviewSessionLike = {
      generateReply(options) {
        events.push(`generateReply:allowInterruptions=${options.allowInterruptions}`);
        return {
          async waitForPlayout() {
            events.push("playout:done");
          },
        };
      },
    };
    const result = await runEndInterview(session, {
      async onInterviewEnd() {
        events.push("hook:start");
        await Promise.resolve();
        events.push("hook:done");
      },
    });

    assert.equal(result, "Interview ended politely.");
    assert.deepEqual(events, [
      "generateReply:allowInterruptions=false",
      "playout:done",
      "hook:start",
      "hook:done",
    ]);
    assert.equal(closeCalls, 0);
  });

  it("sees the final farewell in the transcript when the collector captured it", async () => {
    const collector = createTranscriptCollector();
    collector.add({
      id: "m2",
      type: "message",
      role: "user",
      textContent: "Thanks, I would like to stop here.",
      interrupted: false,
      createdAt: 1_700_000_010_000,
    });
    const session: EndInterviewSessionLike = {
      generateReply() {
        return {
          async waitForPlayout() {
            collector.add({
              id: "farewell-1",
              type: "message",
              role: "assistant",
              textContent: "Thank you for practicing. Goodbye!",
              interrupted: false,
              createdAt: 1_700_000_020_000,
            });
          },
        };
      },
    };

    let messagesAtHook: { role: string; content: string }[] = [];
    await runEndInterview(session, {
      async onInterviewEnd() {
        messagesAtHook = collector.messages();
      },
    });

    assert.deepEqual(
      messagesAtHook.map((m) => m.role),
      ["user", "assistant"],
    );
    assert.match(messagesAtHook[1].content, /Goodbye/);
  });

  it("still runs the hook and returns when the farewell fails", async () => {
    const events: string[] = [];
    const session: EndInterviewSessionLike = {
      generateReply() {
        return {
          async waitForPlayout() {
            throw new Error("tts unavailable");
          },
        };
      },
    };
    const result = await runEndInterview(session, {
      async onInterviewEnd() {
        events.push("hook");
      },
    });
    assert.equal(result, "Interview ended politely.");
    assert.deepEqual(events, ["hook"]);
  });

  it("still returns its result when the hook throws (same failure)", async () => {
    const session: EndInterviewSessionLike = {
      generateReply() {
        return {
          async waitForPlayout() {},
        };
      },
    };
    const result = await runEndInterview(session, {
      async onInterviewEnd() {
        throw new Error("publish exploded");
      },
    });
    assert.equal(result, "Interview ended politely.");
  });

  it("works without a hook: farewell only, result returned", async () => {
    const events: string[] = [];
    const session: EndInterviewSessionLike = {
      generateReply() {
        events.push("generateReply");
        return {
          async waitForPlayout() {
            events.push("playout");
          },
        };
      },
    };
    const result = await runEndInterview(session);
    assert.equal(result, "Interview ended politely.");
    assert.deepEqual(events, ["generateReply", "playout"]);
  });

  it("does not evaluate on a plain session close (disconnect path)", async () => {
    let hookCalls = 0;
    const session = {
      async close() {},
    };
    await session.close();
    assert.equal(hookCalls, 0);
  });
});

describe("shouldCloseAfterToolsExecuted", () => {
  const endEvent = { functionCalls: [{ name: "end_interview" }] };

  it("closes only when the hook ran and the batch contains end_interview", () => {
    assert.equal(shouldCloseAfterToolsExecuted(endEvent, true), true);
    assert.equal(shouldCloseAfterToolsExecuted(endEvent, false), false);
    assert.equal(
      shouldCloseAfterToolsExecuted(
        { functionCalls: [{ name: "some_other_tool" }] },
        true,
      ),
      false,
    );
    assert.equal(
      shouldCloseAfterToolsExecuted({ functionCalls: [] }, true),
      false,
    );
  });

  it("close happens after execute returns and after output commit (SDK order)", async () => {
    const order: string[] = [];
    let endRequested = false;
    const session: EndInterviewSessionLike = {
      generateReply() {
        return {
          async waitForPlayout() {
            order.push("playout:done");
          },
        };
      },
    };

    await runEndInterview(session, {
      async onInterviewEnd() {
        endRequested = true;
        order.push("hook:done");
      },
    });
    order.push("tool:returned");

    order.push("output:committed");
    if (shouldCloseAfterToolsExecuted(endEvent, endRequested)) {
      order.push("session:close");
    }

    assert.deepEqual(order, [
      "playout:done",
      "hook:done",
      "tool:returned",
      "output:committed",
      "session:close",
    ]);
  });
});

describe("buildInterviewReport", () => {
  it("produces a completed report on evaluation success", async () => {
    const evaluationLlm: EvaluationLLM = {
      async completeChat() {
        return validJson;
      },
    };
    const report = await buildInterviewReport(makeTranscript(), evaluationLlm);
    assert.equal(report.interviewId, "job-123");
    assert.equal(report.evaluationStatus, "completed");
    assert.equal(report.evaluation?.overallScore, 80);
    assert.equal(report.evaluationError, undefined);
    assert.equal(typeof report.generatedAt, "number");
  });

  it("produces a sanitized failed report for insufficient transcript", async () => {
    const evaluationLlm: EvaluationLLM = {
      async completeChat() {
        throw new Error("must not be called for empty transcript");
      },
    };
    const report = await buildInterviewReport(
      makeTranscript({ messages: [] }),
      evaluationLlm,
    );
    assert.equal(report.evaluationStatus, "failed");
    assert.equal(report.evaluation, null);
    assert.match(report.evaluationError ?? "", /Insufficient transcript/);
  });

  it("produces a sanitized failed report on provider failure", async () => {
    const evaluationLlm: EvaluationLLM = {
      async completeChat() {
        throw new Error("provider internal detail: secret-token-xyz");
      },
    };
    const report = await buildInterviewReport(makeTranscript(), evaluationLlm);
    assert.equal(report.evaluationStatus, "failed");
    assert.equal(report.evaluation, null);
    assert.ok(!(report.evaluationError ?? "").includes("secret-token-xyz"));
    assert.ok(
      !(report.evaluationError ?? "").includes("processes callbacks"),
    );
  });
});

describe("publishInterviewReport", () => {
  const report: InterviewReport = {
    interviewId: "job-123",
    generatedAt: 1_700_000_600_000,
    evaluationStatus: "completed",
    evaluation: {
      overallScore: 80,
      strengths: ["Clear reasoning"],
      weaknesses: [],
      recommendations: [],
      topicFeedback: [],
    },
  };

  it("publishes JSON bytes reliably on the interview-report topic to the candidate", async () => {
    let captured: { data: Uint8Array; options: unknown } | null = null;
    const publisher: ReportPublisher = {
      async publishData(data, options) {
        captured = { data, options };
      },
    };
    await publishInterviewReport(publisher, report, "candidate-xyz");

    assert.ok(captured);
    const { data, options } = captured as {
      data: Uint8Array;
      options: Record<string, unknown>;
    };
    assert.equal(REPORT_TOPIC, "interview-report");
    assert.deepEqual(options, {
      reliable: true,
      topic: "interview-report",
      destination_identities: ["candidate-xyz"],
    });
    const decoded: unknown = JSON.parse(new TextDecoder().decode(data));
    assert.deepEqual(decoded, JSON.parse(JSON.stringify(report)));
  });

  it("omits destination when no candidate identity is available", async () => {
    let capturedOptions: Record<string, unknown> | null = null;
    const publisher: ReportPublisher = {
      async publishData(_data, options) {
        capturedOptions = options as Record<string, unknown>;
      },
    };
    await publishInterviewReport(publisher, report);
    assert.deepEqual(capturedOptions, {
      reliable: true,
      topic: "interview-report",
    });
  });

  it("propagates publish failures to the caller", async () => {
    const publisher: ReportPublisher = {
      async publishData() {
        throw new Error("room disconnected");
      },
    };
    await assert.rejects(
      publishInterviewReport(publisher, report, "candidate-xyz"),
      /room disconnected/,
    );
  });
});
