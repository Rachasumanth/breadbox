export function startVoiceInput(onText: (text: string) => void, onToast?: (msg: string) => void): void {
  const w = window as unknown as { webkitSpeechRecognition?: new () => any; SpeechRecognition?: new () => any };
  const SR = w.webkitSpeechRecognition ?? w.SpeechRecognition;
  if (!SR) {
    onToast?.('Voice input is not supported in this browser — type your request instead.');
    return;
  }
  try {
    const rec = new SR();
    rec.lang = 'en-IN';
    rec.interimResults = false;
    rec.onresult = (e: any) => {
      const text = e.results?.[0]?.[0]?.transcript;
      if (text) onText(String(text));
    };
    rec.onerror = () => onToast?.('Could not capture voice — check microphone permission.');
    rec.start();
  } catch {
    onToast?.('Voice input is unavailable in this browser.');
  }
}
