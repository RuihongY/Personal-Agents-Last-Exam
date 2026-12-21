'use strict';
// Minimal deterministic PDF 1.4 writer: one Letter page, Helvetica text only,
// no creation date or random IDs, so the same input always gives the same bytes.

function ascii(text) {
  return String(text)
    .replace(/[–—]/g, '-')
    .replace(/[‘’]/g, "'")
    .replace(/[“”]/g, '"')
    .normalize('NFKD')
    .replace(/[^\x20-\x7e]/g, '');
}

const escape = (text) => ascii(text).replace(/\\/g, '\\\\').replace(/\(/g, '\\(').replace(/\)/g, '\\)');

// rows: [{ text, size = 10, bold = false, x = 54, gap = size + 4, right }]
// A row with `right` also prints that text right-aligned on the same line.
function render(rows) {
  const ops = [];
  let y = 742;
  for (const row of rows) {
    const size = row.size || 10;
    const font = row.bold ? 'F2' : 'F1';
    y -= row.gap === undefined ? size + 4 : row.gap;
    if (y < 40) break;
    if (row.text) ops.push('BT /' + font + ' ' + size + ' Tf ' + (row.x || 54) + ' ' + y + ' Td (' + escape(row.text) + ') Tj ET');
    if (row.right !== undefined) {
      // Helvetica digits are 0.556 em wide; right-align amounts by estimate.
      const width = Math.round(ascii(row.right).length * size * 0.556);
      ops.push('BT /' + font + ' ' + size + ' Tf ' + (558 - width) + ' ' + y + ' Td (' + escape(row.right) + ') Tj ET');
    }
    if (row.rule) ops.push('0.6 w 54 ' + (y - 6) + ' m 558 ' + (y - 6) + ' l S');
  }
  const stream = ops.join('\n');
  const objects = [
    '<< /Type /Catalog /Pages 2 0 R >>',
    '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 4 0 R /F2 5 0 R >> >> /Contents 6 0 R >>',
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>',
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold /Encoding /WinAnsiEncoding >>',
    '<< /Length ' + Buffer.byteLength(stream, 'latin1') + ' >>\nstream\n' + stream + '\nendstream',
  ];
  let out = '%PDF-1.4\n';
  const offsets = [];
  objects.forEach((body, i) => {
    offsets.push(Buffer.byteLength(out, 'latin1'));
    out += (i + 1) + ' 0 obj\n' + body + '\nendobj\n';
  });
  const xref = Buffer.byteLength(out, 'latin1');
  out += 'xref\n0 ' + (objects.length + 1) + '\n0000000000 65535 f \n';
  for (const o of offsets) out += String(o).padStart(10, '0') + ' 00000 n \n';
  out += 'trailer\n<< /Size ' + (objects.length + 1) + ' /Root 1 0 R >>\nstartxref\n' + xref + '\n%%EOF\n';
  return Buffer.from(out, 'latin1');
}

module.exports = { render, ascii };
