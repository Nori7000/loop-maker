const safeName = (title) => (String(title ?? '').replace(/[\\/:*?"<>|\u0000-\u001f]/g, '').trim() || 'loopmaker');

function download(file) {
  const url = URL.createObjectURL(file);
  const a = document.createElement('a');
  a.href = url;
  a.download = file.name;
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10000);
}

const makeFile = (blob, title) => new File([blob], `${safeName(title)}.mp4`, { type: blob.type || 'video/mp4' });

// Plain download (used for apps that never appear in the share sheet, e.g. TikTok).
export function saveVideo(blob, title) {
  download(makeFile(blob, title));
  return 'downloaded';
}

export async function shareVideo(blob, title) {
  const file = makeFile(blob, title);
  if (typeof navigator.share === 'function' && navigator.canShare?.({ files: [file] })) {
    try {
      await navigator.share({ files: [file], title: String(title ?? '') });
      return 'shared';
    } catch (e) {
      if (e?.name === 'AbortError') return 'cancelled';
      // any other failure (e.g. permission refused): fall through to a plain download
    }
  }
  download(file);
  return 'downloaded';
}
