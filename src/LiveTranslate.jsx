import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { Languages, X } from "lucide-react";
import { apiUrl } from "./serverUrl.js";

// Live voice dubbing (Bangla <-> English) with Gemini Live Translate.
// Each participant picks the language they want to HEAR. Other members'
// audio is streamed to Gemini, which returns dubbed audio in that language
// while replicating the speaker's tone, pacing and pitch — like YouTube
// auto-dub. Original voices are muted while dubbing is on.

const LANGUAGES = [
  ["bn", "বাংলা (Bengali)"], ["en", "English"], ["hi", "हिन्दी (Hindi)"], ["ur", "اردو (Urdu)"],
  ["ar", "العربية (Arabic)"], ["es", "Español (Spanish)"], ["fr", "Français (French)"], ["de", "Deutsch (German)"],
  ["it", "Italiano (Italian)"], ["pt-BR", "Português (Portuguese)"], ["ru", "Русский (Russian)"], ["ja", "日本語 (Japanese)"],
  ["ko", "한국어 (Korean)"], ["zh-Hans", "中文 (Chinese)"], ["tr", "Türkçe (Turkish)"], ["id", "Bahasa Indonesia"],
  ["ms", "Bahasa Melayu (Malay)"], ["th", "ไทย (Thai)"], ["vi", "Tiếng Việt (Vietnamese)"], ["fil", "Filipino"],
  ["ta", "தமிழ் (Tamil)"], ["te", "తెలుగు (Telugu)"], ["ml", "മലയാളം (Malayalam)"], ["kn", "ಕನ್ನಡ (Kannada)"],
  ["mr", "मराठी (Marathi)"], ["gu", "ગુજરાતી (Gujarati)"], ["pa", "ਪੰਜਾਬੀ (Punjabi)"], ["ne", "नेपाली (Nepali)"],
  ["si", "සිංහල (Sinhala)"], ["my", "မြန်မာ (Burmese)"], ["km", "ខ្មែរ (Khmer)"], ["fa", "فارسی (Persian)"],
  ["nl", "Nederlands (Dutch)"], ["pl", "Polski (Polish)"], ["uk", "Українська (Ukrainian)"], ["sv", "Svenska (Swedish)"],
  ["da", "Dansk (Danish)"], ["fi", "Suomi (Finnish)"], ["no", "Norsk (Norwegian)"], ["el", "Ελληνικά (Greek)"],
  ["he", "עברית (Hebrew)"], ["af", "Afrikaans"], ["sw", "Kiswahili (Swahili)"], ["am", "አማርኛ (Amharic)"],
  ["ro", "Română (Romanian)"], ["cs", "Čeština (Czech)"], ["hu", "Magyar (Hungarian)"], ["bg", "Български (Bulgarian)"],
  ["hr", "Hrvatski (Croatian)"], ["sr", "Српски (Serbian)"], ["sk", "Slovenčina (Slovak)"], ["sl", "Slovenščina (Slovenian)"],
  ["lt", "Lietuvių (Lithuanian)"], ["lv", "Latviešu (Latvian)"], ["et", "Eesti (Estonian)"], ["kk", "Қазақша (Kazakh)"],
  ["uz", "O'zbek (Uzbek)"], ["az", "Azərbaycan (Azerbaijani)"], ["ka", "ქართული (Georgian)"], ["hy", "Հայերեն (Armenian)"],
  ["lo", "ລາວ (Lao)"], ["zu", "isiZulu (Zulu)"], ["yo", "Yorùbá"], ["ha", "Hausa"], ["ig", "Igbo"],
];
const languageLabel = (code) => LANGUAGES.find(([value]) => value === code)?.[1] || code;

