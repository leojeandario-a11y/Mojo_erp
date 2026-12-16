import "server-only";
import { del, get, issueSignedToken, presignUrl } from "@vercel/blob";

export type PrivateUploadPurpose =
  | "finance-transaction"
  | "hr-employee"
  | "fund-withdrawal"
  | "store-product-image";

export class PrivateBlobStorageError extends Error {}

export function isPrivateBlobStoragePath(pathname: string) {
  return /^private\/(?:finance-transaction|hr-employee|fund-withdrawal|store-product-image)\/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.(?:pdf|jpg|jpeg|png|webp)$/i.test(pathname);
}

export function belongsToPrivateUpload(
  pathname: string,
  purpose: PrivateUploadPurpose,
  userId: string,
) {
  return isPrivateBlobStoragePath(pathname)
    && pathname.startsWith(`private/${purpose}/${userId}/`);
}

export async function createPrivateUploadUrl(
  pathname: string,
  contentType: string,
  sizeBytes: number,
) {
  if (!isPrivateBlobStoragePath(pathname)) {
    throw new PrivateBlobStorageError("Invalid private upload path.");
  }
  if (!process.env.BLOB_STORE_ID
    || (!process.env.VERCEL_OIDC_TOKEN && !process.env.BLOB_READ_WRITE_TOKEN)) {
    throw new PrivateBlobStorageError("Connect a private Vercel Blob store before uploading files.");
  }

  const validUntil = Date.now() + 10 * 60 * 1000;
  const token = await issueSignedToken({
    pathname,
    operations: ["put"],
    allowedContentTypes: [contentType],
    maximumSizeInBytes: sizeBytes,
    validUntil,
  });
  const result = await presignUrl(token, {
    operation: "put",
    pathname,
    access: "private",
    allowedContentTypes: [contentType],
    maximumSizeInBytes: sizeBytes,
    addRandomSuffix: false,
    allowOverwrite: false,
    validUntil,
  });
  return result.presignedUrl;
}

export async function readPrivateBlob(pathname: string) {
  if (!isPrivateBlobStoragePath(pathname)) {
    throw new PrivateBlobStorageError("Invalid private upload path.");
  }
  const result = await get(pathname, { access: "private", useCache: false });
  if (!result || result.statusCode !== 200 || !result.stream) {
    throw new PrivateBlobStorageError("The uploaded private file could not be found.");
  }
  return Buffer.from(await new Response(result.stream).arrayBuffer());
}

export async function deletePrivateBlob(pathname: string) {
  if (!isPrivateBlobStoragePath(pathname)) return;
  await del(pathname);
}
