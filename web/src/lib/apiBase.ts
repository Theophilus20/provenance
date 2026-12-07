/**
 * Where the API lives. Normally the web app and the API share one address, so every call uses a
 * relative "/api/..." path. When the web app is hosted separately (for example on Vercel) set
 * VITE_API_BASE at build time to the API server's address, such as https://provenance-api.onrender.com,
 * and every "/api" request and live stream is sent there instead.
 */
const base = String((import.meta as any).env?.VITE_API_BASE ?? "").trim().replace(/\/+$/, "");

export const apiUrl = (path: string) => (base && path.startsWith("/api") ? base + path : path);

if (base) {
  const nativeFetch = window.fetch.bind(window);
  window.fetch = (input: RequestInfo | URL, init?: RequestInit) => nativeFetch(typeof input === "string" ? apiUrl(input) : input, init);

  const NativeES = window.EventSource;
  class RoutedEventSource extends NativeES {
    constructor(url: string | URL, init?: EventSourceInit) {
      super(typeof url === "string" ? apiUrl(url) : url, init);
    }
  }
  window.EventSource = RoutedEventSource as typeof EventSource;
}
