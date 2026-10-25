import { useEffect, useRef } from "react";
import { AudioLines, LoaderCircle, Phone, Video, X } from "lucide-react";
import { getSoundsEnabled, startRingtone, stopRingtone } from "./feedback.js";

export default function DirectCallPrompt({ call, onAnswer, busy = false }) {
  const dialogRef = useRef(null);

  useEffect(() => {
    if (call && dialogRef.current && !dialogRef.current.open)
      dialogRef.current.showModal();
    else if (!call && dialogRef.current?.open) dialogRef.current.close();
  }, [call]);

  useEffect(() => {
    if (!call) return undefined;
    startRingtone();
    const syncSoundPreference = () => {
      if (getSoundsEnabled()) startRingtone();
      else stopRingtone();
    };
    window.addEventListener("meeting-sound-preference", syncSoundPreference);
    return () => {
      window.removeEventListener("meeting-sound-preference", syncSoundPreference);
      stopRingtone();
    };
  }, [call?.id]);

  return (
    <dialog
      className="direct-call-dialog"
      ref={dialogRef}
      aria-labelledby="direct-call-title"
      onCancel={(event) => {
        event.preventDefault();
        if (!busy) onAnswer(false);
      }}
    >
      {call && (
        <section className="direct-call-alert">
          <span className="direct-call-alert-icon">
            {call.callType === "video" ? <Video size={23} /> : <AudioLines size={23} />}
          </span>
          <h2 id="direct-call-title">
            {call.callType === "video" ? "Incoming video call" : "Incoming audio call"}
          </h2>
          <p>{call.fromName || "A connected contact"} is calling you.</p>
          <div>
            <button
              className="direct-call-decline"
              type="button"
              disabled={busy}
              onClick={() => onAnswer(false)}
            >
              <X size={15} /> Decline
            </button>
            <button
              className="direct-call-accept"
              type="button"
              disabled={busy}
              onClick={() => onAnswer(true)}
            >
              {busy ? <LoaderCircle className="spin" size={15} /> : <Phone size={15} />}
              Answer
            </button>
          </div>
        </section>
      )}
    </dialog>
  );
}
