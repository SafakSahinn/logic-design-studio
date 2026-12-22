// Canvas pixel words for the pixel screens (pixelScreen.tsx)

/** 0xRRGGBB as an opaque canvas pixel word (ImageData is RGBA in memory, little endian: 0xAABBGGRR) */
export const pixelWord = (rgb: number): number => (0xff000000 | ((rgb & 0xff) << 16) | (rgb & 0xff00) | ((rgb >> 16) & 0xff)) >>> 0;
