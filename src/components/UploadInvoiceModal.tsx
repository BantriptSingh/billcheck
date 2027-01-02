import { useEffect, useRef } from 'react';
import { Camera, FileSpreadsheet, FileText, Image as ImageIcon, X } from 'lucide-react';
import type { SourceType, ThemeMode } from '../types/invoice';

interface UploadInvoiceModalProps {
  open: boolean;
  theme: ThemeMode;
  onClose: () => void;
  onUploadFile: (file: File, sourceType: SourceType) => void;
}

export function UploadInvoiceModal({
  open,
  onClose,
  onUploadFile,
}: UploadInvoiceModalProps) {
  const pdfInputRef = useRef<HTMLInputElement>(null);
  const photoInputRef = useRef<HTMLInputElement>(null);
  const officeInputRef = useRef<HTMLInputElement>(null);
  const cameraInputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, onClose]);

  if (!open) return null;

  const handleSelected = (files: FileList | null, sourceType: SourceType) => {
    const file = files?.[0];
    if (!file) return;
    onUploadFile(file, sourceType);
  };

  const handleOfficeSelected = (files: FileList | null) => {
    const file = files?.[0];
    if (!file) return;
    const lower = file.name.toLowerCase();
    const sourceType: SourceType = lower.endsWith('.docx') ? 'document' : 'spreadsheet';
    onUploadFile(file, sourceType);
  };

  return (
    <div className="fixed inset-0 z-40 flex items-end md:flex-row md:justify-end">
      <div
        className="fixed inset-0 bg-on-background/40 animate-fade-in"
        onClick={onClose}
        aria-hidden="true"
      />
      <section
        role="dialog"
        aria-modal="true"
        aria-labelledby="upload-title"
        className="relative z-50 w-full md:w-[420px] md:h-full bg-surface border-t-2 md:border-t-0 md:border-l-2 border-outline rounded-t-xl md:rounded-none p-lg md:p-xl flex flex-col gap-lg animate-sheet-up md:animate-panel-in"
      >
        <div className="flex items-center justify-between gap-md">
          <h2
            id="upload-title"
            className="font-headline text-headline-lg-mobile md:text-title-lg text-on-surface"
          >
            Add invoice
          </h2>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close"
            className="inline-flex items-center justify-center w-11 h-11 rounded-full border border-outline-subtle text-on-surface hover:bg-surface-container shrink-0"
          >
            <X className="w-5 h-5" aria-hidden="true" />
          </button>
        </div>

        <input
          ref={pdfInputRef}
          type="file"
          accept="application/pdf,.pdf"
          className="hidden"
          onChange={(e) => {
            handleSelected(e.target.files, 'pdf');
            e.target.value = '';
          }}
        />
        <input
          ref={photoInputRef}
          type="file"
          accept="image/*"
          className="hidden"
          onChange={(e) => {
            handleSelected(e.target.files, 'photo');
            e.target.value = '';
          }}
        />
        <input
          ref={officeInputRef}
          type="file"
          accept=".xlsx,.csv,.docx,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet,text/csv,application/vnd.openxmlformats-officedocument.wordprocessingml.document"
          className="hidden"
          onChange={(e) => {
            handleOfficeSelected(e.target.files);
            e.target.value = '';
          }}
        />
        <input
          ref={cameraInputRef}
          type="file"
          accept="image/*"
          capture="environment"
          className="hidden"
          onChange={(e) => {
            handleSelected(e.target.files, 'camera');
            e.target.value = '';
          }}
        />

        {/* Exact order: 1. Upload PDF (main), 2. Choose a photo, 3. Excel or Word, 4. Take a photo */}
        <div className="flex flex-col gap-md">
          <button
            type="button"
            onClick={() => pdfInputRef.current?.click()}
            className="w-full inline-flex items-center justify-center gap-sm min-h-[52px] px-xl rounded-full bg-primary text-on-primary font-label text-label-lg hover:opacity-90 btn-pop"
          >
            <FileText className="w-5 h-5 shrink-0" aria-hidden="true" />
            <span>Upload PDF</span>
          </button>

          <button
            type="button"
            onClick={() => photoInputRef.current?.click()}
            className="w-full inline-flex items-center justify-center gap-sm min-h-[52px] px-xl rounded-full bg-surface text-on-surface mode-frame font-label text-label-lg hover:bg-surface-container"
          >
            <ImageIcon className="w-5 h-5 shrink-0" aria-hidden="true" />
            <span>Choose a photo</span>
          </button>

          <button
            type="button"
            onClick={() => officeInputRef.current?.click()}
            className="w-full inline-flex items-center justify-center gap-sm min-h-[52px] px-xl rounded-full bg-surface text-on-surface mode-frame font-label text-label-lg hover:bg-surface-container"
          >
            <FileSpreadsheet className="w-5 h-5 shrink-0" aria-hidden="true" />
            <span>Excel or Word</span>
          </button>

          <button
            type="button"
            onClick={() => cameraInputRef.current?.click()}
            className="w-full inline-flex items-center justify-center gap-sm min-h-[52px] px-xl rounded-full bg-surface text-on-surface mode-frame font-label text-label-lg hover:bg-surface-container"
          >
            <Camera className="w-5 h-5 shrink-0" aria-hidden="true" />
            <span>Take a photo</span>
          </button>
        </div>

        <p className="font-body text-label-sm text-on-surface-variant">
          Photos are compressed automatically. Files up to 3 MB (PDFs up to 5 pages, photos, .xlsx, .csv, or .docx) are supported.
        </p>
      </section>
    </div>
  );
}
