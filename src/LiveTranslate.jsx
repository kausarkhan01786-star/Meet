import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { Languages, X } from "lucide-react";

// Live Bangla <-> English translation for meetings.
// Each participant picks the language they speak. Their browser recognises
// their own microphone speech, sends the text through the signalling server,
// and every other participant translates it into their own language, shows it
// as a caption and (optionally) speaks it with a male/female voice.

const LANGUAGES = {
  bn: { label: "বাংলা", recognition: "bn-BD", speech: "bn-BD" },
  en: { label: "English", recognition: "en-US", speech: "en-US" },
};

const FEMALE_VOICE_HINTS = ["female", "zira", "samantha", "aria", "jenny", "neerja", "kalpana", "veena", "lekha", "tanvi", "swara", "madhur"];
const MALE_VOICE_HINTS = ["male", "david", "guy", "christopher", "eric", "prabhat", "hemant", "ravi", "madhur"];

const translatorCache = new Map();

async function getTranslator(source, target) {
  const key = `${source}-${target}`;
  if (translatorCache.has(key)) return translatorCache.get(key);
  let translator = null;
  if (typeof window !== "undefined" && "Translator" in window) {
    try {
      const options = { sourceLanguage: source, targetLanguage: target };
      const availability = await window.Translator.availability(options);
      if (availability !== "unavailable") translator = await window.Translator.create(options);
    } catch {
      translator = null;
    }
  }
  translatorCache.set(key, translator);
  return translator;
}

async function translateText(text, source, target) {
  if (!text || source === target) return text;
  const translator = await getTranslator(source, target);
  if (translator) {
    try {
      return await translator.translate(text);
    } catch {
      // fall through to the network fallback
    }
  }
  try {
    const response = await fetch(
      `https://api.mymemory.translated.net/get?q=${encodeURIComponent(text)}&langpair=${source}|${target}`,
    );
    const data = await response.json();
    const translated = data?.responseData?.translatedText || "";
    if (translated && !/MYMEMORY WARNING/i.test(translated)) return translated;
  } catch {
    // keep the original text
  }
  return text;
}

function pickVoice(lang, gender) {
  const voices = window.speechSynthesis?.getVoices() || [];
  const matching = voices.filter((voice) => voice.lang?.toLowerCase().startsWith(lang));
  if (!matching.length) return null;
  const hints = gender === "female" ? FEMALE_VOICE_HINTS : MALE_VOICE_HINTS;
  const otherHints = gender === "female" ? MALE_VOICE_HINTS : FEMALE_VOICE_HINTS;
  return (
    matching.find((voice) => hints.some((hint) => voice.name.toLowerCase().includes(hint))) ||
    matching.find((voice) => !otherHints.some((hint) => voice.name.toLowerCase().includes(hint))) ||
    matching[0]
  );
}

function speak(text, lang, gender) {
  if (!text || !window.speechSynthesis) return;
  const utterance = new SpeechSynthesisUtterance(text);
  utterance.lang = LANGUAGES[lang].speech;
  const voice = pickVoice(lang, gender);
  if (voice) utterance.voice = voice;
  // When the device has only one voice for the language, pitch separates
  // male and female delivery.
  utterance.pitch = gender === "female" ? 1.15 : 0.85;
  utterance.rate = 1.02;
  window.speechSynthesis.speak(utterance);
}

function loadSettings() {
  try {
    return { lang: "bn", gender: "male", speak: true, captions: true, ...JSON.parse(localStorage.getItem("meeting-live-translate") || "{}") };
  } catch {
    return { lang: "bn", gender: "male", speak: true, captions: true };
  }
}

