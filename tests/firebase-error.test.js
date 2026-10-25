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

test("permission failures point to the Firestore rules used by profile saves", () => {
  assert.match(
    describeFirebaseError({ code: "permission-denied" }),
    /latest firestore\.rules/,
  );
  assert.match(
    describeFirebaseError({ code: "permission-denied" }),
    /database\.rules\.json does not control profile saves/,
  );
});
