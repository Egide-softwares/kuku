/** Hands a finished file to the person: the share sheet on a phone, with WhatsApp in it, or a download elsewhere. */
export async function saveFile(name: string, content: BlobPart, type: string): Promise<'shared' | 'saved' | 'cancelled'> {
  const file = new File([content], name, { type });
  if (matchMedia('(pointer: coarse)').matches && navigator.canShare?.({ files: [file] })) {
    try {
      await navigator.share({ files: [file], title: name });
      return 'shared';
    } catch (error) {
      if ((error as Error).name === 'AbortError') return 'cancelled';
      // The browser forgets the tap when the file takes long to make. Then it is saved instead.
    }
  }
  const link = document.createElement('a');
  link.href = URL.createObjectURL(file);
  link.download = name;
  link.click();
  setTimeout(() => URL.revokeObjectURL(link.href), 60_000);
  return 'saved';
}

export const fileName = (...parts: string[]) => parts.map((p) => p.normalize('NFD').replace(/[^\w-]+/g, '-').replace(/^-+|-+$/g, '')).filter(Boolean).join('_');
