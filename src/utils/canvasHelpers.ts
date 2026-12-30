/** Nome leggibile e ordinabile: scattocoach-2026-12-30-1542.jpg */
export function photoName(at: number, suffix = ''): string {
  const date = new Date(at);
  const two = (value: number) => String(value).padStart(2, '0');
  const day = `${date.getFullYear()}-${two(date.getMonth() + 1)}-${two(date.getDate())}`;
  return `scattocoach-${day}-${two(date.getHours())}${two(date.getMinutes())}${suffix}.jpg`;
}

export function downloadPhoto(photo: Blob, name: string): void {
  const url = URL.createObjectURL(photo);
  const link = document.createElement('a');
  link.href = url;
  link.download = name;
  document.body.append(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
}

const asFile = (photo: Blob, name: string) => new File([photo], name, { type: photo.type || 'image/jpeg' });

export function canSharePhoto(photo: Blob): boolean {
  return navigator.canShare?.({ files: [asFile(photo, 'foto.jpg')] }) ?? false;
}

/** Apre il pannello di condivisione del telefono; chiuderlo senza scegliere non e' un errore. */
export async function sharePhoto(photo: Blob, name: string): Promise<void> {
  try {
    await navigator.share({ files: [asFile(photo, name)] });
  } catch (error) {
    if (!(error instanceof DOMException && error.name === 'AbortError')) downloadPhoto(photo, name);
  }
}
