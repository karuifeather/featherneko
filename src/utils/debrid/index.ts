import { validateToken as validateRealDebridToken } from '@/utils/realDebridClient';
import { resolveAllDebridMagnet, validateAllDebridToken } from '@/utils/debrid/allDebridClient';
import { resolvePremiumizeMagnet, validatePremiumizeToken } from '@/utils/debrid/premiumizeClient';
import { resolveTorboxMagnet, validateTorboxToken } from '@/utils/debrid/torboxClient';
import type {
  DebridProviderId,
  DebridResolvedStream,
  DebridUserInfo,
} from '@/utils/debrid/types';

export * from '@/utils/debrid/types';

export async function validateDebridToken(
  provider: DebridProviderId,
  token: string
): Promise<DebridUserInfo> {
  const trimmed = token.trim();
  switch (provider) {
    case 'realdebrid': {
      const user = await validateRealDebridToken(trimmed);
      return {
        username: user.username,
        email: user.email,
        isPremium: user.type === 'premium',
      };
    }
    case 'alldebrid':
      return validateAllDebridToken(trimmed);
    case 'torbox':
      return validateTorboxToken(trimmed);
    case 'premiumize':
      return validatePremiumizeToken(trimmed);
  }
}

export async function resolveDebridMagnet(
  provider: DebridProviderId,
  token: string,
  magnet: string,
  options?: { episodeNumber?: number }
): Promise<DebridResolvedStream> {
  const trimmed = token.trim();
  switch (provider) {
    case 'alldebrid':
      return resolveAllDebridMagnet(trimmed, magnet, options);
    case 'torbox':
      return resolveTorboxMagnet(trimmed, magnet, options);
    case 'premiumize':
      return resolvePremiumizeMagnet(trimmed, magnet, options);
    case 'realdebrid':
      throw new Error('Use RealDebridAdapter for Real-Debrid magnet resolution');
  }
}
