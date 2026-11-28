# SAFFRON — Personal CEFR Examination Platform

SAFFRON transforms existing CEFR mock examination documents (`.pdf` and `.docx`) into interactive computer-based Listening, Reading, and Full Mock examinations.

## Architecture & Key Decisions

### Runtime Stack
- **Frontend**: React 19, TypeScript, Vite, Tailwind CSS v4, React Router.
- **Backend**: Node.js + Express (`server.ts`) serving both `/api/*` endpoints and the Vite SPA on port `3000`.
- **Database**: SQLite via Node.js native `node:sqlite` (`DatabaseSync`) with foreign keys, WAL mode, transactions, and versioned migrations (`backend/database/db.ts`).
- **Storage**: `LocalStorageService` (`backend/core/storage.ts`) managing `storage/originals/`, `storage/extracted_assets/`, and `storage/examinations/` with UUID-prefixed filenames and path-traversal confinement.

> **Environment Adaptation Note**: Because this hosted Node.js runtime does not include Python `pip`, `PyMuPDF`, `python-docx`, or system `tesseract` binaries, SAFFRON implements native Node.js document processing using `pdfjs-dist` + `pngjs` (PDF text layout, X/Y column clustering, and embedded image extraction), `jszip` + `fast-xml-parser` (OOXML DOCX reading-order, heading, numbering, table, and media extraction), and `tesseract.js` (WASM OCR fallback for scanned PDFs).

### Document Conversion Pipeline
1. **Validation & Preservation**: Rejects invalid extensions/magic headers and saves originals under `storage/originals/`.
2. **PDF & DOCX Extraction**: Preserves page numbers, heading hierarchy, X-clustered columns, tables, and embedded PNG/JPEG maps and diagrams. Automatically runs Tesseract OCR on image-based pages when selectable text is absent.
3. **CEFR Structure Recognition** (`backend/services/cefr_parser/cefr_parser.ts`): Separates `Listening`, `Reading`, `Tapescript`, and `Answer Key` sections; discovers parts, instructions, passages, shared matching banks, maps, and question types (`single_choice`, `multiple_choice`, `gap_fill`, `matching`, `map_labeling`, `short_answer`).
4. **Private Answer-Key Separation** (`backend/services/answer_key_extractor/answer_key_extractor.ts`): Extracts Listening and Reading keys separately across tables and multi-column PDF layouts, storing them in the protected `answer_keys` table. Candidate endpoints (`/api/exams/:id/candidate`, `/api/attempts/*`) never include answer keys prior to submission.
5. **Conversion Preview & Approval**: Inspect structure, edit questions/passages/keys, attach Listening audio (`MP3`/`WAV`/`OGG`), resolve warnings, reprocess, or approve into the Examination Library.

## Scripts
- `npm run dev` — Start development server on port `3000`
- `npm run build` — Build production frontend bundle
- `npm start` — Run production server (`node server.ts`)
- `npm test` — Run automated parser, API, and scoring tests (`vitest`)
- `npm run lint` — TypeScript check (`tsc --noEmit`)
