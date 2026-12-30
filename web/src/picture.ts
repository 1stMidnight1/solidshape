/** A canvas as a small file. Safari writes no WebP, so there it is a JPEG on white. */
export async function pictureOf(canvas: HTMLCanvasElement, quality: number): Promise<Blob | null> {
  const made = (from: HTMLCanvasElement, type: string) => new Promise<Blob | null>((r) => from.toBlob(r, type, quality));
  const webp = await made(canvas, 'image/webp');
  if (webp?.type === 'image/webp') return webp;
  const flat = Object.assign(document.createElement('canvas'), { width: canvas.width, height: canvas.height });
  const g = flat.getContext('2d')!;
  g.fillStyle = '#fff';
  g.fillRect(0, 0, flat.width, flat.height);
  g.drawImage(canvas, 0, 0);
  return made(flat, 'image/jpeg');
}
