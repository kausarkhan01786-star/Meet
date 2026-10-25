import assert from "node:assert/strict";
import test from "node:test";
import { describeFirebaseError } from "../src/firebaseError.js";

test("Firestore connection failures explain the required checks", () => {
  assert.match(
    describeFirebaseError({ code: "unavailable" }),
    /internet connection, Firestore database setup/,
  );
  assert.match(
    describeFirebaseError({ code: "failed-precondition" }),
    /Create the Firestore database/,
  );
});

test("Firestore rules failures point to the deployed rules", () => {
  assert.match(
    describeFirebaseError({ code: "permission-denied" }),
    /Deploy the latest firestore\.rules/,
  );
});
