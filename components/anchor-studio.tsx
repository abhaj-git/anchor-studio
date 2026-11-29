"use client";

import { FormEvent, useCallback, useEffect, useRef, useState } from "react";
import type { AmbientTrack, Generation, SavedRecording } from "@/lib/types";

const triggers = [
  "Before a high-stakes meeting",
  "Spiraling after a mistake",
  "Feeling behind on everything",
  "Imposter syndrome",
];

const tracks: Array<{ id: AmbientTrack; name: string; note: string }> = [
  { id: "lofi", name: "Warm Lo-Fi Pad", note: "Soft, spacious chords" },
  { id: "piano", name: "Soft Piano Pulse", note: "A steady 85 BPM cue" },
  { id: "rain", name: "Calm Rain & Drone", note: "Textured and grounding" },
];

type ActiveAmbient = {
  setVolume: (volume: number) => void;
  stop: () => void;
};

type Filter = "warm" | "sand" | "mono";

function startAmbient(track: AmbientTrack, volume: number): ActiveAmbient {
  const AudioContextClass =
    window.AudioContext ||
    (window as typeof window & { webkitAudioContext: typeof AudioContext })
      .webkitAudioContext;
  const context = new AudioContextClass();
  const master = context.createGain();
  master.gain.value = volume * 0.32;
  master.connect(context.destination);
  const intervals: number[] = [];

  if (track === "lofi") {
    const filter = context.createBiquadFilter();
    filter.type = "lowpass";
    filter.frequency.value = 680;
    filter.Q.value = 0.8;
    filter.connect(master);

    [130.81, 164.81, 196].forEach((frequency, index) => {
      const oscillator = context.createOscillator();
      const gain = context.createGain();
      oscillator.type = index === 0 ? "sine" : "triangle";
      oscillator.frequency.value = frequency;
      oscillator.detune.value = index * -4;
      gain.gain.value = index === 0 ? 0.18 : 0.08;
      oscillator.connect(gain).connect(filter);
      oscillator.start();
    });

    const lfo = context.createOscillator();
    const lfoGain = context.createGain();
    lfo.frequency.value = 0.12;
    lfoGain.gain.value = 90;
    lfo.connect(lfoGain).connect(filter.frequency);
    lfo.start();
  }

  if (track === "piano") {
    const notes = [261.63, 329.63, 392, 329.63];
    let noteIndex = 0;
    const pulse = () => {
      const now = context.currentTime;
      const oscillator = context.createOscillator();
      const gain = context.createGain();
      oscillator.type = "sine";
      oscillator.frequency.value = notes[noteIndex % notes.length];
      noteIndex += 1;
      gain.gain.setValueAtTime(0.0001, now);
      gain.gain.exponentialRampToValueAtTime(0.3, now + 0.025);
      gain.gain.exponentialRampToValueAtTime(0.0001, now + 0.62);
      oscillator.connect(gain).connect(master);
      oscillator.start(now);
      oscillator.stop(now + 0.7);
    };
    pulse();
    intervals.push(window.setInterval(pulse, (60 / 85) * 1000));
  }

  if (track === "rain") {
    const frameCount = context.sampleRate * 3;
    const buffer = context.createBuffer(1, frameCount, context.sampleRate);
    const data = buffer.getChannelData(0);
    let last = 0;
    for (let index = 0; index < frameCount; index += 1) {
      const white = Math.random() * 2 - 1;
      last = last * 0.985 + white * 0.015;
      data[index] = last * 2.4;
    }
    const rain = context.createBufferSource();
    const rainFilter = context.createBiquadFilter();
    rain.buffer = buffer;
    rain.loop = true;
    rainFilter.type = "bandpass";
    rainFilter.frequency.value = 1100;
    rainFilter.Q.value = 0.45;
    rain.connect(rainFilter).connect(master);
    rain.start();

    const drone = context.createOscillator();
    const droneGain = context.createGain();
    drone.type = "sine";
    drone.frequency.value = 110;
    droneGain.gain.value = 0.12;
    drone.connect(droneGain).connect(master);
    drone.start();
  }

  return {
    setVolume(nextVolume) {
      master.gain.setTargetAtTime(nextVolume * 0.32, context.currentTime, 0.08);
    },
    stop() {
      intervals.forEach(window.clearInterval);
      void context.close();
    },
  };
}

