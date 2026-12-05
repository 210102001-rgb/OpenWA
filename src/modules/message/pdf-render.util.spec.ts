import { renderTextPdf } from './pdf-render.util';

describe('renderTextPdf', () => {
  it('renders a valid PDF buffer in memory', async () => {
    const pdf = await renderTextPdf('Halo Budi, tagihan anda Rp150.000');
    expect(pdf.subarray(0, 5).toString('latin1')).toBe('%PDF-');
    expect(pdf.length).toBeGreaterThan(500);
    expect(pdf.toString('latin1')).toContain('%%EOF');
  });

  it('produces different output for different text', async () => {
    const a = await renderTextPdf('Satu');
    const b = await renderTextPdf('Dua');
    expect(a.equals(b)).toBe(false);
  });

  it('handles multiline and long text without throwing', async () => {
    const long = Array.from({ length: 200 }, (_, i) => `Baris ${i + 1}: isi dokumen`).join('\n');
    const pdf = await renderTextPdf(long);
    expect(pdf.subarray(0, 5).toString('latin1')).toBe('%PDF-');
  });

  it('handles empty text', async () => {
    const pdf = await renderTextPdf('');
    expect(pdf.subarray(0, 5).toString('latin1')).toBe('%PDF-');
  });
});
