// The Fynder mark: a black magnifier on yellow. Drawn in code so it stays sharp at any size.
export const LOGO_YELLOW = '#FFEA71';
/** The magnifier, on a 727.34 square. */
export const LOGO_PATH =
  'M502.29 193.73C408.36 123.41 275.2 142.55 204.88 236.48C140.14 322.99 151.25 442.76 226.81 516.09L185.18 565.71L229.72 603.1L273.81 550.58C364.95 600.2 481.04 576.59 545.05 491.09C615.37 397.16 596.23 264.05 502.3 193.73H502.29ZM300.37 518.89C290.44 514.2 280.89 508.45 271.79 501.65C264.98 496.51 258.62 490.99 252.81 485.07C195.05 426.58 186.79 332.09 237.13 264.28L373.64 365.58L508.48 469.05C459.09 533.46 371.13 552.6 300.36 518.89H300.37Z';
const BOX = 727.34;

/** The logo as an SVG: yellow tile (rounded by `radius`, a share of the size) with the black mark. */
export function logoSvg(size: number, radius = 0.22): string {
  const r = BOX * radius;
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}" viewBox="0 0 ${BOX} ${BOX}"><rect width="${BOX}" height="${BOX}" rx="${r}" fill="${LOGO_YELLOW}"/><path d="${LOGO_PATH}" fill="#000"/></svg>`;
}

/** Draw the logo tile on a canvas, top-left at x, y. */
export function drawLogo(c: CanvasRenderingContext2D, x: number, y: number, size: number, radius = 0.22): void {
  c.save();
  c.fillStyle = LOGO_YELLOW;
  c.beginPath();
  c.roundRect(x, y, size, size, size * radius);
  c.fill();
  c.translate(x, y);
  c.scale(size / BOX, size / BOX);
  c.fillStyle = '#000';
  c.fill(new Path2D(LOGO_PATH));
  c.restore();
}
