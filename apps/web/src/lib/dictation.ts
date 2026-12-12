import { useAtomSet } from "@effect/atom-react";
import { useCallback, useEffect, useRef, useState, type RefObject } from "react";
import { noticeAtom } from "../state/mail.ts";

interface RecognitionAlternative {
  readonly transcript: string;
}

interface RecognitionResult {
  readonly isFinal: boolean;
  readonly length: number;
  readonly [index: number]: RecognitionAlternative;
}

interface RecognitionEvent extends Event {
  readonly resultIndex: number;
  readonly results: { readonly length: number; readonly [index: number]: RecognitionResult };
}

interface RecognitionErrorEvent extends Event {
  readonly error: string;
}

interface Recognition extends EventTarget {
  continuous: boolean;
  interimResults: boolean;
  lang: string;
  start(): void;
  stop(): void;
  abort(): void;
}

type RecognitionConstructor = new () => Recognition;

const recognitionConstructor = (): RecognitionConstructor | null => {
  if (typeof window === "undefined") return null;
  const scope = window as unknown as {
    readonly SpeechRecognition?: RecognitionConstructor;
    readonly webkitSpeechRecognition?: RecognitionConstructor;
  };
  return scope.SpeechRecognition ?? scope.webkitSpeechRecognition ?? null;
};

export const dictationSupported = recognitionConstructor() !== null;

const sentenceEnd = /(^|[.!?]\s*|\n\s*)$/;

export const insertDictation = (value: string, caret: number, transcript: string) => {
  const spoken = transcript.trim().replace(/\s+/g, " ");
  if (spoken === "") return { value, caret };
  const at = Math.min(Math.max(caret, 0), value.length);
  const before = value.slice(0, at);
  const after = value.slice(at);
  const capital = sentenceEnd.test(before)
    ? `${spoken[0]?.toLocaleUpperCase() ?? ""}${spoken.slice(1)}`
    : spoken;
  const gap = before === "" || /\s$/.test(before) ? "" : " ";
  const trailing = after === "" || /^\s/.test(after) ? "" : " ";
  const inserted = `${gap}${capital}${trailing}`;
  return { value: `${before}${inserted}${after}`, caret: at + inserted.length - trailing.length };
};

let active: Recognition | null = null;

export function useDictation(
  field: RefObject<HTMLTextAreaElement | null>,
  value: string,
  setValue: (value: string) => void,
) {
  const setNotice = useAtomSet(noticeAtom);
  const [listening, setListening] = useState(false);
  const [interim, setInterim] = useState("");
  const recognition = useRef<Recognition | null>(null);
  const latest = useRef(value);
  useEffect(() => {
    latest.current = value;
  }, [value]);

  const insert = useCallback(
    (transcript: string) => {
      const element = field.current;
      const caret = element?.selectionStart ?? latest.current.length;
      const next = insertDictation(latest.current, caret, transcript);
      latest.current = next.value;
      setValue(next.value);
      requestAnimationFrame(() => element?.setSelectionRange(next.caret, next.caret));
    },
    [field, setValue],
  );

  const stop = useCallback(() => {
    recognition.current?.stop();
  }, []);

  const start = useCallback(() => {
    const Constructor = recognitionConstructor();
    if (Constructor === null) return;
    active?.abort();
    const current = new Constructor();
    current.continuous = true;
    current.interimResults = true;
    current.lang = navigator.language;
    current.addEventListener("result", (event) => {
      const { results, resultIndex } = event as RecognitionEvent;
      let pending = "";
      for (let index = resultIndex; index < results.length; index++) {
        const result = results[index];
        const text = result?.[0]?.transcript ?? "";
        if (result?.isFinal) insert(text);
        else pending += text;
      }
      setInterim(pending.trim());
    });
    current.addEventListener("error", (event) => {
      const { error } = event as RecognitionErrorEvent;
      if (error === "not-allowed" || error === "service-not-allowed") {
        setNotice({ id: Date.now(), text: "Microphone access is blocked" });
      } else if (error !== "aborted" && error !== "no-speech") {
        setNotice({ id: Date.now(), text: "Dictation stopped unexpectedly" });
      }
    });
    current.addEventListener("end", () => {
      if (active === current) active = null;
      if (recognition.current === current) recognition.current = null;
      setListening(false);
      setInterim("");
    });
    recognition.current = current;
    active = current;
    setListening(true);
    current.start();
    field.current?.focus();
  }, [field, insert, setNotice]);

  const toggle = useCallback(() => {
    if (recognition.current === null) start();
    else stop();
  }, [start, stop]);

  useEffect(() => () => recognition.current?.abort(), []);

  return { listening, interim, start, stop, toggle };
}
