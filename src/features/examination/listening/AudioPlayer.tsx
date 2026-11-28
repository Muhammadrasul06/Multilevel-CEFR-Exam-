import { useEffect, useRef, useState } from 'react';
import { Play, Pause, Volume2, VolumeX, AlertTriangle } from 'lucide-react';
import type { AssetRecord } from '../../../../shared/types.ts';

interface AudioPlayerProps {
  asset: AssetRecord | null | undefined;
  partTitle: string;
  maxPlays: number | null;
  allowSeek: boolean;
}

function formatClock(sec: number): string {
  if (!Number.isFinite(sec) || sec < 0) return '00:00';
  const mins = Math.floor(sec / 60);
  const secs = Math.floor(sec % 60);
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
}

export function AudioPlayer({ asset, partTitle, maxPlays, allowSeek }: AudioPlayerProps) {
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const [playing, setPlaying] = useState(false);
  const [currentTime, setCurrentTime] = useState(0);
  const [duration, setDuration] = useState(0);
  const [volume, setVolume] = useState(0.9);
  const [muted, setMuted] = useState(false);
  const [playsCompleted, setPlaysCompleted] = useState(0);
  const [playbackError, setPlaybackError] = useState<string | null>(null);

  useEffect(() => {
    setPlaying(false);
    setCurrentTime(0);
    setDuration(0);
    setPlaybackError(null);
    if (audioRef.current) {
      audioRef.current.pause();
      audioRef.current.currentTime = 0;
    }
  }, [asset?.id]);

  if (!asset) {
    return (
      <div className="p-3.5 bg-amber-50 border border-amber-200 rounded-lg flex items-center gap-3 text-xs text-amber-900">
        <AlertTriangle className="w-4 h-4 text-amber-700 shrink-0" />
        <span>
          No audio file is attached to <strong>{partTitle}</strong>. You can attach audio in the
          Conversion Preview.
        </span>
      </div>
    );
  }

  const playLimitReached = maxPlays !== null && playsCompleted >= maxPlays;

  function togglePlay() {
    const el = audioRef.current;
    if (!el) return;
    if (playing) {
      el.pause();
      setPlaying(false);
    } else {
      if (playLimitReached) return;
      setPlaybackError(null);
      void el
        .play()
        .then(() => setPlaying(true))
        .catch((err) => {
          setPlaying(false);
          setPlaybackError(
            err instanceof Error && err.message
              ? `Unable to play audio (${err.message}). Verify the audio file format is supported by your browser.`
              : 'Unable to play this audio file. Verify the audio file format or re-upload it.'
          );
        });
    }
  }

  return (
    <div className="space-y-2">
      <div className="bg-slate-900 text-white rounded-xl px-4 py-3 flex flex-wrap items-center gap-4">
        <audio
          ref={audioRef}
          src={asset.url}
          preload="metadata"
          onLoadedMetadata={(e) => {
            setDuration(e.currentTarget.duration || 0);
            setPlaybackError(null);
          }}
          onTimeUpdate={(e) => setCurrentTime(e.currentTarget.currentTime)}
          onEnded={() => {
            setPlaying(false);
            setPlaysCompleted((c) => c + 1);
          }}
          onError={() => {
            setPlaying(false);
            setPlaybackError(
              `Audio file "${asset.original_filename}" could not be loaded or decoded. Try re-uploading it in MP3 or WAV format.`
            );
          }}
        />

      <button
        type="button"
        disabled={playLimitReached && !playing}
        onClick={togglePlay}
        aria-label={playing ? 'Pause listening audio' : 'Play listening audio'}
        className="w-9 h-9 rounded-lg bg-blue-600 hover:bg-blue-500 flex items-center justify-center shrink-0 cursor-pointer disabled:opacity-40"
      >
        {playing ? <Pause className="w-4 h-4" /> : <Play className="w-4 h-4 ml-0.5" />}
      </button>

      <div className="flex-1 min-w-48">
        <div className="flex items-center justify-between text-xs text-slate-300 mb-1">
          <span className="truncate pr-2 font-medium">{asset.original_filename}</span>
          <span className="font-mono tabular-nums shrink-0">
            {formatClock(currentTime)} / {formatClock(duration)}
          </span>
        </div>
        <input
          type="range"
          min={0}
          max={duration || 100}
          step={0.5}
          value={currentTime}
          disabled={!allowSeek}
          onChange={(e) => {
            if (!allowSeek || !audioRef.current) return;
            const next = Number(e.target.value);
            audioRef.current.currentTime = next;
            setCurrentTime(next);
          }}
          aria-label="Audio playback progress"
          className="w-full h-1.5 accent-blue-500 cursor-pointer disabled:cursor-not-allowed"
        />
      </div>

      {maxPlays !== null && (
        <span className="text-xs font-mono tabular-nums text-slate-300 shrink-0">
          Plays: {playsCompleted}/{maxPlays}
        </span>
      )}

      <div className="flex items-center gap-2 shrink-0">
        <button
          type="button"
          onClick={() => {
            const nextMuted = !muted;
            setMuted(nextMuted);
            if (audioRef.current) audioRef.current.muted = nextMuted;
          }}
          aria-label={muted ? 'Unmute audio' : 'Mute audio'}
          className="p-1.5 text-slate-300 hover:text-white cursor-pointer"
        >
          {muted ? <VolumeX className="w-4 h-4" /> : <Volume2 className="w-4 h-4" />}
        </button>
        <input
          type="range"
          min={0}
          max={1}
          step={0.05}
          value={muted ? 0 : volume}
          onChange={(e) => {
            const v = Number(e.target.value);
            setVolume(v);
            setMuted(v === 0);
            if (audioRef.current) {
              audioRef.current.volume = v;
              audioRef.current.muted = v === 0;
            }
          }}
          aria-label="Audio volume"
          className="w-20 h-1.5 accent-blue-500 cursor-pointer"
        />
      </div>
      </div>
      {playbackError && (
        <div
          role="alert"
          className="p-3 bg-red-50 border border-red-200 rounded-lg flex items-center gap-2.5 text-xs text-red-800"
        >
          <AlertTriangle className="w-4 h-4 text-red-700 shrink-0" />
          <span>{playbackError}</span>
        </div>
      )}
    </div>
  );
}

