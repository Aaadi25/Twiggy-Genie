'use client';
import { useCallback, useEffect, useRef, useState } from 'react';

/* The browser's own speech tools. Chrome and Edge have both; other browsers may miss speech input. */
interface Recognition {
  lang: string; interimResults: boolean; start(): void; stop(): void; abort(): void;
  onresult: ((e: { results: ArrayLike<ArrayLike<{ transcript: string }> & { isFinal: boolean }> }) => void) | null;
  onerror: ((e: { error: string }) => void) | null;
  onend: (() => void) | null;
}
type SpeechWindow = Window & { SpeechRecognition?: new () => Recognition; webkitSpeechRecognition?: new () => Recognition };

const PROBLEMS: Record<string, string> = {
  'not-allowed': 'The microphone is blocked. Allow it in the address bar and try again.',
  'no-speech': 'I did not hear anything. Try again.', network: 'Voice input needs an internet connection.',
};

export function useVoice(onText: (text: string, final: boolean) => void) {
  const [canListen, setCanListen] = useState(false);
  const [listening, setListening] = useState(false);
  const [problem, setProblem] = useState('');
  const recognition = useRef<Recognition | null>(null);
  const report = useRef(onText);
  useEffect(() => { report.current = onText; });

  useEffect(() => {
    const w = window as SpeechWindow;
    setCanListen(Boolean(w.SpeechRecognition ?? w.webkitSpeechRecognition));
    return () => {
      recognition.current?.abort();
      window.speechSynthesis?.cancel();
    };
  }, []);

  const toggle = useCallback(() => {
    if (recognition.current) return recognition.current.stop();
    const w = window as SpeechWindow;
    const Speech = w.SpeechRecognition ?? w.webkitSpeechRecognition;
    if (!Speech) return;
    window.speechSynthesis?.cancel(); // or it would hear itself
    const r = new Speech();
    r.lang = 'en-IN'; // understands Indian English and most Hinglish
    r.interimResults = true;
    r.onresult = (e) => {
      const parts = Array.from(e.results);
      report.current(parts.map((p) => p[0]!.transcript).join(' ').trim(), parts.every((p) => p.isFinal));
    };
    r.onerror = (e) => { if (e.error !== 'aborted') setProblem(PROBLEMS[e.error] ?? 'Voice input did not work. Please type instead.'); };
    r.onend = () => { recognition.current = null; setListening(false); };
    recognition.current = r;
    setProblem('');
    setListening(true);
    r.start();
  }, []);
  return { canListen, listening, problem, toggle };
}

export function speak(text: string) {
  if (!('speechSynthesis' in window)) return;
  const plain = text.replace(/[*_#]/g, '').replace(/(?:₹|Rs\.?)\s*([\d,]+)/g, '$1 rupees').trim();
  if (!plain) return;
  const speech = new SpeechSynthesisUtterance(plain);
  speech.lang = /[\u0900-\u097F]/.test(plain) ? 'hi-IN' : 'en-IN';
  window.speechSynthesis.cancel();
  window.speechSynthesis.speak(speech);
}
export const stopSpeaking = () => window.speechSynthesis?.cancel();
