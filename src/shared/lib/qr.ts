import QRCode from 'qrcode';

// The QR encodes ONLY the ticket code (e.g. "CDM-7K3P-9QX2-M4TA-H8C2"), so any
// phone QR app shows the same code and no personal data is embedded.
const OPTIONS = {
  errorCorrectionLevel: 'M' as const,
  margin: 2,
  color: { dark: '#0f1b2d', light: '#ffffff' },
};

export function qrSvg(text: string): Promise<string> {
  return QRCode.toString(text, { ...OPTIONS, type: 'svg' });
}

export function qrPngBuffer(text: string, width = 360): Promise<Buffer> {
  return QRCode.toBuffer(text, { ...OPTIONS, type: 'png', width });
}
