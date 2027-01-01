import { useRef } from 'react';
import type { SourceType, ThemeMode } from '../types/invoice';

interface UploadInvoiceModalProps {
  open: boolean;
  theme: ThemeMode;
  onClose: () => void;
  onUploadFile: (file: File, sourceType: SourceType) => void;
}

export function UploadInvoiceModal({
  open,
  theme,
  onClose,
  onUploadFile,
}: UploadInvoiceModalProps) {
  const cameraInputRef = useRef<HTMLInputElement>(null);
  const photoInputRef = useRef<HTMLInputElement>(null);
  const pdfInputRef = useRef<HTMLInputElement>(null);

  if (!open) return null;

  const isGenZ = theme === 'genz';

  const handleSelected = (files: FileList | null, sourceType: SourceType) => {
    const file = files?.[0];
    if (!file) return;
    onUploadFile(file, sourceType);
  };

  return (
    <div className="fixed inset-0 z-30 flex items-end md:items-center justify-center">
      <div
        className="fixed inset-0 bg-primary/40 animate-fade-in"
        onClick={onClose}
        aria-hidden="true"
      />
      <section
        role="dialog"
        aria-modal="true"
        aria-labelledby="upload-title"
        className="relative z-40 w-full md:max-w-[28rem] bg-surface border-t-2 md:border border-outline rounded-t-xl md:rounded-lg p-lg md:p-xl flex flex-col gap-lg card-pop animate-sheet-up md:animate-fade-in"
      >
        <div className="flex items-center justify-between gap-md">
          <h2
            id="upload-title"
            className="font-headline text-headline-lg-mobile md:text-title-lg text-on-surface"
          >
            {isGenZ ? 'Add a bill' : 'Add invoice'}
          </h2>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close"
            className="inline-flex items-center justify-center w-11 h-11 rounded-full bg-surface text-on-surface border border-outline-subtle hover:bg-surface-container transition-colors shrink-0"
          >
            <span className="material-symbols-outlined text-title-md" aria-hidden="true">
              close
            </span>
          </button>
        </div>

        {/* Hidden real file inputs */}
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
          ref={pdfInputRef}
          type="file"
          accept="application/pdf"
          className="hidden"
          onChange={(e) => {
            handleSelected(e.target.files, 'pdf');
            e.target.value = '';
          }}
        />

        <div className="flex flex-col gap-md">
          {/* Phone only: Take a photo */}
          <button
            type="button"
            onClick={() => cameraInputRef.current?.click()}
            className="md:hidden w-full inline-flex items-center justify-start gap-md min-h-[56px] px-lg py-md rounded-lg bg-primary text-on-primary font-label text-label-lg hover:opacity-90 transition-opacity btn-pop"
          >
            <span className="material-symbols-outlined text-title-md" aria-hidden="true">
              photo_camera
            </span>
            <span>Take a photo</span>
          </button>

          {/* Choose a photo */}
          <button
            type="button"
            onClick={() => photoInputRef.current?.click()}
            className="w-full inline-flex items-center justify-start gap-md min-h-[56px] px-lg py-md rounded-lg bg-surface text-on-surface border border-outline md:bg-primary md:text-on-primary md:border-transparent font-label text-label-lg hover:bg-surface-container md:hover:bg-primary md:hover:opacity-90 transition-colors btn-pop"
          >
            <span className="material-symbols-outlined text-title-md" aria-hidden="true">
              photo_library
            </span>
            <span>Choose a photo</span>
          </button>

          {/* Upload a PDF */}
          <button
            type="button"
            onClick={() => pdfInputRef.current?.click()}
            className="w-full inline-flex items-center justify-start gap-md min-h-[56px] px-lg py-md rounded-lg bg-surface text-on-surface border border-outline font-label text-label-lg hover:bg-surface-container transition-colors"
          >
            <span className="material-symbols-outlined text-title-md" aria-hidden="true">
              picture_as_pdf
            </span>
            <span>Upload a PDF</span>
          </button>
        </div>

        <p className="font-body text-label-sm text-on-surface-variant">
          For best results, keep the whole bill flat and well lit. Files up to 10 MB are supported.
        </p>
      </section>
    </div>
  );
}