export default function LiveTranslate({ group }) {
  const [open, setOpen] = useState(false);
  const [enabled, setEnabled] = useState(false);
  const [settings, setSettings] = useState(loadSettings);
  const [status, setStatus] = useState("");
  const [lastHeard, setLastHeard] = useState("");
  const [recognitionLang, setRecognitionLang] = useState("");
  const [captions, setCaptions] = useState([]);
  const settingsRef = useRef(settings);
  settingsRef.current = settings;
  const enabledRef = useRef(enabled);
  enabledRef.current = enabled;
  const processedRef = useRef(new Set());
  const lastInterimSentRef = useRef(0);

  const recognitionSupported = typeof window !== "undefined" && ("SpeechRecognition" in window || "webkitSpeechRecognition" in window);

  useEffect(() => {
    try {
      localStorage.setItem("meeting-live-translate", JSON.stringify(settings));
    } catch {
      // storage unavailable
    }
  }, [settings]);

  // Recognise my own speech and send it to the room.
  useEffect(() => {
    if (!enabled || !group.room || group.muted) return undefined;
    if (!recognitionSupported) {
      setStatus("Live translation needs Chrome — speech recognition is not available in this browser.");
      return undefined;
    }
    const Recognition = window.SpeechRecognition || window.webkitSpeechRecognition;
    const recognition = new Recognition();
    recognition.lang = recognitionLang || LANGUAGES[settings.lang].recognition;
    recognition.continuous = true;
    recognition.interimResults = true;
    let stopped = false;
    recognition.onresult = (event) => {
      for (let index = event.resultIndex; index < event.results.length; index += 1) {
        const result = event.results[index];
        const text = result[0]?.transcript?.trim();
        if (!text) continue;
        setLastHeard(text);
        if (result.isFinal) {
          group.sendTranscript({ text, lang: settingsRef.current.lang, gender: settingsRef.current.gender, final: true });
          pushCaption({ id: `self-${Date.now()}`, name: "You", text, lang: settingsRef.current.lang, final: true });
        } else if (Date.now() - lastInterimSentRef.current > 500) {
          lastInterimSentRef.current = Date.now();
          group.sendTranscript({ text, lang: settingsRef.current.lang, gender: settingsRef.current.gender, final: false });
        }
      }
    };
    recognition.onstart = () => setStatus("Listening… speak now.");
    recognition.onerror = (event) => {
      if (event.error === "not-allowed" || event.error === "service-not-allowed") {
        setStatus("Microphone permission is needed for live translation. Allow the microphone in Chrome, then start again.");
        setEnabled(false);
      } else if (event.error === "language-not-supported") {
        const fallback = settingsRef.current.lang === "bn" ? "bn-IN" : "en-GB";
        if (recognitionLang !== fallback) {
          setStatus(`Trying ${fallback} speech recognition…`);
          setRecognitionLang(fallback);
        } else {
          setStatus("This language is not supported for speech recognition in this Chrome.");
        }
      } else if (event.error === "network") {
        setStatus("Speech recognition needs an internet connection in Chrome.");
      } else if (event.error !== "no-speech" && event.error !== "aborted") {
        setStatus(`Speech recognition error: ${event.error}`);
      }
    };
    recognition.onend = () => {
      if (!stopped && enabledRef.current && !group.muted) {
        try {
          recognition.start();
        } catch {
          // already running
        }
      }
    };
    try {
      recognition.start();
    } catch {
      // already running
    }
    return () => {
      stopped = true;
      recognition.onend = null;
      try {
        recognition.stop();
      } catch {
        // not running
      }
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [enabled, group.room?.code, group.muted, settings.lang, recognitionLang]);

  function pushCaption(caption) {
    setCaptions((current) => [...current.filter((item) => item.id !== caption.id).slice(-2), caption]);
    window.setTimeout(() => {
      setCaptions((current) => current.filter((item) => item.id !== caption.id));
    }, 9000);
  }

  // Translate and speak what other participants say.
  useEffect(() => {
    if (!enabled) return;
    for (const item of group.transcripts || []) {
      if (!item.final || processedRef.current.has(item.id)) continue;
      processedRef.current.add(item.id);
      if (item.senderId === group.self?.id) continue;
      const myLang = settingsRef.current.lang;
      translateText(item.text, item.lang, myLang).then((translated) => {
        pushCaption({ id: item.id, name: item.name, text: translated, original: item.lang === myLang ? "" : item.text, lang: myLang, final: true });
        if (settingsRef.current.speak && item.lang !== myLang) speak(translated, myLang, item.gender || "male");
      });
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [group.transcripts, enabled]);

  const interim = enabled
    ? [...(group.transcripts || [])].reverse().find((item) => !item.final && item.senderId !== group.self?.id)
    : null;

  async function toggleEnabled() {
    if (!enabled) {
      if (group.muted) {
        setStatus("Unmuting your microphone…");
        await group.toggleMic();
      }
      // Creating translators inside the click lets Chrome download the
      // on-device language packs for both directions.
      await Promise.all([getTranslator("bn", "en"), getTranslator("en", "bn")]);
      window.speechSynthesis?.getVoices();
    } else {
      window.speechSynthesis?.cancel();
      setCaptions([]);
    }
    setEnabled((current) => !current);
  }

  return (
    <>
      <button
        type="button"
        className={`switch-language-button ${enabled ? "is-active" : ""}`}
        onClick={() => setOpen((current) => !current)}
        title="Live Bangla / English translation"
      >
        <Languages size={15} />
        <span>Switch Language</span>
        <strong>{settings.lang === "bn" ? "বাংলা" : "EN"}</strong>
      </button>
      {open && createPortal(
        <div className="live-translate-panel" role="dialog" aria-label="Live translation settings">
          <div className="live-translate-heading">
            <strong>Live translation</strong>
            <button type="button" className="m-icon" aria-label="Close language settings" onClick={() => setOpen(false)}>
              <X size={15} />
            </button>
          </div>
          <p>Choose the language you speak. Others hear and read it in their language, and you hear theirs in yours.</p>
          <div className="live-translate-row" role="group" aria-label="My language">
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
          <div className="live-translate-row" role="group" aria-label="My voice">
            {["male", "female"].map((gender) => (
              <button
                key={gender}
                type="button"
                className={settings.gender === gender ? "is-selected" : ""}
                onClick={() => setSettings((current) => ({ ...current, gender }))}
              >
                {gender === "male" ? "Male voice" : "Female voice"}
              </button>
            ))}
          </div>
          <label className="live-translate-check">
            <input
              type="checkbox"
              checked={settings.speak}
              onChange={(event) => setSettings((current) => ({ ...current, speak: event.target.checked }))}
            />
            Speak the translation aloud
          </label>
          <label className="live-translate-check">
            <input
              type="checkbox"
              checked={settings.captions}
              onChange={(event) => setSettings((current) => ({ ...current, captions: event.target.checked }))}
            />
            Show translated captions
          </label>
          <button type="button" className="live-translate-toggle" onClick={toggleEnabled}>
            {enabled ? "Stop live translation" : "Start live translation"}
          </button>
          {enabled && group.muted && <p className="live-translate-status">Your microphone is muted — unmute to be translated.</p>}
          {status && <p className="live-translate-status">{status}</p>}
          {lastHeard && <p className="live-translate-heard">Heard: {lastHeard}</p>}
          <button
            type="button"
            className="live-translate-row-test"
            onClick={() => speak(settings.lang === "bn" ? "হ্যালো, আমি অনুবাদ পরীক্ষা করছি।" : "Hello, I am testing the translation voice.", settings.lang, settings.gender)}
          >
            Test my voice
          </button>
          {!recognitionSupported && <p className="live-translate-status">Use Chrome for live translation — this browser cannot recognise speech.</p>}
        </div>,
        document.body,
      )}
      {enabled && settings.captions && (captions.length > 0 || interim) && createPortal(
        <div className="live-translate-captions" aria-live="polite">
          {captions.map((caption) => (
            <p key={caption.id} lang={caption.lang}>
              <strong>{caption.name}: </strong>
              {caption.text}
              {caption.original && <small>{caption.original}</small>}
            </p>
          ))}
          {interim && (
            <p className="is-interim" lang={interim.lang}>
              <strong>{interim.name}: </strong>
              {interim.text}
            </p>
          )}
        </div>,
        document.body,
      )}
    </>
  );
}
