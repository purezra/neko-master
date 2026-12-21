import type { ExportDataset } from "./dataset";
import { APP_NAME } from "../project-info";
import { getColumnLabel, getDatasetLabel } from "./dataset";
import {
  formatExportRange,
  formatExportRequestedRange,
  formatExportTimestamp,
  formatExportTopScope,
  getExportDisplayCell,
  toPlainCellValue,
  type ExportFileMeta,
} from "./file";

function escapeCsvCell(value: string | number | boolean | null): string {
  if (value === null) return "";
  const text = String(value);
  if (/[",\r\n]/.test(text)) {
    return `"${text.replace(/"/g, '""')}"`;
  }
  return text;
}

interface CsvColumn {
  header: string;
  value: (rowIndex: number) => string | number | boolean | null;
}

function buildCsvColumns(dataset: ExportDataset, locale: string): CsvColumn[] {
  const columns: CsvColumn[] = [];
  for (const column of dataset.columns) {
    const label = getColumnLabel(column, locale);
    columns.push({
      header: label,
      value: rowIndex => toPlainCellValue(getExportDisplayCell(dataset, rowIndex, column.key)),
    });
    if (column.kind === "bytes") {
      columns.push({
        header: `${label}(Byte)`,
        value: rowIndex => toPlainCellValue(dataset.rows[rowIndex][column.key]),
      });
    } else if (column.key === "value" && dataset.byteRows?.length) {
      columns.push({
        header: `${label}(Byte)`,
        value: rowIndex => dataset.byteRows!.includes(rowIndex)
          ? toPlainCellValue(dataset.rows[rowIndex][column.key])
          : "",
      });
    }
  }
  return columns;
}

export function buildDatasetCsvTable(
  dataset: ExportDataset,
  locale: string,
): string[] {
  const columns = buildCsvColumns(dataset, locale);
  const lines = [columns.map(column => escapeCsvCell(column.header)).join(",")];
  for (let rowIndex = 0; rowIndex < dataset.rows.length; rowIndex += 1) {
    lines.push(columns.map(column => escapeCsvCell(column.value(rowIndex))).join(","));
  }
  return lines;
}

function buildMetaLines(
  meta: ExportFileMeta,
  datasets: ExportDataset[],
  locale: string,
): string[] {
  const zh = locale.startsWith("zh");
  const requested = formatExportRequestedRange(meta);
  return [
    escapeCsvCell(`${APP_NAME} export`),
    escapeCsvCell([
      `${zh ? "网关" : "Backend"}: ${meta.backendName}`,
      `${zh ? "时间范围" : "Range"}: ${formatExportRange(meta)}`,
      ...(requested ? [`${zh ? "请求范围" : "Requested"}: ${requested}`] : []),
      formatExportTopScope(meta, datasets.some(dataset => dataset.id === "deviceDetails"), locale),
      `${zh ? "导出时间" : "Exported"}: ${formatExportTimestamp(meta.exportedAt)}`,
    ].join(" | ")),
  ];
}

/**
 * Serializes every selected dataset into one CSV document.
 * Datasets are separated by a blank line and preceded by a `# <label>` header,
 * which keeps the file readable while staying valid CSV.
 */
export function buildExportCsv(
  datasets: ExportDataset[],
  meta: ExportFileMeta,
  locale: string,
): string {
  const lines = buildMetaLines(meta, datasets, locale);

  for (const dataset of datasets) {
    lines.push("");
    lines.push(
      escapeCsvCell(`# ${getDatasetLabel(dataset, locale)} (${dataset.rows.length})`),
    );
    lines.push(...buildDatasetCsvTable(dataset, locale));
  }

  // BOM keeps Excel from mangling non-ASCII text on Windows.
  return `﻿${lines.join("\r\n")}\r\n`;
}

export interface ExportCsvFile {
  name: string;
  content: string;
}

export function buildExportCsvFiles(
  datasets: ExportDataset[],
  meta: ExportFileMeta,
  locale: string,
): ExportCsvFile[] {
  const zh = locale.startsWith("zh");
  const requested = formatExportRequestedRange(meta);
  const infoRows: Array<[string, string]> = [
    [zh ? "项目" : "Field", zh ? "内容" : "Value"],
    [zh ? "网关" : "Backend", meta.backendName],
    [zh ? "时间范围（实际导出）" : "Range (actual)", formatExportRange(meta)],
    ...(requested ? [[zh ? "请求范围" : "Requested range", requested] as [string, string]] : []),
    [zh ? "范围设置" : "Scope", formatExportTopScope(meta, datasets.some(dataset => dataset.id === "deviceDetails"), locale)],
    [zh ? "导出时间" : "Exported", formatExportTimestamp(meta.exportedAt)],
  ];
  const files: ExportCsvFile[] = [
    {
      name: "00-export-info.csv",
      content: `﻿${infoRows.map(row => row.map(escapeCsvCell).join(",")).join("\r\n")}\r\n`,
    },
  ];
  datasets.forEach((dataset, index) => {
    const name = `${String(index + 1).padStart(2, "0")}-${dataset.id}.csv`;
    const lines = buildDatasetCsvTable(dataset, locale);
    files.push({ name, content: `﻿${lines.join("\r\n")}\r\n` });
  });
  return files;
}
