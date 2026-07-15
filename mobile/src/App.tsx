import {
  Download,
  Pause,
  Play,
  RotateCcw,
  Save,
  Trash2,
  Upload,
} from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";

type Direction = "down" | "up";
type SlotMode = "empty" | "normal" | "mute" | "double";

type StrumSlot = {
  mode: SlotMode;
  direction: Direction;
};

type Practice = {
  id: string;
  name: string;
  slots: StrumSlot[];
};

type SavedPattern = Practice & {
  bpm: number;
};

type LoopItem = {
  id: string;
  sourceId: string;
  name: string;
  slots: StrumSlot[];
};

type StoredState = {
  bpm: number;
  selectedId: string;
  slots: StrumSlot[];
  customName: string;
  advancedMode: boolean;
  savedPatterns: SavedPattern[];
  loopItems: LoopItem[];
  latencyMs: number;
};

type InitialState = StoredState;

const STORAGE_KEY = "guitar-strum-simulator-v3";
const LEGACY_STORAGE_KEYS = [
  "guitar-strum-simulator-v2",
  "guitar-strum-simulator",
] as const;
const BEAT_NAMES = ["第一拍", "第二拍", "第三拍", "第四拍"];
const CUSTOM_DIRECTIONS: Direction[] = ["down", "up", "down", "up"];

const directionText: Record<Direction, string> = {
  down: "下",
  up: "上",
};

// Guitar tabs usually mark down-strums with an upward arrow and up-strums with a downward arrow.
const directionArrow: Record<Direction, string> = {
  down: "↑",
  up: "↓",
};

const makeEmptySlots = (): StrumSlot[] =>
  Array.from({ length: 16 }, (_, index) => ({
    mode: "empty",
    direction: CUSTOM_DIRECTIONS[index % 4],
  }));

const normalizeSlots = (
  slots: Partial<StrumSlot>[] = [],
  forceCustomDirections = false,
): StrumSlot[] =>
  Array.from({ length: 16 }, (_, index) => {
    const slot = slots[index];
    const fallbackDirection = CUSTOM_DIRECTIONS[index % 4];
    const direction =
      forceCustomDirections || (slot?.direction !== "down" && slot?.direction !== "up")
        ? fallbackDirection
        : slot.direction;
    const mode =
      slot?.mode === "normal" || slot?.mode === "mute" || slot?.mode === "double"
        ? slot.mode
        : "empty";
    return { mode, direction };
  });

const makePractice = (
  id: string,
  name: string,
  activeIndexes: number[],
  directionOverrides: Record<number, Direction> = {},
): Practice => {
  const slots = makeEmptySlots();
  activeIndexes.forEach((index) => {
    slots[index] = {
      mode: "normal",
      direction: directionOverrides[index] ?? CUSTOM_DIRECTIONS[index % 4],
    };
  });
  return { id, name, slots };
};

const perBeat = (positions: number[]) =>
  [0, 1, 2, 3].flatMap((beat) => positions.map((position) => beat * 4 + position));

const eighthOverrides = [0, 1, 2, 3].reduce<Record<number, Direction>>((map, beat) => {
  map[beat * 4 + 2] = "up";
  return map;
}, {});

const PRACTICES: Practice[] = [
  makePractice("quarter", "4分", [0, 4, 8, 12], {
    0: "down",
    4: "up",
    8: "down",
    12: "up",
  }),
  makePractice("eighth", "8分", perBeat([0, 2]), eighthOverrides),
  makePractice("sixteenth", "16分", perBeat([0, 1, 2, 3])),
  makePractice("eighth-sixteenth", "前8后16", perBeat([0, 2, 3])),
  makePractice("sixteenth-eighth", "前16后8", perBeat([0, 1, 2])),
  makePractice("syncopation", "切分", perBeat([0, 1, 3])),
];

const DEFAULT_PRACTICE = PRACTICES[0];
const BASIC_LOCKED_IDS = new Set(["quarter", "eighth"]);

const clampBpm = (value: number) => Math.min(220, Math.max(40, Math.round(value)));
const clampLatency = (value: number) => Math.min(600, Math.max(0, Math.round(value)));
const cloneSlots = (slots: StrumSlot[]) => slots.map((slot) => ({ ...slot }));
const isCustomId = (id: string) => id === "custom" || id.startsWith("saved-");
const hasSound = (slot: StrumSlot) => slot.mode !== "empty";

