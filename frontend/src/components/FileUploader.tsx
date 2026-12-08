import { useEffect, useState } from "react";
import { api } from "../api";

type Attachment = {
  id: number;
  filename: string;
  mime_type: string;
  size_bytes: number;
  task_id?: number;
  uploaded_by?: string;
  created_at: string;
};

type FileUploaderProps = {
  taskId?: number;
  onUploadComplete?: (attachments: Attachment[]) => void;
  initialAttachments?: Attachment[];
  maxSizeMB?: number;
  disabled?: boolean;
};

const MAX_FILE_SIZE_MB = 100;
const ALLOWED_MIME_PREFIXES = ["image/", "text/", "application/json", "application/pdf", "application/zip", "application/gzip", "application/x-tar", "application/x-7z-compressed", "application/msword", "application/vnd.openxmlformats", "application/vnd.ms-excel", "application/vnd.ms-powerpoint"];
const ALLOWED_EXTENSIONS = [".pdf", ".doc", ".docx", ".xls", ".xlsx", ".ppt", ".pptx", ".odt", ".ods", ".odp", ".rtf", ".txt", ".md", ".csv", ".json", ".xml", ".yaml", ".yml", ".log", ".py", ".js", ".ts", ".jsx", ".tsx", ".html", ".htm", ".css", ".scss", ".sql", ".sh", ".bash", ".zsh", ".svg", ".png", ".jpg", ".jpeg", ".gif", ".webp", ".bmp", ".tiff", ".ico", ".zip", ".tar", ".gz", ".7z", ".epub"];

function formatBytes(bytes: number): string {
  if (bytes === 0) return "0 B";
  const k = 1024;
  const dm = 2;
  const sizes = ["B", "KB", "MB", "GB"];
  const i = Math.floor(Math.log(bytes) / Math.log(k));
  return parseFloat((bytes / Math.pow(k, i)).toFixed(dm)) + " " + sizes[i];
}

function isFileAllowed(file: File, maxSizeMB: number): { allowed: boolean; reason?: string } {
  const ext = file.name.toLowerCase().includes(".") ? "." + file.name.split(".").pop()!.toLowerCase() : "";
  if (!ALLOWED_EXTENSIONS.includes(ext)) {
    return { allowed: false, reason: `Ekstensi file '${ext}' tidak diizinkan.` };
  }
  if (file.size > maxSizeMB * 1024 * 1024) {
    return { allowed: false, reason: `File terlalu besar (maks ${maxSizeMB}MB).` };
  }
  return { allowed: true };
}

