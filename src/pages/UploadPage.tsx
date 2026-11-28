import { useEffect, useState, type DragEvent, type ChangeEvent } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { Upload, FileText, ArrowRight, Trash2, AlertCircle } from 'lucide-react';
import { TopBar } from '../components/TopBar.tsx';
import { saffronApi } from '../services/api.ts';
import type { ExamLibrarySummary } from '../../shared/types.ts';

export function UploadPage() {
  const navigate = useNavigate();
  const [dragging, setDragging] = useState(false);
  const [selectedFile, setSelectedFile] = useState<File | null>(null);
  const [uploading, setUploading] = useState(false);
  const [stageText, setStageText] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState<ExamLibrarySummary[]>([]);

  async function loadPending() {
    try {
      const list = await saffronApi.getPendingConversions();
      setPending(list);
    } catch {
      // Ignore list load error
    }
  }

  useEffect(() => {
    void loadPending();
  }, []);

  function validateClientFile(file: File): string | null {
    const name = file.name.toLowerCase();
    if (!name.endsWith('.pdf') && !name.endsWith('.docx')) {
      return 'Unsupported file format. Please select a .pdf or .docx document.';
    }
    if (file.size === 0) {
      return 'The selected file is empty.';
    }
    if (file.size > 50 * 1024 * 1024) {
      return 'File size exceeds the 50 MB upload limit.';
    }
    return null;
  }

  function handleFilePicked(file: File | undefined) {
    if (!file) return;
    const validationErr = validateClientFile(file);
    if (validationErr) {
      setError(validationErr);
      setSelectedFile(null);
      return;
    }
    setError(null);
    setSelectedFile(file);
  }

  function handleDrop(e: DragEvent<HTMLDivElement>) {
    e.preventDefault();
    setDragging(false);
    handleFilePicked(e.dataTransfer.files?.[0]);
  }

  function handleInputChange(e: ChangeEvent<HTMLInputElement>) {
    handleFilePicked(e.target.files?.[0]);
  }

  async function handleStartConversion() {
    if (!selectedFile) return;
    setUploading(true);
    setError(null);
    setStageText('Uploading document and preserving original file...');

    const stageTimer = window.setTimeout(() => {
      setStageText('Extracting pages, tables, images, and recognizing CEFR structure...');
    }, 600);

    try {
      const preview = await saffronApi.uploadDocument(selectedFile);
      window.clearTimeout(stageTimer);
      navigate(`/conversions/${preview.id}`);
    } catch (err) {
      window.clearTimeout(stageTimer);
      setError(err instanceof Error ? err.message : 'Document conversion failed');
      setUploading(false);
      setStageText('');
    }
  }

  async function handleDeletePending(id: string) {
    try {
      await saffronApi.deleteConversion(id);
      await loadPending();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to delete conversion');
    }
  }

  return (
    <div className="min-h-screen bg-slate-50 text-slate-900">
      <TopBar />

      <main className="max-w-4xl mx-auto px-6 py-10">
        <div className="pb-6 border-b border-slate-200">
          <h1 className="text-3xl font-bold tracking-tight text-slate-900">
            Convert Examination Document
          </h1>
          <p className="mt-2 text-sm text-slate-600">
            Upload a CEFR mock examination in PDF or DOCX format. SAFFRON extracts text, reading
            passages, maps, tables, and answer keys locally into a structured preview before
            approval.
          </p>
        </div>

        <section className="mt-8 bg-white border border-slate-200 rounded-xl p-6">
          <div
            onDragOver={(e) => {
              e.preventDefault();
              setDragging(true);
            }}
            onDragLeave={() => setDragging(false)}
            onDrop={handleDrop}
            className={`border-2 border-dashed rounded-xl px-6 py-12 text-center transition-colors ${
              dragging
                ? 'border-blue-700 bg-blue-50/60'
                : 'border-slate-300 bg-slate-50/50 hover:border-slate-400'
            }`}
          >
            <div className="mx-auto w-12 h-12 rounded-lg bg-white border border-slate-200 flex items-center justify-center text-slate-700">
              <Upload className="w-6 h-6" />
            </div>
            <p className="mt-4 text-sm font-medium text-slate-900">
              Drag and drop a CEFR mock exam (.pdf or .docx) here
            </p>
            <p className="mt-1 text-xs text-slate-500">
              Maximum file size 50 MB · Local extraction with OCR fallback for scanned PDFs
            </p>
            <div className="mt-5">
              <label className="inline-flex items-center px-4 py-2 text-xs font-semibold text-slate-800 bg-white border border-slate-300 rounded-lg hover:bg-slate-100 cursor-pointer transition-colors">
                Browse Files
                <input
                  type="file"
                  accept=".pdf,.docx,application/pdf,application/vnd.openxmlformats-officedocument.wordprocessingml.document"
                  onChange={handleInputChange}
                  disabled={uploading}
                  className="sr-only"
                />
              </label>
            </div>
          </div>

          {selectedFile && (
            <div className="mt-5 p-4 bg-slate-50 border border-slate-200 rounded-lg flex flex-col sm:flex-row sm:items-center justify-between gap-4">
              <div className="flex items-center gap-3 min-w-0">
                <FileText className="w-5 h-5 text-blue-800 shrink-0" />
                <div className="min-w-0">
                  <p className="text-sm font-medium text-slate-900 truncate">
                    {selectedFile.name}
                  </p>
                  <p className="text-xs text-slate-500 font-mono tabular-nums">
                    {(selectedFile.size / 1024).toFixed(1)} KB
                  </p>
                </div>
              </div>
              <button
                type="button"
                disabled={uploading}
                onClick={handleStartConversion}
                className="inline-flex items-center justify-center gap-2 px-5 py-2.5 text-sm font-semibold text-white bg-blue-800 rounded-lg hover:bg-blue-900 transition-colors whitespace-nowrap shrink-0 cursor-pointer disabled:opacity-60"
              >
                {uploading ? 'Converting...' : 'Process Document'}
                {!uploading && <ArrowRight className="w-4 h-4" />}
              </button>
            </div>
          )}

          {uploading && stageText && (
            <div className="mt-4 p-4 bg-blue-50 border border-blue-200 rounded-lg text-xs text-blue-900 font-medium">
              {stageText}
            </div>
          )}

          {error && (
            <div
              role="alert"
              className="mt-4 p-4 bg-red-50 border border-red-200 rounded-lg text-sm text-red-800 flex items-start gap-2.5"
            >
              <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
              <span>{error}</span>
            </div>
          )}
        </section>

        {pending.length > 0 && (
          <section className="mt-10">
            <h2 className="text-base font-semibold text-slate-900">
              Staged Conversions ({pending.length})
            </h2>
            <p className="mt-1 text-xs text-slate-600">
              Unapproved documents waiting for structure verification or audio attachment.
            </p>
            <div className="mt-4 bg-white border border-slate-200 rounded-xl divide-y divide-slate-200">
              {pending.map((item) => (
                <div
                  key={item.id}
                  className="p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-4"
                >
                  <div className="min-w-0">
                    <p className="text-sm font-semibold text-slate-900 truncate">{item.title}</p>
                    <p className="mt-1 text-xs text-slate-600 tabular-nums">
                      {item.source_format.toUpperCase()} · {item.total_question_count} questions ·{' '}
                      {item.warning_count} warnings · Status: {item.status}
                    </p>
                  </div>
                  <div className="flex items-center gap-2 shrink-0">
                    <Link
                      to={`/conversions/${item.id}`}
                      className="px-3.5 py-2 text-xs font-semibold text-blue-800 bg-blue-50 border border-blue-200 rounded-lg hover:bg-blue-100 transition-colors"
                    >
                      Inspect Preview
                    </Link>
                    <button
                      type="button"
                      onClick={() => handleDeletePending(item.id)}
                      aria-label={`Delete staged conversion ${item.title}`}
                      className="p-2 text-slate-500 hover:text-red-700 hover:bg-red-50 rounded-lg cursor-pointer"
                    >
                      <Trash2 className="w-4 h-4" />
                    </button>
                  </div>
                </div>
              ))}
            </div>
          </section>
        )}
      </main>
    </div>
  );
}
