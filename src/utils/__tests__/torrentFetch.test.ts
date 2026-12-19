/**
 * Ensures web torrent fetch does not double-wrap stream-proxy URLs.
 */

jest.mock("react-native", () => ({ Platform: { OS: "web" } }));

jest.mock("@/utils/streamingEnv", () => ({
  getStreamProxyOrigin: jest.fn(() => "http://proxy.example.test:3333"),
  getTorrentFetchProxyUrl: jest.fn(
    () => "http://proxy.example.test:3333/torrent-fetch",
  ),
}));

jest.mock("axios", () => ({
  get: jest.fn(async (url: string) => ({ data: url })),
}));

import axios from "axios";
import { torrentFetchText } from "../torrent/torrentFetch";

const mockedGet = axios.get as jest.MockedFunction<typeof axios.get>;

describe("torrentFetchText", () => {
  beforeEach(() => {
    mockedGet.mockClear();
  });

  it("fetches /nyaa proxy URLs directly on web without torrent-fetch wrapper", async () => {
    const nyaaProxyUrl =
      "http://proxy.example.test:3333/nyaa?f=0&c=1_2&q=One+Piece+-+01";
    const result = await torrentFetchText(nyaaProxyUrl);
    expect(mockedGet).toHaveBeenCalledWith(
      nyaaProxyUrl,
      expect.objectContaining({ responseType: "text" }),
    );
    expect(result).toBe(nyaaProxyUrl);
  });

  it("wraps external indexer URLs with torrent-fetch on web", async () => {
    const external = "https://feed.animetosho.org/json?only_tor=1&q=test";
    await torrentFetchText(external);
    expect(mockedGet).toHaveBeenCalledWith(
      `http://proxy.example.test:3333/torrent-fetch?url=${encodeURIComponent(external)}`,
      expect.any(Object),
    );
  });
});
