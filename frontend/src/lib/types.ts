export interface User {
  id: string;
  email: string;
  display_name: string;
  is_guest: boolean;
  created_at: string;
}

export interface Song {
  id: string;
  user_id: string;
  title: string;
  artist: string | null;
  original_filename: string;
  duration: number;
  sample_rate: number;
  channels: number;
  file_format: string;
  file_size_bytes: number;
  waveform_peaks: number[];
  detected_key: string | null;
  bpm: number | null;
  analysis_status: string;
  separation_status: string;
  created_at: string;
  updated_at: string;
}

export interface Job {
  id: string;
  song_id: string;
  job_type: string;
  model_name: string;
  model_version: string;
  status: "queued" | "processing" | "completed" | "failed" | "cancelled";
  progress: number;
  stage_message: string | null;
  error_message: string | null;
  created_at: string;
  completed_at: string | null;
}

export interface ChordEvent {
  id: string;
  song_id: string;
  source_stem_id: string | null;
  start_time: number;
  end_time: number;
  chord_name: string;
  confidence: number;
  beat_position: number | null;
  bar_position: number | null;
  manually_edited: boolean;
  sort_order: number;
}

export interface SongSection {
  id: string;
  song_id: string;
  section_name: string;
  start_time: number;
  end_time: number;
  sort_order: number;
}

export interface BarMarker {
  bar_number: number;
  start_time: number;
  end_time: number;
}

export interface SongAnalysis {
  id: string;
  song_id: string;
  source_stem_id: string | null;
  detected_key: string;
  key_confidence: number;
  bpm: number;
  time_signature: string;
  beats: number[];
  downbeats: number[];
  bars: BarMarker[];
  analyzer_name: string;
  analysis_version: string;
  chords: ChordEvent[];
  sections: SongSection[];
}

export interface StemAsset {
  id: string;
  song_id: string;
  instrument_name: string;
  model_name: string;
  is_experimental: boolean;
  duration: number;
  sample_rate: number;
  waveform_peaks: number[];
  processing_status: string;
  created_at: string;
}

export interface ChordSheet {
  id: string;
  song_id: string;
  title: string;
  artist: string | null;
  lyrics_content: string;
  chordpro_content: string;
  original_key: string;
  transposed_key: string;
  capo: number;
  bpm: number;
  created_at: string;
  updated_at: string;
}

export interface PracticeLoop {
  id: string;
  song_id: string;
  loop_name: string;
  start_time: number;
  end_time: number;
  created_at: string;
}

export interface SystemCapabilities {
  chord_analyzer: string;
  beat_tracker: string;
  ffmpeg_available: boolean;
  max_upload_mb: number;
  max_duration_seconds: number;
  stem_providers: {
    spectral: boolean;
    demucs: boolean;
    stemconsole: boolean;
  };
  supported_formats: string[];
  google_client_id?: string;
}

export interface CloudYouTubeSession {
  id: string;
  video_id: string;
  title: string;
  chordpro_content: string;
  chords: {
    id: string;
    start_time: number;
    end_time: number;
    chord_name: string;
    confidence: number;
  }[];
  updated_at: string;
}
