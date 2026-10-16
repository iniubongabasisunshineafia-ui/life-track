const { PDFDocument, StandardFonts, rgb } = require('pdf-lib');

// A4 in points, with generous margins so it prints cleanly on any printer.
const PAGE = [595.28, 841.89];
const M = 48;
const INK = rgb(0.137, 0.122, 0.227);
const MUTED = rgb(0.416, 0.392, 0.522);
const ACCENT = rgb(0.357, 0.239, 0.816);
const LINE = rgb(0.84, 0.82, 0.93);
const HEAD_BG = rgb(0.925, 0.902, 1);
const STATUS_COLOR = { NORMAL: rgb(0.059, 0.42, 0.275), ELEVATED: rgb(0.541, 0.353, 0.039), CRITICAL: rgb(0.682, 0.165, 0.259) };
const STATUS_TEXT = { NORMAL: 'Normal', ELEVATED: 'Elevated', CRITICAL: 'Critical' };
const TREND = { up: 'Rising', down: 'Falling', flat: 'Steady' };
const METRIC_LABEL = { HEART_RATE: 'Heart rate', BLOOD_PRESSURE: 'Blood pressure', SPO2: 'Oxygen saturation', TEMPERATURE: 'Temperature', WEIGHT: 'Weight' };

const fmt = (v, v2, isBP) => (isBP ? `${v}/${v2}` : String(v));

// Only accept a real IANA zone name, otherwise fall back to UTC.
function resolveZone(tz) {
  if (typeof tz !== 'string' || tz.length > 64 || !/^[A-Za-z0-9_+\-/]+$/.test(tz)) return 'UTC';
  try { new Intl.DateTimeFormat('en', { timeZone: tz }); return tz; } catch { return 'UTC'; }
}

// The built-in PDF fonts only know Western European letters. Rather than crash on a name like
// "Adébáyọ̀" or an emoji, strip accents we can't draw ("ọ" becomes "o") and replace the rest with "?".
function makeSafe(font) {
  const ok = new Set(font.getCharacterSet());
  return (input) => {
    let out = '';
    for (const ch of String(input ?? '').normalize('NFC')) {
      const cp = ch.codePointAt(0);
      if (cp === 9 || cp === 13) { out += ' '; continue; }
      if (cp === 10 || ok.has(cp)) { out += ch; continue; }
      if (/\p{M}/u.test(ch)) continue; // a lone accent mark we can't draw: drop it
      const base = ch.normalize('NFD').replace(/\p{M}/gu, '');
      out += base && [...base].every((c) => ok.has(c.codePointAt(0))) ? base : '?';
    }
    return out;
  };
}

