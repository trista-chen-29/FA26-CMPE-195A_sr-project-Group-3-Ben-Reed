// Demo only: run this in the development renderer's DevTools Console.
// It replaces the microphone boundary, not recording, inference, IPC or storage.
// Generate .vite/demo-fixture/lecture.wav as described in docs/demo.md first.
void (async () => {
  const decoder = new AudioContext({ sampleRate: 16_000 });
  const response = await fetch('/.vite/demo-fixture/lecture.wav');
  if (!response.ok) {
    await decoder.close();
    throw new Error('Synthetic audio fixture is unavailable.');
  }
  const audio = await decoder.decodeAudioData(await response.arrayBuffer());
  await decoder.close();

  navigator.mediaDevices.getUserMedia = async () => {
    const context = new AudioContext({ sampleRate: 16_000 });
    await context.resume();
    const source = context.createBufferSource();
    source.buffer = audio;
    const destination = context.createMediaStreamDestination();
    source.connect(destination);
    for (const track of destination.stream.getTracks()) {
      const stop = track.stop.bind(track);
      track.stop = () => {
        stop();
        source.stop();
        void context.close();
      };
    }
    source.start();
    return destination.stream;
  };
  console.info('Synthetic demo input ready.');
})();
