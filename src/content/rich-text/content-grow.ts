import { createContext } from 'react';

/**
 * Lets nested content (e.g. a revealed spoiler) ask its host to stop clipping it. Comment rows
 * collapse long posts; without this a revealed spoiler can sit entirely inside the clipped area.
 */
export const ContentGrowContext = createContext<(() => void) | null>(null);
