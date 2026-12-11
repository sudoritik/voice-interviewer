import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  createGracefulEndRunner,
  isEndInterviewRequest,
  isExpectedCandidateSender,
  parseJobMetadata,
  resolveExpectedCandidateIdentity,
  END_INTERVIEW_TOPIC,
  type EndInterviewSessionLike,
  type RemoteParticipantLike,
} from "../src/agent.js";



function encode(payload: unknown): Uint8Array {
  return new TextEncoder().encode(
    typeof payload === "string" ? payload : JSON.stringify(payload),
  );
}

describe("isEndInterviewRequest", () => {
  it("accepts the exact topic with action end_interview", () => {
    assert.equal(END_INTERVIEW_TOPIC, "end-interview");
    assert.equal(
      isEndInterviewRequest(END_INTERVIEW_TOPIC, encode({ action: "end_interview" })),
      true,
    );
  });

  it("rejects wrong topic, wrong action, and malformed payloads", () => {
    const valid = encode({ action: "end_interview" });
    assert.equal(isEndInterviewRequest("interview-report", valid), false);
    assert.equal(isEndInterviewRequest(undefined, valid), false);
    assert.equal(
      isEndInterviewRequest(END_INTERVIEW_TOPIC, encode({ action: "stop" })),
      false,
    );
    assert.equal(isEndInterviewRequest(END_INTERVIEW_TOPIC, encode({})), false);
    assert.equal(
      isEndInterviewRequest(END_INTERVIEW_TOPIC, encode("not json")),
      false,
    );
    assert.equal(
      isEndInterviewRequest(END_INTERVIEW_TOPIC, encode(["end_interview"])),
      false,
    );
  });
});

describe("isExpectedCandidateSender", () => {
  it("accepts only the job candidate's identity", () => {
    assert.equal(isExpectedCandidateSender("candidate-1", "candidate-1"), true);
    assert.equal(isExpectedCandidateSender("someone-else", "candidate-1"), false);
    assert.equal(isExpectedCandidateSender(undefined, "candidate-1"), false);
  });

  it("fails closed when the expected identity is missing", () => {
    assert.equal(isExpectedCandidateSender("candidate-1", undefined), false);
    assert.equal(isExpectedCandidateSender("candidate-1", ""), false);
    assert.equal(isExpectedCandidateSender(undefined, undefined), false);
  });
});

describe("createGracefulEndRunner (single-flight guard)", () => {
  function mockSession(counters: { farewells: number }) {
    const session: EndInterviewSessionLike = {
      generateReply() {
        counters.farewells += 1;
        return {
          async waitForPlayout() {},
        };
      },
    };
    return session;
  }

  it("runs farewell + hook exactly once under concurrent duplicate requests", async () => {
    const counters = { farewells: 0, hooks: 0 };
    let releaseHook: (() => void) | null = null;
    const session = mockSession(counters);
    const runner = createGracefulEndRunner(session, {
      async onInterviewEnd() {
        counters.hooks += 1;
        await new Promise<void>((resolve) => {
          releaseHook = resolve;
        });
      },
    });

    const first = runner.run();
    const second = runner.run();
    assert.equal(await second, false);
    assert.equal(counters.farewells, 1);
    assert.equal(counters.hooks, 1);

    releaseHook?.();
    assert.equal(await first, true);
    assert.equal(counters.farewells, 1);
    assert.equal(counters.hooks, 1);
  });

  it("returns false for later sequential requests without re-running", async () => {
    const counters = { farewells: 0, hooks: 0 };
    const runner = createGracefulEndRunner(mockSession(counters), {
      async onInterviewEnd() {
        counters.hooks += 1;
      },
    });
    assert.equal(await runner.run(), true);
    assert.equal(await runner.run(), false);
    assert.equal(counters.farewells, 1);
    assert.equal(counters.hooks, 1);
  });

  it("only the winning invocation owns the post-end close decision", async () => {
    const counters = { farewells: 0, hooks: 0 };
    const runner = createGracefulEndRunner(mockSession(counters), {
      async onInterviewEnd() {
        counters.hooks += 1;
      },
    });
    const [dataPathRan, toolPathRan] = await Promise.all([runner.run(), runner.run()]);
    assert.deepEqual([dataPathRan, toolPathRan].sort(), [false, true]);
    assert.equal(counters.hooks, 1);
  });
});

