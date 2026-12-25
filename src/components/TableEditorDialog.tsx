import { AlertTriangle, LoaderCircle, Plus, Table2, Trash2, Upload, X } from "lucide-react";
import { useEffect, useRef, useState, type ChangeEvent, type KeyboardEvent } from "react";

interface TableEditorDialogProps {
  onConfirm: (markdown: string) => void;
  onClose: () => void;
}

interface PendingRemoval {
  kind: "row" | "column";
  index: number;
}

const INITIAL_ROWS = 3;
const INITIAL_COLUMNS = 3;
const MAX_ROWS = 200;
const MAX_COLUMNS = 20;

function detectDelimiter(text: string) {
  const firstLine = text.split(/\r?\n/).find((line) => line.trim()) ?? "";
  let comma = 0;
  let tab = 0;
  let semicolon = 0;
  let quoted = false;
  for (const char of firstLine) {
    if (char === '"') quoted = !quoted;
    else if (!quoted && char === ",") comma += 1;
    else if (!quoted && char === "\t") tab += 1;
    else if (!quoted && char === ";") semicolon += 1;
  }
  if (tab > comma && tab >= semicolon) return "\t";
  if (semicolon > comma) return ";";
  return ",";
}

function parseCsv(text: string): string[][] {
  const clean = text.replace(/^\uFEFF/, "");
  const delimiter = detectDelimiter(clean);
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = "";
  let quoted = false;
  for (let index = 0; index < clean.length; index += 1) {
    const char = clean[index];
    if (quoted) {
      if (char === '"' && clean[index + 1] === '"') { cell += '"'; index += 1; }
      else if (char === '"') quoted = false;
      else cell += char;
    } else if (char === '"' && cell.length === 0) {
      quoted = true;
    } else if (char === delimiter) {
      row.push(cell); cell = "";
    } else if (char === "\n") {
      row.push(cell.replace(/\r$/, "")); cell = "";
      rows.push(row); row = [];
    } else {
      cell += char;
    }
  }
  if (cell.length > 0 || row.length > 0) { row.push(cell.replace(/\r$/, "")); rows.push(row); }
  return rows;
}

function normalizeImportedGrid(input: unknown[][]): { grid: string[][]; warnings: string[] } {
  const warnings: string[] = [];
  let rows = input
    .map((row) => (Array.isArray(row) ? row : []).map((cell) => {
      if (cell === null || cell === undefined) return "";
      if (cell instanceof Date) return cell.toLocaleDateString("zh-CN");
      return String(cell).replace(/\r?\n/g, " ");
    }))
    .filter((row) => row.some((cell) => cell.trim() !== ""));
  while (rows.length > 0 && rows[rows.length - 1].every((cell) => cell.trim() === "")) rows.pop();
  let columns = rows.reduce((max, row) => Math.max(max, row.length), 0);
  if (rows.length === 0 || columns === 0) throw new Error("文件中没有可导入的表格内容。");
  if (rows.length > MAX_ROWS) { warnings.push(`行数超过 ${MAX_ROWS}，已截断`); rows = rows.slice(0, MAX_ROWS); }
  if (columns > MAX_COLUMNS) { warnings.push(`列数超过 ${MAX_COLUMNS}，已截断`); columns = MAX_COLUMNS; }
  const grid = rows.map((row) => Array.from({ length: columns }, (_, index) => row[index] ?? ""));
  if (grid.length === 1) grid.push(Array.from({ length: columns }, () => ""));
  return { grid, warnings };
}

function createEmptyGrid(rows: number, columns: number): string[][] {
  return Array.from({ length: rows }, () => Array.from({ length: columns }, () => ""));
}

function escapeTableCell(value: string): string {
  return value.trim().replace(/\\/g, "\\\\").replace(/\|/g, "\\|").replace(/\r?\n/g, "<br>");
}

function serializeTable(grid: string[][]): string {
  const columns = grid[0]?.length ?? 0;
  const header = grid[0].map((cell, index) => escapeTableCell(cell) || `列 ${index + 1}`);
  const separator = Array.from({ length: columns }, () => "---");
  const bodyRows = grid.slice(1).map((row) => row.map(escapeTableCell));
  return [
    `| ${header.join(" | ")} |`,
    `| ${separator.join(" | ")} |`,
    ...bodyRows.map((row) => `| ${row.join(" | ")} |`),
  ].join("\n");
}

