import { formatMinor, minorToDecimal } from "./money";
import type { Ledger, Row } from "./ledger";

/**
 * Report export. The CSV is the audit trail: each row carries the original amount, the
 * exchange rate, the date and source of that rate, and the converted amount, so anyone can
 * redo the arithmetic by hand.
 */

/** Spreadsheet apps execute cells starting with = + - @; a leading apostrophe makes them text. */
export function csvCell(value: string): string {
  // A plain negative number (a refund) is data, not a formula, and must stay summable.
  const formulaLike = /^[=+\-@\t\r]/.test(value) && !/^-\d+(\.\d+)?$/.test(value);
  const safe = formulaLike ? `'${value}` : value;
  return /[",\n\r]/.test(safe) ? `"${safe.replace(/"/g, '""')}"` : safe;
}

const HEADER = [
  "Date",
  "Merchant",
  "Category",
  "Original amount",
  "Currency",
  "Tax (original)",
  "Rate",
  "Rate date",
  "Rate source",
  "Amount",
  "Report currency",
  "Counted in total",
  "Flags",
  "Corrected by hand",
  "Paid by",
  "File",
];

export function rowCells(row: Row, reportCurrency: string): string[] {
  const f = row.receipt.fields;
  const from = f?.currency.value ?? "";
  const edited = f ? Object.entries(f).filter(([, v]) => v.source === "user").map(([k]) => k) : [];
  return [
    f?.date.value ?? "",
    f?.merchant.value ?? "",
    f?.category.value ?? "",
    row.originalMinor !== null && from ? minorToDecimal(row.originalMinor, from) : "",
    from,
    f?.tax.value ?? "",
    row.quote?.rate ?? "",
    row.quote?.rateDate ?? "",
    row.quote?.source ?? "",
    row.convertedMinor !== null ? minorToDecimal(row.convertedMinor, reportCurrency) : "",
    reportCurrency,
    row.counted ? "yes" : "no",
    row.flags.map((fl) => fl.message).join(" | "),
    edited.join(" "),
    row.receipt.paidBy ?? "",
    row.receipt.fileName,
  ];
}

export function toCsv(ledger: Ledger, reportCurrency: string): string {
  const done = ledger.rows.filter((r) => r.receipt.status === "done");
  const lines = [HEADER, ...done.map((r) => rowCells(r, reportCurrency))];
  lines.push([]);
  lines.push(["", "", "", "", "", "", "", "", "TOTAL", minorToDecimal(ledger.totalMinor, reportCurrency), reportCurrency, `${ledger.counted} receipts`]);
  // BOM so Excel opens non-Latin merchant names correctly.
  return "﻿" + lines.map((cells) => cells.map(csvCell).join(",")).join("\r\n") + "\r\n";
}

export function download(name: string, data: BlobPart, type: string): void {
  const url = URL.createObjectURL(new Blob([data], { type }));
  const a = document.createElement("a");
  a.href = url;
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export async function toPdf(ledger: Ledger, reportCurrency: string, title: string): Promise<Blob> {
  const [{ jsPDF }, { default: autoTable }] = await Promise.all([import("jspdf"), import("jspdf-autotable")]);
  const doc = new jsPDF({ orientation: "landscape", unit: "pt", format: "a4" });
  const done = ledger.rows.filter((r) => r.receipt.status === "done");

  doc.setFontSize(18);
  doc.text(title, 40, 46);
  doc.setFontSize(10);
  doc.setTextColor(90);
  doc.text(
    `${ledger.counted} of ${done.length} receipts counted. Total ${formatMinor(ledger.totalMinor, reportCurrency)}, of which tax ${formatMinor(ledger.taxMinor, reportCurrency)}.`,
    40,
    64,
  );

  // The built-in PDF fonts only cover Latin text. Anything else (Japanese, Hindi, Arabic
  // merchant names) is drawn by the browser onto a canvas and placed in the cell as an image.
  const wide = new Map<string, string>();
  const latin = (text: string, row: number, col: number): string => {
    if (!/[^\u0000-\u00ff€]/.test(text)) return text;
    wide.set(`${row}:${col}`, text);
    return "";
  };
  const plain = (text: string): string => text.replace(/[^\u0000-\u00ff€]/g, "?");

  autoTable(doc, {
    startY: 82,
    didDrawCell: (data) => {
      const text = data.section === "body" ? wide.get(`${data.row.index}:${data.column.index}`) : undefined;
      if (!text) return;
      const canvas = document.createElement("canvas");
      const ctx = canvas.getContext("2d");
      if (!ctx) return;
      const font = "32px system-ui, sans-serif";
      ctx.font = font;
      canvas.width = Math.ceil(ctx.measureText(text).width) + 4;
      canvas.height = 44;
      ctx.font = font;
      ctx.fillStyle = "#141414";
      ctx.textBaseline = "middle";
      ctx.fillText(text, 2, 22);
      const h = 11;
      const w = Math.min((canvas.width / canvas.height) * h, data.cell.width - 8);
      doc.addImage(canvas.toDataURL("image/png"), "PNG", data.cell.x + 5, data.cell.y + 3, w, h);
    },
    head: [["Date", "Merchant", "Category", "Original", "Rate (date, source)", `Amount (${reportCurrency})`, "Notes"]],
    body: done.map((row, index) => {
      const f = row.receipt.fields;
      const from = f?.currency.value ?? "";
      return [
        f?.date.value ?? "",
        latin(f?.merchant.value ?? row.receipt.fileName, index, 1),
        f?.category.value ?? "",
        row.originalMinor !== null && from ? formatMinor(row.originalMinor, from) : "",
        row.quote ? `${row.quote.rate} (${row.quote.rateDate}, ${row.quote.source})` : "",
        row.counted && row.convertedMinor !== null ? formatMinor(row.convertedMinor, reportCurrency, false) : "not counted",
        plain(row.flags.map((fl) => fl.message).join(" ")),
      ];
    }),
    foot: [["", "", "", "", "Total", formatMinor(ledger.totalMinor, reportCurrency, false), ""]],
    styles: { fontSize: 8, cellPadding: 5, overflow: "linebreak" },
    headStyles: { fillColor: [23, 28, 68] },
    footStyles: { fillColor: [236, 235, 250], textColor: 20, fontStyle: "bold" },
    columnStyles: { 5: { halign: "right" }, 6: { cellWidth: 220 } },
  });

  doc.setFontSize(8);
  doc.setTextColor(120);
  doc.text(
    "Amounts were read by an AI model and checked in code. Conversions use the dated reference rate shown on each row.",
    40,
    doc.internal.pageSize.getHeight() - 24,
  );
  return doc.output("blob");
}
