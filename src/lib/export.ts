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
  "No.",
  "Date",
  "Merchant",
  "Category",
  "Original amount",
  "Original currency",
  "Tax (original currency)",
  "Exchange rate",
  "Rate date",
  "Rate source",
  "Amount",
  "Report currency",
  "Status",
  "Notes",
  "Corrected by hand",
  "Paid by",
  "File",
];

export type RowStatus = "Counted" | "Counted, review advised" | "Not counted";

export const statusOf = (row: Row): RowStatus => (!row.counted ? "Not counted" : row.flags.length ? "Counted, review advised" : "Counted");

/** Counted receipts first, oldest first; left-out receipts after them. */
export function reportOrder(ledger: Ledger): Row[] {
  const done = ledger.rows.filter((r) => r.receipt.status === "done");
  const key = (r: Row) => r.receipt.fields?.date.value ?? "9999-99-99";
  const byDate = (x: Row, y: Row) => key(x).localeCompare(key(y)) || x.receipt.addedAt - y.receipt.addedAt;
  return [...done.filter((r) => r.counted).sort(byDate), ...done.filter((r) => !r.counted).sort(byDate)];
}

export function rowCells(row: Row, reportCurrency: string, index: number): string[] {
  const f = row.receipt.fields;
  const from = f?.currency.value ?? "";
  const edited = f ? Object.entries(f).filter(([, v]) => v.source === "user").map(([k]) => k) : [];
  return [
    String(index + 1),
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
    statusOf(row),
    row.flags.map((fl) => fl.message).join(" | "),
    edited.join(" "),
    row.receipt.paidBy ?? "",
    row.receipt.fileName,
  ];
}

/**
 * A short title block (what this is, when it was made, the total), then one table: a header
 * row, one row per receipt in date order, and a TOTAL row. The Amount column of the counted
 * rows sums to the TOTAL.
 */
export function toCsv(ledger: Ledger, reportCurrency: string, generated = new Date()): string {
  const rows = reportOrder(ledger);
  const dates = rows.filter((r) => r.counted).map((r) => r.receipt.fields?.date.value).filter((d): d is string => !!d).sort();
  const stamp = generated.toISOString().slice(0, 16).replace("T", " ") + " UTC";
  const title: string[][] = [
    ["Expense report"],
    ["Generated", stamp],
    ["Receipts dated", dates.length ? `${dates[0]} to ${dates.at(-1)}` : "none"],
    ["Report total", minorToDecimal(ledger.totalMinor, reportCurrency), reportCurrency],
    ["Receipts counted", `${ledger.counted} of ${rows.length}`],
    [],
  ];
  const lines = [...title, HEADER, ...rows.map((r, i) => rowCells(r, reportCurrency, i))];
  const total = HEADER.map(() => "");
  total[HEADER.indexOf("Rate source")] = "TOTAL";
  total[HEADER.indexOf("Amount")] = minorToDecimal(ledger.totalMinor, reportCurrency);
  total[HEADER.indexOf("Report currency")] = reportCurrency;
  total[HEADER.indexOf("Status")] = `${ledger.counted} receipts counted`;
  lines.push(total);
  // BOM so Excel opens non-Latin merchant names correctly.
  return "\uFEFF" + lines.map((cells) => cells.map(csvCell).join(",")).join("\r\n") + "\r\n";
}

