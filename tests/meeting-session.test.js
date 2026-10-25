import { test } from "node:test";
import assert from "node:assert/strict";
import {
  MEETING_SESSION_KEY,
  normalizeMeetingSession,
  readMeetingSession,
  saveMeetingSession,
} from "../src/meetingSession.js";
import {
  SOUND_CUES,
  playFeedback,
  setSoundsEnabled,
  startRingtone,
  stopRingtone,
} from "../src/feedback.js";

test("interaction cues are short, distinct and safe when sound is disabled", () => {
  assert.deepEqual(Object.keys(SOUND_CUES), [
    "click",
    "connected",
    "ended",
    "sent",
    "admission",
  ]);
  for (const notes of Object.values(SOUND_CUES)) {
    assert.ok(
      notes.every(
        ([frequency, offset, duration]) =>
          frequency >= 200 && frequency <= 1500 && offset + duration < 0.8,
      ),
    );
  }
  setSoundsEnabled(false);
  assert.equal(playFeedback("connected"), false);
  setSoundsEnabled(true);
  assert.equal(playFeedback("unknown"), false);
});

test("incoming-call ringtone repeats only when enabled and stops cleanly", () => {
  const originalSetInterval = globalThis.setInterval;
  const originalClearInterval = globalThis.clearInterval;
  const scheduled = [];
  const cleared = [];
  globalThis.setInterval = (callback, delay) => {
    const timer = { callback, delay };
    scheduled.push(timer);
    return timer;
  };
  globalThis.clearInterval = (timer) => cleared.push(timer);
  try {
    setSoundsEnabled(false);
    startRingtone();
    assert.equal(scheduled.length, 0);

    setSoundsEnabled(true);
    const stop = startRingtone();
    assert.equal(scheduled.length, 1);
    assert.equal(scheduled[0].delay, 3000);
    stop();
    assert.deepEqual(cleared, [scheduled[0]]);
  } finally {
    stopRingtone();
    setSoundsEnabled(true);
    globalThis.setInterval = originalSetInterval;
    globalThis.clearInterval = originalClearInterval;
  }
});

test("meeting view and reconnect details survive a tab storage round trip", () => {
  const values = new Map();
  const storage = {
    getItem: (key) => values.get(key),
    setItem: (key, value) => values.set(key, value),
  };
  saveMeetingSession(
    {
      view: "group",
      mode: "join",
      name: "Kausar mia",
      code: "123456",
      roomCode: "123456",
      tab: "people",
      chatOpen: true,
    },
    storage,
  );
  saveMeetingSession({ minimized: true }, storage);
  assert.deepEqual(readMeetingSession(storage), {
    view: "group",
    mode: "join",
    name: "Kausar mia",
    code: "123456",
    roomCode: "123456",
    tab: "people",
    chatOpen: true,
    minimized: true,
    pickerOpen: false,
  });
  assert.equal(values.has(MEETING_SESSION_KEY), true);
});

test("invalid or unavailable storage does not break the application", () => {
  assert.equal(
    readMeetingSession({ getItem: () => "invalid json" }).view,
    "home",
  );
  const blocked = {
    getItem() {
      throw new Error("Blocked");
    },
    setItem() {
      throw new Error("Blocked");
    },
  };
  assert.equal(readMeetingSession(blocked).mode, null);
  assert.doesNotThrow(() => saveMeetingSession({ view: "single" }, blocked));
  const state = normalizeMeetingSession({
    view: "unknown",
    mode: "invalid",
    name: "x".repeat(100),
    code: "<html>",
    roomCode: "123",
    token: "not retained",
  });
  assert.equal(state.view, "home");
  assert.equal(state.name.length, 40);
  assert.equal(state.code, "");
  assert.equal(state.roomCode, "");
  assert.equal("token" in state, false);
});
