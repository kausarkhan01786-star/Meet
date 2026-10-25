import { useEffect, useMemo, useRef, useState } from "react";
import {
  addDoc,
  collection,
  limit,
  onSnapshot,
  orderBy,
  query,
  serverTimestamp,
} from "firebase/firestore";
import {
  LoaderCircle,
  MessageSquare,
  Phone,
  Send,
  Video,
  X,
} from "lucide-react";
import { firebaseDb } from "./firebase.js";
import { describeFirebaseError } from "./firebaseError.js";
import { getConnectionId } from "./contactData.js";
import { playFeedback } from "./feedback.js";

export default function DirectConversation({
  user,
  contact,
  onClose,
  onStartCall,
}) {
  const dialogRef = useRef(null);
  const messageListRef = useRef(null);
  const [messages, setMessages] = useState([]);
  const [draft, setDraft] = useState("");
  const [loading, setLoading] = useState(true);
  const [sending, setSending] = useState(false);
  const [callType, setCallType] = useState("");
  const [error, setError] = useState("");
  const connectionId = useMemo(
    () => getConnectionId(user.uid, contact.uid),
    [user.uid, contact.uid],
  );

  useEffect(() => {
    if (dialogRef.current && !dialogRef.current.open) dialogRef.current.showModal();
  }, []);

  useEffect(() => {
    const messagesQuery = query(
      collection(firebaseDb, "connections", connectionId, "messages"),
      orderBy("createdAt", "desc"),
      limit(100),
    );
    return onSnapshot(
      messagesQuery,
      (snapshot) => {
        setMessages(
          snapshot.docs
            .map((entry) => ({ id: entry.id, ...entry.data() }))
            .reverse(),
        );
        setLoading(false);
      },
      (snapshotError) => {
        setError(`Could not load this chat: ${describeFirebaseError(snapshotError)}`);
        setLoading(false);
      },
    );
  }, [connectionId]);

  useEffect(() => {
    messageListRef.current?.scrollTo({
      top: messageListRef.current.scrollHeight,
      behavior: "smooth",
    });
  }, [messages]);

  async function sendMessage(event) {
    event.preventDefault();
    const text = draft.trim();
    if (!text || sending) return;
    if (text.length > 2000) {
      setError("Messages must be 2,000 characters or fewer.");
      return;
    }
    setSending(true);
    setError("");
    try {
      await addDoc(
        collection(firebaseDb, "connections", connectionId, "messages"),
        {
          senderUid: user.uid,
          senderName:
            (user.displayName || user.email?.split("@")[0] || "").trim().length >= 2
              ? user.displayName || user.email.split("@")[0]
              : "Meeting member",
          text,
          createdAt: serverTimestamp(),
        },
      );
      setDraft("");
      playFeedback("sent");
    } catch (sendError) {
      setError(`Could not send message: ${describeFirebaseError(sendError)}`);
    } finally {
      setSending(false);
    }
  }

  async function startCall(kind) {
    setCallType(kind);
    setError("");
    try {
      const started = await onStartCall(contact, kind);
      if (started) onClose();
    } catch (callError) {
      setError(`Could not start the call: ${callError.message}`);
    } finally {
      setCallType("");
    }
  }

  return (
    <dialog
      className="direct-chat-dialog"
      ref={dialogRef}
      aria-labelledby="direct-chat-title"
      onCancel={onClose}
      onClose={onClose}
      onClick={(event) => {
        if (event.target === dialogRef.current) onClose();
      }}
    >
      <header className="direct-chat-header">
        <span className="direct-chat-avatar">
          {contact.photoURL ? (
            <img src={contact.photoURL} alt="" referrerPolicy="no-referrer" />
          ) : (
            <MessageSquare size={19} />
          )}
        </span>
        <span className="direct-chat-title">
          <strong id="direct-chat-title">{contact.displayName || "Meeting contact"}</strong>
          <small>@{contact.username || "connected"}</small>
        </span>
        <button
          className="direct-call-button"
          type="button"
          aria-label="Start an audio call"
          title="Audio call"
          disabled={Boolean(callType)}
          onClick={() => startCall("audio")}
        >
          {callType === "audio" ? <LoaderCircle className="spin" size={17} /> : <Phone size={17} />}
        </button>
        <button
          className="direct-call-button"
          type="button"
          aria-label="Start a video call"
          title="Video call"
          disabled={Boolean(callType)}
          onClick={() => startCall("video")}
        >
          {callType === "video" ? <LoaderCircle className="spin" size={17} /> : <Video size={18} />}
        </button>
        <button className="m-icon" type="button" aria-label="Close chat" onClick={onClose}>
          <X size={18} />
        </button>
      </header>
      <section className="direct-chat-messages" aria-label="Direct messages" ref={messageListRef}>
        {loading ? (
          <p className="direct-chat-empty"><LoaderCircle className="spin" size={16} /> Loading messages…</p>
        ) : messages.length ? (
          messages.map((message) => (
            <article
              className={`direct-chat-message ${message.senderUid === user.uid ? "is-own" : ""}`}
              key={message.id}
            >
              {message.senderUid !== user.uid && <small>{message.senderName || contact.displayName}</small>}
              <p>{message.text}</p>
            </article>
          ))
        ) : (
          <p className="direct-chat-empty">You’re connected. Send a message to start chatting.</p>
        )}
      </section>
      {error && <p className="direct-chat-error" role="alert">{error}</p>}
      <form className="direct-chat-composer" onSubmit={sendMessage}>
        <input
          aria-label="Message"
          maxLength={2000}
          placeholder={`Message ${contact.displayName || "your contact"}…`}
          value={draft}
          onChange={(event) => setDraft(event.target.value)}
          disabled={sending}
        />
        <button type="submit" aria-label="Send message" disabled={sending || !draft.trim()}>
          {sending ? <LoaderCircle className="spin" size={16} /> : <Send size={16} />}
        </button>
      </form>
    </dialog>
  );
}
