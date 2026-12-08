import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { Languages, X } from "lucide-react";
import { apiUrl } from "./serverUrl.js";

// Live voice dubbing (Bangla <-> English) with Gemini Live Translate.
// Each participant picks the language they want to HEAR. Other members'
// audio is streamed to Gemini, which returns dubbed audio in that language
// while replicating the speaker's tone, pacing and pitch — like YouTube
// auto-dub. Original voices are muted while dubbing is on.

const LANGUAGES = {
  bn: { label: "বাংলা" },
  en: { label: "English" },
};
const MODEL = "gemini-4-live-translate";

function floatToPcm16Base64(float32) {
  const buffer = new ArrayBuffer(float32.length * 2);
  const view = new DataView(buffer);
  for (let i = 0; i < float32.length; i += 1) {
    const sample = Math.max(-1, Math.min(1, float32[i]));
    view.setInt16(i * 2, sample < 0 ? sample * 0x8000 : sample * 0x7fff, true);
  }
  let binary = "";
  const bytes = new Uint8Array(buffer);
  for (let i = 0; i < bytes.length; i += 0x8000) {
    binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  }
  return btoa(binary);
}

function base64ToFloat32(base64) {
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) bytes[i] = binary.charCodeAt(i);
  const view = new DataView(bytes.buffer);
  const float32 = new Float32Array(Math.floor(bytes.length / 2));
  for (let i = 0; i < float32.length; i += 1) float32[i] = view.getInt16(i * 2, true) / 0x8000;
  return float32;
}

function loadSettings() {
  try {
    return { lang: "bn", captions: true, ...JSON.parse(localStorage.getItem("meeting-live-dubbing") || "{}") };
  } catch {
    return { lang: "bn", captions: true };
  }
}

