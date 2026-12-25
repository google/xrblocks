const LEAD_IN_MS = 200;
const MIN_SPEECH_SPAN_MS = 220;
const MIN_VOICED_MS = 24;
const ONSET_TIMEOUT_MS = 600;
const END_SILENCE_MS = 1_100;
// Calibrate the fixed mic and worklet delay on the input device. AudioContext
// output latency doesn't measure the time it takes PCM to reach this sample.
const delay = Number(new URLSearchParams(location.search).get('micLatencyMs'));
const MIC_LATENCY_MS = delay > 0 && delay <= 200 ? delay : 0;
// Leave room for a final audio chunk within the ten-second pointing history.
const MAX_RECORDING_MS = 9_800 - MIC_LATENCY_MS;
const TRANSCRIPTION_TIMEOUT_MS = 15_000;
const PCM_BYTES = Int16Array.BYTES_PER_ELEMENT;
const MIN_RMS = 0.01 * 32_768; // 1% of signed 16-bit full scale.
const WAV_HEADER_BYTES = 44;
// Limit the number of arguments passed to String.fromCharCode.
const BASE64_CHUNK_BYTES = 32_768;

// AudioListener supplies mono, signed 16-bit PCM. Include the sample rate so
// Transcribe's offsets use the same time scale as the recorded pointer.
function encodeWav(chunks, rate) {
  const size = chunks.reduce((total, chunk) => total + chunk.byteLength, 0);
  const bytes = new Uint8Array(WAV_HEADER_BYTES + size);
  const header = new DataView(bytes.buffer);
  const encoder = new TextEncoder();
  bytes.set(encoder.encode('RIFF'), 0);
  header.setUint32(4, bytes.length - 8, true);
  bytes.set(encoder.encode('WAVEfmt '), 8);
  header.setUint32(16, 16, true);
  header.setUint16(20, 1, true);
  header.setUint16(22, 1, true);
  header.setUint32(24, rate, true);
  header.setUint32(28, rate * PCM_BYTES, true);
  header.setUint16(32, PCM_BYTES, true);
  header.setUint16(34, PCM_BYTES * 8, true);
  bytes.set(encoder.encode('data'), 36);
  header.setUint32(40, size, true);
  let offset = WAV_HEADER_BYTES;
  for (const chunk of chunks) {
    bytes.set(new Uint8Array(chunk), offset);
    offset += chunk.byteLength;
  }
  let binary = '';
  for (let i = 0; i < bytes.length; i += BASE64_CHUNK_BYTES) {
    binary += String.fromCharCode(...bytes.subarray(i, i + BASE64_CHUNK_BYTES));
  }
  return btoa(binary);
}

function milliseconds(offset) {
  if (!/^\d+(?:\.\d+)?s$/.test(offset)) return NaN;
  return Number(offset.slice(0, -1)) * 1000;
}

function references(response, duration) {
  const parts = (response.steps ?? [])
    .filter((step) => step.type === 'model_output')
    .flatMap((step) => step.content ?? [])
    .filter((part) => part.type === 'text');
  const text = parts
    .map((part) => part.text)
    .join(' ')
    .trim()
    .replace(/\s+/g, ' ');
  if (
    response.status !== 'completed' ||
    !/^make that the same colou?r as this[.!]?$/i.test(text)
  ) {
    return {error: 'Say the full phrase shown above.'};
  }
  const words = parts
    .flatMap((part) => part.annotations ?? [])
    .filter(
      (a) =>
        a.type === 'word_info' && /^(that|this)[.!]?$/i.test(a.text?.trim())
    );
  const [thatWord, thisWord] = words;
  const thatStart = milliseconds(thatWord?.start_offset);
  const thatEnd = milliseconds(thatWord?.end_offset);
  const thisStart = milliseconds(thisWord?.start_offset);
  const thisEnd = milliseconds(thisWord?.end_offset);
  if (
    words.length !== 2 ||
    !/^that$/i.test(thatWord.text.trim()) ||
    !/^this[.!]?$/i.test(thisWord.text.trim()) ||
    !(
      0 <= thatStart &&
      thatStart < thatEnd &&
      thatEnd <= thisStart &&
      thisStart < thisEnd &&
      thisEnd <= duration
    )
  ) {
    return {error: 'Missing word timing. Please repeat the phrase.'};
  }
  return {thatStart, thatEnd, thisStart, thisEnd};
}

