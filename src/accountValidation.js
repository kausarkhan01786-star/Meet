export const MAX_PROFILE_PHOTO_BYTES = 5 * 1024 * 1024;
export const PROFILE_PHOTO_TYPES = new Set([
  "image/jpeg",
  "image/png",
  "image/webp",
  "image/gif",
]);

export function normalizeAccountName(value) {
  return typeof value === "string" ? value.trim().replace(/\s+/g, " ") : "";
}

export function isValidAccountName(value) {
  const name = normalizeAccountName(value);
  return name.length >= 2 && name.length <= 40;
}

export function getProfilePhotoError(file) {
  if (!file) return "";
  if (!PROFILE_PHOTO_TYPES.has(file.type))
    return "Choose a JPEG, PNG, WebP, or GIF image.";
  if (file.size > MAX_PROFILE_PHOTO_BYTES)
    return "Profile photos must be 5 MB or smaller.";
  return "";
}
