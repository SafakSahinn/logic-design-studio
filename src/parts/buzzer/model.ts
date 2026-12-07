// The music buzzer's note table (Aşama 0 part, moved into the registry in Aşama 7e-9d): the 16 notes its N0-N3
// inputs choose, shared by its body and the canvas, which plays them.

/** 16-tone chiptune scale (Hz); note 15 is a rest */
export const CHIPTUNE_NOTE_FREQS: Record<number, number> = {
  0: 261.63, // C4 (Do)
  1: 293.66, // D4 (Re)
  2: 329.63, // E4 (Mi)
  3: 349.23, // F4 (Fa)
  4: 392.0, // G4 (Sol)
  5: 440.0, // A4 (La)
  6: 493.88, // B4 (Si)
  7: 523.25, // C5 (high Do)
  8: 587.33, // D5 (high Re)
  9: 659.25, // E5 (high Mi)
  10: 698.46, // F5 (high Fa)
  11: 783.99, // G5 (high Sol)
  12: 880.0, // A5 (high La)
  13: 987.77, // B5 (high Si)
  14: 1046.5, // C6 (treble Do)
  15: 0, // rest (silent)
};

/** Note names the body shows while the buzzer plays (the rest's name comes from the part's texts) */
export const CHIPTUNE_NOTE_NAMES: Record<number, string> = {
  0: 'C4 (Do)',
  1: 'D4 (Re)',
  2: 'E4 (Mi)',
  3: 'F4 (Fa)',
  4: 'G4 (Sol)',
  5: 'A4 (La)',
  6: 'B4 (Si)',
  7: 'C5 (Do)',
  8: 'D5 (Re)',
  9: 'E5 (Mi)',
  10: 'F5 (Fa)',
  11: 'G5 (Sol)',
  12: 'A5 (La)',
  13: 'B5 (Si)',
  14: 'C6',
};