export function download(name: string, data: BlobPart, type: string): void {
  const url = URL.createObjectURL(new Blob([data], { type }));
  const a = document.createElement("a");
  a.href = url;
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export interface PdfExtras {
  /** Who owes whom, when the report is being split. */
  transfers?: Array<{ from: string; to: string; minor: bigint }>;
}

const INK: [number, number, number] = [16, 20, 58];
const IRIS: [number, number, number] = [74, 65, 224];
const MUTED: [number, number, number] = [96, 102, 140];
const PALE: [number, number, number] = [240, 241, 251];
const GREEN: [number, number, number] = [6, 122, 91];
const AMBER: [number, number, number] = [168, 95, 0];
const ROSE: [number, number, number] = [204, 42, 99];

const shortDate = (iso: string): string => {
  const d = new Date(iso + "T00:00:00Z");
  return Number.isNaN(d.getTime()) ? iso : d.toLocaleDateString("en-GB", { day: "2-digit", month: "short", year: "numeric", timeZone: "UTC" });
};

/**
 * The PDF is the version someone signs off: a summary, the counted receipts in date order
 * with the rate behind every conversion, what was left out and why, and a category breakdown.
 */
export async function toPdf(ledger: Ledger, reportCurrency: string, title: string, extras: PdfExtras = {}): Promise<Blob> {
  const [{ jsPDF }, { default: autoTable }] = await Promise.all([import("jspdf"), import("jspdf-autotable")]);
  const doc = new jsPDF({ orientation: "landscape", unit: "pt", format: "a4" });
  const W = doc.internal.pageSize.getWidth();
  const H = doc.internal.pageSize.getHeight();
  const M = 40;
  const ordered = reportOrder(ledger);
  const counted = ordered.filter((r) => r.counted);
  const left = ordered.filter((r) => !r.counted);
  const review = counted.filter((r) => r.flags.length > 0).length;
  const dates = counted.map((r) => r.receipt.fields?.date.value).filter((d): d is string => !!d).sort();

  // The built-in PDF fonts only cover Latin text. Anything else (Japanese, Hindi, Arabic
  // merchant names) is drawn by the browser onto a canvas and placed in the cell as an image.
  const isWide = (text: string) => /[^\u0000-\u00ff€]/.test(text);
  const plain = (text: string): string => text.replace(/[^\u0000-\u00ff€]/g, "?");
  const drawWide = (text: string, x: number, y: number, maxWidth: number) => {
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
    doc.addImage(canvas.toDataURL("image/png"), "PNG", x, y, Math.min((canvas.width / canvas.height) * h, maxWidth), h);
  };

  // Header band
  doc.setFillColor(...INK);
  doc.rect(0, 0, W, 78, "F");
  doc.setFillColor(...IRIS);
  doc.rect(0, 78, W, 3, "F");
  doc.setTextColor(255);
  doc.setFont("helvetica", "bold");
  doc.setFontSize(22);
  doc.text(title, M, 40);
  doc.setFont("helvetica", "normal");
  doc.setFontSize(10);
  doc.setTextColor(200, 204, 240);
  doc.text(dates.length ? `Receipts dated ${shortDate(dates[0]!)} to ${shortDate(dates.at(-1)!)}` : "No dated receipts", M, 58);
  doc.text(`Generated ${shortDate(new Date().toISOString().slice(0, 10))}`, W - M, 36, { align: "right" });
  doc.text(`Amounts in ${reportCurrency}`, W - M, 52, { align: "right" });
  doc.text("Prepared with Countersign", W - M, 68, { align: "right" });

  // Summary tiles
  const tiles: Array<[string, string, string]> = [
    ["Report total", formatMinor(ledger.totalMinor, reportCurrency), `${counted.length} receipts counted`],
    ["Tax included", formatMinor(ledger.taxMinor, reportCurrency), "as printed on the receipts"],
    ["Review advised", String(review), review === 1 ? "counted receipt has a warning" : "counted receipts have a warning"],
    ["Left out", String(left.length), left.length === 1 ? "receipt not counted" : "receipts not counted"],
  ];
  const gap = 12;
  const tw = (W - 2 * M - gap * 3) / 4;
  tiles.forEach(([label, value, note], i) => {
    const x = M + i * (tw + gap);
    doc.setFillColor(...PALE);
    doc.roundedRect(x, 98, tw, 62, 6, 6, "F");
    doc.setFontSize(8.5);
    doc.setTextColor(...MUTED);
    doc.setFont("helvetica", "normal");
    doc.text(label, x + 12, 114);
    doc.setFontSize(i === 0 ? 17 : 15);
    doc.setTextColor(...INK);
    doc.setFont("helvetica", "bold");
    doc.text(value, x + 12, 136);
    doc.setFont("helvetica", "normal");
    doc.setFontSize(8);
    doc.setTextColor(...MUTED);
    doc.text(note, x + 12, 150);
  });

  /** Prints a section heading, starting a new page first if the table after it would not fit. */
  const heading = (text: string, y: number, rows = 3): number => {
    const needed = Math.min(40 + (rows + 2) * 24, H - 140);
    const top = y + needed > H - 50 ? (doc.addPage(), 50) : y;
    doc.setFont("helvetica", "bold");
    doc.setFontSize(12);
    doc.setTextColor(...INK);
    doc.text(text, M, top);
    return top + 10;
  };
  const lastY = () => (doc as unknown as { lastAutoTable: { finalY: number } }).lastAutoTable.finalY;
  const base = {
    margin: { left: M, right: M, bottom: 46 },
    styles: { fontSize: 8.5, cellPadding: 5, overflow: "linebreak" as const, textColor: INK, lineColor: [222, 224, 240] as [number, number, number], lineWidth: 0.5 },
    headStyles: { fillColor: INK, textColor: 255, fontStyle: "bold" as const, lineWidth: 0 },
    alternateRowStyles: { fillColor: [248, 248, 253] as [number, number, number] },
    footStyles: { fillColor: PALE, textColor: INK, fontStyle: "bold" as const },
    theme: "grid" as const,
  };

  // 1. Counted receipts
  const wide = new Map<string, string>();
  autoTable(doc, {
    ...base,
    startY: heading("Receipts counted in the total", 186, 1),
    rowPageBreak: "avoid",
    head: [["No.", "Date", "Merchant", "Category", "Original amount", "Exchange rate", `Amount (${reportCurrency})`, "Checks"]],
    body: counted.map((row, i) => {
      const f = row.receipt.fields!;
      const from = f.currency.value ?? "";
      const merchant = f.merchant.value ?? row.receipt.fileName;
      if (isWide(merchant)) wide.set(`${i}:2`, merchant);
      const rate = !row.quote ? "" : from === reportCurrency ? "same currency" : `${row.quote.rate} on ${shortDate(row.quote.rateDate)}`;
      return [
        String(i + 1),
        f.date.value ? shortDate(f.date.value) : "",
        isWide(merchant) ? "" : merchant,
        f.category.value ?? "",
        row.originalMinor !== null && from ? formatMinor(row.originalMinor, from) : "",
        rate,
        row.convertedMinor !== null ? formatMinor(row.convertedMinor, reportCurrency, false) : "",
        row.flags.length ? plain(row.flags.map((fl) => fl.message).join(" ")) : "All checks passed",
      ];
    }),
    foot: [["", "", "", "", "", "Total", formatMinor(ledger.totalMinor, reportCurrency, false), `${counted.length} receipts`]],
    columnStyles: { 0: { cellWidth: 28, halign: "right" }, 1: { cellWidth: 62 }, 3: { cellWidth: 72 }, 4: { halign: "right", cellWidth: 84 }, 5: { cellWidth: 104 }, 6: { halign: "right", cellWidth: 78, fontStyle: "bold" }, 7: { cellWidth: 200 } },
    didParseCell: (data) => {
      if (data.section === "body" && data.column.index === 7) data.cell.styles.textColor = data.cell.raw === "All checks passed" ? GREEN : AMBER;
      if (data.section !== "body" && (data.column.index === 4 || data.column.index === 6 || data.column.index === 0)) data.cell.styles.halign = "right";
      if (data.section === "foot" && data.column.index === 5) data.cell.styles.halign = "right";
    },
    didDrawCell: (data) => {
      const text = data.section === "body" ? wide.get(`${data.row.index}:${data.column.index}`) : undefined;
      if (text) drawWide(text, data.cell.x + 5, data.cell.y + 3, data.cell.width - 8);
    },
  });

  // 2. Left out
  if (left.length) {
    const wideLeft = new Map<number, string>();
    autoTable(doc, {
      ...base,
      startY: heading("Left out of the total", lastY() + 30, left.length + 1),
      rowPageBreak: "avoid",
      head: [["Receipt", "File", "Why it was not counted"]],
      body: left.map((row, i) => {
        const name = row.receipt.fields?.merchant.value ?? "Not read";
        if (isWide(name)) wideLeft.set(i, name);
        return [isWide(name) ? "" : name, plain(row.receipt.fileName), plain(row.flags.filter((fl) => fl.severity === "block").map((fl) => fl.message).join(" ") || "Amount could not be converted.")];
      }),
      columnStyles: { 0: { cellWidth: 170 }, 1: { cellWidth: 190 }, 2: { textColor: ROSE } },
      didDrawCell: (data) => {
        const text = data.section === "body" && data.column.index === 0 ? wideLeft.get(data.row.index) : undefined;
        if (text) drawWide(text, data.cell.x + 5, data.cell.y + 3, data.cell.width - 8);
      },
    });
  }

  // 3. By category
  const byCategory = new Map<string, { minor: bigint; count: number }>();
  for (const row of counted) {
    const key = row.receipt.fields?.category.value ?? "Uncategorised";
    const entry = byCategory.get(key) ?? { minor: 0n, count: 0 };
    entry.minor += row.convertedMinor ?? 0n;
    entry.count += 1;
    byCategory.set(key, entry);
  }
  if (byCategory.size) {
    const cats = [...byCategory.entries()].sort((x, y) => (y[1].minor > x[1].minor ? 1 : -1));
    autoTable(doc, {
      ...base,
      startY: heading("Spending by category", lastY() + 30, cats.length + 1),
      pageBreak: "avoid",
      tableWidth: 420,
      head: [["Category", "Receipts", `Amount (${reportCurrency})`, "Share"]],
      body: cats.map(([name, v]) => [name, String(v.count), formatMinor(v.minor, reportCurrency, false), ledger.totalMinor > 0n ? `${(Number((v.minor * 1000n) / ledger.totalMinor) / 10).toFixed(1)}%` : ""]),
      foot: [["Total", String(counted.length), formatMinor(ledger.totalMinor, reportCurrency, false), ""]],
      columnStyles: { 1: { halign: "right" }, 2: { halign: "right" }, 3: { halign: "right" } },
      didParseCell: (data) => {
        if (data.column.index > 0) data.cell.styles.halign = "right";
      },
    });
  }

  // 4. Settling up
  if (extras.transfers?.length) {
    autoTable(doc, {
      ...base,
      startY: heading("Settling up", lastY() + 30, extras.transfers.length),
      pageBreak: "avoid",
      tableWidth: 420,
      head: [["Pays", "Receives", `Amount (${reportCurrency})`]],
      body: extras.transfers.map((t) => [plain(t.from), plain(t.to), formatMinor(t.minor, reportCurrency, false)]),
      columnStyles: { 2: { halign: "right", fontStyle: "bold" } },
      didParseCell: (data) => {
        if (data.column.index === 2) data.cell.styles.halign = "right";
      },
    });
  }

  // Footer on every page
  const pages = doc.getNumberOfPages();
  for (let page = 1; page <= pages; page++) {
    doc.setPage(page);
    doc.setDrawColor(222, 224, 240);
    doc.line(M, H - 34, W - M, H - 34);
    doc.setFont("helvetica", "normal");
    doc.setFontSize(7.5);
    doc.setTextColor(...MUTED);
    doc.text("Amounts were read from the receipts by an AI model and verified in code. Conversions use the daily reference rate (Frankfurter) for each receipt's date.", M, H - 20);
    doc.text(`Page ${page} of ${pages}`, W - M, H - 20, { align: "right" });
  }
  return doc.output("blob");
}
