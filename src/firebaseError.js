export function describeFirebaseError(error) {
  const messages = {
    "auth/email-already-in-use": "An account already exists for this email. Try signing in.",
    "auth/invalid-credential": "Email or password is incorrect.",
    "auth/invalid-email": "Enter a valid email address.",
    "auth/popup-closed-by-user": "The Google sign-in window was closed before finishing.",
    "auth/popup-blocked": "Your browser blocked the Google sign-in window. Allow pop-ups and try again.",
    "auth/weak-password": "Choose a password with at least 6 characters.",
    "auth/too-many-requests": "Too many attempts. Wait a little and try again.",
    "auth/user-disabled": "This account has been disabled.",
    "auth/user-not-found": "No account was found for this email.",
    "auth/wrong-password": "Email or password is incorrect.",
    "failed-precondition": "Cloud Firestore is not ready. Create the Firestore database in Firebase Console, then try again.",
    "permission-denied": "Firebase security rules rejected this request. For profile saves, check that the latest firestore.rules are deployed; database.rules.json does not control profile saves.",
    "unavailable": "Firebase Cloud Firestore could not be reached. Check your internet connection, Firestore database setup and browser privacy extensions, then try again.",
    "unauthenticated": "Your Firebase sign-in expired. Sign out, sign in again and retry.",
  };
  if (messages[error?.code]) return messages[error.code];
  return error?.message || "The Firebase request could not be completed.";
}
