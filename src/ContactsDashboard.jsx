import { useEffect, useMemo, useRef, useState } from "react";
import {
  ArrowUpRight,
  Check,
  CircleUserRound,
  Clipboard,
  LoaderCircle,
  Mail,
  MessageSquare,
  Search,
  Send,
  ShieldCheck,
  UserPlus,
  Users,
  X,
} from "lucide-react";
import { onAuthStateChanged } from "firebase/auth";
import {
  addDoc,
  collection,
  doc,
  onSnapshot,
  query,
  serverTimestamp,
  updateDoc,
  where,
  writeBatch,
} from "firebase/firestore";
import { firebaseAuth, firebaseConfigured, firebaseDb } from "./firebase.js";
import { describeFirebaseError } from "./firebaseError.js";
import {
  getConnectionId,
  isConnectionAlreadyPresent,
  isValidContactEmail,
  normalizeContactEmail,
} from "./contactData.js";
import { usePresence } from "./usePresence.js";
import UsernameSearch from "./UsernameSearch.jsx";
import DirectConversation from "./DirectConversation.jsx";

export default function ContactsDashboard({
  open,
  onClose,
  onSignIn,
  onStartMeeting,
  onStartCall,
  onPendingInvitesChange,
}) {
  const dialogRef = useRef(null);
  const [user, setUser] = useState(null);
  const [authReady, setAuthReady] = useState(false);
  const [contacts, setContacts] = useState([]);
  const [activeConversation, setActiveConversation] = useState(null);
  const [incomingByUid, setIncomingByUid] = useState([]);
  const [incomingByEmail, setIncomingByEmail] = useState([]);
  const [outgoing, setOutgoing] = useState([]);
  const [email, setEmail] = useState("");
  const [filter, setFilter] = useState("");
  const [busy, setBusy] = useState(false);
  const [busyInvite, setBusyInvite] = useState("");
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [contactsLoading, setContactsLoading] = useState(false);
  const [connectionsLoading, setConnectionsLoading] = useState(false);
  const [copied, setCopied] = useState(false);
  const contactUids = useMemo(
    () => contacts.map((contact) => contact.uid),
    [contacts],
  );
  const presence = usePresence(user, contactUids);

  useEffect(() => {
    if (open && dialogRef.current && !dialogRef.current.open)
      dialogRef.current.showModal();
    else if (!open && dialogRef.current?.open) dialogRef.current.close();
  }, [open]);
  useEffect(() => {
    if (!open) setActiveConversation(null);
  }, [open]);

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

  useEffect(() => {
    if (!user || !firebaseDb) {
      setContacts([]);
      setIncomingByUid([]);
      setIncomingByEmail([]);
      setOutgoing([]);
      setContactsLoading(false);
      setConnectionsLoading(false);
      return undefined;
    }
    setError("");
    setContactsLoading(true);
    setConnectionsLoading(true);
    const connectionsQuery = query(
      collection(firebaseDb, "connections"),
      where("members", "array-contains", user.uid),
    );
    const incomingQuery = query(
      collection(firebaseDb, "invites"),
      where("toEmailLower", "==", normalizeContactEmail(user.email)),
    );
    const incomingUidQuery = query(
      collection(firebaseDb, "invites"),
      where("toUid", "==", user.uid),
    );
    const outgoingQuery = query(
      collection(firebaseDb, "invites"),
      where("fromUid", "==", user.uid),
    );
    const unsubscribeConnections = onSnapshot(
      connectionsQuery,
      (snapshot) => {
        setContacts(
          snapshot.docs
            .map((entry) => {
              const data = entry.data();
              return {
                uid: data.members.find((memberUid) => memberUid !== user.uid),
                connectionId: entry.id,
              };
            })
            .filter((contact) => contact.uid),
        );
        setContactsLoading(false);
        setConnectionsLoading(false);
      },
      (snapshotError) => {
        setError(`Could not load contacts: ${describeFirebaseError(snapshotError)}`);
        setContactsLoading(false);
        setConnectionsLoading(false);
      },
    );
    const unsubscribeIncomingByEmail = onSnapshot(
      incomingQuery,
      (snapshot) =>
        setIncomingByEmail(
          snapshot.docs.map((entry) => ({ id: entry.id, ...entry.data() })),
        ),
      (snapshotError) =>
        setError(`Could not load received invitations: ${describeFirebaseError(snapshotError)}`),
    );
    const unsubscribeIncomingByUid = onSnapshot(
      incomingUidQuery,
      (snapshot) =>
        setIncomingByUid(
          snapshot.docs.map((entry) => ({ id: entry.id, ...entry.data() })),
        ),
      (snapshotError) =>
        setError(`Could not load username invitations: ${describeFirebaseError(snapshotError)}`),
    );
    const unsubscribeOutgoing = onSnapshot(
      outgoingQuery,
      (snapshot) =>
        setOutgoing(
          snapshot.docs.map((entry) => ({ id: entry.id, ...entry.data() })),
        ),
      (snapshotError) =>
        setError(`Could not load sent invitations: ${describeFirebaseError(snapshotError)}`),
    );
    return () => {
      unsubscribeConnections();
      unsubscribeIncomingByEmail();
      unsubscribeIncomingByUid();
      unsubscribeOutgoing();
    };
  }, [user?.uid, user?.email]);
  const incoming = useMemo(
    () =>
      [...new Map([...incomingByEmail, ...incomingByUid].map((invite) => [invite.id, invite])).values()],
    [incomingByEmail, incomingByUid],
  );

  useEffect(() => {
    if (!user || !firebaseDb || contactUids.length === 0) {
      setContacts((current) =>
        current.map((contact) => ({ ...contact, displayName: "", photoURL: "", username: "" })),
      );
      return undefined;
    }
    let active = true;
    const unsubscribers = contactUids.map((uid) =>
      onSnapshot(
        doc(firebaseDb, "publicProfiles", uid),
        (snapshot) => {
          if (!active) return;
          const profile = snapshot.exists() ? snapshot.data() : {};
          setContacts((current) =>
            current.map((contact) =>
              contact.uid === uid
                ? {
                    ...contact,
                    displayName: profile.displayName || "Meeting contact",
                    photoURL: profile.photoURL || "",
                    username: profile.username || "",
                  }
                : contact,
            ),
          );
        },
        (profileError) => {
          if (active)
            setError(`Could not load a contact profile: ${describeFirebaseError(profileError)}`);
        },
      ),
    );
    return () => {
      active = false;
      unsubscribers.forEach((unsubscribe) => unsubscribe());
    };
  }, [user?.uid, contactUids.join("|")]);

  const visibleContacts = useMemo(() => {
    const search = filter.trim().toLowerCase();
    const sorted = [...contacts].sort((first, second) => {
      const onlineDifference =
        Number(Boolean(presence.online[second.uid])) -
        Number(Boolean(presence.online[first.uid]));
      return onlineDifference || (first.displayName || "").localeCompare(second.displayName || "");
    });
    if (!search) return sorted;
    return sorted.filter((contact) =>
      (contact.displayName || "").toLowerCase().includes(search),
    );
  }, [contacts, filter, presence.online]);
  const pendingIncoming = incoming.filter((invite) => invite.status === "pending");
  const pendingOutgoing = outgoing.filter((invite) => invite.status === "pending");
  useEffect(() => {
    onPendingInvitesChange?.(pendingIncoming.length);
  }, [onPendingInvitesChange, pendingIncoming.length]);

  async function sendInvitation(event) {
    event.preventDefault();
    const toEmailLower = normalizeContactEmail(email);
    setError("");
    setNotice("");
    if (!isValidContactEmail(toEmailLower)) {
      setError("Enter a valid email address.");
      return;
    }
    if (toEmailLower === normalizeContactEmail(user?.email)) {
      setError("You cannot invite your own account.");
      return;
    }
    if (isConnectionAlreadyPresent(pendingOutgoing, toEmailLower)) {
      setError("You already have a pending invitation for this email.");
      return;
    }
    setBusy(true);
    try {
      await addDoc(collection(firebaseDb, "invites"), {
        fromUid: user.uid,
        fromEmail: user.email || "",
        fromName: user.displayName || "Meeting member",
        fromPhotoURL: user.photoURL || "",
        toEmailLower,
        status: "pending",
        createdAt: serverTimestamp(),
      });
      setEmail("");
      setNotice("Invitation sent. It will appear for this person after they sign in with that email.");
    } catch (inviteError) {
      setError(`Could not send invitation: ${describeFirebaseError(inviteError)}`);
    } finally {
      setBusy(false);
    }
  }

  async function respondToInvitation(invite, accepted) {
    setBusyInvite(invite.id);
    setError("");
    setNotice("");
    try {
      if (accepted) {
        const members = [user.uid, invite.fromUid].sort();
        const batch = writeBatch(firebaseDb);
        batch.update(doc(firebaseDb, "invites", invite.id), {
          status: "accepted",
          toUid: user.uid,
          respondedAt: serverTimestamp(),
        });
        batch.set(doc(firebaseDb, "connections", getConnectionId(...members)), {
          members,
          status: "accepted",
          inviteId: invite.id,
          createdBy: user.uid,
          createdAt: serverTimestamp(),
        });
        await batch.commit();
        setNotice(`You and ${invite.fromName || "this member"} are now connected.`);
      } else {
        await updateDoc(doc(firebaseDb, "invites", invite.id), {
          status: "declined",
          toUid: user.uid,
          respondedAt: serverTimestamp(),
        });
        setNotice("Invitation declined.");
      }
    } catch (responseError) {
      setError(`Could not respond to invitation: ${describeFirebaseError(responseError)}`);
    } finally {
      setBusyInvite("");
    }
  }

  async function copyAppLink() {
    setError("");
    try {
      await navigator.clipboard.writeText(window.location.origin);
      setCopied(true);
      setNotice("App link copied. Share it with the person you invited.");
      window.setTimeout(() => setCopied(false), 1800);
    } catch {
      setError("Could not access the clipboard. Copy the address from your browser.");
    }
  }

  return (
    <dialog
      className="contacts-dialog"
      ref={dialogRef}
      aria-labelledby="contacts-heading"
      onClose={onClose}
      onCancel={onClose}
      onClick={(event) => {
        if (event.target === dialogRef.current) onClose();
      }}
    >
      <header className="contacts-header">
        <div className="contacts-header-top">
          <div className="contacts-title">
            <span className="contacts-title-icon"><Users size={21} /></span>
            <span>
              <h2 id="contacts-heading">Bring your people together</h2>
              <small>Contacts & invitations</small>
            </span>
          </div>
          <button className="m-icon" type="button" aria-label="Close contacts" onClick={onClose}>
            <X size={19} />
          </button>
        </div>
        <UsernameSearch
          label="Find and invite people by username"
          onSignIn={onSignIn}
        />
      </header>

      {!authReady ? (
        <LoadingState label="Checking account…" />
      ) : !firebaseConfigured ? (
        <SetupMessage />
      ) : !user ? (
        <section className="contacts-empty-state">
          <CircleUserRound size={34} />
          <h3>Sign in to find your people</h3>
          <p>Create an account or sign in to send and receive invitations.</p>
          <button className="contacts-primary-button" type="button" onClick={onSignIn}>
            Sign in or create account <ArrowUpRight size={15} />
          </button>
        </section>
      ) : (
        <div className="contacts-body">
          <div className="contacts-current-user">
            <span className="contacts-current-avatar">
              {user.photoURL ? (
                <img src={user.photoURL} alt="" referrerPolicy="no-referrer" />
              ) : (
                <CircleUserRound size={20} />
              )}
            </span>
            <span className="contacts-current-copy">
              <strong>{user.displayName || "Your account"}</strong>
              <small>{user.email}</small>
            </span>
            <span className={`contacts-presence-pill ${presence.connected ? "is-online" : ""}`}>
              <i />
              {presence.connected
                ? "Online"
                : presence.configured
                  ? "Connecting"
                  : "Presence setup needed"}
            </span>
          </div>
          {!presence.configured && (
            <p className="contacts-subtle-copy">
              Online indicators need a Firebase Realtime Database URL in VITE_FIREBASE_DATABASE_URL.
            </p>
          )}
          {presence.error && (
            <p className="contacts-subtle-copy" role="status">
              {presence.error}
            </p>
          )}

          <form className="contacts-invite-form" onSubmit={sendInvitation}>
            <label htmlFor="contact-invite-email">Or invite someone by email</label>
            <div>
              <Mail size={16} aria-hidden="true" />
              <input
                id="contact-invite-email"
                type="email"
                autoComplete="email"
                placeholder="friend@example.com"
                value={email}
                onChange={(event) => setEmail(event.target.value)}
                required
              />
              <button type="submit" disabled={busy}>
                {busy ? <LoaderCircle className="spin" size={15} /> : <Send size={15} />}
                <span>Invite</span>
              </button>
            </div>
            <small>They need a Meeting account with this email to receive the in-app invite.</small>
          </form>

          <div className="contacts-list-heading">
            <h3>Your contacts</h3>
            <span>{contacts.length}</span>
          </div>
          <label className="contacts-search" htmlFor="contacts-search-input">
            <Search size={15} aria-hidden="true" />
            <input
              id="contacts-search-input"
              type="search"
              placeholder="Search your contacts"
              value={filter}
              onChange={(event) => setFilter(event.target.value)}
            />
          </label>
          <section className="contacts-list" aria-label="Contacts">
            {connectionsLoading || contactsLoading ? (
              <LoadingState label="Loading contacts…" compact />
            ) : visibleContacts.length ? (
              visibleContacts.map((contact) => {
                const presenceAvailable =
                  presence.configured &&
                  presence.connected &&
                  Object.hasOwn(presence.online, contact.uid);
                const isOnline = presenceAvailable
                  ? presence.online[contact.uid]
                  : null;
                const presenceLabel = isOnline === null
                  ? presence.configured
                    ? "Checking status…"
                    : "Presence unavailable"
                  : isOnline
                    ? "Online now"
                    : "Offline";
                return (
                  <article className="contact-row" key={contact.uid}>
                    <span className="contact-avatar">
                      {contact.photoURL ? (
                        <img src={contact.photoURL} alt="" referrerPolicy="no-referrer" />
                      ) : (
                        <CircleUserRound size={20} />
                      )}
                      <i
                        className={isOnline === null ? "is-unknown" : isOnline ? "is-online" : ""}
                        aria-label={presenceLabel}
                        title={presenceLabel}
                      />
                    </span>
                    <span className="contact-copy">
                      <strong>{contact.displayName || "Loading profile…"}</strong>
                      <small>{presenceLabel}</small>
                    </span>
                    <button
                      className="contact-chat-button"
                      type="button"
                      title={`Message ${contact.displayName || "this contact"}`}
                      aria-label={`Message ${contact.displayName || "this contact"}`}
                      onClick={() => setActiveConversation(contact)}
                    >
                      <MessageSquare size={15} />
                    </button>
                    <button
                      className="contact-meeting-button"
                      type="button"
                      title={`Start a meeting and share its code with ${contact.displayName || "this contact"}`}
                      onClick={() => onStartMeeting(contact)}
                    >
                      Meet <ArrowUpRight size={14} />
                    </button>
                  </article>
                );
              })
            ) : (
              <EmptyList
                icon={<UserPlus size={22} />}
                title={filter ? "No contacts match" : "Your contact list is empty"}
                description={
                  filter
                    ? "Try a different name."
                    : "Invite someone by email to connect."
                }
              />
            )}
          </section>

          <section className="contact-invitations" aria-label="Invitations">
            <div className="contacts-list-heading">
              <h3>Received invitations</h3>
              <span>{pendingIncoming.length}</span>
            </div>
            {pendingIncoming.length ? (
              <div className="contact-invite-list">
                {pendingIncoming.map((invite) => (
                  <article className="contact-invite-row" key={invite.id}>
                    <PersonAvatar photoURL={invite.fromPhotoURL} name={invite.fromName} />
                    <span>
                      <strong>{invite.fromName || "Meeting member"}</strong>
                      <small>{invite.fromUsername ? `@${invite.fromUsername}` : invite.fromEmail || "Wants to connect with you"}</small>
                    </span>
                    <button
                      type="button"
                      aria-label={`Accept invite from ${invite.fromName || "member"}`}
                      title="Accept invitation"
                      disabled={busyInvite === invite.id}
                      onClick={() => respondToInvitation(invite, true)}
                    >
                      {busyInvite === invite.id ? <LoaderCircle className="spin" size={15} /> : <Check size={15} />}
                    </button>
                    <button
                      className="contact-invite-decline"
                      type="button"
                      aria-label={`Decline invite from ${invite.fromName || "member"}`}
                      title="Decline invitation"
                      disabled={busyInvite === invite.id}
                      onClick={() => respondToInvitation(invite, false)}
                    >
                      <X size={15} />
                    </button>
                  </article>
                ))}
              </div>
            ) : (
              <p className="contacts-subtle-copy">No invitations waiting.</p>
            )}
            {pendingOutgoing.length > 0 && (
              <p className="contacts-subtle-copy">
                {pendingOutgoing.length} invitation{pendingOutgoing.length === 1 ? "" : "s"} waiting for a reply.
              </p>
            )}
          </section>

          <div className="contacts-share-note">
            <ShieldCheck size={15} />
            <span>Invitations are private. Share the app link so your contact can sign in and accept.</span>
            <button type="button" aria-label={copied ? "App link copied" : "Copy app link"} title="Copy app link" onClick={copyAppLink}>
              {copied ? <Check size={14} /> : <Clipboard size={14} />}
            </button>
          </div>
        </div>
      )}

      {notice && <p className="contacts-feedback is-notice" role="status">{notice}</p>}
      {presence.error && (
        <p className="contacts-feedback is-error" role="alert">{presence.error}</p>
      )}
      {error && <p className="contacts-feedback is-error" role="alert">{error}</p>}
      {activeConversation && user && (
        <DirectConversation
          user={user}
          contact={activeConversation}
          onClose={() => setActiveConversation(null)}
          onStartCall={onStartCall}
        />
      )}
    </dialog>
  );
}

function PersonAvatar({ photoURL, name }) {
  return (
    <span className="contact-avatar">
      {photoURL ? (
        <img src={photoURL} alt="" referrerPolicy="no-referrer" />
      ) : (
        <span>{(name || "?").slice(0, 1).toUpperCase()}</span>
      )}
    </span>
  );
}

function EmptyList({ icon, title, description }) {
  return (
    <div className="contacts-empty-inline">
      {icon}
      <strong>{title}</strong>
      <small>{description}</small>
    </div>
  );
}

function LoadingState({ label, compact = false }) {
  return (
    <div className={`contacts-loading ${compact ? "is-compact" : ""}`} role="status">
      <LoaderCircle className="spin" size={17} /> {label}
    </div>
  );
}

function SetupMessage() {
  return (
    <section className="contacts-empty-state">
      <ShieldCheck size={34} />
      <h3>Connect Firebase to continue</h3>
      <p>Set up Firebase Authentication, Cloud Firestore and Realtime Database. Follow the Firebase setup guide in README.md.</p>
    </section>
  );
}
