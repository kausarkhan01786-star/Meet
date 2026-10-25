import assert from "node:assert/strict";
import test from "node:test";
import {
  getConnectionId,
  isConnectionAlreadyPresent,
  isValidContactEmail,
  normalizeContactEmail,
} from "../src/contactData.js";
import {
  createUsernameBase,
  isValidUsername,
  normalizeUsername,
} from "../src/usernameData.js";

test("contact email is trimmed and normalized before comparison", () => {
  assert.equal(normalizeContactEmail("  Friend@Example.com "), "friend@example.com");
  assert.equal(isValidContactEmail(" Friend@Example.com "), true);
  assert.equal(isValidContactEmail("not-an-email"), false);
});

test("connection IDs are stable regardless of member order", () => {
  assert.equal(getConnectionId("user-b", "user-a"), "user-a:user-b");
  assert.equal(getConnectionId("user-a", "user-b"), "user-a:user-b");
});

test("pending invitation detection compares normalized email addresses", () => {
  const invites = [
    { toEmailLower: "friend@example.com", status: "pending" },
    { toEmailLower: "other@example.com", status: "declined" },
  ];
  assert.equal(isConnectionAlreadyPresent(invites, " Friend@Example.com "), true);
  assert.equal(isConnectionAlreadyPresent(invites, "other@example.com"), false);
});

test("usernames normalize to a private, exact-match handle", () => {
  assert.equal(normalizeUsername("@Jane.Doe"), "jane.doe");
  assert.equal(isValidUsername("jane.doe"), true);
  assert.equal(isValidUsername("ab"), false);
  assert.equal(isValidUsername("bad handle"), false);
  assert.equal(createUsernameBase("Jane Doe"), "jane.doe");
  assert.equal(createUsernameBase("", "jane.doe@gmail.com"), "jane.doe");
});
