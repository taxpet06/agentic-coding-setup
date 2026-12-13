// Dictation: the browser's own speech recognition typed into a text box.
// One utterance per recognition session, restarted until stopped: continuous mode repeats or drops words on iOS and
// Android, and every engine ends sessions on its own after silence or a network blip anyway.
// shortcut: needs the Web Speech API (Safari, Chrome, Edge; not Firefox); a hub-side Whisper fallback is the upgrade if it's ever missing where it's needed.
const MESSAGES = {
  'not-allowed': 'Hub can’t use the microphone. Allow it for this site in your browser or Settings, then try again.',
  'service-not-allowed': 'Dictation is turned off on this device. On iPhone: Settings → General → Keyboard → Enable Dictation.',
  'audio-capture': 'No microphone was found.',
  network: 'Dictation lost its connection to the speech service. Try again.',
  'language-not-supported': 'Dictation doesn’t support this language here.',
};
const IDLE_MS = 20_000; // stop after this long without hearing a word, so a forgotten mic doesn't stay open

export const speechSupported = (w = globalThis) => !!(w.SpeechRecognition || w.webkitSpeechRecognition) && w.isSecureContext !== false;

// field: the textarea. onText(): after each change to field.value. onState(listening). onError(message).
export function createDictation(field, { onText = () => {}, onState = () => {}, onError = () => {}, Recognition = globalThis.SpeechRecognition || globalThis.webkitSpeechRecognition, lang = globalThis.navigator?.language } = {}) {
  let rec = null, on = false, base = '', heard = '', idle = 0, quickEnds = 0, started = 0, netFails = 0;
  const join = (a, b) => (!a || !b || /\s$/.test(a) ? a + b : `${a} ${b}`);
  const write = text => { heard = text; field.value = join(base, text); onText(); };

  function session() {
    const r = rec = new Recognition();
    r.lang = lang || 'en-US'; r.interimResults = true; r.continuous = false; r.maxAlternatives = 1;
    r.onresult = e => {
      if (rec !== r) return;
      // rebuilt from every result each time: engines resend and revise earlier ones
      write([...e.results].map(x => x[0]?.transcript ?? '').join('').trim());
      quickEnds = netFails = 0; armIdle();
    };
    r.onerror = e => {
      if (rec !== r || e.error === 'no-speech' || e.error === 'aborted') return; // silence just restarts; aborted is ours
      if (e.error === 'network' && ++netFails < 3) return; // Edge reports silence and blips as 'network' too; onend retries
      finish(MESSAGES[e.error] ?? `Dictation stopped (${e.error}).`);
    };
    r.onend = () => {
      if (rec !== r || !on) return;
      base = join(base, heard); heard = '';
      // an engine that ends instantly over and over is refusing quietly; don't spin
      if (Date.now() - started >= 600) quickEnds = 0;
      else if (++quickEnds >= 3) return finish('Dictation keeps stopping. Check the microphone and try again.');
      start();
    };
    started = Date.now();
    try { r.start(); } catch (err) { finish(`Dictation couldn’t start: ${err.message}`); }
  }
  function start() { if (on) session(); }
  function armIdle() { clearTimeout(idle); idle = setTimeout(() => on && finish(), IDLE_MS); }
  // keep: leave whatever was heard in the box (a tap on the mic); discard drops a half-heard phrase (sending, leaving)
  function finish(error, keep = true) {
    if (!on) return;
    on = false; clearTimeout(idle);
    const r = rec; rec = null;
    if (r) { r.onresult = r.onerror = r.onend = null; try { keep ? r.stop() : r.abort(); } catch {} }
    if (keep) base = join(base, heard); heard = '';
    onState(false);
    if (error) onError(error);
  }
  return {
    get listening() { return on; },
    start() {
      if (on) return;
      on = true; base = field.value; heard = ''; quickEnds = netFails = 0;
      onState(true); armIdle(); session();
    },
    stop: () => finish(),
    cancel: () => finish(null, false),
  };
}