export class Speech {
  constructor(client, sound, status, match) {
    this.client = client;
    this.sound = sound;
    this.status = status;
    this.match = match;
    this.reset();
  }

  reset() {
    this.pending?.abort();
    this.pending = undefined;
    this.chunks = [];
    this.duration = 0;
    this.onset = undefined;
  }

  audio(buffer) {
    if (this.pending) return;
    const samples = new Int16Array(buffer);
    const rate = this.sound.getRecordingSampleRate();
    const ms = (samples.length * 1000) / rate;
    let energy = 0;
    for (const value of samples) energy += value * value;
    const loud = Math.sqrt(energy / samples.length) > MIN_RMS;
    this.chunks.push(buffer);
    this.duration += ms;
    if (!this.onset) {
      // Keep the lead-in so quiet initial consonants are not clipped.
      while (this.duration > LEAD_IN_MS) {
        const dropped = this.chunks.shift().byteLength / PCM_BYTES;
        this.duration -= (dropped * 1000) / rate;
      }
      if (!loud) return;
      this.onset = {
        origin: Infinity,
        voiced: 0,
        elapsed: 0,
      };
    }
    const onset = this.onset;
    // A busy frame can delay delivery of the first loud chunk.
    onset.origin = Math.min(onset.origin, performance.now() - this.duration);
    onset.elapsed += ms;
    if (loud) {
      onset.voiced += ms;
      onset.last = this.duration;
    }
    if (!onset.confirmed) {
      // Reject isolated sounds but keep quiet, separated syllables.
      if (
        loud &&
        onset.elapsed >= MIN_SPEECH_SPAN_MS &&
        onset.voiced >= MIN_VOICED_MS
      ) {
        onset.confirmed = true;
        this.status('RECORDING');
      } else if (onset.elapsed >= ONSET_TIMEOUT_MS) {
        this.reset();
      }
      return;
    }
    const atLimit = this.duration >= MAX_RECORDING_MS;
    if (this.duration - onset.last > END_SILENCE_MS || (atLimit && !loud)) {
      void this.transcribe(onset.origin - MIC_LATENCY_MS, rate);
    } else if (atLimit) {
      this.stop('Recording too long. Start mic and try a shorter phrase.');
    }
  }

  async transcribe(origin, rate) {
    const request = new AbortController();
    this.pending = request;
    this.status('TRANSCRIBING', 'Checking where you pointed on each word...');
    const signal = AbortSignal.any([
      request.signal,
      AbortSignal.timeout(TRANSCRIPTION_TIMEOUT_MS),
    ]);
    const data = encodeWav(this.chunks, rate);
    this.chunks = [];
    let response;
    try {
      response = await this.client.interactions.create(
        {
          api_version: 'v1beta',
          model: 'gemini-transcribe-1',
          input: [{type: 'audio', data, mime_type: 'audio/wav'}],
          generation_config: {
            transcription_config: {
              mode: {type: 'verbatim', timestamp_granularities: ['word']},
            },
          },
          store: false,
        },
        {signal}
      );
      signal.throwIfAborted();
    } catch (error) {
      if (request.signal.aborted) return;
      // Provider errors can contain request details. Don't log audio or keys.
      this.stop(
        signal.aborted
          ? 'Transcription timed out. Start mic to retry.'
          : `Transcription failed${error?.status ? ` (${error.status})` : ''}. Check key and model access.`
      );
      return;
    }
    const refs = references(response, this.duration);
    this.pending = undefined;
    this.reset();
    this.status('LISTENING', refs.error ?? this.match(origin, refs));
  }

  stop(reason) {
    this.reset();
    this.sound.disableAudio();
    this.status('MIC OFF', reason);
  }
}
