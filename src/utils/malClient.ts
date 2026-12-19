import axios, { AxiosInstance } from 'axios';
// @ts-ignore
import { MAL_CLIENT_ID } from '@env';
import { fetchWithSourceHealth, type RequestPriority } from '@/cache/fetchWithSourceHealth';
import { getSourceNetConfig } from '@/cache/source/sourceConfig';

const MAL_API_BASE = 'https://api.myanimelist.net/v2';

/** Thrown when the build has no MAL client id (MAL answers 403 to every call without one). */
export class MalConfigError extends Error {
  constructor() {
    super('MAL client id missing from this build');
    this.name = 'MalConfigError';
  }
}

export const isMalConfigError = (e: unknown): boolean =>
  e instanceof MalConfigError || (e as { name?: string } | null)?.name === 'MalConfigError';

class MalClient {
  private clientId: string;
  /**
   * Raw instance kept for existing callers; it has the MAL timeout but bypasses the
   * circuit breaker and budget. Prefer getTopicDetails / getByUrl.
   */
  apiClient: AxiosInstance;

  constructor() {
    this.clientId = MAL_CLIENT_ID ?? '';
    this.apiClient = axios.create({
      baseURL: MAL_API_BASE,
      timeout: getSourceNetConfig('mal').timeoutMs,
      headers: {
        'X-MAL-CLIENT-ID': this.clientId,
      },
    });
  }

  private get headers() {
    if (!this.clientId) throw new MalConfigError();
    return { 'X-MAL-CLIENT-ID': this.clientId };
  }

  async getTopicDetails(
    id: number,
    fields: string[] = [],
    limit: number = 100,
    priority: RequestPriority = 'foreground'
  ): Promise<ForumTopicResponse> {
    try {
      const response = await fetchWithSourceHealth<ForumTopicResponse>(`${MAL_API_BASE}/forum/topic/${id}`, {
        source: 'mal',
        priority,
        headers: this.headers,
        params: { fields: fields.join(','), limit },
      });
      return response.data;
    } catch (error) {
      const msg = (error as { response?: { status?: number } })?.response?.status;
      if (__DEV__) console.warn('Topic details failed:', msg ?? (error as Error)?.message);
      throw error;
    }
  }

  /** GET an absolute MAL API URL (e.g. `paging.next`) through the central wrapper. */
  async getByUrl<T = ForumTopicResponse>(url: string, priority: RequestPriority = 'foreground'): Promise<T> {
    const response = await fetchWithSourceHealth<T>(url, { source: 'mal', priority, headers: this.headers });
    return response.data;
  }
}

export interface ForumTopicResponse {
  data: ForumTopic; // Contains the main topic data
  paging?: ForumPaging; // Pagination details for navigating through posts
}

export interface ForumTopic {
  title: string; // Title of the forum topic
  poll?: ForumPoll; // Optional poll associated with the topic
  posts: ForumPost[]; // Array of posts in the forum
}

export interface ForumPost {
  id: number; // Post ID
  number: number; // Post number in the thread
  created_at: string; // Date and time of post creation
  created_by: ForumUser; // Details of the user who created the post
  body: string; // Body content of the post
  signature?: string; // Optional signature of the user
}

export interface ForumUser {
  id: number; // User ID
  name: string; // Username
  forum_avator: string; // URL to the user's avatar image
}

export interface ForumPoll {
  id: number; // Poll ID
  question: string; // Poll question
  closed: boolean; // Whether the poll is closed
  options: ForumPollOption[]; // Array of poll options
}

export interface ForumPollOption {
  id: number; // Option ID
  text: string; // Text of the option
  votes: number; // Number of votes for the option
}

export interface ForumPaging {
  next?: string; // URL for the next page of posts, if available
  total?: number; // Total number of posts, if the API provides it
}

export default MalClient;
