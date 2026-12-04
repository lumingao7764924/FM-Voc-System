import ExcelJS from 'exceljs';
import { REVIEW_IMPORT_HEADERS } from '@voc/shared';
import { reviewRowToImportCells } from '../review/exportWorkbook.js';
import { classifyBySkillRules, type SkillClass } from './skillRules.js';

const ID_HEADERS = ['review_id', 'review_version_id'] as const;

export type AnalysisSheetRow = {
  reviewId: string;
  reviewVersionId: string;
  reviewText: string;
};

export type WorkbookClassifiedRow = AnalysisSheetRow & {
  cls: SkillClass;
};

function cellString(value: ExcelJS.CellValue): string {
  if (value == null) return '';
  if (typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean') {
    return String(value).trim();
  }
  if (value instanceof Date) return value.toISOString();
  if (typeof value === 'object') {
    if ('richText' in value && Array.isArray(value.richText)) {
      return value.richText.map((part) => part.text ?? '').join('').trim();
    }
    if ('text' in value && value.text != null) return String(value.text).trim();
    if ('result' in value && value.result != null) return cellString(value.result as ExcelJS.CellValue);
    if ('hyperlink' in value && 'text' in value) return String(value.text ?? '').trim();
  }
  return String(value).trim();
}

/** 评论导入模板再加两列内部 ID，只给这一步分析读，不作为用户下载的导入文件。 */
export async function buildAnalysisWorkbook(rows: Record<string, unknown>[]): Promise<Buffer> {
  const wb = new ExcelJS.Workbook();
  const ws = wb.addWorksheet('01_评论导入');
  ws.addRow([...REVIEW_IMPORT_HEADERS, ...ID_HEADERS]);
  ws.addRow([]);
  for (const row of rows) {
    const version = row.review_version_id != null ? String(row.review_version_id) : '';
    const id = row.review_id != null ? String(row.review_id) : '';
    ws.addRow([...reviewRowToImportCells(row), id, version || id]);
  }
  const buf = await wb.xlsx.writeBuffer();
  return Buffer.from(buf);
}

/** 只读这份 xlsx：标题和正文拼在一起，交给模型判断分类。 */
export async function readAnalysisWorkbook(buffer: Buffer): Promise<AnalysisSheetRow[]> {
  const wb = new ExcelJS.Workbook();
  await wb.xlsx.load(buffer as unknown as Parameters<ExcelJS.Xlsx['load']>[0]);
  const ws = wb.getWorksheet('01_评论导入');
  if (!ws) throw new Error('分析文件缺少 01_评论导入');

  const col = new Map<string, number>();
  ws.getRow(1).eachCell((cell, column) => {
    const name = cellString(cell.value);
    if (name) col.set(name, column);
  });
  const textCol = col.get('review_text');
  const titleCol = col.get('review_title');
  const idCol = col.get('review_id');
  const versionCol = col.get('review_version_id');
  if (!textCol || !idCol || !versionCol) {
    throw new Error('分析文件表头缺少 review_text / review_id / review_version_id');
  }

  const out: AnalysisSheetRow[] = [];
  for (let r = 3; r <= ws.rowCount; r += 1) {
    const row = ws.getRow(r);
    const reviewId = cellString(row.getCell(idCol).value);
    if (!reviewId) continue;
    const reviewVersionId = cellString(row.getCell(versionCol).value) || reviewId;
    const title = titleCol ? cellString(row.getCell(titleCol).value) : '';
    const body = cellString(row.getCell(textCol).value);
    const reviewText = [title, body].filter(Boolean).join('\n');
    out.push({ reviewId, reviewVersionId, reviewText });
  }
  return out;
}

/** 只读这份 xlsx 的二进制，按行做规则归因。 */
export async function classifyAnalysisWorkbook(buffer: Buffer): Promise<WorkbookClassifiedRow[]> {
  const rows = await readAnalysisWorkbook(buffer);
  return rows.map((row) => ({ ...row, cls: classifyBySkillRules(row.reviewText) }));
}
