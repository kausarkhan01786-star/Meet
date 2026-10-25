import { lazy, Suspense, useCallback, useEffect, useRef, useState } from "react";
import {
  ArrowLeft,
  ArrowRight,
  ArrowUpRight,
  AudioLines,
  Clock3,
  Facebook,
  Github,
  Instagram,
  Linkedin,
  LogIn,
  Plus,
  UserRound,
  Users,
  X,
} from "lucide-react";
import { onAuthStateChanged } from "firebase/auth";
import {
  addDoc,
  collection,
  doc,
  limit,
  onSnapshot,
  query,
  serverTimestamp,
  updateDoc,
  where,
} from "firebase/firestore";
import WorldScene from "./WorldScene";
import MeetingRoom from "./MeetingRoom";
import { SoundToggle } from "./MediaViews";
import { readMeetingSession, saveMeetingSession } from "./meetingSession.js";
import { installInteractionFeedback } from "./feedback.js";
import ThemeToggle from "./ThemeToggle.jsx";
import { firebaseAuth, firebaseDb } from "./firebase.js";
import { describeFirebaseError } from "./firebaseError.js";
import DirectCallPrompt from "./DirectCallPrompt.jsx";

const THEME_STORAGE_KEY = "meeting.theme.v1";
const CONTACTS_PANEL_KEY = "meeting.contacts.panel.v1";
const AccountDialog = lazy(() => import("./AccountDialog.jsx"));
const ContactsDashboard = lazy(() => import("./ContactsDashboard.jsx"));
const UsernameSearch = lazy(() => import("./UsernameSearch.jsx"));

function readContactsPanelState() {
  try {
    return {
      mounted: window.sessionStorage.getItem(`${CONTACTS_PANEL_KEY}.initialized`) === "true",
      open: window.sessionStorage.getItem(CONTACTS_PANEL_KEY) === "open",
    };
  } catch {
    return { mounted: false, open: false };
  }
}

function readThemePreference() {
  try {
    const saved = window.localStorage.getItem(THEME_STORAGE_KEY);
    if (saved === "light" || saved === "dark") return saved;
  } catch {}
  return window.matchMedia?.("(prefers-color-scheme: light)").matches
    ? "light"
    : "dark";
}

function getMeetingDisplayName(user) {
  const candidate = (user?.displayName || user?.email?.split("@")[0] || "")
    .replace(/\p{N}/gu, "")
    .trim();
  return candidate.length >= 4 ? candidate : "Meeting member";
}

function DigitalClock() {
  const [now, setNow] = useState(() => new Date());
  useEffect(() => {
    const interval = window.setInterval(() => setNow(new Date()), 1000);
    return () => window.clearInterval(interval);
  }, []);
  const time = new Intl.DateTimeFormat(undefined, {
    hour: "numeric",
    minute: "2-digit",
    second: "2-digit",
    hour12: true,
  }).format(now);
  const zone = new Intl.DateTimeFormat(undefined, {
    timeZoneName: "short",
  }).formatToParts(now).find((part) => part.type === "timeZoneName")?.value;
  return (
    <time className="hero-clock" dateTime={now.toISOString()} aria-label={`Local time ${time}`}>
      <Clock3 size={17} aria-hidden="true" />
      <span className="hero-clock-copy">
        <small>LOCAL TIME</small>
        <strong>{time}</strong>
      </span>
      {zone && <span className="hero-clock-zone">{zone}</span>}
    </time>
  );
}

