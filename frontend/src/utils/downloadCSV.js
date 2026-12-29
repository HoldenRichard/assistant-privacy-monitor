/**
 * Downloads an array of objects as a CSV file.
 * @param {string} filename - e.g. "logs-export.csv"
 * @param {string[]} headers - column keys (also used as header row)
 * @param {Object[]} rows - array of objects keyed by headers
 */
export function downloadCSV(filename, headers, rows) {
  const escape = (v) => {
    if (v == null) return "";
    const s = String(v).replace(/\r?\n/g, " ");
    if (s.includes(",") || s.includes('"') || s.includes("\n")) {
      return '"' + s.replace(/"/g, '""') + '"';
    }
    return s;
  };

  const lines = [
    headers.join(","),
    ...rows.map((row) => headers.map((h) => escape(row[h])).join(",")),
  ];

  const blob = new Blob([lines.join("\r\n")], {
    type: "text/csv;charset=utf-8;",
  });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
}

/** Returns "YYYY-MM-DD" for today */
export function todayISO() {
  return new Date().toISOString().slice(0, 10);
}
