import PDFDocument from 'pdfkit';

/**
 * Render plain text into a simple A4 PDF (Fonnte's "ImakePDF" file source), fully in memory —
 * the buffer is base64-encoded and sent as a WhatsApp document, so no temp file ever touches
 * disk. Line breaks in the text are preserved; long text flows onto further pages via pdfkit.
 */
export function renderTextPdf(text: string): Promise<Buffer> {
  return new Promise<Buffer>((resolve, reject) => {
    const doc = new PDFDocument({ size: 'A4', margin: 56 });
    const chunks: Buffer[] = [];
    doc.on('data', (chunk: Buffer) => chunks.push(chunk));
    doc.on('end', () => resolve(Buffer.concat(chunks)));
    doc.on('error', reject);
    doc.fontSize(12).text(text, { align: 'left' });
    doc.end();
  });
}