export function TableEditorDialog({ onConfirm, onClose }: TableEditorDialogProps) {
  const [grid, setGrid] = useState<string[][]>(() => createEmptyGrid(INITIAL_ROWS, INITIAL_COLUMNS));
  const [pendingRemoval, setPendingRemoval] = useState<PendingRemoval | null>(null);
  const [pendingImport, setPendingImport] = useState<string[][] | null>(null);
  const [importing, setImporting] = useState(false);
  const [importMessage, setImportMessage] = useState("");
  const [importError, setImportError] = useState(false);
  const importInputRef = useRef<HTMLInputElement>(null);
  const dialogRef = useRef<HTMLElement>(null);
  const rows = grid.length;
  const columns = grid[0]?.length ?? 0;

  useEffect(() => {
    const firstInput = dialogRef.current?.querySelector<HTMLInputElement>("input");
    firstInput?.focus();
  }, []);

  useEffect(() => {
    const handleKeyDown = (event: globalThis.KeyboardEvent) => {
      if (event.key !== "Escape") return;
      event.preventDefault();
      event.stopPropagation();
      if (pendingRemoval) {
        setPendingRemoval(null);
      } else if (pendingImport) {
        setPendingImport(null);
      } else {
        onClose();
      }
    };
    window.addEventListener("keydown", handleKeyDown, true);
    return () => window.removeEventListener("keydown", handleKeyDown, true);
  }, [onClose, pendingImport, pendingRemoval]);

  const applyImportedGrid = (next: string[][]) => {
    setGrid(next);
    setPendingImport(null);
  };

  const handleImportFile = async (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    event.target.value = "";
    if (!file) return;
    setImporting(true); setImportError(false); setImportMessage("");
    try {
      let raw: unknown[][];
      if (/\.csv$/i.test(file.name)) {
        const buffer = await file.arrayBuffer();
        let text = new TextDecoder("utf-8").decode(buffer);
        if (text.includes("\uFFFD")) {
          try { text = new TextDecoder("gb18030").decode(buffer); } catch { /* keep UTF-8 decoding */ }
        }
        raw = parseCsv(text);
      } else if (/\.xlsx$/i.test(file.name)) {
        const { default: readXlsxFile, readSheetNames } = await import("read-excel-file");
        const sheets = await readSheetNames(file);
        if (!sheets.length) throw new Error("Excel 文件中没有工作表。");
        raw = await readXlsxFile(file, { sheet: sheets[0] });
      } else {
        throw new Error("仅支持导入 .csv 或 .xlsx 文件。");
      }
      const { grid: parsed, warnings } = normalizeImportedGrid(raw);
      const hasExistingData = grid.some((row) => row.some((cell) => cell.trim() !== ""));
      if (hasExistingData) {
        setPendingImport(parsed);
      } else {
        setGrid(parsed);
        setImportMessage(`已导入 ${file.name}：${parsed.length} 行 × ${parsed[0].length} 列${warnings.length ? `（${warnings.join("；")}）` : ""}`);
      }
    } catch (error) {
      setImportError(true);
      setImportMessage(error instanceof Error ? error.message : String(error));
    } finally {
      setImporting(false);
    }
  };
  const confirmImport = () => {
    if (!pendingImport) return;
    const importedName = pendingImport.length;
    applyImportedGrid(pendingImport);
    setImportMessage(`已导入表格：${importedName} 行 × ${pendingImport[0]?.length ?? 0} 列`);
  };

  const updateCell = (rowIndex: number, columnIndex: number, value: string) => {
    setGrid((current) =>
      current.map((row, r) =>
        r === rowIndex ? row.map((cell, c) => (c === columnIndex ? value : cell)) : row,
      ),
    );
  };

  const addRow = () => {
    if (rows >= MAX_ROWS) return;
    setGrid((current) => [...current, Array.from({ length: columns }, () => "")]);
  };

  const addColumn = () => {
    if (columns >= MAX_COLUMNS) return;
    setGrid((current) => current.map((row) => [...row, ""]));
  };

  const removeRow = (rowIndex: number) => {
    if (rows <= 1) return;
    setGrid((current) => current.filter((_, index) => index !== rowIndex));
  };

  const removeColumn = (columnIndex: number) => {
    if (columns <= 1) return;
    setGrid((current) => current.map((row) => row.filter((_, index) => index !== columnIndex)));
  };

  const requestRowRemoval = (rowIndex: number) => {
    if (rows <= 1 || rowIndex === 0) return;
    if (grid[rowIndex].some((cell) => cell.trim() !== "")) {
      setPendingRemoval({ kind: "row", index: rowIndex });
      return;
    }
    removeRow(rowIndex);
  };

  const requestColumnRemoval = (columnIndex: number) => {
    if (columns <= 1) return;
    if (grid.some((row) => row[columnIndex]?.trim() !== "")) {
      setPendingRemoval({ kind: "column", index: columnIndex });
      return;
    }
    removeColumn(columnIndex);
  };

  const confirmRemoval = () => {
    if (!pendingRemoval) return;
    if (pendingRemoval.kind === "row") {
      removeRow(pendingRemoval.index);
    } else {
      removeColumn(pendingRemoval.index);
    }
    setPendingRemoval(null);
  };

  const handleKeyDownInInput = (event: KeyboardEvent<HTMLInputElement>, rowIndex: number, columnIndex: number) => {
    if (event.key !== "Enter") return;
    event.preventDefault();
    const inputs = Array.from(
      dialogRef.current?.querySelectorAll<HTMLInputElement>("input[data-table-cell]") ?? [],
    );
    const currentIndex = inputs.findIndex(
      (input) => Number(input.dataset.row) === rowIndex && Number(input.dataset.column) === columnIndex,
    );
    inputs[currentIndex + 1]?.focus();
  };

  const removalLabel = pendingRemoval?.kind === "row" ? "行" : "列";

  return (
    <div
      className="dialog-backdrop table-dialog-backdrop"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) onClose();
      }}
    >
      <section
        className="table-editor-dialog"
        role="dialog"
        aria-modal="true"
        aria-labelledby="table-editor-title"
        ref={dialogRef}
      >
        <header className="table-editor-header">
          <div className="table-editor-heading">
            <span className="table-editor-icon"><Table2 size={19} /></span>
            <div>
              <span className="table-editor-eyebrow">VISUAL TABLE</span>
              <h2 id="table-editor-title">插入表格</h2>
              <p>直接填写单元格，确定后转换为 Markdown 表格插入光标位置。</p>
            </div>
          </div>
          <button className="table-editor-close" onClick={onClose} aria-label="关闭表格窗口" title="取消并关闭">
            <X size={19} />
          </button>
        </header>

        <div className="table-editor-tools">
          <span className="table-dimension">{rows} 行 × {columns} 列</span>
          <span className="table-tools-hint">第一行为表头，可用 Tab 切换单元格，回车跳到下一格</span>
          <div className="table-add-actions">
            <input ref={importInputRef} type="file" accept=".csv,.xlsx,text/csv,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" hidden onChange={(event) => void handleImportFile(event)} />
            <button className="table-import-button" onClick={() => importInputRef.current?.click()} disabled={importing} title="从 CSV 或 Excel (.xlsx) 文件导入表格">
              {importing ? <LoaderCircle className="spin" size={14} /> : <Upload size={14} />} {importing ? "解析中…" : "导入 CSV / Excel"}
            </button>
            <button onClick={addRow} disabled={rows >= MAX_ROWS} title="在末尾添加一行">
              <Plus size={14} /> 添加行
            </button>
            <button onClick={addColumn} disabled={columns >= MAX_COLUMNS} title="在末尾添加一列">
              <Plus size={14} /> 添加列
            </button>
          </div>
        </div>
        {importMessage && (
          <div className={`table-import-status ${importError ? "error" : ""}`} role="status">
            {importError ? <AlertTriangle size={13} /> : <Table2 size={13} />}
            <span>{importMessage}</span>
            <button onClick={() => { setImportMessage(""); setImportError(false); }} aria-label="关闭导入提示"><X size={12} /></button>
          </div>
        )}

        <div className="table-grid-scroll">
          <table className="table-visual-editor">
            <thead>
              <tr>
                <th className="table-row-index">#</th>
                {Array.from({ length: columns }, (_, columnIndex) => (
                  <th key={columnIndex}>
                    <div className="table-column-heading">
                      <span>列 {columnIndex + 1}</span>
                      <button
                        onClick={() => requestColumnRemoval(columnIndex)}
                        disabled={columns <= 1}
                        title={`删除第 ${columnIndex + 1} 列`}
                        aria-label={`删除第 ${columnIndex + 1} 列`}
                      >
                        <X size={12} />
                      </button>
                    </div>
                    <input
                      data-table-cell
                      data-row={0}
                      data-column={columnIndex}
                      value={grid[0][columnIndex]}
                      onChange={(event) => updateCell(0, columnIndex, event.target.value)}
                      onKeyDown={(event) => handleKeyDownInInput(event, 0, columnIndex)}
                      placeholder={`表头 ${columnIndex + 1}`}
                      aria-label={`第 1 行第 ${columnIndex + 1} 列（表头）`}
                    />
                  </th>
                ))}
                <th className="table-action-column">操作</th>
              </tr>
            </thead>
            <tbody>
              {grid.slice(1).map((row, bodyIndex) => {
                const rowIndex = bodyIndex + 1;
                return (
                  <tr key={rowIndex}>
                    <td className="table-row-index">{rowIndex + 1}</td>
                    {row.map((cell, columnIndex) => (
                      <td key={columnIndex}>
                        <input
                          data-table-cell
                          data-row={rowIndex}
                          data-column={columnIndex}
                          value={cell}
                          onChange={(event) => updateCell(rowIndex, columnIndex, event.target.value)}
                          onKeyDown={(event) => handleKeyDownInInput(event, rowIndex, columnIndex)}
                          placeholder="填写内容"
                          aria-label={`第 ${rowIndex + 1} 行第 ${columnIndex + 1} 列`}
                        />
                      </td>
                    ))}
                    <td className="table-row-actions">
                      <button
                        onClick={() => requestRowRemoval(rowIndex)}
                        disabled={rows <= 1}
                        title={`删除第 ${rowIndex + 1} 行`}
                        aria-label={`删除第 ${rowIndex + 1} 行`}
                      >
                        <Trash2 size={14} />
                      </button>
                    </td>
                  </tr>
                );
              })}
              {rows === 1 && (
                <tr>
                  <td className="table-no-body" colSpan={columns + 2}>
                    当前只有表头，点击“添加行”创建数据行。
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>

        <footer className="table-editor-footer">
          <span>Markdown 表格会保留空白单元格，<code>|</code> 会自动转义。</span>
          <div className="table-editor-footer-actions">
            <button className="table-cancel-button" onClick={onClose}>取消</button>
            <button className="table-confirm-button" onClick={() => onConfirm(serializeTable(grid))}>
              <Table2 size={15} /> 确定插入
            </button>
          </div>
        </footer>

        {pendingImport && (
          <div className="table-confirm-backdrop" role="presentation">
            <div className="table-confirm-dialog" role="alertdialog" aria-modal="true" aria-labelledby="table-import-confirm-title">
              <span className="table-confirm-icon"><Upload size={20} /></span>
              <div>
                <h3 id="table-import-confirm-title">替换当前表格内容？</h3>
                <p>当前表格已经填写了内容。导入的 {pendingImport.length} 行 × {pendingImport[0]?.length ?? 0} 列数据会覆盖现有内容，此操作无法恢复。</p>
                <div className="table-confirm-actions">
                  <button onClick={() => setPendingImport(null)}>取消</button>
                  <button className="table-confirm-button" onClick={confirmImport}><Upload size={14} />确认替换</button>
                </div>
              </div>
            </div>
          </div>
        )}
        {pendingRemoval && (
          <div className="table-confirm-backdrop" role="presentation">
            <div
              className="table-confirm-dialog"
              role="alertdialog"
              aria-modal="true"
              aria-labelledby="table-confirm-title"
              aria-describedby="table-confirm-description"
            >
              <span className="table-confirm-icon"><AlertTriangle size={21} /></span>
              <div>
                <h3 id="table-confirm-title">
                  删除已填写内容的{removalLabel}？
                </h3>
                <p id="table-confirm-description">
                  第 {pendingRemoval.index + 1} {removalLabel}中已经填写了内容。确认删除后，这些文字会一并丢失，且无法恢复。
                </p>
                <div className="table-confirm-actions">
                  <button onClick={() => setPendingRemoval(null)}>取消</button>
                  <button className="table-confirm-danger" onClick={confirmRemoval}>
                    <Trash2 size={14} /> 确认删除
                  </button>
                </div>
              </div>
            </div>
          </div>
        )}
      </section>
    </div>
  );
}