function LanguageDropdown({ label, value, onChange }) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const matches = LANGUAGES.filter(([code, name]) =>
    `${name} ${code}`.toLowerCase().includes(query.trim().toLowerCase()));
  return (
    <div className="language-dropdown">
      <span className="live-translate-label">{label}</span>
      <button type="button" className="language-dropdown-button" onClick={() => setOpen((current) => !current)}>
        <span>{languageLabel(value)}</span><span aria-hidden="true">▾</span>
      </button>
      {open && (
        <div className="language-dropdown-menu">
          <input
            autoFocus
            type="search"
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            placeholder="Search language…"
            aria-label={`Search ${label}`}
          />
          <div className="language-dropdown-list">
            {matches.map(([code, name]) => (
              <button
                key={code}
                type="button"
                className={value === code ? "is-selected" : ""}
                onClick={() => { onChange(code); setOpen(false); setQuery(""); }}
              >
                {name}
              </button>
            ))}
            {!matches.length && <p>No language found</p>}
          </div>
        </div>
      )}
    </div>
  );
}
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
    return { myLang: "bn", clientLang: "en", gender: "auto", captions: true, ...JSON.parse(localStorage.getItem("meeting-live-dubbing") || "{}") };
  } catch {
    return { myLang: "bn", clientLang: "en", gender: "auto", captions: true };
  }
}

