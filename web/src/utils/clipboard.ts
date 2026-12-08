export function normalizeNotePath(path: string): string {
  return path.replace(/\\/g, '/').replace(/^\/+/, '');
}

export async function copyTextToClipboard(text: string): Promise<void> {
  if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
    try {
      await navigator.clipboard.writeText(text);
      return;
    } catch {
      // Fall back to execCommand when Clipboard API is unavailable or denied.
    }
  }

  if (typeof document === 'undefined') {
    throw new Error('Clipboard API is not available');
  }

  const textarea = document.createElement('textarea');
  textarea.value = text;
  textarea.setAttribute('readonly', '');
  textarea.style.position = 'fixed';
  textarea.style.opacity = '0';
  textarea.style.pointerEvents = 'none';
  document.body.appendChild(textarea);

  try {
    textarea.select();
    textarea.setSelectionRange?.(0, text.length);
    const copied = document.execCommand('copy');
    if (!copied) {
      throw new Error('Failed to copy to clipboard');
    }
  } finally {
    document.body.removeChild(textarea);
  }
}
