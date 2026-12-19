import { Episode } from '@/types';
import React, { createContext, useCallback, useContext, useState } from 'react';

interface EpisodeContextType {
  selectedEpisode: Episode | null;
  /** MAL id of the anime `selectedEpisode` belongs to (null if unknown / no episode). */
  selectedEpisodeMalId: number | null;
  /**
   * `malId` records which anime the episode belongs to, so a screen can tell a stale episode
   * from another series (e.g. Naruto Ep 1 left over while opening another show's Ep 1).
   */
  setSelectedEpisode: (episode: Episode | null, malId?: number | null) => void;
}

const EpisodeContext = createContext<EpisodeContextType | undefined>(undefined);

export const useEpisodeContext = () => {
  const context = useContext(EpisodeContext);
  if (!context) {
    throw new Error('useEpisodeContext must be used within an EpisodeProvider');
  }
  return context;
};

const EpisodeProvider: React.FC<{ children: React.ReactNode }> = ({
  children,
}) => {
  const [selectedEpisode, setEpisodeState] = useState<Episode | null>(null);
  const [selectedEpisodeMalId, setSelectedEpisodeMalId] = useState<number | null>(null);

  const setSelectedEpisode = useCallback((episode: Episode | null, malId?: number | null) => {
    setEpisodeState(episode);
    setSelectedEpisodeMalId(episode ? (malId ?? null) : null);
  }, []);

  return (
    <EpisodeContext.Provider value={{ selectedEpisode, selectedEpisodeMalId, setSelectedEpisode }}>
      {children}
    </EpisodeContext.Provider>
  );
};

export default EpisodeProvider;
