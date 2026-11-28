export interface ExtractedTextItem {
  text: string;
  x: number;
  y: number;
  width: number;
  height: number;
  fontSize: number;
  fontName: string;
}

export interface ExtractedColumnCell {
  x: number;
  text: string;
}

export interface ExtractedLine {
  text: string;
  pageNumber: number;
  x: number;
  y: number;
  width: number;
  height: number;
  fontSize: number;
  isBold?: boolean;
  cells: ExtractedColumnCell[];
}

export interface ExtractedRawAsset {
  tempId: string;
  assetType: 'image' | 'map' | 'diagram' | 'audio';
  filename: string;
  mimeType: string;
  buffer: Buffer;
  pageNumber: number;
  width?: number;
  height?: number;
  x?: number;
  y?: number;
  renderWidth?: number;
  renderHeight?: number;
}

export interface ExtractedBlock {
  type: 'heading' | 'paragraph' | 'table' | 'image';
  pageNumber: number;
  text: string;
  headingLevel?: number;
  isBold?: boolean;
  fontSize?: number;
  x?: number;
  y?: number;
  width?: number;
  height?: number;
  cells?: ExtractedColumnCell[];
  tableRows?: string[][];
  assetTempId?: string;
}

export interface ExtractedPage {
  pageNumber: number;
  width: number;
  height: number;
  lines: ExtractedLine[];
  rawText: string;
  imageTempIds: string[];
  ocrApplied: boolean;
  isDecorativeCover?: boolean;
}

export interface ExtractedDocument {
  format: 'pdf' | 'docx';
  originalFilename: string;
  titleGuess: string | null;
  pageCount: number;
  pages: ExtractedPage[];
  blocks: ExtractedBlock[];
  assets: ExtractedRawAsset[];
  ocrUsed: boolean;
  ocrStatus: string | null;
}