describe("control-message handling composition", () => {
  it("validated candidate request triggers the runner exactly once", async () => {
    const counters = { farewells: 0, hooks: 0 };
    const runner = createGracefulEndRunner(mockSessionLike(counters), {
      async onInterviewEnd() {
        counters.hooks += 1;
      },
    });

    const handle = (
      topic: string | undefined,
      payload: Uint8Array,
      senderIdentity: string | undefined,
    ): Promise<boolean> | null => {
      if (!isEndInterviewRequest(topic, payload)) return null;
      if (!isExpectedCandidateSender(senderIdentity, "candidate-1")) return null;
      return runner.runSkippingFarewell();
    };

    assert.equal(
      await handle(END_INTERVIEW_TOPIC, encode({ action: "end_interview" }), "candidate-1"),
      true,
    );
    assert.equal(
      await handle(END_INTERVIEW_TOPIC, encode({ action: "end_interview" }), "candidate-1"),
      false,
    );
    assert.equal(
      handle(END_INTERVIEW_TOPIC, encode({ action: "end_interview" }), "intruder"),
      null,
    );
    assert.equal(counters.farewells, 0);
    assert.equal(counters.hooks, 1);
  });

  function mockSessionLike(counters: { farewells: number }): EndInterviewSessionLike {
    return {
      generateReply() {
        counters.farewells += 1;
        return {
          async waitForPlayout() {},
        };
      },
    };
  }
});

describe("parseJobMetadata identity", () => {
  it("parses a valid identity", () => {
    const metadata = parseJobMetadata(
      JSON.stringify({ participantName: "Ada", identity: "candidate-abc" }),
    );
    assert.equal(metadata.identity, "candidate-abc");
    assert.equal(metadata.participantName, "Ada");
  });

  it("drops missing, empty, whitespace-only, or non-string identities", () => {
    assert.equal(parseJobMetadata(JSON.stringify({})).identity, undefined);
    assert.equal(
      parseJobMetadata(JSON.stringify({ identity: "" })).identity,
      undefined,
    );
    assert.equal(
      parseJobMetadata(JSON.stringify({ identity: "   " })).identity,
      undefined,
    );
    assert.equal(
      parseJobMetadata(JSON.stringify({ identity: 42 })).identity,
      undefined,
    );
    assert.equal(parseJobMetadata("not json").identity, undefined);
    assert.equal(parseJobMetadata(undefined).identity, undefined);
  });
});

describe("resolveExpectedCandidateIdentity (three-tier)", () => {
  const candidate: RemoteParticipantLike = {
    identity: "candidate-1",
    isAgent: false,
  };
  const otherAgent: RemoteParticipantLike = {
    identity: "agent-1",
    isAgent: true,
  };

  function accepts(
    senderIdentity: string | undefined,
    resolution: ReturnType<typeof resolveExpectedCandidateIdentity>,
  ): boolean {
    return isExpectedCandidateSender(senderIdentity, resolution.identity);
  }

  it("1. accepts the correct metadata identity (primary tier)", () => {
    const resolution = resolveExpectedCandidateIdentity({
      metadataIdentity: "candidate-1",
      jobParticipantIdentity: "candidate-1",
      remoteParticipants: [candidate],
    });
    assert.equal(resolution.source, "metadata");
    assert.equal(accepts("candidate-1", resolution), true);
  });

  it("2. rejects an incorrect sender against the metadata identity", () => {
    const resolution = resolveExpectedCandidateIdentity({
      metadataIdentity: "candidate-1",
      remoteParticipants: [candidate],
    });
    assert.equal(accepts("candidate-2", resolution), false);
    assert.equal(accepts(undefined, resolution), false);
  });

  it("3. uses job participant identity when metadata identity is absent", () => {
    const resolution = resolveExpectedCandidateIdentity({
      jobParticipantIdentity: "candidate-1",
      remoteParticipants: [candidate],
    });
    assert.equal(resolution.source, "job-participant");
    assert.equal(accepts("candidate-1", resolution), true);
    assert.equal(accepts("candidate-2", resolution), false);
  });

  it("4. falls back to the sole non-agent room participant", () => {
    const resolution = resolveExpectedCandidateIdentity({
      remoteParticipants: [otherAgent, candidate],
    });
    assert.equal(resolution.source, "room-membership");
    assert.equal(resolution.identity, "candidate-1");
    assert.equal(accepts("candidate-1", resolution), true);
  });

  it("5. rejects when multiple non-agent participants exist", () => {
    const resolution = resolveExpectedCandidateIdentity({
      remoteParticipants: [
        candidate,
        { identity: "candidate-2", isAgent: false },
      ],
    });
    assert.equal(resolution.source, "none");
    assert.equal(resolution.identity, undefined);
    assert.equal(accepts("candidate-1", resolution), false);
  });

  it("6. rejects when no non-agent participants exist", () => {
    const resolution = resolveExpectedCandidateIdentity({
      remoteParticipants: [otherAgent],
    });
    assert.equal(resolution.source, "none");
    assert.equal(accepts("candidate-1", resolution), false);
  });

  it("7. rejects an unexpected sender identity at the job tier", () => {
    const resolution = resolveExpectedCandidateIdentity({
      jobParticipantIdentity: "candidate-1",
      remoteParticipants: [candidate],
    });
    assert.equal(accepts("unexpected-sender", resolution), false);
  });

  it("8. never falls back after a present-but-mismatching metadata identity", () => {
    const resolution = resolveExpectedCandidateIdentity({
      metadataIdentity: "candidate-1",
      jobParticipantIdentity: "candidate-2",
      remoteParticipants: [{ identity: "candidate-2", isAgent: false }],
    });
    assert.equal(resolution.source, "metadata");
    assert.equal(accepts("candidate-2", resolution), false);
    assert.equal(accepts("candidate-1", resolution), true);
  });

  it("9. rejects when all identity information is missing or malformed", () => {
    const resolution = resolveExpectedCandidateIdentity({
      metadataIdentity: "",
      jobParticipantIdentity: "",
      remoteParticipants: [],
    });
    assert.equal(resolution.source, "none");
    assert.equal(accepts("candidate-1", resolution), false);
    assert.equal(accepts(undefined, resolution), false);
  });
});

