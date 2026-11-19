import { Buffer } from 'node:buffer';

/** Encodes exactly the bytes of the view, without copying them. */
export function toBase64(bytes: Uint8Array): string {
	return Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength).toString('base64');
}
