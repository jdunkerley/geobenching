import exifr from "exifr";

export async function readGps(
  file: Blob,
): Promise<{ lat: number; lng: number } | null> {
  try {
    const gps = await exifr.gps(file);
    if (
      gps &&
      Number.isFinite(gps.latitude) &&
      Number.isFinite(gps.longitude)
    ) {
      return { lat: gps.latitude, lng: gps.longitude };
    }
  } catch {
    // no readable EXIF: fall through
  }
  return null;
}

/** A failure whose message is safe to show to the user. */
export class PhotoError extends Error {}

/** Re-encodes through a canvas, which drops all metadata, and steps quality down until it fits. */
export async function resizeToJpeg(
  file: Blob,
  maxEdge: number,
  maxBytes: number,
): Promise<Blob> {
  let bitmap: ImageBitmap;
  try {
    bitmap = await createImageBitmap(file, { imageOrientation: "from-image" });
  } catch {
    throw new PhotoError(
      "This photo could not be read. Please try a different one.",
    );
  }
  const canvas = document.createElement("canvas");
  try {
    const scale = Math.min(1, maxEdge / Math.max(bitmap.width, bitmap.height));
    canvas.width = Math.max(1, Math.round(bitmap.width * scale));
    canvas.height = Math.max(1, Math.round(bitmap.height * scale));
    const context = canvas.getContext("2d");
    if (!context) throw new PhotoError("This photo could not be processed.");
    context.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
  } finally {
    bitmap.close();
  }

  for (const quality of [0.8, 0.7, 0.6, 0.5, 0.4]) {
    const blob = await new Promise<Blob | null>((resolve) =>
      canvas.toBlob(resolve, "image/jpeg", quality),
    );
    if (blob && blob.size <= maxBytes) return blob;
  }
  throw new PhotoError("This photo could not be made small enough to upload.");
}

export async function prepareImages(
  file: Blob,
): Promise<{ main: Blob; thumb: Blob }> {
  return {
    main: await resizeToJpeg(file, 1600, 1_500_000),
    thumb: await resizeToJpeg(file, 400, 150_000),
  };
}
