// Dictation: the browser's own speech recognition typed into a text box.
// One utterance per recognition session, restarted until stopped: continuous mode repeats or drops words on iOS and
// Android, and every engine ends sessions on its own after silence or a network blip anyway.
// Where there is no Web Speech API (Firefox, Helium) createRecorder records instead and the hub's local Whisper transcribes.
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

// ---------- no speech recognition here: record, let the hub's Whisper transcribe, put the text at the cursor ----------
const MAX_MS = 5 * 60_000; // the hub takes at most 5 minutes (and 25 MB)
export const recorderSupported = (w = globalThis) => !!(w.MediaRecorder && w.navigator?.mediaDevices?.getUserMedia) && w.isSecureContext !== false;

export async function transcribe(blob, url = '/api/transcribe') {
  const r = await fetch(url, { method: 'POST', headers: { 'content-type': blob.type || 'audio/webm' }, body: blob });
  const j = await r.json().catch(() => ({}));
  if (r.ok) return j.text ?? '';
  throw new Error(r.status === 501 ? 'This hub has no Whisper to transcribe with. Run hub doctor on it to see how to add one.'
    : r.status === 413 ? 'That recording is too long. Keep it under 5 minutes.' : j.error || `Transcription failed (${r.status}).`);
}

// Same callbacks as createDictation, plus onBusy(transcribing). Tap to start, tap to stop: stop sends the audio.
export function createRecorder(field, { onText = () => {}, onState = () => {}, onBusy = () => {}, onError = () => {}, upload = transcribe,
  Recorder = globalThis.MediaRecorder, getUserMedia = c => globalThis.navigator.mediaDevices.getUserMedia(c) } = {}) {
  let rec = null, on = false, busy = false, run = 0, cap = 0;
  const setBusy = b => { if (busy !== b) onBusy(busy = b); };
  function insert(text) {
    const v = field.value, i = Math.min(field.selectionEnd ?? v.length, v.length), a = v.slice(0, i), b = v.slice(i);
    const pre = a && !/\s$/.test(a) ? ' ' : '', post = b && !/^\s/.test(b) ? ' ' : '';
    field.value = a + pre + text + post + b;
    const end = i + pre.length + text.length;
    field.setSelectionRange?.(end, end);
    onText();
  }
  async function send(blob, mine) {
    try {
      const text = (await upload(blob)).trim();
      if (mine !== run) return; // cancelled meanwhile
      if (text) insert(text); else onError('Didn’t catch anything. Try again.');
    } catch (err) { if (mine === run) onError(err.message); }
    finally { if (mine === run) setBusy(false); }
  }
  async function start() {
    if (on || busy) return;
    on = true; onState(true);
    const mine = ++run;
    let stream;
    try { stream = await getUserMedia({ audio: true }); } catch (err) {
      if (mine !== run) return;
      on = false; onState(false);
      return onError(err.name === 'NotAllowedError' ? MESSAGES['not-allowed'] : err.name === 'NotFoundError' ? MESSAGES['audio-capture'] : `Dictation couldn’t start: ${err.message}`);
    }
    if (mine !== run) return stream.getTracks().forEach(t => t.stop()); // stopped while the permission prompt was up
    const type = ['audio/webm', 'audio/ogg', 'audio/mp4'].find(t => Recorder.isTypeSupported?.(t));
    const r = rec = new Recorder(stream, type ? { mimeType: type } : {}), chunks = [];
    r.ondataavailable = e => { if (e.data?.size) chunks.push(e.data); };
    r.onstop = () => { stream.getTracks().forEach(t => t.stop()); if (mine === run) send(new Blob(chunks, { type: r.mimeType || type }), mine); };
    try { r.start(); } catch (err) { stream.getTracks().forEach(t => t.stop()); rec = null; on = false; onState(false); return onError(`Dictation couldn’t start: ${err.message}`); }
    cap = setTimeout(() => finish(true), MAX_MS);
  }
  // keep: transcribe what was recorded (a tap on the mic); otherwise drop it (sending, leaving)
  function finish(keep) {
    if (!keep) { run++; setBusy(false); }
    if (!on) return;
    on = false; clearTimeout(cap); onState(false);
    const r = rec; rec = null;
    if (!r) return void run++; // still waiting for the microphone: nothing recorded
    if (keep) setBusy(true);
    try { r.stop(); } catch {}
  }
  return {
    get listening() { return on; },
    start,
    stop: () => finish(true),
    cancel: () => finish(false),
  };
}
