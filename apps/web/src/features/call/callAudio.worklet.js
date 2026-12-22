const RATE = 24000;
const FRAME = 480;
const MOST_QUEUED = RATE * 0.6;
const REPORT_EVERY = 0.05;
const LONGEST_GAP = RATE * 0.5;
const SILENCE = new Float32Array(128);

const loudness = (sum, count) => (count ? Math.sqrt(sum / count) : 0);

class Mic extends AudioWorkletProcessor {
  frame = new Int16Array(FRAME);
  filled = 0;
  sum = 0;
  last = 0;
  smooth = 0;
  next = 0;

  process([input]) {
    const samples = input?.[0] ?? SILENCE;
    const step = sampleRate / RATE;
    for (const sample of samples) {
      const smooth = step > 1 ? (sample + this.last) / 2 : sample;
      while (this.next <= 1) {
        this.push(this.smooth + (smooth - this.smooth) * this.next);
        this.next += step;
      }
      this.next -= 1;
      this.last = sample;
      this.smooth = smooth;
    }
    return true;
  }

  push(sample) {
    this.sum += sample * sample;
    this.frame[this.filled++] = Math.max(-1, Math.min(1, sample)) * 32767;
    if (this.filled < FRAME) return;
    this.port.postMessage({ pcm: this.frame.buffer, level: loudness(this.sum, FRAME) }, [this.frame.buffer]);
    this.frame = new Int16Array(FRAME);
    this.filled = 0;
    this.sum = 0;
  }
}

class Speaker extends AudioWorkletProcessor {
  queue = [];
  queued = 0;
  head = 0;
  between = 0;
  before = 0;
  current = 0;
  position = 0;
  sum = 0;
  count = 0;
  dry = 0;
  gaps = 0;
  dropped = 0;
  reportAt = 0;

  constructor() {
    super();
    this.port.onmessage = ({ data }) => {
      if (data === "flush") {
        this.queue = [];
        this.queued = 0;
        this.head = 0;
        this.dry = 0;
        return;
      }
      const pcm = new Int16Array(data.pcm);
      this.queue.push({ pcm, position: data.position });
      this.queued += pcm.length;
      while (this.queued > MOST_QUEUED && this.queue.length > 1) {
        this.queued -= this.queue.shift().pcm.length - this.head;
        this.head = 0;
        this.dropped++;
      }
    };
  }

  take() {
    const chunk = this.queue[0];
    if (!chunk) {
      if (this.dry || this.current) this.dry++;
      return 0;
    }
    if (this.dry && this.dry < LONGEST_GAP) this.gaps++;
    this.dry = 0;
    const sample = chunk.pcm[this.head++] / 32768;
    this.queued--;
    if (this.head === chunk.pcm.length) {
      this.queue.shift();
      this.head = 0;
      this.position = chunk.position;
    }
    return sample;
  }

  process(_inputs, [output]) {
    const [out] = output;
    const step = RATE / sampleRate;
    for (let i = 0; i < out.length; i++) {
      this.between += step;
      while (this.between >= 1) {
        this.before = this.current;
        this.current = this.take();
        this.between -= 1;
      }
      out[i] = this.before + (this.current - this.before) * this.between;
      this.sum += out[i] * out[i];
    }
    this.count += out.length;
    for (const channel of output) if (channel !== out) channel.set(out);
    if (currentTime >= this.reportAt) {
      this.reportAt = currentTime + REPORT_EVERY;
      const { position, gaps, dropped } = this;
      this.port.postMessage({ position, level: loudness(this.sum, this.count), gaps, dropped });
      this.sum = 0;
      this.count = 0;
    }
    return true;
  }
}

registerProcessor("call-mic", Mic);
registerProcessor("call-speaker", Speaker);
