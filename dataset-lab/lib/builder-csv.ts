// Parse comma-delimited CSV, including quoted commas, escaped quotes and embedded newlines.
export function readTable(text: string): { header: string[]; rows: string[][] } {
  const csv = text.replace(/^\uFEFF/, "").replace(/\r\n?/g, "\n");
  const matrix: string[][] = [];
  let row: string[] = [],
    cell = "",
    quoted = false,
    closed = false;
  function endCell() {
    row.push(cell);
    cell = "";
    closed = false;
  }
  function endRow() {
    endCell();
    if (row.some((s) => s !== "")) matrix.push(row);
    row = [];
  }
  for (let i = 0; i < csv.length; i++) {
    const c = csv[i];
    if (quoted) {
      if (c !== '"') cell += c;
      else if (csv[i + 1] === '"') {
        cell += '"';
        i++;
      } else {
        quoted = false;
        closed = true;
      }
    } else if (c === ",") endCell();
    else if (c === "\n") endRow();
    else if (c === '"' && !cell && !closed) quoted = true;
    else if (c === '"' || closed) throw Error("Check the quotation marks in the CSV.");
    else cell += c;
  }
  if (quoted) throw Error("A CSV field is missing its closing quote.");
  endRow();
  const header = matrix.shift()?.map((s) => s.trim()) ?? [];
  if (
    header.length < 2 ||
    header.length > 40 ||
    header.some((s) => !s || s.length > 120) ||
    new Set(header).size !== header.length
  )
    throw Error("Give each CSV 2–40 distinct column names.");
  if (!matrix.length || matrix.length > 1000 || matrix.some((r) => r.length !== header.length))
    throw Error("Use 1–1,000 data rows per CSV with consistent columns.");
  return { header, rows: matrix };
}
