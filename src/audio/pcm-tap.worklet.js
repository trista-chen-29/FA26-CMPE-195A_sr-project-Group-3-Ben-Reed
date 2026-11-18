// Copies microphone samples off the audio thread in fixed-size blocks for
// live captions. The AudioContext runs at Whisper's 16 kHz, so blocks need no
// further resampling. Channels are averaged to mono.
class PcmTap extends AudioWorkletProcessor {
  constructor(options) {
    super();
    this.size = options.processorOptions.blockSize;
    this.block = new Float32Array(this.size);
    this.offset = 0;
    this.seq = 0;
    this.startSample = 0;
    this.startFrame = 0;
    this.stopped = false;
    this.port.onmessage = ({ data }) => {
      if (data.type !== 'flush' || this.stopped) return;
      this.stopped = true;
      if (this.offset) this.send();
      // FIFO delivery puts every sample before this acknowledgement.
      this.port.postMessage({ type: 'flushed' });
    };
  }

  send() {
    const samples =
      this.offset === this.size ? this.block : this.block.slice(0, this.offset);
    this.port.postMessage(
      {
        type: 'pcm',
        seq: this.seq++,
        startSample: this.startSample,
        startFrame: this.startFrame,
        samples,
      },
      [samples.buffer],
    );
    this.startSample += this.offset;
    this.block = new Float32Array(this.size);
    this.offset = 0;
  }

  process(inputs) {
    if (this.stopped) return false;
    const channels = inputs[0];
    if (!channels?.length) return true;
    const frames = channels[0].length;
    for (let i = 0; i < frames; i++) {
      if (this.offset === 0) this.startFrame = currentFrame + i;
      let sum = 0;
      for (const channel of channels) sum += channel[i];
      this.block[this.offset++] = sum / channels.length;
      if (this.offset === this.size) this.send();
    }
    return true;
  }
}

registerProcessor('pcm-tap', PcmTap);