export default function LiveTranslate({ group }) {
  const [open, setOpen] = useState(false);
  const [enabled, setEnabled] = useState(false);
  const [settings, setSettings] = useState(loadSettings);
  const [status, setStatus] = useState("");
  const [captions, setCaptions] = useState([]);
  const sessionsRef = useRef(new Map());
  const playbackRef = useRef({ context: null, nextTime: 0 });
  const enabledRef = useRef(enabled);
  enabledRef.current = enabled;
  const settingsRef = useRef(settings);
  settingsRef.current = settings;

  useEffect(() => {
    try {
      localStorage.setItem("meeting-live-dubbing", JSON.stringify(settings));
    } catch {
      // storage unavailable
    }
  }, [settings]);

  function pushCaption(id, name, text, original) {
    if (!text) return;
    setCaptions((current) => [...current.filter((item) => item.id !== id).slice(-2), { id, name, text, original }]);
    window.setTimeout(() => setCaptions((current) => current.filter((item) => item.id !== id)), 9000);
  }

  function playDubbedAudio(base64) {
    const playback = playbackRef.current;
    if (!playback.context) {
      playback.context = new AudioContext({ sampleRate: 24000 });
      playback.nextTime = 0;
    }
    const context = playback.context;
    if (context.state === "suspended") context.resume();
    const float32 = base64ToFloat32(base64);
    if (!float32.length) return;
    const buffer = context.createBuffer(1, float32.length, 24000);
    buffer.copyToChannel(float32, 0);
    const source = context.createBufferSource();
    source.buffer = buffer;
    source.connect(context.destination);
    const startAt = Math.max(context.currentTime + 0.05, playback.nextTime);
    source.start(startAt);
    playback.nextTime = startAt + buffer.duration;
  }

  async function startSession(member) {
    const stream = group.streams[member.id];
    if (!stream || sessionsRef.current.has(member.id)) return;
    const session = { closed: false };
    sessionsRef.current.set(member.id, session);
    try {
      const response = await fetch(apiUrl("/api/gemini-token"), {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ targetLanguageCode: settingsRef.current.lang }),
      });
      const data = await response.json();
      if (!response.ok || !data.token) throw new Error(data.error || "Dubbing token unavailable.");
      if (session.closed) return;
      const socket = new WebSocket(
        `wss://generativelanguage.googleapis.com/ws/google.ai.generativelanguage.v1beta.GenerativeService.BidiGenerateContentConstrained?access_token=${encodeURIComponent(data.token)}`,
      );
      session.socket = socket;
      let inputTranscript = "";
      socket.onopen = () => {
        socket.send(JSON.stringify({
          setup: {
            model: `models/${MODEL}`,
            inputAudioTranscription: {},
            outputAudioTranscription: {},
            generationConfig: {
              responseModalities: ["AUDIO"],
              translationConfig: { targetLanguageCode: settingsRef.current.lang, echoTargetLanguage: false },
            },
          },
        }));
        const captureContext = new AudioContext({ sampleRate: 16000 });
        session.captureContext = captureContext;
        const source = captureContext.createMediaStreamSource(new MediaStream(stream.getAudioTracks()));
        const processor = captureContext.createScriptProcessor(4096, 1, 1);
        const silent = captureContext.createGain();
        silent.gain.value = 0;
        processor.onaudioprocess = (event) => {
          if (socket.readyState !== WebSocket.OPEN) return;
          const input = event.inputBuffer.getChannelData(0);
          socket.send(JSON.stringify({
            realtimeInput: { audio: { data: floatToPcm16Base64(input), mimeType: "audio/pcm;rate=16000" } },
          }));
        };
        source.connect(processor);
        processor.connect(silent);
        silent.connect(captureContext.destination);
        setStatus(`Dubbing ${member.name} into ${LANGUAGES[settingsRef.current.lang].label}…`);
      };
      socket.onmessage = async (event) => {
        try {
          const text = typeof event.data === "string" ? event.data : await event.data.text();
          const message = JSON.parse(text);
          const content = message.serverContent;
          if (content?.inputTranscription?.text) inputTranscript += content.inputTranscription.text;
          if (content?.outputTranscription?.text) {
            pushCaption(`${member.id}-dub`, member.name, content.outputTranscription.text, inputTranscript);
          }
          for (const part of content?.modelTurn?.parts || []) {
            if (part.inlineData?.data) playDubbedAudio(part.inlineData.data);
          }
          if (message.goAway && !session.closed) {
            stopSession(member.id);
            window.setTimeout(() => {
              if (enabledRef.current) startSession(member);
            }, 500);
          }
        } catch {
          // ignore malformed frames
        }
      };
      socket.onerror = () => setStatus("Dubbing connection error — check the Gemini key and free quota.");
      socket.onclose = (event) => {
        if (!session.closed && event.code !== 1000) {
          setStatus(`Dubbing disconnected (${event.code}). ${event.reason || ""}`.trim());
        }
      };
    } catch (error) {
      sessionsRef.current.delete(member.id);
      setStatus(error.message || "Could not start dubbing.");
    }
  }

  function stopSession(memberId) {
    const session = sessionsRef.current.get(memberId);
    if (!session) return;
    session.closed = true;
    try {
      session.socket?.close();
    } catch {
      // already closed
    }
    session.captureContext?.close().catch(() => {});
    sessionsRef.current.delete(memberId);
  }

  useEffect(() => {
    if (!enabled || !group.room) return undefined;
    const members = group.members.filter((member) => group.streams[member.id]).slice(0, 3);
    for (const member of members) startSession(member);
    for (const memberId of [...sessionsRef.current.keys()]) {
      if (!members.some((member) => member.id === memberId)) stopSession(memberId);
    }
    if (!members.length) setStatus("Waiting for another participant to join…");
    return undefined;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [enabled, group.room?.code, group.members, group.streams, settings.lang]);

  const autoStartedRef = useRef(false);
  useEffect(() => {
    const signal = group.dubbingSignal;
    if (!signal) return;
    if (signal.active) {
      // The other side started dubbing: mute their original voice here and
      // auto-start dubbing into the opposite language so only the dubbed
      // voice is heard.
      setSettings((current) => ({ ...current, lang: signal.lang === "bn" ? "en" : "bn" }));
      if (!enabledRef.current) autoStartedRef.current = true;
      setEnabled(true);
      setStatus(`${signal.name} started dubbing — original voice muted, dubbed voice only.`);
    } else if (autoStartedRef.current) {
      autoStartedRef.current = false;
      setEnabled(false);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [group.dubbingSignal]);

  useEffect(() => {
    group.sendDubbing?.({ active: enabled, lang: settingsRef.current.lang });
    window.dispatchEvent(new CustomEvent("meeting-dubbing", { detail: { active: enabled } }));
    if (!enabled) {
      for (const memberId of [...sessionsRef.current.keys()]) stopSession(memberId);
      setCaptions([]);
      setStatus("");
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [enabled]);

  useEffect(() => () => {
    window.dispatchEvent(new CustomEvent("meeting-dubbing", { detail: { active: false } }));
    for (const memberId of [...sessionsRef.current.keys()]) stopSession(memberId);
    playbackRef.current.context?.close().catch(() => {});
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  return (
    <>
      <button
        type="button"
        className={`switch-language-button ${enabled ? "is-active" : ""}`}
        onClick={() => setOpen((current) => !current)}
        title="Live voice dubbing Bangla / English"
      >
        <Languages size={15} />
        <span>Switch Language</span>
        <strong>{settings.lang === "bn" ? "বাংলা" : "EN"}</strong>
      </button>
      {open && createPortal(
        <div className="live-translate-panel" role="dialog" aria-label="Live dubbing settings">
          <div className="live-translate-heading">
            <strong>Live voice dubbing</strong>
            <button type="button" className="m-icon" aria-label="Close language settings" onClick={() => setOpen(false)}>
              <X size={15} />
            </button>
          </div>
          <p>Pick the language you want to hear. Everyone else is dubbed into it in their own voice, like YouTube auto-dub. They pick their language on their side.</p>
          <div className="live-translate-row" role="group" aria-label="I want to hear">
            {Object.entries(LANGUAGES).map(([code, language]) => (
              <button
                key={code}
                type="button"
                className={settings.lang === code ? "is-selected" : ""}
                onClick={() => setSettings((current) => ({ ...current, lang: code }))}
              >
                {language.label}
              </button>
            ))}
          </div>
          <label className="live-translate-check">
            <input
              type="checkbox"
              checked={settings.captions}
              onChange={(event) => setSettings((current) => ({ ...current, captions: event.target.checked }))}
            />
            Show translated captions
          </label>
          <button type="button" className="live-translate-toggle" onClick={() => setEnabled((current) => !current)}>
            {enabled ? "Stop dubbing" : "Start dubbing"}
          </button>
          {status && <p className="live-translate-status">{status}</p>}
        </div>,
        document.body,
      )}
      {enabled && settings.captions && captions.length > 0 && createPortal(
        <div className="live-translate-captions" aria-live="polite">
          {captions.map((caption) => (
            <p key={caption.id} lang={settings.lang}>
              <strong>{caption.name}: </strong>
              {caption.text}
              {caption.original && <small>{caption.original}</small>}
            </p>
          ))}
        </div>,
        document.body,
      )}
    </>
  );
}