export default function LiveTranslate({ group }) {
  const [open, setOpen] = useState(false);
  const [enabled, setEnabled] = useState(false);
  const [settings, setSettings] = useState(loadSettings);
  const [status, setStatus] = useState("");
  const [captions, setCaptions] = useState([]);
  const [hearLang, setHearLang] = useState("bn");
  const [voiceGender, setVoiceGender] = useState("auto");
  const controllerRef = useRef(false);
  const mountedAtRef = useRef(Date.now());
  const hearLangRef = useRef(hearLang);
  hearLangRef.current = hearLang;
  const voiceGenderRef = useRef(voiceGender);
  voiceGenderRef.current = voiceGender;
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
        body: JSON.stringify({ targetLanguageCode: hearLangRef.current, gender: voiceGenderRef.current }),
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
              translationConfig: { targetLanguageCode: hearLangRef.current, echoTargetLanguage: false },
            },
          },
        }));
        const captureContext = new AudioContext({ sampleRate: 16000 });
        session.captureContext = captureContext;
        const source = captureContext.createMediaStreamSource(new MediaStream(stream.getAudioTracks()));
        const processor = captureContext.createScriptProcessor(2048, 1, 1);
        const silent = captureContext.createGain();
        silent.gain.value = 0;
        let lastVoiceAt = 0;
        let streamEnded = true;
        processor.onaudioprocess = (event) => {
          if (socket.readyState !== WebSocket.OPEN) return;
          const input = event.inputBuffer.getChannelData(0);
          let sum = 0;
          for (let i = 0; i < input.length; i += 4) sum += input[i] * input[i];
          const rms = Math.sqrt(sum / (input.length / 4));
          const now = Date.now();
          if (rms > 0.012) lastVoiceAt = now;
          // Only stream while speaking (plus a short tail). Streaming
          // silence makes the model repeat the previous sentence.
          if (now - lastVoiceAt < 700) {
            streamEnded = false;
            socket.send(JSON.stringify({
              realtimeInput: { audio: { data: floatToPcm16Base64(input), mimeType: "audio/pcm;rate=16000" } },
            }));
          } else if (!streamEnded) {
            streamEnded = true;
            socket.send(JSON.stringify({ realtimeInput: { audioStreamEnd: true } }));
          }
        };
        source.connect(processor);
        processor.connect(silent);
        silent.connect(captureContext.destination);
        setStatus(`Dubbing ${member.name} into ${languageLabel(hearLangRef.current)}…`);
      };
      socket.onmessage = async (event) => {
        try {
          const text = typeof event.data === "string" ? event.data : await event.data.text();
          const message = JSON.parse(text);
          const content = message.serverContent;
          if (content?.inputTranscription?.text) inputTranscript += content.inputTranscription.text;
          if (content?.outputTranscription?.text) {
            const text = content.outputTranscription.text.trim();
            if (text && text !== session.lastCaption) {
              session.lastCaption = text;
              pushCaption(`${member.id}-dub`, member.name, text, inputTranscript);
            }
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
  }, [enabled, group.room?.code, group.members, group.streams, hearLang, voiceGender]);

  useEffect(() => {
    const signal = group.dubbingSignal;
    if (!signal || controllerRef.current) return;
    // Joining a meeting must never auto-start translation. Only a fresh
    // Start click from the host after joining turns it on here.
    if (signal.active && Date.now() - mountedAtRef.current < 4000) return;
    if (signal.active) {
      // The host controls dubbing for everyone: mute originals here and
      // dub into the client language the host selected. Client does nothing.
      setHearLang(signal.clientLang);
      setVoiceGender(signal.gender || "auto");
      setEnabled(true);
      setStatus(`${signal.name} started live translation — original voice muted, dubbed voice only.`);
    } else {
      setEnabled(false);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [group.dubbingSignal]);

  useEffect(() => {
    if (controllerRef.current) {
      group.sendDubbing?.({ active: enabled, myLang: settingsRef.current.myLang, clientLang: settingsRef.current.clientLang, gender: settingsRef.current.gender });
    }
    window.dispatchEvent(new CustomEvent("meeting-dubbing", { detail: { active: enabled } }));
    if (!enabled) {
      controllerRef.current = false;
      for (const memberId of [...sessionsRef.current.keys()]) stopSession(memberId);
      setCaptions([]);
      setStatus("");
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [enabled]);

  useEffect(() => {
    // Always stopped when entering a room; host must click Start.
    setEnabled(false);
    controllerRef.current = false;
    mountedAtRef.current = Date.now();
  }, [group.room?.code]);

  useEffect(() => {
    if (controllerRef.current && enabledRef.current) {
      setHearLang(settings.myLang);
      setVoiceGender(settings.gender);
      group.sendDubbing?.({ active: true, myLang: settings.myLang, clientLang: settings.clientLang, gender: settings.gender });
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [settings.myLang, settings.clientLang, settings.gender]);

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
      </button>
      {open && createPortal(
        <div className="live-translate-panel" role="dialog" aria-label="Live dubbing settings">
          <div className="live-translate-heading">
            <strong>Live voice dubbing</strong>
            <button type="button" className="m-icon" aria-label="Close language settings" onClick={() => setOpen(false)}>
              <X size={15} />
            </button>
          </div>
          <p>You control everything from here. The client does nothing: their original voice is muted and they only hear the dubbed voice. Stop returns to a normal meeting.</p>
          <LanguageDropdown label="My language" value={settings.myLang} onChange={(code) => setSettings((current) => ({ ...current, myLang: code }))} />
          <LanguageDropdown label="Client language" value={settings.clientLang} onChange={(code) => setSettings((current) => ({ ...current, clientLang: code }))} />
          <span className="live-translate-label">Dubbed voice</span>
          <div className="live-translate-row" role="group" aria-label="Dubbed voice">
            {[["male", "Male"], ["female", "Female"], ["auto", "Own voice"]].map(([code, label]) => (
              <button key={code} type="button" className={settings.gender === code ? "is-selected" : ""} onClick={() => setSettings((current) => ({ ...current, gender: code }))}>{label}</button>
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
          <button type="button" className="live-translate-toggle" onClick={() => {
            if (enabled) {
              setEnabled(false);
            } else {
              controllerRef.current = true;
              setHearLang(settings.myLang);
              setVoiceGender(settings.gender);
              setEnabled(true);
            }
          }}>
            {enabled ? "Stop live translation" : "Start live translation"}
          </button>
          {status && <p className="live-translate-status">{status}</p>}
        </div>,
        document.body,
      )}
      {enabled && settings.captions && captions.length > 0 && createPortal(
        <div className="live-translate-captions" aria-live="polite">
          {captions.map((caption) => (
            <p key={caption.id} lang={hearLang}>
              <strong>{caption.name}: </strong>
              {caption.text}
            </p>
          ))}
        </div>,
        document.body,
      )}
    </>
  );
}