async function buildReportPdf(summary, { timeZone } = {}) {
  const zone = resolveZone(timeZone);
  const pdf = await PDFDocument.create();
  const regular = await pdf.embedFont(StandardFonts.Helvetica);
  const bold = await pdf.embedFont(StandardFonts.HelveticaBold);
  const italic = await pdf.embedFont(StandardFonts.HelveticaOblique);
  const safe = makeSafe(regular);

  const dateTime = (iso) => new Intl.DateTimeFormat('en-GB', { dateStyle: 'medium', timeStyle: 'short', timeZone: zone }).format(new Date(iso));
  const dateOnly = (s) => new Intl.DateTimeFormat('en-GB', { dateStyle: 'medium', timeZone: 'UTC' }).format(new Date(`${String(s).slice(0, 10)}T00:00:00Z`));

  const W = PAGE[0] - M * 2;
  let page, y;
  const newPage = () => { page = pdf.addPage(PAGE); y = PAGE[1] - M; };
  const ensure = (h) => { if (y - h < M + 28) newPage(); }; // keep room for the footer
  newPage();

  // split text into lines no wider than maxW (also honours line breaks, and breaks over-long words)
  const wrap = (text, font, size, maxW) => {
    const lines = [];
    for (const para of safe(text).split('\n')) {
      let line = '';
      for (let word of para.split(' ')) {
        while (font.widthOfTextAtSize(word, size) > maxW) { // a single word wider than the box
          let cut = word.length;
          while (cut > 1 && font.widthOfTextAtSize(word.slice(0, cut), size) > maxW) cut -= 1;
          if (line) { lines.push(line); line = ''; }
          lines.push(word.slice(0, cut)); word = word.slice(cut);
        }
        const trial = line ? `${line} ${word}` : word;
        if (font.widthOfTextAtSize(trial, size) <= maxW) line = trial;
        else { lines.push(line); line = word; }
      }
      lines.push(line);
    }
    return lines;
  };

  const paragraph = (text, { font = regular, size = 10, color = INK, gap = 8, indent = 0, lead = 1.35 } = {}) => {
    const lines = wrap(text, font, size, W - indent);
    for (const l of lines) {
      ensure(size * lead);
      y -= size * lead;
      page.drawText(l, { x: M + indent, y, size, font, color });
    }
    y -= gap;
  };

  const heading = (text) => {
    ensure(40);
    y -= 14;
    page.drawText(safe(text), { x: M, y: (y -= 14), size: 13, font: bold, color: ACCENT });
    y -= 6;
  };

  // columns: relative widths. rows: arrays of string | { text, color }.
  const table = (cols, head, rows) => {
    const total = cols.reduce((a, b) => a + b, 0);
    const widths = cols.map((c) => (c / total) * W);
    const size = 9, lh = 11.5, padX = 5, padY = 5;
    const layout = (cells, font) => {
      const wrapped = cells.map((c, i) => wrap(typeof c === 'object' ? c.text : c, font, size, widths[i] - padX * 2));
      return { wrapped, h: Math.max(...wrapped.map((l) => l.length)) * lh + padY * 2 };
    };
    const drawRow = (cells, { header = false } = {}) => {
      const font = header ? bold : regular;
      const { wrapped, h } = layout(cells, font);
      ensure(h + 2);
      if (header) page.drawRectangle({ x: M, y: y - h, width: W, height: h, color: HEAD_BG });
      let x = M;
      wrapped.forEach((lines, i) => {
        const color = typeof cells[i] === 'object' && cells[i].color ? cells[i].color : INK;
        lines.forEach((l, k) => page.drawText(l, { x: x + padX, y: y - padY - size - k * lh + 2, size, font, color }));
        x += widths[i];
      });
      y -= h;
      page.drawLine({ start: { x: M, y }, end: { x: M + W, y }, thickness: 0.6, color: LINE });
    };
    if (head) {
      // never leave a lonely header at the bottom of a page: start a new page if the first row won't fit under it
      const first = rows.length ? layout(rows[0], regular).h : 0;
      ensure(layout(head, bold).h + first + 2);
      drawRow(head, { header: true });
    }
    rows.forEach((r) => {
      // a row that will not fit starts a new page, and the header row is repeated there
      if (y - layout(r, regular).h - 2 < M + 28) { newPage(); if (head) drawRow(head, { header: true }); }
      drawRow(r);
    });
    y -= 6;
  };

  // ---- content (mirrors the on-screen report) ----
  const s = summary;
  const p = s.patient;
  page.drawText('Life Track health summary', { x: M, y: (y -= 22), size: 20, font: bold, color: INK });
  y -= 6;
  paragraph(`Period ${dateOnly(s.period.from)} to ${dateOnly(s.period.to)}. Generated ${dateTime(s.generatedAt)} (${zone}).`, { color: MUTED, size: 9.5 });

  heading('Patient');
  const nr = 'Not provided';
  table([1, 2.6], null, [
    ['Name', p.fullName || nr], ['Age', p.age != null ? `${p.age} years` : nr], ['Sex', p.sex || nr],
    ['Height', p.heightCm != null ? `${p.heightCm} cm` : nr], ['Weight', p.weightKg != null ? `${p.weightKg} kg` : nr],
    ['Blood group', p.bloodGroup || nr], ['Allergies', p.allergies || nr], ['Conditions', p.conditions || nr], ['Medications', p.medications || nr],
  ].map(([k, v]) => [{ text: k, color: MUTED }, v]));

  heading('Readings summary');
  table([2.2, 1.1, 1.9, 1.6, 1.6, 1, 1.1], ['Metric', 'Readings', 'Average', 'Range', 'Latest', 'Flagged', 'Trend'],
    s.metrics.map((m) => {
      if (!m.count) return [m.label, '0', '-', '-', '-', '-', '-'];
      const bp = m.metric === 'BLOOD_PRESSURE';
      return [m.label, String(m.count), `${m.avg2 != null ? `${m.avg}/${m.avg2}` : m.avg} ${m.unit}`, `${m.min} to ${m.max}`,
        `${fmt(m.latest.value, m.latest.value2, bp)} ${m.unit}`, String(m.flagged), TREND[m.trend] || 'Steady'];
    }));

  if (s.flagged?.length) {
    heading('Flagged readings');
    table([2.2, 2, 1.6, 1.2], ['Date', 'Metric', 'Value', 'Status'], s.flagged.map((f) => [
      dateTime(f.recordedAt), METRIC_LABEL[f.metric] || f.metric, `${fmt(f.value, f.value2, f.metric === 'BLOOD_PRESSURE')} ${f.unit}`,
      { text: STATUS_TEXT[f.status] || f.status, color: STATUS_COLOR[f.status] || INK },
    ]));
  }

  heading('Automatic notes');
  for (const n of s.autoNotes || []) {
    const lines = wrap(n, regular, 10, W - 14);
    ensure(lines.length * 13.5 + 4);
    page.drawText('-', { x: M + 2, y: y - 13.5, size: 10, font: bold, color: ACCENT });
    paragraph(n, { indent: 14, gap: 4 });
  }

  if (s.patientNotes) {
    heading('Notes from the patient');
    paragraph(s.patientNotes);
  }

  y -= 6;
  paragraph(s.disclaimer, { font: italic, size: 9, color: MUTED });

  // footer on every page, once we know how many there are
  const pages = pdf.getPages();
  pages.forEach((pg, i) => {
    const label = `Life Track health summary  |  Page ${i + 1} of ${pages.length}`;
    const w = regular.widthOfTextAtSize(label, 8);
    pg.drawText(label, { x: (PAGE[0] - w) / 2, y: 26, size: 8, font: regular, color: MUTED });
  });

  pdf.setTitle('Life Track health summary');
  pdf.setAuthor('Life Track');
  pdf.setProducer('Life Track');
  pdf.setCreationDate(new Date(s.generatedAt));
  return pdf.save();
}

module.exports = { buildReportPdf, resolveZone, makeSafe };
