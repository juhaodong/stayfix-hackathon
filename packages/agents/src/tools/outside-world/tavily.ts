/** Tavily Search over plain fetch: https://docs.tavily.com/documentation/api-reference/endpoint/search */

export const TAVILY_SEARCH_URL = "https://api.tavily.com/search";

export interface TavilySearchRequest {
  query: string;
  topic?: "general" | "news";
  searchDepth?: "basic" | "advanced";
  maxResults?: number;
  includeAnswer?: boolean | "basic" | "advanced";
  timeRange?: "day" | "week" | "month" | "year";
  includeDomains?: string[];
  excludeDomains?: string[];
  /** Tavily's country names: lower-case English ("germany", "austria"); `topic: "general"` only. */
  country?: string;
}

export interface TavilyResult {
  title: string;
  url: string;
  content: string;
  score?: number;
  publishedDate?: string;
}

export interface TavilySearchResponse {
  answer?: string;
  results: TavilyResult[];
  requestId?: string;
  credits?: number;
}

export type TavilyErrorCode = "disabled" | "unauthorized" | "quota" | "rate_limited" | "bad_request" | "timeout" | "unavailable";

export class TavilyError extends Error {
  constructor(
    readonly code: TavilyErrorCode,
    message: string,
    readonly status?: number,
    readonly retryAfterMs?: number,
  ) {
    super(message);
    this.name = "TavilyError";
  }

  get retryable(): boolean {
    return this.code === "rate_limited" || this.code === "timeout" || this.code === "unavailable";
  }
}

export interface TavilyClientOptions {
  apiKey: string | undefined;
  fetch?: typeof fetch;
  timeoutMs?: number;
  retries?: number;
  backoffMs?: number;
  maxRetryAfterMs?: number;
  sleep?: (ms: number) => Promise<void>;
}

export interface TavilyClient {
  readonly enabled: boolean;
  /** Why the client cannot search, when it cannot. */
  readonly disabledReason?: string;
  search(request: TavilySearchRequest): Promise<TavilySearchResponse>;
}

export const NO_KEY_REASON = "Outside-world lookup is off: TAVILY_API_KEY is not set.";

const defaultSleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

export function createTavilyClient(options: TavilyClientOptions): TavilyClient {
  const apiKey = options.apiKey?.trim();
  if (!apiKey) {
    return {
      enabled: false,
      disabledReason: NO_KEY_REASON,
      search: () => Promise.reject(new TavilyError("disabled", NO_KEY_REASON)),
    };
  }
  const doFetch = options.fetch ?? fetch;
  const timeoutMs = options.timeoutMs ?? 8_000;
  const retries = options.retries ?? 2;
  const backoffMs = options.backoffMs ?? 400;
  const maxRetryAfterMs = options.maxRetryAfterMs ?? 5_000;
  const sleep = options.sleep ?? defaultSleep;

  async function once(request: TavilySearchRequest): Promise<TavilySearchResponse> {
    let response: Response;
    try {
      response = await doFetch(TAVILY_SEARCH_URL, {
        method: "POST",
        headers: { "content-type": "application/json", authorization: `Bearer ${apiKey}` },
        body: JSON.stringify(toBody(request)),
        signal: AbortSignal.timeout(timeoutMs),
      });
    } catch (error) {
      const name = (error as { name?: string } | undefined)?.name;
      if (name === "TimeoutError" || name === "AbortError") throw new TavilyError("timeout", `Tavily did not answer within ${timeoutMs} ms.`);
      throw new TavilyError("unavailable", "Tavily could not be reached.");
    }
    if (!response.ok) throw await errorOf(response);
    return fromBody(await response.json().catch(() => ({})));
  }

  return {
    enabled: true,
    async search(request) {
      for (let attempt = 0; ; attempt++) {
        try {
          return await once(request);
        } catch (error) {
          if (!(error instanceof TavilyError) || !error.retryable || attempt >= retries) throw error;
          if (error.retryAfterMs !== undefined && error.retryAfterMs > maxRetryAfterMs) throw error;
          await sleep(error.retryAfterMs ?? backoffMs * 2 ** attempt);
        }
      }
    },
  };
}

function toBody(request: TavilySearchRequest): Record<string, unknown> {
  const topic = request.topic ?? "general";
  return {
    query: request.query,
    topic,
    search_depth: request.searchDepth ?? "basic",
    max_results: request.maxResults ?? 5,
    include_answer: request.includeAnswer ?? "basic",
    include_raw_content: false,
    include_images: false,
    ...(request.timeRange ? { time_range: request.timeRange } : {}),
    ...(request.includeDomains?.length ? { include_domains: request.includeDomains } : {}),
    ...(request.excludeDomains?.length ? { exclude_domains: request.excludeDomains } : {}),
    ...(request.country && topic === "general" ? { country: request.country } : {}),
  };
}

function fromBody(body: unknown): TavilySearchResponse {
  const raw = (body ?? {}) as Record<string, unknown>;
  const results = Array.isArray(raw.results) ? raw.results : [];
  const usage = raw.usage as { credits?: unknown } | undefined;
  return {
    ...(typeof raw.answer === "string" ? { answer: raw.answer } : {}),
    results: results.flatMap((r): TavilyResult[] => {
      const item = (r ?? {}) as Record<string, unknown>;
      if (typeof item.url !== "string") return [];
      return [
        {
          title: typeof item.title === "string" ? item.title : "",
          url: item.url,
          content: typeof item.content === "string" ? item.content : "",
          ...(typeof item.score === "number" ? { score: item.score } : {}),
          ...(typeof item.published_date === "string" ? { publishedDate: item.published_date } : {}),
        },
      ];
    }),
    ...(typeof raw.request_id === "string" ? { requestId: raw.request_id } : {}),
    ...(typeof usage?.credits === "number" ? { credits: usage.credits } : {}),
  };
}

async function errorOf(response: Response): Promise<TavilyError> {
  const status = response.status;
  const detail = await response
    .json()
    .then((b: unknown) => { const said = (b as { detail?: { error?: unknown } } | null)?.detail?.error; return typeof said === "string" ? said.slice(0, 200) : undefined; })
    .catch(() => undefined);
  const said = detail ? ` (${detail})` : "";
  if (status === 401 || status === 403) return new TavilyError("unauthorized", "The Tavily key was refused.", status);
  if (status === 432 || status === 433) return new TavilyError("quota", `The Tavily plan's credits are used up${said}.`, status);
  if (status === 429) return new TavilyError("rate_limited", "Tavily's rate limit was hit.", status, retryAfterOf(response));
  if (status === 400 || status === 422) return new TavilyError("bad_request", `Tavily refused the search${said}.`, status);
  return new TavilyError("unavailable", `Tavily answered ${status}.`, status);
}

function retryAfterOf(response: Response): number | undefined {
  const value = response.headers.get("retry-after");
  if (!value) return undefined;
  const seconds = Number(value);
  if (Number.isFinite(seconds)) return Math.max(0, seconds * 1000);
  const at = Date.parse(value);
  return Number.isNaN(at) ? undefined : Math.max(0, at - Date.now());
}
