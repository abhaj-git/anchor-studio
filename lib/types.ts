export type Generation = {
  title: string;
  reframe: string;
  mantraLyrics: string[];
  visualCaption: string;
};

export type AmbientTrack = "lofi" | "piano" | "rain";

export type SavedRecording = {
  id: string;
  title: string;
  track: AmbientTrack;
  createdAt: number;
  blob: Blob;
};
