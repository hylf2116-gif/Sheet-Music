import { PDFDocument } from 'pdf-lib';

// Phone photos of a score → one PDF, a page per photo. Done in the browser, so the server still
// only ever receives PDFs. Redrawing also drops what a camera hides in a photo (place, time, phone).

const MAX_SIDE = 2600; // enough for small notes, and still quick to send
const PAGE_WIDTH = 595; // A4, in points

export const isPhoto = (f: File) => /^image\//.test(f.type) || /\.(jpe?g|png|heic|heif|webp)$/i.test(f.name);

async function toJpeg(file: File): Promise<{ bytes: ArrayBuffer; w: number; h: number }> {
  const src = URL.createObjectURL(file);
  try {
    const img = new Image();
    img.src = src;
    await img.decode(); // turned the right way up by the browser
    const scale = Math.min(1, MAX_SIDE / Math.max(img.naturalWidth, img.naturalHeight));
    const canvas = document.createElement('canvas');
    canvas.width = Math.round(img.naturalWidth * scale);
    canvas.height = Math.round(img.naturalHeight * scale);
    const ctx = canvas.getContext('2d')!;
    ctx.fillStyle = '#fff'; // see-through pictures would turn black
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
    const blob = await new Promise<Blob | null>(done => canvas.toBlob(done, 'image/jpeg', 0.86));
    if (!blob) throw new Error('no picture');
    const size = { w: canvas.width, h: canvas.height };
    canvas.width = canvas.height = 0; // phones have little memory for these
    return { bytes: await blob.arrayBuffer(), ...size };
  } finally { URL.revokeObjectURL(src); }
}

export async function photosToPdf(photos: File[], name: string): Promise<File> {
  const pdf = await PDFDocument.create();
  for (const photo of photos) { // one at a time, for memory
    const { bytes, w, h } = await toJpeg(photo);
    const height = PAGE_WIDTH * (h / w);
    pdf.addPage([PAGE_WIDTH, height]).drawImage(await pdf.embedJpg(bytes), { x: 0, y: 0, width: PAGE_WIDTH, height });
  }
  return new File([await pdf.save() as BlobPart], `${name}.pdf`, { type: 'application/pdf' });
}