function openRecordingDb() {
  return new Promise<IDBDatabase>((resolve, reject) => {
    const request = indexedDB.open("anchor-studio", 1);
    request.onupgradeneeded = () => {
      if (!request.result.objectStoreNames.contains("recordings")) {
        request.result.createObjectStore("recordings", { keyPath: "id" });
      }
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

async function saveRecording(recording: SavedRecording) {
  const db = await openRecordingDb();
  await new Promise<void>((resolve, reject) => {
    const transaction = db.transaction("recordings", "readwrite");
    transaction.objectStore("recordings").put(recording);
    transaction.oncomplete = () => resolve();
    transaction.onerror = () => reject(transaction.error);
  });
  db.close();
}

async function loadLatestRecording() {
  const db = await openRecordingDb();
  const recordings = await new Promise<SavedRecording[]>((resolve, reject) => {
    const request = db
      .transaction("recordings", "readonly")
      .objectStore("recordings")
      .getAll();
    request.onsuccess = () => resolve(request.result as SavedRecording[]);
    request.onerror = () => reject(request.error);
  });
  db.close();
  return recordings.sort((a, b) => b.createdAt - a.createdAt)[0] ?? null;
}

function normalizeCacheKey(value: string) {
  return `anchor:v1:${value.toLowerCase().replace(/\s+/g, " ").trim()}`;
}

function wordWrap(
  context: CanvasRenderingContext2D,
  text: string,
  maxWidth: number,
) {
  const words = text.split(/\s+/);
  const lines: string[] = [];
  let line = "";
  words.forEach((word) => {
    const test = line ? `${line} ${word}` : word;
    if (context.measureText(test).width > maxWidth && line) {
      lines.push(line);
      line = word;
    } else {
      line = test;
    }
  });
  if (line) lines.push(line);
  return lines;
}

export function AnchorStudio() {
  const [step, setStep] = useState(0);
  const [trigger, setTrigger] = useState(triggers[0]);
  const [context, setContext] = useState("");
  const [generation, setGeneration] = useState<Generation | null>(null);
  const [isGenerating, setIsGenerating] = useState(false);
  const [error, setError] = useState("");
  const [track, setTrack] = useState<AmbientTrack>("lofi");
  const [voiceVolume, setVoiceVolume] = useState(0.9);
  const [ambientVolume, setAmbientVolume] = useState(0.55);
  const [isPreviewing, setIsPreviewing] = useState(false);
  const [isRecording, setIsRecording] = useState(false);
  const [micError, setMicError] = useState("");
  const [recording, setRecording] = useState<SavedRecording | null>(null);
  const [isPlaying, setIsPlaying] = useState(false);
  const [photo, setPhoto] = useState<HTMLImageElement | null>(null);
  const [filter, setFilter] = useState<Filter>("warm");
  const [selectedLines, setSelectedLines] = useState([0, 1, 2]);
  const [shareStatus, setShareStatus] = useState("");

  const ambientRef = useRef<ActiveAmbient | null>(null);
  const recorderRef = useRef<MediaRecorder | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);

  const stopAmbient = useCallback(() => {
    ambientRef.current?.stop();
    ambientRef.current = null;
    setIsPreviewing(false);
  }, []);

  useEffect(() => {
    void loadLatestRecording()
      .then(setRecording)
      .catch(() => undefined);
  }, []);

  useEffect(() => {
    ambientRef.current?.setVolume(ambientVolume);
  }, [ambientVolume]);

  useEffect(() => {
    return () => {
      ambientRef.current?.stop();
      streamRef.current?.getTracks().forEach((mediaTrack) => mediaTrack.stop());
      audioRef.current?.pause();
    };
  }, []);

  const drawVisionCard = useCallback(() => {
    const canvas = canvasRef.current;
    if (!canvas || !generation) return;
    const drawing = canvas.getContext("2d");
    if (!drawing) return;

    const width = 1080;
    const height = 1350;
    const gradient = drawing.createLinearGradient(0, 0, width, height);
    gradient.addColorStop(0, "#d8c9b8");
    gradient.addColorStop(0.52, "#b7a38d");
    gradient.addColorStop(1, "#665e56");
    drawing.fillStyle = gradient;
    drawing.fillRect(0, 0, width, height);

    drawing.fillStyle = "rgba(247, 242, 234, 0.16)";
    drawing.beginPath();
    drawing.arc(860, 160, 310, 0, Math.PI * 2);
    drawing.fill();

    drawing.save();
    drawing.beginPath();
    drawing.arc(540, 420, 265, 0, Math.PI * 2);
    drawing.clip();
    if (photo) {
      const scale = Math.max(530 / photo.width, 530 / photo.height);
      const imageWidth = photo.width * scale;
      const imageHeight = photo.height * scale;
      drawing.filter =
        filter === "warm"
          ? "sepia(24%) saturate(82%) contrast(96%)"
          : filter === "sand"
            ? "sepia(55%) saturate(62%) brightness(105%)"
            : "grayscale(100%) contrast(92%)";
      drawing.drawImage(
        photo,
        540 - imageWidth / 2,
        420 - imageHeight / 2,
        imageWidth,
        imageHeight,
      );
      drawing.filter = "none";
    } else {
      const emptyGradient = drawing.createLinearGradient(280, 180, 800, 700);
      emptyGradient.addColorStop(0, "#ede5da");
      emptyGradient.addColorStop(1, "#928477");
      drawing.fillStyle = emptyGradient;
      drawing.fillRect(275, 155, 530, 530);
      drawing.fillStyle = "rgba(58, 53, 48, 0.22)";
      drawing.beginPath();
      drawing.arc(540, 370, 95, 0, Math.PI * 2);
      drawing.fill();
      drawing.beginPath();
      drawing.ellipse(540, 610, 190, 170, 0, Math.PI, 0);
      drawing.fill();
    }
    drawing.restore();

    drawing.strokeStyle = "rgba(250, 247, 241, 0.82)";
    drawing.lineWidth = 8;
    drawing.beginPath();
    drawing.arc(540, 420, 275, 0, Math.PI * 2);
    drawing.stroke();

    drawing.textAlign = "center";
    drawing.fillStyle = "#f8f3eb";
    drawing.font = "600 34px Arial, sans-serif";
    drawing.fillText("ANCHOR STUDIO", 540, 790);

    drawing.font = "700 76px Georgia, serif";
    wordWrap(drawing, generation.title, 880)
      .slice(0, 2)
      .forEach((line, index) => drawing.fillText(line, 540, 890 + index * 82));

    drawing.font = "italic 34px Georgia, serif";
    drawing.fillStyle = "#302c28";
    const captionY = generation.title.length > 24 ? 1050 : 980;
    drawing.fillText(generation.visualCaption, 540, captionY);

    drawing.font = "500 31px Arial, sans-serif";
    drawing.fillStyle = "#f8f3eb";
    generation.mantraLyrics
      .filter((_, index) => selectedLines.includes(index))
      .slice(0, 3)
      .forEach((line, index) => {
        drawing.fillText(line, 540, captionY + 82 + index * 48);
      });
  }, [filter, generation, photo, selectedLines]);

  useEffect(() => {
    drawVisionCard();
  }, [drawVisionCard, step]);

  async function handleGenerate(event: FormEvent) {
    event.preventDefault();
    setError("");
    const situation = context.trim()
      ? `${trigger}. ${context.trim()}`.slice(0, 250)
      : trigger;
    const cacheKey = normalizeCacheKey(situation);

    try {
      const cached = localStorage.getItem(cacheKey);
      if (cached) {
        setGeneration(JSON.parse(cached) as Generation);
        setStep(1);
        return;
      }
    } catch {
      // Storage can be unavailable in private browsing; generation still works.
    }

    setIsGenerating(true);
    try {
      const response = await fetch("/api/generate", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ situation }),
      });
      const data = (await response.json()) as Generation & { error?: string };
      if (!response.ok) throw new Error(data.error || "Could not create your anchor.");
      setGeneration(data);
      try {
        localStorage.setItem(cacheKey, JSON.stringify(data));
      } catch {
        // A full or blocked cache should never block the experience.
      }
      setStep(1);
    } catch (caught) {
      setError(
        caught instanceof Error
          ? caught.message
          : "Something interrupted the request. Please try again.",
      );
    } finally {
      setIsGenerating(false);
    }
  }

  function togglePreview() {
    if (ambientRef.current) {
      stopAmbient();
      return;
    }
    ambientRef.current = startAmbient(track, ambientVolume);
    setIsPreviewing(true);
  }

  function selectTrack(nextTrack: AmbientTrack) {
    const wasPlaying = Boolean(ambientRef.current);
    stopAmbient();
    setTrack(nextTrack);
    if (wasPlaying) {
      ambientRef.current = startAmbient(nextTrack, ambientVolume);
      setIsPreviewing(true);
    }
  }

  async function beginRecording() {
    setMicError("");
    if (!navigator.mediaDevices?.getUserMedia || !window.MediaRecorder) {
      setMicError(
        "Recording is not supported in this browser. You can still read the mantra with the ambient track.",
      );
      return;
    }

    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      streamRef.current = stream;
      const preferredType = MediaRecorder.isTypeSupported("audio/webm;codecs=opus")
        ? "audio/webm;codecs=opus"
        : "";
      const recorder = new MediaRecorder(
        stream,
        preferredType ? { mimeType: preferredType } : undefined,
      );
      const chunks: BlobPart[] = [];
      recorder.ondataavailable = (event) => {
        if (event.data.size) chunks.push(event.data);
      };
      recorder.onstop = () => {
        const blob = new Blob(chunks, {
          type: recorder.mimeType || "audio/webm",
        });
        const saved: SavedRecording = {
          id: crypto.randomUUID(),
          title: generation?.title || "My anchor",
          track,
          createdAt: Date.now(),
          blob,
        };
        void saveRecording(saved)
          .then(() => setRecording(saved))
          .catch(() =>
            setMicError("Your recording was made but could not be saved offline."),
          );
        stream.getTracks().forEach((mediaTrack) => mediaTrack.stop());
        streamRef.current = null;
      };
      recorderRef.current = recorder;
      recorder.start();
      stopAmbient();
      ambientRef.current = startAmbient(track, ambientVolume);
      setIsPreviewing(true);
      setIsRecording(true);
    } catch {
      setMicError(
        "Microphone access was not granted. Allow mic access in browser settings, or use the ambient track while speaking aloud.",
      );
    }
  }

  function endRecording() {
    if (recorderRef.current?.state === "recording") {
      recorderRef.current.stop();
    }
    recorderRef.current = null;
    setIsRecording(false);
    stopAmbient();
  }

  function playLayeredRecording() {
    if (!recording) return;
    if (isPlaying) {
      audioRef.current?.pause();
      audioRef.current = null;
      stopAmbient();
      setIsPlaying(false);
      return;
    }

    stopAmbient();
    const recordingUrl = URL.createObjectURL(recording.blob);
    const audio = new Audio(recordingUrl);
    audio.volume = voiceVolume;
    audioRef.current = audio;
    ambientRef.current = startAmbient(recording?.track || track, ambientVolume);
    setIsPreviewing(true);
    setIsPlaying(true);
    audio.onended = () => {
      URL.revokeObjectURL(recordingUrl);
      stopAmbient();
      setIsPlaying(false);
      audioRef.current = null;
    };
    void audio.play().catch(() => {
      URL.revokeObjectURL(recordingUrl);
      stopAmbient();
      setIsPlaying(false);
      setMicError("Playback could not start. Tap the button again.");
    });
  }

  function handlePhoto(file?: File) {
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      const image = new Image();
      image.onload = () => setPhoto(image);
      image.src = String(reader.result);
    };
    reader.readAsDataURL(file);
  }

  function canvasFile() {
    const canvas = canvasRef.current;
    if (!canvas) return null;
    const dataUrl = canvas.toDataURL("image/png");
    const bytes = atob(dataUrl.split(",")[1]);
    const array = new Uint8Array(bytes.length);
    for (let index = 0; index < bytes.length; index += 1) {
      array[index] = bytes.charCodeAt(index);
    }
    return {
      dataUrl,
      file: new File([array], "my-anchor-card.png", { type: "image/png" }),
    };
  }

  function downloadVisionCard() {
    const exportData = canvasFile();
    if (!exportData) return;
    const link = document.createElement("a");
    link.href = exportData.dataUrl;
    link.download = "my-anchor-card.png";
    link.click();
    setShareStatus("Vision card downloaded.");
  }

  async function shareVisionCard() {
    const exportData = canvasFile();
    if (!exportData) return;
    try {
      if (navigator.share && navigator.canShare?.({ files: [exportData.file] })) {
        await navigator.share({
          title: generation?.title || "My Anchor",
          text: generation?.visualCaption,
          files: [exportData.file],
        });
        setShareStatus("Vision card shared.");
      } else {
        downloadVisionCard();
        setShareStatus("Sharing is unavailable here, so your card was downloaded.");
      }
    } catch (caught) {
      if (caught instanceof DOMException && caught.name === "AbortError") return;
      setShareStatus("Sharing did not complete. You can download the card instead.");
    }
  }

  const navItems = [
    { label: "Reframe", number: "01" },
    { label: "Voice", number: "02" },
    { label: "Vision", number: "03" },
  ];

  return (
    <main className="relative mx-auto flex min-h-dvh w-full max-w-[430px] flex-col overflow-hidden bg-stone-100 text-stone-900 shadow-[0_0_80px_rgba(35,31,27,0.12)]">
      <header className="flex items-center justify-between px-6 pb-3 pt-[max(1.25rem,env(safe-area-inset-top))]">
        <a
          href="#main-content"
          className="sr-only focus:not-sr-only focus:absolute focus:z-50 focus:bg-white focus:p-3"
        >
          Skip to content
        </a>
        <div>
          <p className="text-[10px] font-bold tracking-[0.28em] text-stone-500">
            ANCHOR STUDIO
          </p>
          <p className="font-serif text-lg">A steadier next minute.</p>
        </div>
        <div
          aria-label={`Step ${step + 1} of 3`}
          className="grid size-11 place-items-center rounded-full border border-stone-300 text-xs font-semibold"
        >
          {step + 1}/3
        </div>
      </header>

      <div id="main-content" className="flex-1 overflow-y-auto px-6 pb-32 pt-5">
        {step === 0 && (
          <section aria-labelledby="reframe-title" className="animate-rise">
            <p className="mb-3 text-xs font-semibold uppercase tracking-[0.18em] text-amber-800">
              Reframe the pressure
            </p>
            <h1
              id="reframe-title"
              className="max-w-[360px] font-serif text-[42px] leading-[0.98] tracking-[-0.035em]"
            >
              Name the spiral. Find your footing.
            </h1>
            <p className="mt-5 max-w-sm text-[15px] leading-6 text-stone-600">
              Start with what is true. We’ll turn it into a grounded reframe and
              a short mantra you can make your own.
            </p>

            <form onSubmit={handleGenerate} className="mt-8">
              <fieldset>
                <legend className="mb-3 text-sm font-semibold">
                  What kind of moment is this?
                </legend>
                <div className="flex flex-wrap gap-2">
                  {triggers.map((item) => (
                    <button
                      key={item}
                      type="button"
                      aria-pressed={trigger === item}
                      onClick={() => setTrigger(item)}
                      className={`rounded-full border px-4 py-2.5 text-left text-[13px] leading-4 transition active:scale-[0.98] ${
                        trigger === item
                          ? "border-stone-900 bg-stone-900 text-stone-50"
                          : "border-stone-300 bg-stone-50 text-stone-700 hover:border-stone-500"
                      }`}
                    >
                      {item}
                    </button>
                  ))}
                </div>
              </fieldset>

              <label htmlFor="pressure-context" className="mt-7 block text-sm font-semibold">
                What’s making you anxious right now?
              </label>
              <div className="relative mt-3">
                <textarea
                  id="pressure-context"
                  maxLength={240}
                  value={context}
                  onChange={(event) => setContext(event.target.value)}
                  placeholder="A few honest words are enough…"
                  className="min-h-32 w-full resize-none rounded-[1.4rem] border border-stone-300 bg-stone-50 px-4 py-4 pr-12 text-base leading-6 outline-none transition placeholder:text-stone-400 focus:border-amber-800 focus:ring-2 focus:ring-amber-800/15"
                />
                <span className="absolute bottom-4 right-4 text-[11px] tabular-nums text-stone-400">
                  {context.length}/240
                </span>
              </div>

              {error && (
                <p role="alert" className="mt-3 rounded-xl bg-red-50 p-3 text-sm text-red-800">
                  {error}
                </p>
              )}

              <button
                type="submit"
                disabled={isGenerating}
                className="mt-5 flex min-h-14 w-full items-center justify-center rounded-full bg-amber-800 px-6 text-sm font-bold text-white shadow-[0_10px_30px_rgba(120,53,15,0.18)] transition hover:bg-amber-900 active:scale-[0.99] disabled:cursor-wait disabled:opacity-70"
              >
                {isGenerating ? (
                  <>
                    <span className="mr-2 size-4 animate-spin rounded-full border-2 border-white/40 border-t-white" />
                    Finding steady words…
                  </>
                ) : (
                  "Create my anchor"
                )}
              </button>
              <p className="mt-3 text-center text-[11px] leading-4 text-stone-500">
                Private by design. Preset results are cached on this device.
              </p>
            </form>
          </section>
        )}

        {step === 1 && generation && (
          <section aria-labelledby="studio-title" className="animate-rise">
            <p className="text-xs font-semibold uppercase tracking-[0.18em] text-amber-800">
              Your voice studio
            </p>
            <h1 id="studio-title" className="mt-2 font-serif text-4xl tracking-tight">
              {generation.title}
            </h1>
            <p className="mt-4 border-l-2 border-amber-700 pl-4 text-[15px] leading-6 text-stone-600">
              {generation.reframe}
            </p>

            <div className="relative mt-7 overflow-hidden rounded-[2rem] bg-stone-900 px-6 py-8 text-stone-50 shadow-xl">
              <div className="absolute -right-12 -top-16 size-48 rounded-full bg-amber-700/25 blur-2xl" />
              <p className="relative text-[10px] font-bold tracking-[0.24em] text-stone-400">
                READ SLOWLY · BREATHE BETWEEN LINES
              </p>
              <div className="relative mt-6 space-y-3 font-serif text-[27px] leading-[1.12] tracking-[-0.02em]">
                {generation.mantraLyrics.map((line) => (
                  <p key={line}>{line}</p>
                ))}
              </div>
            </div>

            <fieldset className="mt-7">
              <legend className="text-sm font-semibold">Choose your ambient bed</legend>
              <div className="mt-3 grid gap-2">
                {tracks.map((item) => (
                  <button
                    key={item.id}
                    type="button"
                    aria-pressed={track === item.id}
                    onClick={() => selectTrack(item.id)}
                    className={`flex min-h-16 items-center rounded-2xl border px-4 text-left transition ${
                      track === item.id
                        ? "border-amber-800 bg-amber-50"
                        : "border-stone-300 bg-stone-50"
                    }`}
                  >
                    <span
                      className={`mr-3 grid size-9 place-items-center rounded-full ${
                        track === item.id
                          ? "bg-amber-800 text-white"
                          : "bg-stone-200 text-stone-600"
                      }`}
                    >
                      {track === item.id ? "✓" : "♪"}
                    </span>
                    <span>
                      <span className="block text-sm font-semibold">{item.name}</span>
                      <span className="text-xs text-stone-500">{item.note}</span>
                    </span>
                  </button>
                ))}
              </div>
            </fieldset>

            <button
              type="button"
              onClick={togglePreview}
              className="mt-3 min-h-12 w-full rounded-full border border-stone-400 text-sm font-semibold"
            >
              {isPreviewing ? "Stop ambient preview" : "Preview ambient track"}
            </button>

            <div className="mt-6 grid gap-4 rounded-2xl border border-stone-300 bg-stone-50 p-4">
              <label className="grid grid-cols-[4.5rem_1fr_2.5rem] items-center gap-2 text-xs font-semibold">
                Voice
                <input
                  type="range"
                  min="0"
                  max="1"
                  step="0.05"
                  value={voiceVolume}
                  onChange={(event) => {
                    const value = Number(event.target.value);
                    setVoiceVolume(value);
                    if (audioRef.current) audioRef.current.volume = value;
                  }}
                  className="accent-amber-800"
                />
                <span className="text-right tabular-nums text-stone-500">
                  {Math.round(voiceVolume * 100)}
                </span>
              </label>
              <label className="grid grid-cols-[4.5rem_1fr_2.5rem] items-center gap-2 text-xs font-semibold">
                Ambient
                <input
                  type="range"
                  min="0"
                  max="1"
                  step="0.05"
                  value={ambientVolume}
                  onChange={(event) => setAmbientVolume(Number(event.target.value))}
                  className="accent-amber-800"
                />
                <span className="text-right tabular-nums text-stone-500">
                  {Math.round(ambientVolume * 100)}
                </span>
              </label>
            </div>

            <div className="mt-6">
              <button
                type="button"
                onClick={isRecording ? endRecording : beginRecording}
                className={`flex min-h-16 w-full items-center justify-center rounded-full text-sm font-bold text-white shadow-lg transition active:scale-[0.99] ${
                  isRecording ? "animate-recording bg-red-700" : "bg-stone-900"
                }`}
              >
                <span
                  className={`mr-3 inline-block ${
                    isRecording ? "size-3 rounded-sm bg-white" : "size-4 rounded-full bg-red-500"
                  }`}
                />
                {isRecording ? "Finish recording" : "Record my voice"}
              </button>
              <p className="mt-2 text-center text-[11px] text-stone-500">
                For a clean recording, use headphones. Audio stays on this device.
              </p>
            </div>

            {micError && (
              <p role="alert" className="mt-4 rounded-xl bg-amber-50 p-3 text-sm text-amber-950">
                {micError}
              </p>
            )}

            {recording && (
              <div className="mt-5 rounded-2xl border border-emerald-800/20 bg-emerald-50 p-4">
                <p className="text-xs font-bold uppercase tracking-wider text-emerald-900">
                  Saved offline
                </p>
                <p className="mt-1 text-sm text-emerald-950">
                  Your latest voice take is ready to play with its ambient bed.
                </p>
                <button
                  type="button"
                  onClick={playLayeredRecording}
                  className="mt-3 min-h-11 rounded-full bg-emerald-900 px-5 text-xs font-bold text-white"
                >
                  {isPlaying ? "Stop playback" : "Play layered recording"}
                </button>
              </div>
            )}

            <button
              type="button"
              onClick={() => {
                stopAmbient();
                setStep(2);
              }}
              className="mt-6 min-h-14 w-full rounded-full bg-amber-800 px-6 text-sm font-bold text-white"
            >
              Make my vision card →
            </button>
          </section>
        )}

        {step === 2 && generation && (
          <section aria-labelledby="vision-title" className="animate-rise">
            <p className="text-xs font-semibold uppercase tracking-[0.18em] text-amber-800">
              You in it
            </p>
            <h1 id="vision-title" className="mt-2 font-serif text-4xl tracking-tight">
              Make the words visible.
            </h1>
            <p className="mt-3 text-[15px] leading-6 text-stone-600">
              Add a photo, choose the lines that land, and keep the card where
              you’ll see it before the next hard moment.
            </p>

            <div className="mt-6 overflow-hidden rounded-[1.6rem] bg-stone-300 shadow-xl">
              <canvas
                ref={canvasRef}
                width={1080}
                height={1350}
                aria-label="Preview of your personalized vision card"
                className="block aspect-[4/5] w-full"
              />
            </div>

            <label className="mt-5 flex min-h-14 cursor-pointer items-center justify-center rounded-full border border-stone-400 bg-stone-50 px-5 text-sm font-bold">
              {photo ? "Choose a different photo" : "Take or choose a photo"}
              <input
                type="file"
                accept="image/*"
                capture="user"
                onChange={(event) => handlePhoto(event.target.files?.[0])}
                className="sr-only"
              />
            </label>

            <fieldset className="mt-6">
              <legend className="text-sm font-semibold">Photo tone</legend>
              <div className="mt-3 grid grid-cols-3 gap-2">
                {(["warm", "sand", "mono"] as Filter[]).map((item) => (
                  <button
                    key={item}
                    type="button"
                    aria-pressed={filter === item}
                    onClick={() => setFilter(item)}
                    className={`min-h-11 rounded-full border text-xs font-semibold capitalize ${
                      filter === item
                        ? "border-stone-900 bg-stone-900 text-white"
                        : "border-stone-300 bg-stone-50"
                    }`}
                  >
                    {item}
                  </button>
                ))}
              </div>
            </fieldset>

            <fieldset className="mt-6">
              <legend className="text-sm font-semibold">
                Choose up to three mantra lines
              </legend>
              <div className="mt-3 grid gap-2">
                {generation.mantraLyrics.map((line, index) => {
                  const selected = selectedLines.includes(index);
                  return (
                    <label
                      key={line}
                      className={`flex min-h-12 cursor-pointer items-center rounded-xl border px-3 text-sm ${
                        selected
                          ? "border-amber-800 bg-amber-50"
                          : "border-stone-300 bg-stone-50"
                      }`}
                    >
                      <input
                        type="checkbox"
                        checked={selected}
                        onChange={() => {
                          setSelectedLines((current) => {
                            if (current.includes(index)) {
                              return current.length > 1
                                ? current.filter((lineIndex) => lineIndex !== index)
                                : current;
                            }
                            return current.length < 3 ? [...current, index] : current;
                          });
                        }}
                        className="mr-3 size-4 accent-amber-800"
                      />
                      {line}
                    </label>
                  );
                })}
              </div>
            </fieldset>

            <button
              type="button"
              onClick={downloadVisionCard}
              className="mt-6 min-h-14 w-full rounded-full bg-stone-900 px-6 text-sm font-bold text-white"
            >
              Download Vision Card
            </button>
            <button
              type="button"
              onClick={shareVisionCard}
              className="mt-3 min-h-14 w-full rounded-full border border-stone-500 bg-stone-50 px-6 text-sm font-bold"
            >
              Share card
            </button>
            {shareStatus && (
              <p role="status" className="mt-3 text-center text-xs text-stone-600">
                {shareStatus}
              </p>
            )}
          </section>
        )}
      </div>

      <nav
        aria-label="Anchor creation steps"
        className="fixed inset-x-0 bottom-0 z-40 mx-auto w-full max-w-[430px] border-t border-stone-300/80 bg-stone-100/95 px-4 pb-[max(0.8rem,env(safe-area-inset-bottom))] pt-2 backdrop-blur-xl"
      >
        <div className="grid grid-cols-3 gap-1">
          {navItems.map((item, index) => (
            <button
              key={item.label}
              type="button"
              disabled={index > 0 && !generation}
              onClick={() => {
                if (index !== 1) stopAmbient();
                setStep(index);
              }}
              aria-current={step === index ? "step" : undefined}
              className={`min-h-14 rounded-2xl px-2 text-center transition disabled:opacity-35 ${
                step === index ? "bg-stone-900 text-white" : "text-stone-500"
              }`}
            >
              <span className="block text-[9px] font-bold tracking-[0.15em] opacity-65">
                {item.number}
              </span>
              <span className="mt-0.5 block text-xs font-semibold">{item.label}</span>
            </button>
          ))}
        </div>
      </nav>
    </main>
  );
}
