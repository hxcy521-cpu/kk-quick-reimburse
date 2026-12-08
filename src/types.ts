export type OcrStatus = 'pending' | 'processing' | 'done' | 'error';

export interface ReimbursementItem {
  id: string;
  applicant: string;
  date: string; // YYYY-MM-DD
  amount: number;
  people: string;
  note: string;
  imageBlob: Blob | null;
  imageMime: string;
  imageWidth: number;
  imageHeight: number;
  ocrStatus: OcrStatus;
  ocrRawText?: string;
  createdAt: number;
  sortOrder: number;
}

export interface ImportedApplicantSheet {
  id: string;
  applicant: string;
  fileName: string;
  items: ReimbursementItem[];
  importedAt: number;
}

export interface OcrResult {
  amount: number | null;
  date: string | null;
  rawText: string;
}
