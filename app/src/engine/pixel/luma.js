// Luma weights, apart from image.js so that blur.js (used by the canvas renderer at start) does not bring the image helpers along.

/** Luma weight of red (Rec. 601, applied to gamma-encoded sRGB values). */
export const LUMA_R = 0.299;
/** Luma weight of green (Rec. 601, applied to gamma-encoded sRGB values). */
export const LUMA_G = 0.587;
/** Luma weight of blue (Rec. 601, applied to gamma-encoded sRGB values). */
export const LUMA_B = 0.114;
