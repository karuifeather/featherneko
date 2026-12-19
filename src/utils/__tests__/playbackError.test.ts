import { formatVideoPlaybackError } from '../playbackError';

describe('formatVideoPlaybackError', () => {
  it('maps HTTP 403/404/network/format errors into user-friendly text', () => {
    expect(formatVideoPlaybackError('Upstream returned Response code: 403')).toMatch(/403/i);
    expect(formatVideoPlaybackError('HTTP 404 Not Found')).toMatch(/404/i);
    expect(
      formatVideoPlaybackError(
        'UnrecognizedInputFormatException: None of the available extractors could read the stream. First chunk #EXTM3U'
      )
    ).toMatch(/format couldn't be decoded/i);
    expect(formatVideoPlaybackError('UnknownHostException: animeapi.net')).toMatch(
      /Couldn't reach/i
    );
  });

  it('handles empty or generic exceptions cleanly', () => {
    expect(formatVideoPlaybackError('')).toMatch(/Couldn't play/i);
    expect(
      formatVideoPlaybackError('java.lang.IllegalStateException: Player released {code=100}')
    ).toBe('Player released');
  });
});
