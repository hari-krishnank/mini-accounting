// CSV / XLSX download of a report table (SPEC.md §13). A table is
// { filename, title, columns: [{ header, type: 'text' | 'money', width }], rows: [[...]] }
// with money as decimal strings, exactly as the JSON report returns them.
import ExcelJS from 'exceljs';

// A text cell starting with one of these is run as a formula by Excel / Sheets (CSV injection).
const FORMULA_START = /^[=+\-@\t\r]/;
const safeText = (v) => (typeof v === 'string' && FORMULA_START.test(v) ? `'${v}` : (v ?? ''));
const csvCell = (v) => {
  const s = String(v ?? '');
  return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
};
const cell = (column, v) => (column.type === 'money' ? (v ?? '') : safeText(v));

function attachment(res, filename, contentType) {
  res.setHeader('Content-Type', contentType);
  res.setHeader('Content-Disposition', `attachment; filename="${filename.replace(/[^\w.-]/g, '_')}"`);
  res.setHeader('Cache-Control', 'no-store');
}

export async function sendTable(res, format, { filename, title, columns, rows }) {
  if (format === 'csv') {
    const lines = [columns.map((c) => c.header), ...rows.map((r) => r.map((v, i) => cell(columns[i], v)))];
    attachment(res, `${filename}.csv`, 'text/csv; charset=utf-8');
    // The BOM makes Excel read the file as UTF-8.
    return res.send(`\uFEFF${lines.map((r) => r.map(csvCell).join(',')).join('\r\n')}\r\n`);
  }

  const wb = new ExcelJS.Workbook();
  const ws = wb.addWorksheet(title.replace(/[\\/?*[\]:]/g, ' ').slice(0, 31));
  ws.addRow([title]).font = { bold: true, size: 13 };
  ws.addRow([]);
  ws.addRow(columns.map((c) => c.header)).font = { bold: true };
  for (const r of rows) {
    // Money becomes a real number cell (2 decimals, so exact as a double) so the sheet can add it up.
    ws.addRow(
      r.map((v, i) =>
        columns[i].type === 'money' ? (v === '' || v == null ? null : Number(v)) : safeText(v),
      ),
    );
  }
  columns.forEach((c, i) => {
    const col = ws.getColumn(i + 1);
    col.width = c.width ?? 14;
    if (c.type === 'money') col.numFmt = '#,##0.00';
  });
  attachment(res, `${filename}.xlsx`, 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
  return res.send(Buffer.from(await wb.xlsx.writeBuffer()));
}
