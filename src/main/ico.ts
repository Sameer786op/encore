// A Windows .ico file from PNG pictures. Windows has read PNGs inside icons since Vista, so each
// size goes in as it is: a 6-byte header, a 16-byte entry per picture, then the pictures.

export interface IcoImage {
  /** width and height in pixels, at most 256 */
  size: number;
  png: Uint8Array;
}

export function encodeIco(images: IcoImage[]): Buffer {
  if (images.length === 0) throw new Error("An icon needs at least one picture");
  const sorted = [...images].sort((a, b) => a.size - b.size);
  const header = Buffer.alloc(6 + 16 * sorted.length);
  header.writeUInt16LE(0, 0);
  header.writeUInt16LE(1, 2); // 1 is an icon (2 would be a cursor)
  header.writeUInt16LE(sorted.length, 4);
  let offset = header.length;
  sorted.forEach((image, i) => {
    if (!Number.isInteger(image.size) || image.size < 1 || image.size > 256) throw new Error(`An icon picture can't be ${image.size} pixels`);
    const at = 6 + i * 16;
    // 0 stands for 256
    header.writeUInt8(image.size === 256 ? 0 : image.size, at);
    header.writeUInt8(image.size === 256 ? 0 : image.size, at + 1);
    header.writeUInt8(0, at + 2); // no palette
    header.writeUInt8(0, at + 3);
    header.writeUInt16LE(1, at + 4); // colour planes
    header.writeUInt16LE(32, at + 6); // bits per pixel
    header.writeUInt32LE(image.png.length, at + 8);
    header.writeUInt32LE(offset, at + 12);
    offset += image.png.length;
  });
  return Buffer.concat([header, ...sorted.map((image) => Buffer.from(image.png))]);
}
