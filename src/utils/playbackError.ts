/**
 * Convert raw native ExoPlayer / AVPlayer / HLS exceptions into concise user-friendly messages.
 */
export function formatVideoPlaybackError(raw: string | null | undefined): string {
  if (!raw || !raw.trim()) {
    return "Couldn't play this stream. Tap Retry or choose another source.";
  }

  const msg = raw.trim();

  if (/\b403\b|response code:\s*403|http 403/i.test(msg)) {
    return 'This stream host blocked playback (403). Try another source.';
  }
  if (/\b404\b|response code:\s*404|http 404/i.test(msg)) {
    return 'Stream file was not found (404). Try another source.';
  }
  if (/\b(502|503|504)\b|response code:\s*50[234]/i.test(msg)) {
    return 'Stream server returned a temporary error. Try again or switch sources.';
  }
  if (/UnrecognizedInputFormatException|#EXTM3U|could read the stream/i.test(msg)) {
    return "Stream format couldn't be decoded. Try switching to another source.";
  }
  if (
    /UnknownHostException|Unable to connect|Failed to connect|SocketTimeoutException|timed out|Network error/i.test(
      msg
    )
  ) {
    return "Couldn't reach the stream server. Check your connection or switch sources.";
  }

  const stripped = msg
    .replace(/^([a-zA-Z0-9_$.]+(?:Exception|Error)):\s*/g, '')
    .replace(/\s*\{[^}]*\}\s*$/g, '')
    .trim();

  if (!stripped) {
    return "Couldn't play this stream. Tap Retry or choose another source.";
  }
  return stripped.length > 120 ? `${stripped.slice(0, 117)}…` : stripped;
}
