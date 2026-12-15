// AudioListener supplies mono, signed 16-bit PCM. Include the sample rate so
// Transcribe's offsets use the same time scale as the recorded pointer.
function encodeWav(chunks, rate) {
  const size = chunks.reduce((total, chunk) => total + chunk.byteLength, 0);
  const bytes = new Uint8Array(44 + size);
  const header = new DataView(bytes.buffer);
  const encoder = new TextEncoder();
  bytes.set(encoder.encode('RIFF'), 0);
  header.setUint32(4, size + 36, true);
  bytes.set(encoder.encode('WAVEfmt '), 8);
  header.setUint32(16, 16, true);
  header.setUint16(20, 1, true);
  header.setUint16(22, 1, true);
  header.setUint32(24, rate, true);
  header.setUint32(28, rate * 2, true);
  header.setUint16(32, 2, true);
  header.setUint16(34, 16, true);
  bytes.set(encoder.encode('data'), 36);
  header.setUint32(40, size, true);
  let offset = 44;
  for (const chunk of chunks) {
    bytes.set(new Uint8Array(chunk), offset);
    offset += chunk.byteLength;
  }
  let binary = '';
  for (let i = 0; i < bytes.length; i += 32768) {
    binary += String.fromCharCode(...bytes.subarray(i, i + 32768));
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
    const loud = Math.sqrt(energy / samples.length) > 0.01 * 32768;
    this.chunks.push(buffer);
    this.duration += ms;
    if (!this.onset) {
      // Keep the lead-in so quiet initial consonants are not clipped.
      while (this.duration > 200) {
        const dropped =
          this.chunks.shift().byteLength / Int16Array.BYTES_PER_ELEMENT;
        this.duration -= (dropped * 1000) / rate;
      }
      if (!loud) return;
      this.onset = {
        origin: performance.now() - this.duration,
        voiced: 0,
        elapsed: 0,
      };
    }
    const onset = this.onset;
    onset.elapsed += ms;
    if (loud) {
      onset.voiced += ms;
      onset.last = this.duration;
    }
    if (!onset.confirmed) {
      // Reject isolated sounds but keep quiet, separated syllables.
      if (loud && onset.elapsed >= 220 && onset.voiced >= 24) {
        onset.confirmed = true;
        this.status('RECORDING', 'Point on "that" and "this".');
      } else if (onset.elapsed >= 600) {
        this.reset();
      }
      return;
    }
    if (this.duration - onset.last > 1100) {
      void this.transcribe(onset.origin, rate);
    } else if (this.duration >= 9800) {
      // The entire phrase must fit in PointingHistory's ten-second window.
      this.stop('Too much continuous sound. Try a quieter room.');
    }
  }

  async transcribe(origin, rate) {
    const request = new AbortController();
    this.pending = request;
    this.status('TRANSCRIBING', 'Checking where you pointed on each word...');
    const signal = AbortSignal.any([
      request.signal,
      AbortSignal.timeout(15000),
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
