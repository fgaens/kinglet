import { useAtom } from "@effect/atom-react";
import { speechChunks } from "@kinglet/contracts";
import { Atom } from "effect/reactivity";
import { useCallback } from "react";

export const speechSupported =
  typeof window !== "undefined" &&
  "speechSynthesis" in window &&
  "SpeechSynthesisUtterance" in window;

export const speakingKeyAtom = Atom.make<string | null>(null).pipe(Atom.keepAlive);

let generation = 0;
let activeKey: string | null = null;
let pending: ReadonlyArray<SpeechSynthesisUtterance> = [];

export function useSpeech() {
  const [speaking, setSpeaking] = useAtom(speakingKeyAtom);

  const stop = useCallback(() => {
    if (!speechSupported) return;
    generation++;
    activeKey = null;
    pending = [];
    window.speechSynthesis.cancel();
    setSpeaking(null);
  }, [setSpeaking]);

  const stopKey = useCallback(
    (key: string) => {
      if (activeKey === key) stop();
    },
    [stop],
  );

  const speak = useCallback(
    (key: string, text: string) => {
      if (!speechSupported) return;
      stop();
      const chunks = speechChunks(text);
      if (chunks.length === 0) return;
      const mine = generation;
      const finish = () => {
        if (generation !== mine) return;
        activeKey = null;
        pending = [];
        setSpeaking(null);
      };
      pending = chunks.map((chunk, index) => {
        const utterance = new SpeechSynthesisUtterance(chunk);
        if (index === chunks.length - 1) utterance.addEventListener("end", finish);
        utterance.addEventListener("error", finish);
        return utterance;
      });
      activeKey = key;
      setSpeaking(key);
      for (const utterance of pending) window.speechSynthesis.speak(utterance);
    },
    [setSpeaking, stop],
  );

  const toggle = useCallback(
    (key: string, text: string) => {
      if (speaking === key) stop();
      else speak(key, text);
    },
    [speak, speaking, stop],
  );

  return { speaking, speak, stop, stopKey, toggle };
}
