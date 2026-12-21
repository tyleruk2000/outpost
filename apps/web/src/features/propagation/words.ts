/** Words the propagation screens and their printed documents share. */

/** A frequency in megahertz as these screens write it: "7.10 MHz", "14.2 MHz" (one place from 10 MHz up). */
export const mhz = (value: number) => `${value.toFixed(value >= 10 ? 1 : 2)} MHz`;
