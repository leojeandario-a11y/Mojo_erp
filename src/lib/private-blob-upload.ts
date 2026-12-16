"use client";

export type PrivateUploadPurpose =
  | "finance-transaction"
  | "hr-employee"
  | "fund-withdrawal"
  | "store-product-image";

export interface PrivateUploadResult {
  storagePath: string;
  fileName: string;
  contentType: string;
  sizeBytes: number;
}

interface ApiResponse {
  enabled?: boolean;
  error?: string;
  pathname?: string;
  uploadUrl?: string;
}

let uploadModeRequest: Promise<boolean> | null = null;

export function privateUploadsEnabled() {
  if (!uploadModeRequest) {
    uploadModeRequest = fetch("/api/v1/storage/uploads")
      .then(async (response) => {
        const result = await response.json() as ApiResponse;
        if (!response.ok) throw new Error(result.error ?? "Unable to check file storage configuration.");
        return result.enabled === true;
      })
      .catch((error: unknown) => {
        uploadModeRequest = null;
        throw error;
      });
  }
  return uploadModeRequest;
}

export async function uploadPrivateFile(
  file: File,
  purpose: PrivateUploadPurpose,
  ownerId?: string,
): Promise<PrivateUploadResult> {
  const response = await fetch("/api/v1/storage/uploads", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      purpose,
      ...(ownerId ? { ownerId } : {}),
      fileName: file.name,
      contentType: file.type,
      sizeBytes: file.size,
    }),
  });
  const result = await response.json() as ApiResponse;
  if (!response.ok || !result.pathname || !result.uploadUrl) {
    throw new Error(result.error ?? "Unable to prepare private file upload.");
  }

  const uploadResponse = await fetch(result.uploadUrl, {
    method: "PUT",
    headers: { "content-type": file.type },
    body: file,
  });
  if (!uploadResponse.ok) {
    throw new Error(`Private file upload failed (HTTP ${uploadResponse.status}).`);
  }
  return {
    storagePath: result.pathname,
    fileName: file.name,
    contentType: file.type,
    sizeBytes: file.size,
  };
}