const defaultInitialState = (): InitialState => ({
  bpm: 90,
  selectedId: DEFAULT_PRACTICE.id,
  slots: cloneSlots(DEFAULT_PRACTICE.slots),
  customName: "我的扫弦",
  advancedMode: false,
  savedPatterns: [],
  loopItems: [],
  latencyMs: 0,
});

const readInitialState = (): InitialState => {
  if (typeof window === "undefined") {
    return defaultInitialState();
  }

  try {
    const stored =
      window.localStorage.getItem(STORAGE_KEY) ??
      LEGACY_STORAGE_KEYS.map((key) => window.localStorage.getItem(key)).find(Boolean);
    if (!stored) {
      return defaultInitialState();
    }
    const parsed = JSON.parse(stored) as Partial<StoredState>;
    return {
      bpm: clampBpm(parsed.bpm ?? 90),
      selectedId: parsed.selectedId ?? DEFAULT_PRACTICE.id,
      slots:
        parsed.slots?.length === 16
          ? normalizeSlots(parsed.slots)
          : cloneSlots(DEFAULT_PRACTICE.slots),
      customName: parsed.customName ?? "我的扫弦",
      advancedMode: Boolean(parsed.advancedMode),
      savedPatterns: (parsed.savedPatterns ?? []).map((pattern) => ({
        ...pattern,
        bpm: clampBpm(pattern.bpm),
        slots: normalizeSlots(pattern.slots),
      })),
      loopItems: (parsed.loopItems ?? []).map((item) => ({
        ...item,
        id: item.id ?? `loop-${Date.now()}-${Math.random()}`,
        sourceId: item.sourceId ?? item.id ?? "unknown",
        name: item.name ?? "循环项",
        slots: normalizeSlots(item.slots),
      })),
      latencyMs: clampLatency(parsed.latencyMs ?? 0),
    };
  } catch {
    window.localStorage.removeItem(STORAGE_KEY);
    return defaultInitialState();
  }
};

function playClick(context: AudioContext, strong: boolean, delay = 0) {
  const now = context.currentTime + delay;
  const oscillator = context.createOscillator();
  const gain = context.createGain();
  oscillator.type = "square";
  oscillator.frequency.setValueAtTime(strong ? 1500 : 980, now);
  gain.gain.setValueAtTime(0.0001, now);
  gain.gain.exponentialRampToValueAtTime(strong ? 0.16 : 0.1, now + 0.004);
  gain.gain.exponentialRampToValueAtTime(0.0001, now + 0.045);
  oscillator.connect(gain);
  gain.connect(context.destination);
  oscillator.start(now);
  oscillator.stop(now + 0.055);
}

function playMute(context: AudioContext) {
  const now = context.currentTime;
  const buffer = context.createBuffer(1, Math.floor(context.sampleRate * 0.04), context.sampleRate);
  const data = buffer.getChannelData(0);
  for (let index = 0; index < data.length; index += 1) {
    data[index] = Math.random() * 2 - 1;
  }

  const source = context.createBufferSource();
  const filter = context.createBiquadFilter();
  const gain = context.createGain();
  source.buffer = buffer;
  filter.type = "bandpass";
  filter.frequency.setValueAtTime(900, now);
  filter.Q.setValueAtTime(5, now);
  gain.gain.setValueAtTime(0.18, now);
  gain.gain.exponentialRampToValueAtTime(0.0001, now + 0.05);
  source.connect(filter);
  filter.connect(gain);
  gain.connect(context.destination);
  source.start(now);
  source.stop(now + 0.05);
}

function playStrum(context: AudioContext, direction: Direction, volume: number, delay = 0) {
  const now = context.currentTime + delay;
  const output = context.createGain();
  output.gain.setValueAtTime(volume, now);
  output.gain.exponentialRampToValueAtTime(0.0001, now + 0.16);
  output.connect(context.destination);

  const base = direction === "down" ? 164.81 : 220;
  const chord = direction === "down" ? [0, 7, 12, 16] : [16, 12, 7, 0];

  chord.forEach((semitone, index) => {
    const oscillator = context.createOscillator();
    const gain = context.createGain();
    const start = now + index * 0.006;
    oscillator.type = index % 2 === 0 ? "triangle" : "sawtooth";
    oscillator.frequency.setValueAtTime(base * 2 ** (semitone / 12), start);
    gain.gain.setValueAtTime(0.0001, start);
    gain.gain.exponentialRampToValueAtTime(volume * 0.18, start + 0.008);
    gain.gain.exponentialRampToValueAtTime(0.0001, start + 0.14);
    oscillator.connect(gain);
    gain.connect(output);
    oscillator.start(start);
    oscillator.stop(start + 0.16);
  });
}