describe("runSkippingFarewell (button path)", () => {
  function sessionWithInterrupt(
    events: string[],
    interruptImpl?: () => { await: Promise<void> },
  ): EndInterviewSessionLike {
    return {
      generateReply() {
        events.push("generateReply");
        return {
          async waitForPlayout() {
            events.push("playout");
          },
        };
      },
      interrupt(options) {
        events.push(`interrupt:force=${options?.force}`);
        return interruptImpl ? interruptImpl() : { await: Promise.resolve() };
      },
    };
  }

  it("interrupts with force before the hook and never generates a farewell", async () => {
    const events: string[] = [];
    const runner = createGracefulEndRunner(sessionWithInterrupt(events), {
      async onInterviewEnd() {
        events.push("hook");
      },
    });
    assert.equal(await runner.runSkippingFarewell(), true);
    assert.deepEqual(events, ["interrupt:force=true", "hook"]);
    assert.equal(await runner.run(), false);
    assert.deepEqual(events, ["interrupt:force=true", "hook"]);
  });

  it("proceeds to evaluation when the session is already stopped", async () => {
    const events: string[] = [];
    const session = sessionWithInterrupt(events, () => {
      throw new Error("AgentSession is not running");
    });
    const runner = createGracefulEndRunner(session, {
      async onInterviewEnd() {
        events.push("hook");
      },
    });
    assert.equal(await runner.runSkippingFarewell(), true);
    assert.deepEqual(events, ["interrupt:force=true", "hook"]);
  });

  it("proceeds to evaluation when interrupt fails for another reason", async () => {
    const events: string[] = [];
    const session = sessionWithInterrupt(events, () => ({
      await: Promise.reject(new Error("audio device exploded")),
    }));
    const runner = createGracefulEndRunner(session, {
      async onInterviewEnd() {
        events.push("hook");
      },
    });
    assert.equal(await runner.runSkippingFarewell(), true);
    assert.deepEqual(events, ["interrupt:force=true", "hook"]);
  });

  it("does not interrupt when the voice-tool path already claimed the end", async () => {
    const events: string[] = [];
    let releasePlayout: (() => void) | null = null;
    const session: EndInterviewSessionLike = {
      generateReply() {
        events.push("generateReply");
        return {
          waitForPlayout: () =>
            new Promise<void>((resolve) => {
              releasePlayout = () => {
                events.push("playout:done");
                resolve();
              };
            }),
        };
      },
      interrupt(options) {
        events.push(`interrupt:force=${options?.force}`);
        return { await: Promise.resolve() };
      },
    };
    const runner = createGracefulEndRunner(session, {
      async onInterviewEnd() {
        events.push("hook");
      },
    });

    const toolPath = runner.run();
    assert.equal(await runner.runSkippingFarewell(), false);
    assert.deepEqual(events, ["generateReply"]);

    releasePlayout?.();
    assert.equal(await toolPath, true);
    assert.deepEqual(events, ["generateReply", "playout:done", "hook"]);
  });
});
