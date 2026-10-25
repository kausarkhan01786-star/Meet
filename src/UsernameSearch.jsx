import { useEffect, useState } from "react";
import {
  addDoc,
  collection,
  doc,
  getDoc,
  getDocs,
  query,
  serverTimestamp,
  where,
} from "firebase/firestore";
import { onAuthStateChanged } from "firebase/auth";
import { ArrowUpRight, LoaderCircle, Search, UserPlus } from "lucide-react";
import { firebaseAuth, firebaseConfigured, firebaseDb } from "./firebase.js";
import { describeFirebaseError } from "./firebaseError.js";
import { isValidUsername, normalizeUsername } from "./usernameData.js";

export default function UsernameSearch({ onSignIn, label = "Find people by username" }) {
  const [user, setUser] = useState(null);
  const [authReady, setAuthReady] = useState(false);
  const [username, setUsername] = useState("");
  const [result, setResult] = useState(null);
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [inviteBusy, setInviteBusy] = useState(false);

  useEffect(() => {
    if (!firebaseConfigured || !firebaseAuth) {
      setAuthReady(true);
      return undefined;
    }
    return onAuthStateChanged(
      firebaseAuth,
      (currentUser) => {
        setUser(currentUser);
        setAuthReady(true);
      },
      (authError) => {
        setError(`Could not check sign-in status: ${describeFirebaseError(authError)}`);
        setAuthReady(true);
      },
    );
  }, []);

  async function searchUsername(event) {
    event.preventDefault();
    const normalized = normalizeUsername(username);
    setError("");
    setMessage("");
    setResult(null);
    if (!isValidUsername(normalized)) {
      setError("Enter a username with 3–24 letters, numbers, dots or underscores.");
      return;
    }
    if (!user || !firebaseDb) {
      setError("Sign in to search for people.");
      return;
    }
    setBusy(true);
    try {
      const usernameSnapshot = await getDoc(doc(firebaseDb, "usernames", normalized));
      if (!usernameSnapshot.exists()) {
        setMessage(`No account found for @${normalized}.`);
        return;
      }
      const { uid } = usernameSnapshot.data();
      if (uid === user.uid) {
        setMessage("That is your own username.");
        return;
      }
      const [profileSnapshot, connectionsSnapshot] = await Promise.all([
        getDoc(doc(firebaseDb, "publicProfiles", uid)),
        getDocs(query(
          collection(firebaseDb, "connections"),
          where("members", "array-contains", user.uid),
        )),
      ]);
      if (!profileSnapshot.exists()) {
        setError("This account profile is not ready yet. Try again later.");
        return;
      }
      const profile = profileSnapshot.data();
      setResult({
        uid,
        username: profile.username || normalized,
        displayName: profile.displayName || "Meeting member",
        photoURL: profile.photoURL || "",
        connected: connectionsSnapshot.docs.some((entry) =>
          entry.data().members.includes(uid),
        ),
      });
    } catch (searchError) {
      setError(`Could not search usernames: ${describeFirebaseError(searchError)}`);
    } finally {
      setBusy(false);
    }
  }

  async function inviteUser() {
    if (!result || !user || !firebaseDb) return;
    setError("");
    setMessage("");
    setInviteBusy(true);
    try {
      const invitesQuery = query(
        collection(firebaseDb, "invites"),
        where("fromUid", "==", user.uid),
        where("toUid", "==", result.uid),
        where("status", "==", "pending"),
      );
      const existingInvites = await getDocs(invitesQuery);
      if (existingInvites.size) {
        setMessage("Your invitation is already waiting for a reply.");
        return;
      }
      await addDoc(collection(firebaseDb, "invites"), {
        fromUid: user.uid,
        fromName:
          (user.displayName || "").trim().length >= 2
            ? user.displayName
            : "Meeting member",
        fromPhotoURL: user.photoURL || "",
        toUid: result.uid,
        toUsername: result.username,
        status: "pending",
        createdAt: serverTimestamp(),
      });
      setMessage(`Invitation sent to @${result.username}.`);
    } catch (inviteError) {
      setError(`Could not send invitation: ${describeFirebaseError(inviteError)}`);
    } finally {
      setInviteBusy(false);
    }
  }

  return (
    <section className="username-search" aria-label={label}>
      <form className="username-search-form" onSubmit={searchUsername}>
        <Search size={15} aria-hidden="true" />
        <input
          aria-label="Search by username"
          autoComplete="off"
          maxLength={25}
          placeholder="@username"
          value={username}
          onChange={(event) => setUsername(event.target.value.replace(/^@/, ""))}
        />
        <button type="submit" disabled={!authReady || busy}>
          {busy ? <LoaderCircle className="spin" size={15} /> : <Search size={14} />}
          <span>Search</span>
        </button>
      </form>
      {!authReady ? (
        <p className="username-search-feedback">Checking account…</p>
      ) : !firebaseConfigured ? (
        <p className="username-search-feedback">Connect Firebase to search usernames.</p>
      ) : !user ? (
        <button className="username-search-signin" type="button" onClick={onSignIn}>
          Sign in to search people <ArrowUpRight size={14} />
        </button>
      ) : null}
      {result && (
        <article className="username-search-result">
          <span className="contact-avatar">
            {result.photoURL ? (
              <img src={result.photoURL} alt="" referrerPolicy="no-referrer" />
            ) : (
              <UserPlus size={18} />
            )}
          </span>
          <span className="username-search-result-copy">
            <strong>{result.displayName}</strong>
            <small>@{result.username}</small>
          </span>
          {result.connected ? (
            <span className="username-search-connected">Connected</span>
          ) : (
            <button
              type="button"
              className="username-search-invite"
              disabled={inviteBusy}
              onClick={inviteUser}
            >
              {inviteBusy ? <LoaderCircle className="spin" size={14} /> : <UserPlus size={14} />}
              Invite
            </button>
          )}
        </article>
      )}
      {message && <p className="username-search-feedback" role="status">{message}</p>}
      {error && <p className="username-search-error" role="alert">{error}</p>}
    </section>
  );
}
