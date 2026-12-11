import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  createTranscriptCollector,
  toTranscriptMessage,
} from "../src/transcript.js";



const userItem = {
  id: "msg-user-1",
  type: "message",
  role: "user",
  textContent: "Closures capture variables by reference.",
  interrupted: false,
  createdAt: 1_700_000_100_000,
};

const assistantItem = {
  id: "msg-assistant-1",
  type: "message",
  role: "assistant",
  textContent: "What does a closure capture in JavaScript?",
  interrupted: false,
  createdAt: 1_700_000_000_000,
};

describe("toTranscriptMessage", () => {
  it("captures a user message with all fields", () => {
    assert.deepEqual(toTranscriptMessage(userItem), {
      id: "msg-user-1",
      role: "user",
      content: "Closures capture variables by reference.",
      createdAt: 1_700_000_100_000,
      interrupted: false,
    });
  });

  it("captures an assistant message", () => {
    const message = toTranscriptMessage(assistantItem);
    assert.equal(message?.role, "assistant");
    assert.equal(message?.content, "What does a closure capture in JavaScript?");
  });

  it("marks interrupted messages", () => {
    const message = toTranscriptMessage({
      ...assistantItem,
      interrupted: true,
    });
    assert.equal(message?.interrupted, true);
  });

  it("treats missing/non-true interrupted as false", () => {
    assert.equal(toTranscriptMessage(assistantItem)?.interrupted, false);
    assert.equal(
      toTranscriptMessage({ ...assistantItem, interrupted: undefined })
        ?.interrupted,
      false,
    );
  });

  it("excludes system and developer instruction items", () => {
    assert.equal(toTranscriptMessage({ ...userItem, role: "system" }), null);
    assert.equal(toTranscriptMessage({ ...userItem, role: "developer" }), null);
  });

  it("excludes non-message items (function calls, handoffs, unknown)", () => {
    assert.equal(
      toTranscriptMessage({ ...userItem, type: "function_call" }),
      null,
    );
    assert.equal(
      toTranscriptMessage({ ...userItem, type: "agent_handoff" }),
      null,
    );
    assert.equal(toTranscriptMessage({ ...userItem, type: undefined }), null);
  });

  it("excludes missing, empty, or whitespace-only text safely", () => {
    assert.equal(toTranscriptMessage({ ...userItem, textContent: undefined }), null);
    assert.equal(toTranscriptMessage({ ...userItem, textContent: "" }), null);
    assert.equal(toTranscriptMessage({ ...userItem, textContent: "   " }), null);
    assert.equal(toTranscriptMessage({ ...userItem, textContent: 42 }), null);
  });

  it("excludes missing or empty ids", () => {
    assert.equal(toTranscriptMessage({ ...userItem, id: "" }), null);
    assert.equal(toTranscriptMessage({ ...userItem, id: undefined }), null);
  });

  it("falls back to createdAt 0 for non-numeric timestamps", () => {
    const message = toTranscriptMessage({ ...userItem, createdAt: "soon" });
    assert.equal(message?.createdAt, 0);
  });
});

describe("createTranscriptCollector", () => {
  it("preserves chronological (insertion) order across roles", () => {
    const collector = createTranscriptCollector();
    collector.add(assistantItem);
    collector.add(userItem);
    assert.deepEqual(
      collector.messages().map((m) => m.id),
      ["msg-assistant-1", "msg-user-1"],
    );
    assert.equal(collector.size, 2);
  });

  it("ignores filtered items without affecting stored messages", () => {
    const collector = createTranscriptCollector();
    assert.equal(collector.add({ ...userItem, role: "system" }), null);
    assert.equal(collector.add({ ...userItem, type: "function_call" }), null);
    assert.equal(collector.size, 0);
    assert.deepEqual(collector.messages(), []);
  });

  it("deduplicates by id, updating in place and preserving order", () => {
    const collector = createTranscriptCollector();
    collector.add(assistantItem);
    collector.add(userItem);
    collector.add({ ...assistantItem, interrupted: true });
    const messages = collector.messages();
    assert.equal(messages.length, 2);
    assert.equal(messages[0].id, "msg-assistant-1");
    assert.equal(messages[0].interrupted, true);
    assert.equal(messages[1].id, "msg-user-1");
  });

  it("keeps collectors isolated per job (no shared state)", () => {
    const first = createTranscriptCollector();
    const second = createTranscriptCollector();
    first.add(userItem);
    assert.equal(first.size, 1);
    assert.equal(second.size, 0);
    assert.deepEqual(second.messages(), []);
  });

  it("returns snapshot copies that cannot mutate stored messages", () => {
    const collector = createTranscriptCollector();
    collector.add(userItem);
    const snapshot = collector.messages();
    snapshot[0].content = "tampered";
    snapshot.pop();
    assert.equal(collector.messages()[0].content, userItem.textContent);
    assert.equal(collector.size, 1);
  });
});