export default function MeetingApp() {
  const [accountOpen, setAccountOpen] = useState(false);
  const [authUser, setAuthUser] = useState(null);
  const [pendingInviteCount, setPendingInviteCount] = useState(0);
  const [incomingCall, setIncomingCall] = useState(null);
  const [answeringCall, setAnsweringCall] = useState(false);
  const [directCall, setDirectCall] = useState(null);
  const [callError, setCallError] = useState("");
  const [contactsPanel, setContactsPanel] = useState(readContactsPanelState);
  const openContacts = useCallback(() => {
    setContactsPanel({ mounted: true, open: true });
  }, []);
  const closeContacts = useCallback(() => {
    setContactsPanel((current) => ({ ...current, open: false }));
  }, []);
  const [theme, setTheme] = useState(readThemePreference);
  const toggleTheme = useCallback(() => {
    setTheme((currentTheme) => {
      const nextTheme = currentTheme === "dark" ? "light" : "dark";
      try {
        window.localStorage.setItem(THEME_STORAGE_KEY, nextTheme);
      } catch {}
      return nextTheme;
    });
  }, []);
  useEffect(() => {
    document.documentElement.dataset.theme = theme;
    document.querySelector('meta[name="theme-color"]')?.setAttribute(
      "content",
      theme === "dark" ? "#090b10" : "#f7f5fa",
    );
  }, [theme]);
  const [sharedJoinCode, setSharedJoinCode] = useState(() => {
    const code = new URLSearchParams(window.location.search).get("join") || "";
    return /^\d{6}$/.test(code) ? code : "";
  });
  const [initialSession] = useState(() => {
    const saved = readMeetingSession();
    if (!sharedJoinCode) return saved;
    return { ...saved, view: "group", minimized: false, pickerOpen: false, mode: "join", code: sharedJoinCode, roomCode: "", joinFromShare: true };
  });
  const [view, setView] = useState(initialSession.view);
  const [minimized, setMinimized] = useState(
    initialSession.view !== "home" && initialSession.minimized,
  );
  const dialogRef = useRef(null);
  const [optionsOpen, setOptionsOpen] = useState(initialSession.pickerOpen);
  useEffect(() => installInteractionFeedback(), []);
  useEffect(() => {
    if (!firebaseAuth || !firebaseDb) return undefined;
    let stopCalls = () => {};
    let stopInvites = () => {};
    const stopAuth = onAuthStateChanged(
      firebaseAuth,
      (currentUser) => {
        setAuthUser(currentUser);
        stopCalls();
        stopInvites();
        setIncomingCall(null);
        setPendingInviteCount(0);
        if (!currentUser) return;
        stopCalls = onSnapshot(
          query(
            collection(firebaseDb, "directCalls"),
            where("toUid", "==", currentUser.uid),
            limit(20),
          ),
          (snapshot) => {
            const ringing = snapshot.docs
              .map((entry) => ({ id: entry.id, ...entry.data() }))
              .filter((call) => call.status === "ringing" && /^\d{6}$/.test(call.roomCode || ""))
              .sort((first, second) => (second.createdAt?.toMillis?.() || 0) - (first.createdAt?.toMillis?.() || 0));
            setIncomingCall(ringing[0] || null);
          },
          (error) => setCallError(`Could not check incoming calls: ${describeFirebaseError(error)}`),
        );
        stopInvites = onSnapshot(
          query(
            collection(firebaseDb, "invites"),
            where("toUid", "==", currentUser.uid),
            limit(50),
          ),
          (snapshot) =>
            setPendingInviteCount(
              snapshot.docs.filter((entry) => entry.data().status === "pending").length,
            ),
          (error) => setCallError(`Could not check contact invitations: ${describeFirebaseError(error)}`),
        );
      },
      (error) => setCallError(`Could not check sign-in status: ${describeFirebaseError(error)}`),
    );
    return () => {
      stopAuth();
      stopCalls();
      stopInvites();
    };
  }, []);
  useEffect(() => {
    saveMeetingSession({ view, minimized, pickerOpen: optionsOpen });
  }, [view, minimized, optionsOpen]);
  useEffect(() => {
    try {
      window.sessionStorage.setItem(
        `${CONTACTS_PANEL_KEY}.initialized`,
        String(contactsPanel.mounted),
      );
      window.sessionStorage.setItem(
        CONTACTS_PANEL_KEY,
        contactsPanel.open ? "open" : "closed",
      );
    } catch {}
  }, [contactsPanel]);
  useEffect(() => {
    if (sharedJoinCode && view === "group") setSharedJoinCode("");
  }, [sharedJoinCode, view]);
  useEffect(() => {
    if (optionsOpen && dialogRef.current && !dialogRef.current.open)
      dialogRef.current.showModal();
  }, [optionsOpen, view, minimized]);
  function closeOptions() {
    dialogRef.current?.close();
    setOptionsOpen(false);
  }
  function choose(mode) {
    closeOptions();
    saveMeetingSession({
      view: "group",
      minimized: false,
      mode,
      code: "",
      roomCode: "",
    });
    setView("group");
    setMinimized(false);
  }

  async function startDirectCall(contact, callType) {
    if (!authUser || !firebaseDb)
      throw new Error("Sign in to call a connected contact.");
    setCallError("");
    const call = await addDoc(collection(firebaseDb, "directCalls"), {
      fromUid: authUser.uid,
      toUid: contact.uid,
      fromName:
        (authUser.displayName || authUser.email?.split("@")[0] || "").trim().length >= 2
          ? authUser.displayName || authUser.email?.split("@")[0]
          : "Meeting member",
      toName: contact.displayName || "Meeting member",
      callType,
      status: "ringing",
      roomCode: "",
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
    const meetingName = getMeetingDisplayName(authUser);
    const nextCall = { callId: call.id, role: "caller", callType, displayName: meetingName };
    setDirectCall(nextCall);
    setContactsPanel((current) => ({ ...current, open: false }));
    saveMeetingSession({
      view: "single",
      minimized: false,
      mode: "create",
      name: meetingName,
      code: "",
      roomCode: "",
    });
    setView("single");
    setMinimized(false);
    return true;
  }

  async function answerDirectCall(accept) {
    if (!incomingCall || !firebaseDb || !authUser || answeringCall) return;
    setCallError("");
    setAnsweringCall(true);
    try {
      const callRef = doc(firebaseDb, "directCalls", incomingCall.id);
      if (!accept) {
        await updateDoc(callRef, {
          status: "declined",
          updatedAt: serverTimestamp(),
        });
        setIncomingCall(null);
        return;
      }
      await updateDoc(callRef, {
        status: "accepted",
        updatedAt: serverTimestamp(),
      });
      const meetingName = getMeetingDisplayName(authUser);
      setDirectCall({
        callId: incomingCall.id,
        role: "callee",
        callType: incomingCall.callType,
        code: incomingCall.roomCode,
        displayName: meetingName,
      });
      setContactsPanel((current) => ({ ...current, open: false }));
      saveMeetingSession({
        view: "single",
        minimized: false,
        mode: "join",
        name: meetingName,
        code: incomingCall.roomCode,
        roomCode: "",
      });
      setView("single");
      setMinimized(false);
      setIncomingCall(null);
    } catch (error) {
      setCallError(`Could not answer the call: ${describeFirebaseError(error)}`);
    } finally {
      setAnsweringCall(false);
    }
  }
  return (
    <>
      {view !== "home" && (
        <MeetingRoom
          key={view}
          meetingType={view}
          theme={theme}
          onToggleTheme={toggleTheme}
          initialSession={sharedJoinCode ? initialSession : readMeetingSession()}
          directCall={directCall}
          minimized={minimized}
          onMinimize={() => setMinimized(true)}
          onRestore={() => setMinimized(false)}
          onBack={() => {
            saveMeetingSession({
              view: "home",
              minimized: false,
              mode: null,
              code: "",
              roomCode: "",
            });
            setView("home");
            setMinimized(false);
            setDirectCall(null);
          }}
        />
      )}
      {(view === "home" || minimized) && (
        <main
          className={`meeting-home ${minimized ? "has-minimized-call" : ""}`}
        >
          <WorldScene softened={optionsOpen} />
          <SoundToggle className="hero-sound-toggle" />
          <ThemeToggle
            className="hero-theme-toggle"
            theme={theme}
            onToggle={toggleTheme}
          />
          <button
            className="theme-toggle hero-account-toggle"
            type="button"
            aria-label="Sign in or create an account"
            title="Sign in or create an account"
            onClick={() => setAccountOpen(true)}
          >
            <UserRound size={17} />
          </button>
          <button
            className="theme-toggle hero-contacts-toggle"
            type="button"
            aria-label="Open contacts and invitations"
            title="Contacts and invitations"
            onClick={openContacts}
          >
            <Users size={17} />
            {pendingInviteCount > 0 && (
              <span className="hero-contact-count" aria-label={`${pendingInviteCount} new invitations`}>
                {pendingInviteCount > 9 ? "9+" : pendingInviteCount}
              </span>
            )}
          </button>
          <div className="hero-brand">
            <AudioLines size={23} strokeWidth={1.7} />
            <span>
              Meeting<span className="brand-stop">.</span>
            </span>
          </div>
          <section className={`hero-copy ${optionsOpen ? "is-dimmed" : ""}`}>
            <div className="hero-eyebrow">
              <span /> NO DISTANCE BETWEEN US
            </div>
            <h1>
              Meeting<span>.</span>
            </h1>
            <p>
              A world apart.
              <br />
              One conversation away.
            </p>
            <div className="hero-action-row">
              <button
                className="add-meeting-button"
                onClick={() => {
                  if (minimized) {
                    setMinimized(false);
                    return;
                  }
                  setOptionsOpen(true);
                  dialogRef.current.showModal();
                }}
              >
                <span className="button-plus">
                  <Plus size={19} />
                </span>
                <span>
                  {minimized ? "Return to Meeting" : "Create a meeting"}
                </span>
                <ArrowUpRight size={20} />
                <span className="button-shimmer" aria-hidden="true" />
              </button>
              <DigitalClock />
            </div>
          </section>
          <footer className="creator-credit">
            <span>&copy; {new Date().getFullYear()} Meeting.</span>
            <span>
              Created by{" "}
              <a
                className="creator-name-link"
                href="https://kausarmia.web.app/"
                target="_blank"
                rel="noopener noreferrer"
                title="Kausar mia's portfolio"
              >
                <strong>Kausar mia</strong>
                <ArrowUpRight size={12} />
              </a>
            </span>
            <nav
              className="creator-socials"
              aria-label="Kausar mia's social links"
            >
              <a
                href="https://github.com/kausar017"
                target="_blank"
                rel="noopener noreferrer"
                aria-label="Kausar mia on GitHub"
                title="Kausar mia on GitHub"
              >
                <Github size={15} />
              </a>
              <a
                href="https://www.facebook.com/kausar017"
                target="_blank"
                rel="noopener noreferrer"
                aria-label="Kausar mia on Facebook"
                title="Kausar mia on Facebook"
              >
                <Facebook size={15} />
              </a>
              <a
                href="https://www.instagram.com/md.kousar_mia/"
                target="_blank"
                rel="noopener noreferrer"
                aria-label="Kausar mia on Instagram"
                title="Kausar mia on Instagram"
              >
                <Instagram size={15} />
              </a>
              <a
                href="https://www.linkedin.com/in/kausar-mia-developer/"
                target="_blank"
                rel="noopener noreferrer"
                aria-label="Kausar mia on LinkedIn"
                title="Kausar mia on LinkedIn"
              >
                <Linkedin size={15} />
              </a>
            </nav>
          </footer>
          <dialog
            className="meeting-picker"
            ref={dialogRef}
            onCancel={() => setOptionsOpen(false)}
            onClick={(event) => {
              if (event.target === dialogRef.current) closeOptions();
            }}
          >
            <div className="picker-top">
              <span>
                <AudioLines size={17} /> YOUR NEXT CONVERSATION
              </span>
              <button
                className="m-icon"
                aria-label="Close meeting options"
                title="Close"
                onClick={closeOptions}
              >
                <X size={20} />
              </button>
            </div>
            <h2>Create or join a meeting</h2>
            <p>Choose how you would like to get started.</p>
            <Suspense fallback={<p className="account-loading" role="status">Loading people search…</p>}>
              <UsernameSearch
                label="Find a person before your meeting"
                onSignIn={() => {
                  closeOptions();
                  setAccountOpen(true);
                }}
              />
            </Suspense>
            <div className="meeting-choice-grid">
              <button
                className="meeting-choice create-choice"
                onClick={() => choose("create")}
              >
                <span className="choice-number">01 / START SOMETHING NEW</span>
                <div className="choice-art" aria-hidden="true">
                  <Plus size={67} strokeWidth={1} />
                </div>
                <span className="choice-title">
                  Create new meeting <ArrowUpRight size={24} />
                </span>
                <span className="choice-description">
                  Open a meeting and invite others with a code.
                </span>
                <span className="choice-action">
                  Create your meeting <ArrowRight size={17} />
                </span>
              </button>
              <button
                className="meeting-choice join-choice"
                onClick={() => choose("join")}
              >
                <span className="choice-number">02 / MEET YOUR PEOPLE</span>
                <div className="choice-art" aria-hidden="true">
                  <LogIn size={67} strokeWidth={1} />
                </div>
                <span className="choice-title">
                  Join meeting <ArrowUpRight size={24} />
                </span>
                <span className="choice-description">
                  Enter the six-digit code you received.
                </span>
                <span className="choice-action">
                  Join with a code <ArrowRight size={17} />
                </span>
              </button>
            </div>
            <button className="picker-back" onClick={closeOptions}>
              <ArrowLeft size={14} /> Back to the world
            </button>
          </dialog>
        </main>
      )}
      {accountOpen && (
        <Suspense fallback={<p className="account-loading" role="status">Loading account…</p>}>
          <AccountDialog open onClose={() => setAccountOpen(false)} />
        </Suspense>
      )}
      {contactsPanel.mounted && (
        <Suspense fallback={null}>
          <ContactsDashboard
            open={contactsPanel.open}
            onClose={closeContacts}
            onSignIn={() => {
              closeContacts();
              setAccountOpen(true);
            }}
            onStartMeeting={() => {
              closeContacts();
              choose("create");
            }}
            onStartCall={startDirectCall}
            onPendingInvitesChange={setPendingInviteCount}
          />
        </Suspense>
      )}
      <DirectCallPrompt
        call={view === "home" ? incomingCall : null}
        onAnswer={answerDirectCall}
        busy={answeringCall}
      />
      {callError && (
        <p className="direct-call-error" role="alert">
          {callError}
          <button type="button" aria-label="Dismiss call notification" onClick={() => setCallError("")}>×</button>
        </p>
      )}
    </>
  );
}
