// Thin wrapper around the native YtExtractor module (Kotlin + NewPipeExtractor,
// see android/ — built by Codex per conversation.md's frozen interface). Falls
// back to a mock when the native module isn't linked yet, so the rest of the
// app is fully buildable/testable before the real native code lands.
import { NativeModules } from 'react-native';

export type FlatCandidate = {
  id: string;
  title: string;
  channel: string;
  durationSec: number;
};

export type ExtractedFormat = {
  url: string;
  codec: string;
  container: string;
  bitrateKbps: number;
  durationMs: number;
};

type NativeYtExtractor = {
  search(query: string): Promise<FlatCandidate[]>;
  extract(videoId: string): Promise<ExtractedFormat>;
};

const native = NativeModules.YtExtractor as NativeYtExtractor | undefined;

// --- Mock (used until Codex's native module is linked) -----------------------
const MOCK_DELAY_MS = 600;
const delay = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

const mock: NativeYtExtractor = {
  async search(query: string): Promise<FlatCandidate[]> {
    await delay(MOCK_DELAY_MS);
    return [
      { id: 'mock-1', title: `${query} (Official Audio)`, channel: `${query} - Topic`, durationSec: 210 },
      { id: 'mock-2', title: `${query} (Live)`, channel: 'Some Channel', durationSec: 245 },
      { id: 'mock-3', title: `${query} (Cover)`, channel: 'Cover Channel', durationSec: 198 },
    ];
  },
  async extract(videoId: string): Promise<ExtractedFormat> {
    await delay(MOCK_DELAY_MS);
    return {
      url: `https://mock.invalid/${videoId}.m4a`,
      codec: 'mp4a.40.2',
      container: 'm4a',
      bitrateKbps: 128,
      durationMs: 210_000,
    };
  },
};

export const isNativeExtractorLinked = (): boolean => native != null;

const impl: NativeYtExtractor = native ?? mock;

export const searchVideos = (query: string): Promise<FlatCandidate[]> => impl.search(query);
export const extractFormat = (videoId: string): Promise<ExtractedFormat> => impl.extract(videoId);
