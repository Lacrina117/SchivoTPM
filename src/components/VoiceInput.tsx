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

  useEffect(() => {
    baseValueRef.current = value;
  }, [value]);

  useEffect(() => {
    return () => {
      recognitionRef.current?.abort();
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

      let committedText = baseValueRef.current.trim();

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
          committedText = committedText
            ? `${committedText} ${finalChunk.trim()}`
            : finalChunk.trim();
          onChange(committedText);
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
        <label className="text-sm font-extrabold text-[#0E2A47] dark:text-slate-200">
          {label}{' '}
          {required ? (
            <span className="text-[#E05252]">*</span>
          ) : (
            <span className="text-slate-500 dark:text-slate-400 font-bold">(Opcional)</span>
          )}
        </label>

        <button
          type="button"
          onClick={toggleVoiceDictation}
          className={`min-h-12 px-4 rounded-xl font-extrabold text-sm flex items-center justify-center gap-2 transition-all cursor-pointer border ${
            isListening
              ? 'bg-[#E05252] text-white border-[#E05252] shadow-lg animate-pulse'
              : 'bg-[#2E75B6] hover:bg-[#235d94] text-white border-[#2E75B6]'
          }`}
        >
          {isListening ? (
            <>
              <MicOff className="w-5 h-5" />
              <span>Detener Dictado (es-MX)</span>
            </>
          ) : (
            <>
              <Mic className="w-5 h-5" />
              <span>Dictado por Voz (es-MX)</span>
            </>
          )}
        </button>
      </div>

      {isListening && (
        <div className="flex items-center gap-2 px-3.5 py-2 rounded-xl bg-[#E05252]/10 border border-[#E05252]/35 text-xs sm:text-sm text-[#b52b2b] dark:text-red-200">
          <Volume2 className="w-4 h-4 text-[#E05252] shrink-0 animate-bounce" />
          <span>
            Escuchando en español (México)...{' '}
            {interimText && <em className="font-bold">"{interimText}"</em>}
          </span>
        </div>
      )}

      <textarea
        rows={3}
        value={value}
        onChange={(e) => onChange(e.target.value)}
        placeholder={placeholder}
        className="w-full rounded-xl bg-[#ECEFF1] dark:bg-slate-950 border border-slate-300 dark:border-slate-700 focus:border-[#2E75B6] focus:ring-2 focus:ring-[#2E75B6]/20 px-4 py-3 text-sm sm:text-base text-[#0E2A47] dark:text-white placeholder:text-slate-500 outline-none resize-none"
      />

      {voiceMessage && (
        <p className="text-xs font-bold text-[#92400e] dark:text-amber-300 bg-[#F59E0B]/15 border border-[#F59E0B]/40 rounded-lg px-3 py-2">
          {voiceMessage}
        </p>
      )}
    </div>
  );
};
