interface BasicSpeechRecognition {
  lang: string;
  interimResults: boolean;
  onresult: ((e: any) => void) | null;
  onerror: ((e: any) => void) | null;
  onend: (() => void) | null;
  onnomatch?: (() => void) | null;
  start: () => void;
  stop: () => void;
  abort: () => void;
}

let activeRecognition: BasicSpeechRecognition | null = null;

function stopActiveRecognition(): void {
  const prev = activeRecognition;
  activeRecognition = null;
  if (!prev) return;
  prev.onresult = null;
  prev.onerror = null;
  prev.onend = null;
  prev.onnomatch = null;
  try {
    prev.abort();
  } catch {
    /* ignore */
  }
}

export function startVoiceInput(onText: (text: string) => void, onToast?: (msg: string) => void): () => void {
  if (typeof window === 'undefined') {
    onToast?.('Voice input is not supported in this environment — type your request instead.');
    return () => {};
  }
  const w = window as unknown as {
    webkitSpeechRecognition?: new () => BasicSpeechRecognition;
    SpeechRecognition?: new () => BasicSpeechRecognition;
  };
  const SR = w.webkitSpeechRecognition ?? w.SpeechRecognition;
  if (!SR) {
    onToast?.(
      !window.isSecureContext
        ? 'Voice input requires a secure (HTTPS) connection — open the app over HTTPS or localhost.'
        : 'Voice input is not supported in this browser — type your request instead.',
    );
    return () => {};
  }

  stopActiveRecognition();

  let rec: BasicSpeechRecognition;
  try {
    rec = new SR();
  } catch {
    onToast?.('Voice input is unavailable in this browser — type your request instead.');
    return () => {};
  }

  activeRecognition = rec;
  let finished = false;
  const cleanup = () => {
    if (finished) return;
    finished = true;
    rec.onresult = null;
    rec.onerror = null;
    rec.onend = null;
    rec.onnomatch = null;
    if (activeRecognition === rec) activeRecognition = null;
  };

  rec.lang = 'en-IN';
  rec.interimResults = false;
  rec.onresult = (e: any) => {
    const text = e?.results?.[0]?.[0]?.transcript;
    cleanup();
    if (typeof text === 'string' && text.trim()) onText(text.trim());
  };
  rec.onnomatch = () => {
    cleanup();
    onToast?.('Could not make out any speech — try again closer to the mic.');
  };
  rec.onerror = (e: any) => {
    const code = String(e?.error ?? '');
    cleanup();
    if (code === 'aborted') return;
    if (code === 'not-allowed' || code === 'service-not-allowed') {
      onToast?.('Microphone permission denied — allow microphone access in your browser settings and try again.');
    } else if (code === 'audio-capture') {
      onToast?.('No microphone found — check your microphone connection and try again.');
    } else if (code === 'no-speech') {
      onToast?.('No speech detected — try speaking closer to the mic.');
    } else if (code === 'network') {
      onToast?.('Voice recognition network error — check your connection or type your request instead.');
    } else {
      onToast?.('Could not capture voice — check microphone permission.');
    }
  };
  rec.onend = () => {
    cleanup();
  };

  try {
    rec.start();
  } catch {
    cleanup();
    onToast?.('Voice input is unavailable in this browser — type your request instead.');
    return () => {};
  }

  return () => {
    if (finished) return;
    cleanup();
    try {
      rec.abort();
    } catch {
      /* ignore */
    }
  };
}