export default function FileUploader({
  taskId,
  onUploadComplete,
  initialAttachments = [],
  maxSizeMB = MAX_FILE_SIZE_MB,
  disabled = false,
}: FileUploaderProps) {
  const [files, setFiles] = useState<File[]>([]);
  const [uploading, setUploading] = useState(false);
  const [attachments, setAttachments] = useState<Attachment[]>(initialAttachments);

  // Sinkronkan lampiran dari parent (mis. setelah load/refresh di halaman detail).
  useEffect(() => {
    if (!uploading) setAttachments(initialAttachments);
  }, [initialAttachments, uploading]);

  const handleDrop = (e: React.DragEvent) => {
    e.preventDefault();
    const droppedFiles = Array.from(e.dataTransfer.files);
    addFiles(droppedFiles);
  };

  const handleFileSelect = (e: React.ChangeEvent<HTMLInputElement>) => {
    const selectedFiles = Array.from(e.target.files!);
    addFiles(selectedFiles);
  };

  const addFiles = (files: File[]) => {
    const validFiles: File[] = [];
    const errors: string[] = [];

    for (const file of files) {
      const result = isFileAllowed(file, maxSizeMB);
      if (result.allowed) {
        validFiles.push(file);
      } else {
        errors.push(`${file.name}: ${result.reason}`);
      }
    }

    if (errors.length > 0) {
      alert(errors.join("\n"));
    }

    setFiles((prev) => [...prev, ...validFiles]);
  };

  const removeFile = (index: number) => {
    setFiles((prev) => prev.filter((_, i) => i !== index));
  };

  const removeAttachment = (id: number) => {
    setAttachments((prev) => prev.filter((a) => a.id !== id));
  };

  const uploadFiles = async () => {
    if (files.length === 0) return;
    if (!taskId) {
      alert("Tugas belum disimpan. Simpan tugas terlebih dahulu sebelum menambahkan lampiran.");
      return;
    }

    setUploading(true);
    try {
      for (const file of files) {
        await api.uploadAttachment(taskId, file);
      }
      setFiles([]);
      // Refresh attachments list
      const updated = await api.listAttachments(taskId);
      const list = Array.isArray(updated) ? updated : [];
      setAttachments(list);
      if (onUploadComplete) {
        onUploadComplete(list);
      }
    } catch (e: any) {
      alert(e.message || "Gagal mengunggah lampiran.");
    } finally {
      setUploading(false);
    }
  };

  const downloadAttachment = async (attachment: Attachment) => {
    try {
      const { blob, filename } = await api.downloadAttachment(taskId!, attachment.id);
      const url = window.URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = filename;
      document.body.appendChild(a);
      a.click();
      window.URL.revokeObjectURL(url);
      document.body.removeChild(a);
    } catch (e: any) {
      alert(e.message || "Gagal mengunduh lampiran.");
    }
  };

  const deleteAttachment = async (id: number) => {
    if (!taskId) return;
    try {
      await api.deleteAttachment(taskId, id);
      setAttachments((prev) => prev.filter((a) => a.id !== id));
    } catch (e: any) {
      alert(e.message || "Gagal menghapus lampiran.");
    }
  };

  const hasFiles = files.length > 0;
  const hasAttachments = attachments.length > 0;

  return (
    <div className="space-y-3">
      {/* Upload zone */}
      <div
        className="rounded-lg border border-dashed border-edge bg-ink/30 p-4 text-center transition-all hover:border-brand/50"
        onDragOver={(e) => {
          e.preventDefault();
        }}
        onDragLeave={(e) => {
          e.preventDefault();
        }}
        onDrop={handleDrop}
      >
        <input
          type="file"
          multiple
          accept={ALLOWED_EXTENSIONS.join(",")}
          className="hidden"
          onChange={handleFileSelect}
        />
        <div className="flex flex-col items-center gap-2">
          <span className="text-xl">📎</span>
          <span className="text-sm text-slate-300">
            {hasFiles ? `${files.length} file siap diunggah` : "Seret file ke sini atau klik untuk memilih"}
          </span>
          {hasFiles && (
            <button
              className="btn btn-sm btn-primary mt-2"
              onClick={uploadFiles}
              disabled={uploading}
            >
              {uploading ? "Mengunggah..." : "Unggah Lampiran"}
            </button>
          )}
        </div>
        <p className="text-[10px] text-slate-500 mt-1">
          Maksimal {maxSizeMB}MB per file. Tipe: PDF, dokumen, gambar, teks, kode, CSV, JSON, ZIP, dan lainnya.
        </p>
      </div>

      {/* Pending files */}
      {hasFiles && (
        <div className="rounded-lg border border-edge bg-ink/40 p-3">
          <div className="flex items-center justify-between mb-2">
            <span className="text-xs font-bold text-slate-200">File siap diunggah ({files.length})</span>
            <button className="btn btn-sm" onClick={() => setFiles([])}>
              Hapus semua
            </button>
          </div>
          <div className="space-y-1">
            {files.map((file, index) => (
              <div key={index} className="flex items-center gap-2 bg-ink/30 rounded-lg p-2">
                <span className="text-[10px] text-slate-500 shrink-0">
                  {file.name.split(".").pop()?.toUpperCase()}
                </span>
                <div className="flex-1 min-w-0">
                  <div className="truncate text-[10px] text-slate-200">{file.name}</div>
                  <div className="text-[9px] text-slate-600">{formatBytes(file.size)}</div>
                </div>
                <button
                  className="btn btn-xs text-rose-400 hover:bg-rose-500/20"
                  onClick={() => removeFile(index)}
                >
                  ✕
                </button>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Existing attachments */}
      {hasAttachments && (
        <div className="rounded-lg border border-edge bg-ink/30 p-3">
          <div className="flex items-center justify-between mb-2">
            <span className="text-xs font-bold text-slate-200">Lampiran ({attachments.length})</span>
            <div className="text-xs text-slate-500"></div>
          </div>
          <div className="space-y-1">
            {attachments.map((attachment) => (
              <div key={attachment.id} className="flex items-center gap-2 rounded-lg border border-edge/50 bg-ink/20 p-2">
                <span className="text-[10px] text-slate-500 shrink-0">
                  {attachment.filename.split(".").pop()?.toUpperCase()}
                </span>
                <div className="flex-1 min-w-0">
                  <div className="truncate text-[10px] text-slate-200">{attachment.filename}</div>
                  <div className="text-[9px] text-slate-600">
                    {formatBytes(attachment.size_bytes)}
                  </div>
                </div>
                <div className="flex shrink-0 gap-1">
                  <button
                    className="btn btn-xs text-sky-400 hover:bg-sky-500/20"
                    onClick={() => downloadAttachment(attachment)}
                    title="Unduh"
                  >
                    👁
                  </button>
                  <button
                    className="btn btn-xs text-rose-400 hover:bg-rose-500/20"
                    onClick={() => deleteAttachment(attachment.id)}
                    title="Hapus"
                  >
                    ✕
                  </button>
                </div>
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}