function playSlot(context: AudioContext, slot: StrumSlot, strong: boolean, bpm: number) {
  playClick(context, strong);
  if (slot.mode === "mute") {
    playMute(context);
    return;
  }
  if (slot.mode === "double") {
    const thirtySecondDelay = (60 / bpm) / 8;
    playStrum(context, "down", 0.12);
    playClick(context, false, thirtySecondDelay);
    playStrum(context, "up", 0.1, thirtySecondDelay);
    return;
  }
  playStrum(context, slot.direction, strong ? 0.17 : 0.13);
}

function getSlotDisplay(slot: StrumSlot) {
  if (slot.mode === "empty") {
    return { text: "空", className: "empty" };
  }
  if (slot.mode === "mute") {
    return { text: "切", className: "active mute" };
  }
  if (slot.mode === "double") {
    return { text: "下上", className: "active double" };
  }
  return {
    text: directionText[slot.direction],
    className: "active",
  };
}

export default function App() {
  const [initialState] = useState(readInitialState);
  const [bpm, setBpm] = useState(initialState.bpm);
  const [selectedId, setSelectedId] = useState(initialState.selectedId);
  const [slots, setSlots] = useState<StrumSlot[]>(initialState.slots);
  const [customName, setCustomName] = useState(initialState.customName);
  const [advancedMode, setAdvancedMode] = useState(initialState.advancedMode);
  const [savedPatterns, setSavedPatterns] = useState<SavedPattern[]>(
    initialState.savedPatterns,
  );
  const [loopItems, setLoopItems] = useState<LoopItem[]>(initialState.loopItems);
  const [activeLoopIndex, setActiveLoopIndex] = useState<number | null>(null);
  const [latencyMs, setLatencyMs] = useState(initialState.latencyMs);
  const [calibrationOpen, setCalibrationOpen] = useState(false);
  const [isCalibrating, setIsCalibrating] = useState(false);
  const [calibrationSamples, setCalibrationSamples] = useState<number[]>([]);
  const [isPlaying, setIsPlaying] = useState(false);
  const [countIn, setCountIn] = useState<number | null>(null);
  const [playhead, setPlayhead] = useState<number | null>(null);
  const [draggingSavedId, setDraggingSavedId] = useState<string | null>(null);
  const [draggingLoopId, setDraggingLoopId] = useState<string | null>(null);
  const audioContextRef = useRef<AudioContext | null>(null);
  const timerRef = useRef<number | null>(null);
  const visualTimerRef = useRef<number | null>(null);
  const calibrationTimerRef = useRef<number | null>(null);
  const longPressTimerRef = useRef<number | null>(null);
  const calibrationClicksRef = useRef<number[]>([]);
  const stepRef = useRef(0);
  const countRef = useRef(3);
  const slotsRef = useRef(slots);
  const loopItemsRef = useRef(loopItems);
  const activeLoopIndexRef = useRef<number | null>(null);
  const playbackSlotsRef = useRef(slots);
  const bpmRef = useRef(bpm);
  const latencyRef = useRef(latencyMs);

  const ensureAudioContext = useCallback(async () => {
    if (!audioContextRef.current) {
      audioContextRef.current = new AudioContext();
    }
    if (audioContextRef.current.state === "suspended") {
      await audioContextRef.current.resume();
    }
    return audioContextRef.current;
  }, []);

  const clearTimers = useCallback(() => {
    if (timerRef.current !== null) {
      window.clearTimeout(timerRef.current);
      timerRef.current = null;
    }
    if (visualTimerRef.current !== null) {
      window.clearTimeout(visualTimerRef.current);
      visualTimerRef.current = null;
    }
  }, []);

  const stopCalibration = useCallback(() => {
    if (calibrationTimerRef.current !== null) {
      window.clearInterval(calibrationTimerRef.current);
      calibrationTimerRef.current = null;
    }
    setIsCalibrating(false);
  }, []);

  const stop = useCallback(() => {
    clearTimers();
    setIsPlaying(false);
    setCountIn(null);
    setPlayhead(null);
    setActiveLoopIndex(null);
    activeLoopIndexRef.current = null;
    playbackSlotsRef.current = slotsRef.current;
    stepRef.current = 0;
  }, [clearTimers]);

  const clearLongPressTimer = () => {
    if (longPressTimerRef.current !== null) {
      window.clearTimeout(longPressTimerRef.current);
      longPressTimerRef.current = null;
    }
  };

  useEffect(() => {
    slotsRef.current = slots;
    window.localStorage.setItem(
      STORAGE_KEY,
      JSON.stringify({
        bpm,
        selectedId,
        slots,
        customName,
        advancedMode,
        savedPatterns,
        loopItems,
        latencyMs,
      }),
    );
  }, [advancedMode, bpm, customName, latencyMs, loopItems, savedPatterns, selectedId, slots]);

  useEffect(() => {
    loopItemsRef.current = loopItems;
  }, [loopItems]);

  useEffect(() => {
    bpmRef.current = bpm;
  }, [bpm]);

  useEffect(() => {
    latencyRef.current = latencyMs;
  }, [latencyMs]);

  useEffect(
    () => () => {
      clearTimers();
      clearLongPressTimer();
      stopCalibration();
    },
    [clearTimers, stopCalibration],
  );

  const displaySlots =
    activeLoopIndex !== null && loopItems[activeLoopIndex]
      ? loopItems[activeLoopIndex].slots
      : slots;

  const beatGroups = useMemo(
    () =>
      [0, 1, 2, 3].map((beat) => ({
        beat,
        slots: displaySlots.slice(beat * 4, beat * 4 + 4),
      })),
    [displaySlots],
  );

  const schedulePatternStep = useCallback(() => {
    const context = audioContextRef.current;
    if (!context) {
      return;
    }

    const step = stepRef.current;
    const slot = playbackSlotsRef.current[step];
    if (hasSound(slot)) {
      playSlot(context, slot, step % 4 === 0, bpmRef.current);
      visualTimerRef.current = window.setTimeout(() => {
        setPlayhead(step);
        visualTimerRef.current = null;
      }, latencyRef.current);
    }

    const nextStep = (step + 1) % 16;
    if (nextStep === 0 && loopItemsRef.current.length > 0) {
      const nextLoopIndex =
        activeLoopIndexRef.current === null
          ? 0
          : (activeLoopIndexRef.current + 1) % loopItemsRef.current.length;
      timerRef.current = window.setTimeout(() => {
        activeLoopIndexRef.current = nextLoopIndex;
        playbackSlotsRef.current = loopItemsRef.current[nextLoopIndex].slots;
        setActiveLoopIndex(nextLoopIndex);
        stepRef.current = 0;
        schedulePatternStep();
      }, (60_000 / bpmRef.current) / 4);
      return;
    }
    stepRef.current = nextStep;
    timerRef.current = window.setTimeout(
      schedulePatternStep,
      (60_000 / bpmRef.current) / 4,
    );
  }, []);

  const scheduleCountIn = useCallback(() => {
    const context = audioContextRef.current;
    if (!context) {
      return;
    }

    const count = countRef.current;
    setCountIn(count);
    playClick(context, count === 3);

    if (count <= 1) {
      timerRef.current = window.setTimeout(() => {
        setCountIn(null);
        stepRef.current = 0;
        if (loopItemsRef.current.length > 0) {
          activeLoopIndexRef.current = 0;
          playbackSlotsRef.current = loopItemsRef.current[0].slots;
          setActiveLoopIndex(0);
        } else {
          activeLoopIndexRef.current = null;
          playbackSlotsRef.current = slotsRef.current;
          setActiveLoopIndex(null);
        }
        schedulePatternStep();
      }, 60_000 / bpmRef.current);
      return;
    }

    countRef.current = count - 1;
    timerRef.current = window.setTimeout(scheduleCountIn, 60_000 / bpmRef.current);
  }, [schedulePatternStep]);

  const togglePlayback = async () => {
    if (isPlaying) {
      stop();
      return;
    }
    stopCalibration();
    await ensureAudioContext();
    clearTimers();
    setIsPlaying(true);
    setPlayhead(null);
    setActiveLoopIndex(null);
    activeLoopIndexRef.current = null;
    playbackSlotsRef.current = slotsRef.current;
    stepRef.current = 0;
    countRef.current = 3;
    scheduleCountIn();
  };

  const loadPractice = (practice: Practice, nextBpm = bpm) => {
    stop();
    setActiveLoopIndex(null);
    setSelectedId(practice.id);
    setCustomName(practice.name);
    setBpm(clampBpm(nextBpm));
    setSlots(cloneSlots(practice.slots));
  };

  const toggleSlot = (index: number) => {
    if (BASIC_LOCKED_IDS.has(selectedId)) {
      return;
    }
    stop();
    setPlayhead(null);
    setSelectedId("custom");
    setSlots((current) =>
      current.map((slot, slotIndex) => {
        if (slotIndex !== index) {
          return slot;
        }
        const direction = CUSTOM_DIRECTIONS[slotIndex % 4];
        if (!advancedMode) {
          return { direction, mode: slot.mode === "empty" ? "normal" : "empty" };
        }
        if (direction === "down") {
          const nextMode =
            slot.mode === "empty" ? "normal" : slot.mode === "normal" ? "mute" : "empty";
          return { direction, mode: nextMode };
        }
        const nextMode =
          slot.mode === "empty" ? "normal" : slot.mode === "normal" ? "double" : "empty";
        return { direction, mode: nextMode };
      }),
    );
  };

  const clearCustom = () => {
    stop();
    setPlayhead(null);
    setSelectedId("custom");
    setSlots(makeEmptySlots());
  };

  const getNextPatternName = () => {
    const usedNumbers = new Set(
      savedPatterns
        .map((pattern) => /^节奏型(\d+)$/.exec(pattern.name)?.[1])
        .filter((value): value is string => Boolean(value))
        .map((value) => Number(value)),
    );
    let next = 1;
    while (usedNumbers.has(next)) {
      next += 1;
    }
    return `节奏型${next}`;
  };

  const saveExistingCustom = () => {
    if (!selectedId.startsWith("saved-")) {
      return;
    }
    const name = customName.trim() || "未命名扫弦";
    const pattern: SavedPattern = { id: selectedId, name, bpm, slots: cloneSlots(slots) };
    setCustomName(name);
    setSavedPatterns((current) =>
      current.map((item) => (item.id === selectedId ? pattern : item)),
    );
  };

  const saveCustomAs = () => {
    const name = getNextPatternName();
    const id = `saved-${Date.now()}`;
    const pattern: SavedPattern = { id, name, bpm, slots: cloneSlots(slots) };
    setSelectedId(id);
    setCustomName(name);
    setSavedPatterns((current) => [...current, pattern]);
  };

  const addLoopItem = (source: Practice) => {
    stop();
    setLoopItems((current) => [
      ...current,
      {
        id: `loop-${Date.now()}-${Math.random().toString(36).slice(2)}`,
        sourceId: source.id,
        name: source.name,
        slots: cloneSlots(source.slots),
      },
    ]);
  };

  const removeLoopItem = (id: string) => {
    stop();
    setLoopItems((current) => current.filter((item) => item.id !== id));
  };

  const clearLoopItems = () => {
    stop();
    setLoopItems([]);
  };

  const reorderSavedPatterns = (fromId: string, toId: string) => {
    if (fromId === toId) {
      return;
    }
    setSavedPatterns((current) => {
      const fromIndex = current.findIndex((item) => item.id === fromId);
      const toIndex = current.findIndex((item) => item.id === toId);
      if (fromIndex < 0 || toIndex < 0) {
        return current;
      }
      const next = [...current];
      const [moved] = next.splice(fromIndex, 1);
      next.splice(toIndex, 0, moved);
      return next;
    });
  };

  const reorderLoopItems = (fromId: string, toId: string) => {
    if (fromId === toId) {
      return;
    }
    setLoopItems((current) => {
      const fromIndex = current.findIndex((item) => item.id === fromId);
      const toIndex = current.findIndex((item) => item.id === toId);
      if (fromIndex < 0 || toIndex < 0) {
        return current;
      }
      const next = [...current];
      const [moved] = next.splice(fromIndex, 1);
      next.splice(toIndex, 0, moved);
      return next;
    });
  };

  const beginLongPressDrag = (
    id: string,
    setDraggingId: (id: string | null) => void,
  ) => {
    clearLongPressTimer();
    longPressTimerRef.current = window.setTimeout(() => {
      stop();
      setDraggingId(id);
      longPressTimerRef.current = null;
    }, 220);
  };

  const endDrag = (setDraggingId: (id: string | null) => void) => {
    clearLongPressTimer();
    setDraggingId(null);
  };

  const deleteSaved = (id: string) => {
    stop();
    setSavedPatterns((current) => current.filter((pattern) => pattern.id !== id));
    setLoopItems((current) => current.filter((item) => item.sourceId !== id));
    if (selectedId === id) {
      setSelectedId("custom");
      setCustomName("我的扫弦");
      setSlots(makeEmptySlots());
    }
  };

  const exportPattern = () => {
    const payload = {
      name: customName.trim() || "自定义扫弦",
      bpm,
      slots,
    };
    const blob = new Blob([JSON.stringify(payload, null, 2)], {
      type: "application/json",
    });
    const url = URL.createObjectURL(blob);
    const anchor = document.createElement("a");
    anchor.href = url;
    anchor.download = `${payload.name}.json`;
    anchor.click();
    URL.revokeObjectURL(url);
  };

  const importPattern = async (file: File) => {
    try {
      const parsed = JSON.parse(await file.text()) as {
        name?: string;
        bpm?: number;
        slots?: StrumSlot[];
      };
      if (!parsed.slots || parsed.slots.length !== 16) {
        return;
      }
      stop();
      setBpm(clampBpm(parsed.bpm ?? bpm));
      setSelectedId("custom");
      setCustomName(parsed.name ?? "导入扫弦");
      setSlots(normalizeSlots(parsed.slots, true));
    } catch {
      return;
    }
  };

  const startCalibration = async () => {
    stop();
    stopCalibration();
    const context = await ensureAudioContext();
    calibrationClicksRef.current = [];
    setCalibrationSamples([]);
    setIsCalibrating(true);

    const fireClick = () => {
      calibrationClicksRef.current = [...calibrationClicksRef.current, performance.now()].slice(-12);
      playClick(context, true);
    };

    fireClick();
    calibrationTimerRef.current = window.setInterval(fireClick, 700);
  };

  const captureCalibrationTap = () => {
    if (!isCalibrating) {
      return;
    }
    const now = performance.now();
    const latestClick = [...calibrationClicksRef.current]
      .reverse()
      .find((clickTime) => now - clickTime >= 0 && now - clickTime < 650);
    if (latestClick === undefined) {
      return;
    }
    const sample = now - latestClick;
    const nextSamples = [...calibrationSamples, sample].slice(-8);
    setCalibrationSamples(nextSamples);

    if (nextSamples.length >= 5) {
      const sorted = [...nextSamples].sort((a, b) => a - b);
      const trimmed = sorted.slice(1, -1);
      const average =
        trimmed.reduce((sum, value) => sum + value, 0) / Math.max(1, trimmed.length);
      setLatencyMs(clampLatency(average));
      stopCalibration();
    }
  };

  const resetLatency = () => {
    stopCalibration();
    setCalibrationSamples([]);
    setLatencyMs(0);
  };

  const adjustLatency = (delta: number) => {
    setLatencyMs((current) => clampLatency(current + delta));
  };

  const customSelected = isCustomId(selectedId);
  const lockedSlots =
    BASIC_LOCKED_IDS.has(selectedId) ||
    activeLoopIndex !== null ||
    (isPlaying && loopItems.length > 0);
  const loopSources = [...PRACTICES, ...savedPatterns];

  return (
    <main className="app-shell">
      <section className="topbar">
        <div>
          <p>4/4 Strum Trainer</p>
          <h1>扫弦模拟器</h1>
        </div>
        <div className="top-actions">
          <button
            className="calibration-toggle"
            type="button"
            onClick={() => {
              setCalibrationOpen((open) => {
                if (open) {
                  stopCalibration();
                }
                return !open;
              });
            }}
          >
            延迟校准
            <span>{latencyMs}ms</span>
          </button>
          <button className="play-button" type="button" onClick={togglePlayback}>
            {isPlaying ? <Pause size={22} /> : <Play size={22} />}
            <span>{isPlaying ? "暂停" : "播放"}</span>
          </button>
        </div>
      </section>

      {calibrationOpen ? (
        <section className="calibration-panel" aria-label="延迟校准">
          <div className="calibration-summary">
            <span>当前补偿</span>
            <strong>{latencyMs}ms</strong>
            <small>{isCalibrating ? "正在听拍采样" : "蓝牙耳机可先校准"}</small>
          </div>

          <div className="latency-editor" aria-label="手动调整延迟">
            <button type="button" onClick={() => adjustLatency(-20)}>
              -20
            </button>
            <label>
              <span>手动</span>
              <input
                type="number"
                min={0}
                max={600}
                step={20}
                value={latencyMs}
                onChange={(event) => setLatencyMs(clampLatency(Number(event.target.value)))}
              />
            </label>
            <button type="button" onClick={() => adjustLatency(20)}>
              +20
            </button>
          </div>

          <div className="calibration-actions">
            <button type="button" onClick={startCalibration}>
              {isCalibrating ? "重新开始" : "开始校准"}
            </button>
            <button type="button" disabled={!isCalibrating} onClick={captureCalibrationTap}>
              听到就点
            </button>
            <button type="button" onClick={resetLatency}>
              重置
            </button>
          </div>

          <div className="calibration-progress">
            <div>
              <span style={{ width: `${Math.min(100, (calibrationSamples.length / 5) * 100)}%` }} />
            </div>
            <small>{isCalibrating ? `已采样 ${calibrationSamples.length}/5` : "结果会自动保存本地"}</small>
          </div>
        </section>
      ) : null}

      <section className="controls" aria-label="速度和分享">
        <label className="bpm-control">
          <span>BPM</span>
          <input
            type="number"
            min={40}
            max={220}
            value={bpm}
            onChange={(event) => setBpm(clampBpm(Number(event.target.value)))}
          />
          <input
            type="range"
            min={40}
            max={220}
            value={bpm}
            onChange={(event) => setBpm(clampBpm(Number(event.target.value)))}
          />
        </label>
        <div className="share-actions">
          <button className="icon-button" type="button" title="导出" onClick={exportPattern}>
            <Download size={18} />
          </button>
          <label className="icon-button file-button" title="导入">
            <Upload size={18} />
            <input
              type="file"
              accept="application/json"
              onChange={(event) => {
                const file = event.target.files?.[0];
                if (file) {
                  void importPattern(file);
                }
                event.currentTarget.value = "";
              }}
            />
          </label>
        </div>
      </section>

      <section className="practice-tabs" aria-label="常用练习">
        {PRACTICES.map((practice) => (
          <button
            key={practice.id}
            className={selectedId === practice.id ? "selected" : ""}
            type="button"
            onClick={() => loadPractice(practice)}
          >
            {practice.name}
          </button>
        ))}
        <button
          className={selectedId === "custom" ? "selected" : ""}
          type="button"
          onClick={() => {
            stop();
            setSelectedId("custom");
          }}
        >
          自定义
        </button>
        <button className="icon-button" type="button" title="清空" onClick={clearCustom}>
          <RotateCcw size={18} />
        </button>
      </section>

      {customSelected ? (
        <section className="custom-panel" aria-label="自定义扫弦">
          <input
            className="name-input"
            value={customName}
            onChange={(event) => setCustomName(event.target.value)}
            placeholder="给这个练习取个名字"
          />
          <label className="mode-switch">
            <input
              type="checkbox"
              checked={advancedMode}
              onChange={(event) => setAdvancedMode(event.target.checked)}
            />
            切音/32分
          </label>
          <div className="custom-actions">
            <button
              className="save-button secondary"
              type="button"
              disabled={!selectedId.startsWith("saved-")}
              onClick={saveExistingCustom}
            >
              <Save size={18} />
              保存
            </button>
            <button className="save-button" type="button" onClick={saveCustomAs}>
              <Save size={18} />
              另存
            </button>
          </div>
        </section>
      ) : null}

      {savedPatterns.length > 0 ? (
        <section className="saved-list" aria-label="已保存练习">
          {savedPatterns.map((pattern) => (
            <div
              className={[
                "saved-item",
                draggingSavedId === pattern.id ? "dragging" : "",
              ].join(" ")}
              draggable={draggingSavedId === pattern.id}
              key={pattern.id}
              onDragStart={(event) => {
                event.dataTransfer.effectAllowed = "move";
                event.dataTransfer.setData("text/plain", pattern.id);
              }}
              onDragOver={(event) => {
                if (draggingSavedId) {
                  event.preventDefault();
                  reorderSavedPatterns(draggingSavedId, pattern.id);
                }
              }}
              onDrop={(event) => {
                event.preventDefault();
                endDrag(setDraggingSavedId);
              }}
              onDragEnd={() => endDrag(setDraggingSavedId)}
              onPointerDown={() => beginLongPressDrag(pattern.id, setDraggingSavedId)}
              onPointerLeave={clearLongPressTimer}
              onPointerUp={() => {
                if (!draggingSavedId) {
                  clearLongPressTimer();
                }
              }}
            >
              <button
                className={selectedId === pattern.id ? "selected saved-load" : "saved-load"}
                type="button"
                onClick={() => loadPractice(pattern, pattern.bpm)}
              >
                {pattern.name}
              </button>
              <button
                className="delete-button"
                type="button"
                title="删除"
                onPointerDown={(event) => event.stopPropagation()}
                onClick={(event) => {
                  event.stopPropagation();
                  deleteSaved(pattern.id);
                }}
              >
                <Trash2 size={16} />
              </button>
            </div>
          ))}
        </section>
      ) : null}

      {countIn !== null ? <div className="count-in">{countIn}</div> : null}

      <section className="strum-board" aria-label="扫弦格">
        {beatGroups.map((group) => (
          <article className="beat-card" key={group.beat}>
            <h2>{BEAT_NAMES[group.beat]}</h2>
            <div className="beat-slots">
              {group.slots.map((slot, slotOffset) => {
                const index = group.beat * 4 + slotOffset;
                const activePlayhead = playhead === index;
                const display = getSlotDisplay(slot);
                const isDouble = slot.mode === "double";
                return (
                  <button
                    key={index}
                    className={[
                      "strum-slot",
                      display.className,
                      activePlayhead ? "playing" : "",
                      lockedSlots ? "locked" : "",
                    ].join(" ")}
                    type="button"
                    disabled={lockedSlots}
                    onClick={() => toggleSlot(index)}
                    aria-pressed={slot.mode !== "empty"}
                  >
                    {slot.mode === "empty" ? (
                      <span className="empty-mark">空</span>
                    ) : (
                      <>
                        {isDouble ? (
                          <span className="double-arrows">
                            <span>{directionArrow.down}</span>
                            <span>{directionArrow.up}</span>
                          </span>
                        ) : (
                          <span className="arrow">
                            {slot.mode === "mute" ? "×" : directionArrow[slot.direction]}
                          </span>
                        )}
                        <span className="slot-text">{display.text}</span>
                      </>
                    )}
                  </button>
                );
              })}
            </div>
          </article>
        ))}
      </section>

      <section className="loop-panel" aria-label="循环列表">
        <div className="loop-header">
          <div>
            <strong>循环列表</strong>
            <span>{loopItems.length > 0 ? `${loopItems.length} 个节奏型` : "未添加"}</span>
          </div>
          <button type="button" disabled={loopItems.length === 0} onClick={clearLoopItems}>
            清空列表
          </button>
        </div>

        <div className="loop-source-list" aria-label="添加到循环列表">
          {loopSources.map((source) => (
            <button key={source.id} type="button" onClick={() => addLoopItem(source)}>
              + {source.name}
            </button>
          ))}
        </div>

        {loopItems.length > 0 ? (
          <div className="loop-list">
            {loopItems.map((item, index) => (
              <div
                className={[
                  "loop-item",
                  activeLoopIndex === index ? "active" : "",
                  draggingLoopId === item.id ? "dragging" : "",
                ].join(" ")}
                draggable={draggingLoopId === item.id}
                key={item.id}
                onDragStart={(event) => {
                  event.dataTransfer.effectAllowed = "move";
                  event.dataTransfer.setData("text/plain", item.id);
                }}
                onDragOver={(event) => {
                  if (draggingLoopId) {
                    event.preventDefault();
                    reorderLoopItems(draggingLoopId, item.id);
                  }
                }}
                onDrop={(event) => {
                  event.preventDefault();
                  endDrag(setDraggingLoopId);
                }}
                onDragEnd={() => endDrag(setDraggingLoopId)}
                onPointerDown={() => beginLongPressDrag(item.id, setDraggingLoopId)}
                onPointerLeave={clearLongPressTimer}
                onPointerUp={() => {
                  if (!draggingLoopId) {
                    clearLongPressTimer();
                  }
                }}
              >
                <span>{index + 1}</span>
                <strong>{item.name}</strong>
                <button
                  type="button"
                  title="删除循环项"
                  onPointerDown={(event) => event.stopPropagation()}
                  onClick={(event) => {
                    event.stopPropagation();
                    removeLoopItem(item.id);
                  }}
                >
                  <Trash2 size={15} />
                </button>
              </div>
            ))}
          </div>
        ) : (
          <p className="loop-empty">添加几个节奏型后，播放会按列表顺序每项循环 1 小节。</p>
        )}
      </section>
    </main>
  );
}
