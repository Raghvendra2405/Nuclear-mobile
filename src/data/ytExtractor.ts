// Thin wrapper around the native YtExtractor module (Kotlin + NewPipeExtractor,
// see android/ — built by Codex per conversation.md's frozen interface). Falls
// back to youtubeInnertube.ts (youtubei.js-based, cross-platform) when the
// native module isn't linked — i.e. always on iOS, which has no native port.
import { NativeModules } from 'react-native';

import * as innertubeExtractor from './youtubeInnertube';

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

export const isNativeExtractorLinked = (): boolean => native != null;

const impl: NativeYtExtractor = native ?? innertubeExtractor;

export const searchVideos = (query: string): Promise<FlatCandidate[]> => impl.search(query);
export const extractFormat = (videoId: string): Promise<ExtractedFormat> => impl.extract(videoId);
