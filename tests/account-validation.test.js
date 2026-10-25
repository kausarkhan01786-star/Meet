import assert from "node:assert/strict";
import test from "node:test";
import {
  getProfilePhotoError,
  isValidAccountName,
  MAX_PROFILE_PHOTO_BYTES,
  normalizeAccountName,
} from "../src/accountValidation.js";

test("account names are trimmed, whitespace-normalized and length limited", () => {
  assert.equal(normalizeAccountName("  Kausar   Mia  "), "Kausar Mia");
  assert.equal(isValidAccountName("  Kausar  "), true);
  assert.equal(isValidAccountName(" A "), false);
  assert.equal(isValidAccountName(`a${"b".repeat(40)}`), false);
  assert.equal(isValidAccountName(null), false);
});

test("profile photos allow supported formats up to five megabytes", () => {
  assert.equal(getProfilePhotoError(null), "");
  assert.equal(getProfilePhotoError({ type: "image/png", size: MAX_PROFILE_PHOTO_BYTES }), "");
  assert.match(getProfilePhotoError({ type: "image/svg+xml", size: 100 }), /JPEG, PNG, WebP, or GIF/);
  assert.match(getProfilePhotoError({ type: "image/jpeg", size: MAX_PROFILE_PHOTO_BYTES + 1 }), /5 MB/);
});
