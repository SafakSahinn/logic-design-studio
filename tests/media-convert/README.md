# Media converter checks

`npm run test:media-convert` (from the repo root) bundles `convert.ts` with rolldown and checks the media converters
of `src/mediaConvert` on synthetic inputs:

1. image: fit rectangles (stretch / keep with a border / crop), area resizing, quantizing to every colour format
   (decoded colours match the RGB video part's colour models), Floyd-Steinberg keeping the mean colour;
2. packing: a gradient's packed words exactly (nibbles, bytes, 32-bit words, both orders), values split over narrow
   words, row padding, and unpacking as the inverse;
3. PCM audio: mono mix, trim, resampling (a 440 Hz sine keeps its zero crossings), normalizing, unsigned quantizing;
4. buzzer notes: a sine at each of the 15 buzzer notes (C4..C6) at 8 / 22.05 / 44.1 kHz tracks as that note for
   every frame, a square wave finds its fundamental, octave folding, rests in silence, the event merging and the
   note words `(frames << 4) | note` with the closing 0 word;
5. file writers: "v2.0 raw" and plain hex read back through the app's own importer (`rawTextToMem`), C arrays,
   and loading into a ROM (the rest of the contents kept, words cut at the memory's size);
6. the en / tr dictionaries have the same keys and hold every key the window uses.

It prints `media-convert: N/N checks passed` and exits with code 1 on a failure.

`node tests/media-convert/gui.mjs [--port=9381]` is a click check in the production desktop build (`npm run build`
first): on a fresh profile and its own debugging port it opens the window from the Tools menu on the RV32I game
console preset, converts a generated BMP gradient and loads it into the ROM, converts a generated WAV to PCM and to
buzzer notes, and prints what the window shows as JSON (screenshots in `OUT_DIR`, default `%TEMP%/lds-media-convert-gui`).
