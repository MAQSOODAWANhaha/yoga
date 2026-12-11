"use client";

import { Camera, Check, Trash2, Upload } from "lucide-react";
import { useId, useRef, useState, type DragEvent, type ReactNode } from "react";

const ACCEPTED_TYPES = new Set(["image/jpeg", "image/png", "image/webp"]);

export function PhotoUploadField({
  id,
  inputAriaLabel,
  src,
  alt,
  emptyLabel = "点击或拖拽上传照片",
  uploadLabel,
  ready = false,
  uploading = false,
  disabled = false,
  showCenterGuide = true,
  isLocalPreview = false,
  footerLeft,
  onFileSelect,
  onRemove,
  removeAriaLabel = "删除照片",
  frameClassName = "",
}: {
  id?: string;
  inputAriaLabel: string;
  src?: string;
  alt: string;
  emptyLabel?: string;
  uploadLabel?: string;
  ready?: boolean;
  uploading?: boolean;
  disabled?: boolean;
  showCenterGuide?: boolean;
  isLocalPreview?: boolean;
  footerLeft?: ReactNode;
  onFileSelect: (file: File) => void;
  onRemove?: () => void;
  removeAriaLabel?: string;
  frameClassName?: string;
}) {
  const generatedId = useId();
  const fileId = id ?? generatedId;
  const inputRef = useRef<HTMLInputElement>(null);
  const [dragging, setDragging] = useState(false);
  const [dropError, setDropError] = useState("");

  function acceptFile(file?: File) {
    if (!file || disabled) return;
    if (file.type && !ACCEPTED_TYPES.has(file.type)) {
      setDropError("仅支持 JPG、PNG 或 WebP 格式照片。");
      return;
    }
    setDropError("");
    onFileSelect(file);
  }

  function handleDragOver(event: DragEvent<HTMLLabelElement>) {
    if (disabled) return;
    event.preventDefault();
    setDragging(true);
  }

  function handleDragLeave(event: DragEvent<HTMLLabelElement>) {
    if (event.currentTarget.contains(event.relatedTarget as Node | null)) return;
    setDragging(false);
  }

  function handleDrop(event: DragEvent<HTMLLabelElement>) {
    event.preventDefault();
    setDragging(false);
    const file = event.dataTransfer.files?.[0];
    acceptFile(file);
  }

  const triggerText = uploadLabel ?? (src ? "重拍" : "上传");

  return (
    <div className="flex min-w-0 flex-col gap-2">
      <div
        className={`relative overflow-hidden rounded-[var(--radius-md)] border bg-surface-muted transition-colors ${dragging ? "border-dashed border-primary bg-primary-soft/50" : "border-[var(--divider)]"} ${frameClassName}`}
      >
        <label
          htmlFor={fileId}
          onDragOver={handleDragOver}
          onDragLeave={handleDragLeave}
          onDrop={handleDrop}
          className={`relative grid aspect-[3/4] w-full place-items-center overflow-hidden ${disabled ? "cursor-not-allowed opacity-70" : "cursor-pointer"}`}
        >
          {src ? (
            <>
              {/* Staff previews use authenticated app endpoints or local blob URLs. */}
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img
                src={src}
                alt={alt}
                loading={isLocalPreview ? undefined : "eager"}
                decoding="async"
                className="ui-photo-preview block size-full object-contain object-center"
              />
              {showCenterGuide && (
                <span
                  aria-hidden="true"
                  className="pointer-events-none absolute inset-y-0 left-1/2 w-px -translate-x-1/2 bg-primary/45"
                />
              )}
              {ready && (
                <span
                  aria-hidden="true"
                  className="ui-photo-badge absolute right-2.5 top-2.5 grid size-6 place-items-center rounded-full bg-primary text-white shadow-sm"
                >
                  <Check size={13} strokeWidth={2.5} className="ui-check" />
                </span>
              )}
            </>
          ) : (
            <span className="grid justify-items-center gap-1.5 px-3 text-center text-xs font-medium text-muted">
              <span className="grid size-10 place-items-center rounded-full bg-white text-primary shadow-xs">
                {dragging ? <Upload size={19} aria-hidden="true" /> : <Camera size={19} aria-hidden="true" />}
              </span>
              <span>{emptyLabel}</span>
            </span>
          )}
          {uploading && (
            <span className="ui-photo-uploading absolute inset-0 grid place-items-center text-xs font-medium text-primary">
              上传中…
            </span>
          )}
          <input
            ref={inputRef}
            id={fileId}
            type="file"
            aria-label={inputAriaLabel}
            accept="image/jpeg,image/png,image/webp"
            disabled={disabled}
            className="sr-only"
            onChange={(event) => {
              const file = event.currentTarget.files?.[0];
              acceptFile(file);
              event.currentTarget.value = "";
            }}
          />
        </label>
      </div>

      {dropError && (
        <p role="alert" className="text-xs font-medium text-error">
          {dropError}
        </p>
      )}

      <div className="flex min-h-9 flex-wrap items-center gap-2 px-0.5 max-sm:flex-col max-sm:items-stretch">
        {footerLeft && <div className="min-w-0 max-w-full flex-auto text-xs text-muted *:max-w-full">{footerLeft}</div>}
        <div className="ms-auto flex max-w-full shrink-0 flex-wrap items-center justify-end gap-2 max-sm:ms-0 max-sm:justify-start">
          <button
            type="button"
            disabled={disabled}
            onClick={() => inputRef.current?.click()}
            className="inline-flex min-h-8 max-w-full shrink-0 items-center justify-center gap-1 rounded-full bg-primary-soft px-2.5 text-xs font-medium text-primary transition-colors hover:bg-primary hover:text-white disabled:cursor-not-allowed disabled:opacity-55 max-sm:grow"
          >
            <Upload size={12} aria-hidden="true" />
            {triggerText}
          </button>
          {onRemove && (
            <button
              type="button"
              disabled={disabled}
              aria-label={removeAriaLabel}
              onClick={onRemove}
              className="inline-flex min-h-8 max-w-full shrink-0 items-center justify-center gap-1 rounded-full px-2 text-xs font-medium text-muted transition-colors hover:bg-error-soft/60 hover:text-error disabled:cursor-not-allowed disabled:opacity-55 max-sm:grow"
            >
              <Trash2 size={12} aria-hidden="true" />
              删除
            </button>
          )}
        </div>
      </div>
    </div>
  );
}
