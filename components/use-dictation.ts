"use client";

import { useEffect, useRef, useState } from "react";
import type { Dispatch, SetStateAction } from "react";
import { MAX_MESSAGE_LENGTH } from "../lib/conversation";

type SpeechResult = { isFinal: boolean; 0?: { transcript: string } };
type SpeechRecognition = {
  lang: string;
  continuous: boolean;
  interimResults: boolean;
  onresult: ((event: { resultIndex: number; results: ArrayLike<SpeechResult> }) => void) | null;
  onerror: ((event: { error: string }) => void) | null;
  onend: (() => void) | null;
  start: () => void;
  stop: () => void;
  abort: () => void;
};
type SpeechWindow = Window & {
  SpeechRecognition?: new () => SpeechRecognition;
  webkitSpeechRecognition?: new () => SpeechRecognition;
};

export function useDictation(setDraft: Dispatch<SetStateAction<string>>, setError: (message: string) => void) {
  const recognition = useRef<SpeechRecognition | null>(null);
  const [listening, setListening] = useState(false);
  const [preview, setPreview] = useState("");

  useEffect(() => () => {
    const active = recognition.current;
    recognition.current = null;
    active?.abort();
  }, []);

  function toggle() {
    if (recognition.current) {
      recognition.current.stop();
      return;
    }

    const browser = window as SpeechWindow;
    const Recognition = browser.SpeechRecognition ?? browser.webkitSpeechRecognition;
    if (!Recognition) {
      setError("Dictation is unavailable in this browser. You can use your keyboard’s dictation.");
      return;
    }

    const input = new Recognition();
    recognition.current = input;
    input.lang = navigator.language || "en-US";
    input.continuous = true;
    input.interimResults = true;
    setError("");
    setListening(true);

    function finish() {
      if (recognition.current !== input) return;
      recognition.current = null;
      setListening(false);
      setPreview("");
    }

    input.onresult = (event) => {
      if (recognition.current !== input) return;
      const finals: string[] = [];
      const interim: string[] = [];
      for (let index = 0; index < event.results.length; index++) {
        const result = event.results[index];
        const words = result?.[0]?.transcript.trim();
        if (!words) continue;
        if (!result.isFinal) interim.push(words);
        else if (index >= event.resultIndex) finals.push(words);
      }
      if (finals.length) {
        setDraft((draft) => [draft.trimEnd(), finals.join(" ")].filter(Boolean).join(" ").slice(0, MAX_MESSAGE_LENGTH));
      }
      setPreview(interim.join(" "));
    };
    input.onerror = ({ error }) => {
      if (recognition.current !== input) return;
      if (error === "not-allowed" || error === "service-not-allowed") {
        setError("Allow microphone access in your browser to use dictation.");
      } else if (error !== "aborted" && error !== "no-speech") {
        setError("Dictation couldn’t start or continue. Try again.");
      }
      finish();
    };
    input.onend = finish;
    try {
      input.start();
    } catch {
      finish();
      setError("Dictation couldn’t start. Check microphone access and try again.");
    }
  }

  return { listening, preview, toggle };
}
