import React, { useEffect, useRef, useState } from 'react';
import { Mic, MicOff, Volume2 } from 'lucide-react';

interface SpeechRecognitionAlternativeLike {
  transcript: string;
}

interface SpeechRecognitionResultLike {
  isFinal: boolean;
  length: number;
  [index: number]: SpeechRecognitionAlternativeLike;
}

interface SpeechRecognitionEventLike extends Event {
  resultIndex: number;
  results: {
    length: number;
    [index: number]: SpeechRecognitionResultLike;
  };
}

interface SpeechRecognitionErrorEventLike extends Event {
  error: string;
}

interface SpeechRecognitionInstance extends EventTarget {
  lang: string;
  continuous: boolean;
  interimResults: boolean;
  onresult: ((event: SpeechRecognitionEventLike) => void) | null;
  onerror: ((event: SpeechRecognitionErrorEventLike) => void) | null;
  onend: (() => void) | null;
  start: () => void;
  stop: () => void;
  abort: () => void;
}

type SpeechRecognitionCtor = new () => SpeechRecognitionInstance;

declare global {
  interface Window {
    SpeechRecognition?: SpeechRecognitionCtor;
    webkitSpeechRecognition?: SpeechRecognitionCtor;
  }
}

interface VoiceInputProps {
  value: string;
  onChange: (nextValue: string) => void;
  placeholder?: string;
  label?: string;
  required?: boolean;
}

export const VoiceInput: React.FC<VoiceInputProps> = ({
  value,
  onChange,
  placeholder = 'Describe la falla o presiona "Dictar por Voz" para hablar sin quitarte los guantes...',
  label = 'Descripción de la Falla / Acción',
  required = true,
}) => {
  const [isListening, setIsListening] = useState(false);
  const [interimText, setInterimText] = useState('');
  const [voiceMessage, setVoiceMessage] = useState<string | null>(null);
  const recognitionRef = useRef<SpeechRecognitionInstance | null>(null);
  const baseValueRef = useRef(value);
  const onChangeRef = useRef(onChange);

  useEffect(() => {
    baseValueRef.current = value;
  }, [value]);

  useEffect(() => {
    onChangeRef.current = onChange;
  }, [onChange]);

  useEffect(() => {
    return () => {
      const rec = recognitionRef.current;
      if (rec) {
        rec.onresult = null;
        rec.onerror = null;
        rec.onend = null;
        try {
          rec.abort();
        } catch {
          // Ignore abort errors on unmount
        }
        recognitionRef.current = null;
      }
    };
  }, []);

  const SpeechRecognitionApi =
    typeof window !== 'undefined'
      ? window.SpeechRecognition || window.webkitSpeechRecognition
      : undefined;

  const toggleVoiceDictation = () => {
    setVoiceMessage(null);

    if (isListening) {
      recognitionRef.current?.stop();
      setIsListening(false);
      setInterimText('');
      return;
    }

    if (!SpeechRecognitionApi) {
      setVoiceMessage(
        'Tu navegador no soporta Web Speech API. Usa Chrome/Edge o escribe la descripción manualmente.'
      );
      return;
    }

    try {
      const recognition = new SpeechRecognitionApi();
      recognition.lang = 'es-MX';
      recognition.continuous = true;
      recognition.interimResults = true;

      recognition.onresult = (event: SpeechRecognitionEventLike) => {
        let finalChunk = '';
        let interimChunk = '';

        for (let i = event.resultIndex; i < event.results.length; i += 1) {
          const result = event.results[i];
          const transcript = result[0]?.transcript ?? '';
          if (result.isFinal) {
            finalChunk += `${transcript.trim()} `;
          } else {
            interimChunk += transcript;
          }
        }

        if (finalChunk.trim()) {
          const currentBase = baseValueRef.current.trim();
          const combined = currentBase
            ? `${currentBase} ${finalChunk.trim()}`
            : finalChunk.trim();
          const nextText = combined.slice(0, 2000);
          baseValueRef.current = nextText;
          onChangeRef.current(nextText);
        }
        setInterimText(interimChunk);
      };

      recognition.onerror = (event: SpeechRecognitionErrorEventLike) => {
        if (event.error === 'not-allowed') {
          setVoiceMessage('Permiso de micrófono denegado. Habilita el micrófono en tu navegador.');
        } else if (event.error !== 'no-speech' && event.error !== 'aborted') {
          setVoiceMessage(`No se pudo capturar audio (${event.error}). Intenta de nuevo.`);
        }
        setIsListening(false);
        setInterimText('');
      };

      recognition.onend = () => {
        setIsListening(false);
        setInterimText('');
      };

      recognitionRef.current = recognition;
      recognition.start();
      setIsListening(true);
    } catch {
      setVoiceMessage('No fue posible iniciar el dictado por voz en este dispositivo.');
      setIsListening(false);
    }
  };

  return (
    <div className="space-y-2.5">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
        <label className="text-xs font-semibold text-slate-700 dark:text-slate-300">
          {label}{' '}
          {required ? (
            <span className="text-rose-600 dark:text-rose-400">*</span>
          ) : (
            <span className="text-slate-400 font-normal">(Opcional)</span>
          )}
        </label>

        <button
          type="button"
          onClick={toggleVoiceDictation}
          className={`h-9 px-3.5 rounded-lg font-semibold text-xs flex items-center justify-center gap-1.5 transition-colors cursor-pointer border ${
            isListening
              ? 'bg-rose-600 text-white border-rose-600 animate-pulse'
              : 'bg-white hover:bg-slate-50 dark:bg-slate-800 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-200 border-slate-200/90 dark:border-slate-700'
          }`}
        >
          {isListening ? (
            <>
              <MicOff className="w-4 h-4" />
              <span>Detener Dictado</span>
            </>
          ) : (
            <>
              <Mic className="w-4 h-4 text-[#0E2A47] dark:text-sky-400" />
              <span>Dictado por Voz (es-MX)</span>
            </>
          )}
        </button>
      </div>

      {isListening && (
        <div className="flex items-center gap-2 px-3.5 py-2 rounded-lg bg-rose-50 dark:bg-rose-500/10 border border-rose-200 dark:border-rose-500/30 text-xs text-rose-700 dark:text-rose-200">
          <Volume2 className="w-4 h-4 text-rose-600 dark:text-rose-400 shrink-0 animate-bounce" />
          <span>
            Escuchando en español (México)...{' '}
            {interimText && <em className="font-semibold">"{interimText}"</em>}
          </span>
        </div>
      )}

      <textarea
        rows={3}
        maxLength={2000}
        value={value}
        onChange={(e) => onChange(e.target.value)}
        placeholder={placeholder}
        className="w-full rounded-lg bg-white dark:bg-slate-900/90 border border-slate-300 dark:border-slate-700 focus:border-[#0E2A47] dark:focus:border-[#2E75B6] focus:ring-3 focus:ring-[#0E2A47]/10 dark:focus:ring-[#2E75B6]/20 px-3.5 py-2.5 text-sm text-slate-900 dark:text-white placeholder:text-slate-400 outline-none resize-none transition-all"
      />

      {voiceMessage && (
        <p className="text-xs font-medium text-amber-800 dark:text-amber-300 bg-amber-50 dark:bg-amber-500/10 border border-amber-200 dark:border-amber-500/30 rounded-lg px-3 py-2">
          {voiceMessage}
        </p>
      )}
    </div>
  );
};
