import { ApiClient, RequestOptions } from "../core/ApiClient";

export class DirectApiClient implements ApiClient {
  private baseUrl: string;

  constructor(baseUrl: string) {
    this.baseUrl = baseUrl;
  }

  // private buildUrl(path: string): string {
  //   // Ensure path is properly formatted
  //   const cleanPath = path.startsWith('/') ? path.slice(1) : path;
  //   const url = `${this.baseUrl}/${cleanPath}`.replace(/\/+/g, '/').replace('http:/', 'http://').replace('https:/', 'https://');
  //   console.log(`[DirectApiClient] Built URL: ${url} from path: ${path}`);
  //   return url;
  // }

  private buildUrl(path: string): string {
    // Ensure path is properly formatted
    const cleanPath = path.startsWith("/") ? path.slice(1) : path;

    // Split the base URL into protocol and the rest to handle them separately
    const protocolMatch = this.baseUrl.match(/^(https?:\/\/)/);
    const protocol = protocolMatch ? protocolMatch[1] : "";
    const baseWithoutProtocol = protocol
      ? this.baseUrl.substring(protocol.length)
      : this.baseUrl;

    // Remove trailing slashes from base and leading slashes from path
    const cleanBase = baseWithoutProtocol.replace(/\/+$/, "");

    // Join with a single slash and ensure no double slashes in the path part
    const pathPart = `${cleanBase}/${cleanPath}`.replace(/\/+/g, "/");

    // Reconstruct the full URL with the protocol
    const url = protocol + pathPart;

    console.log(`[DirectApiClient] Built URL: ${url} from path: ${path}`);
    return url;
  }

  private async makeRequest<T>(
    method: string,
    path: string,
    body?: any,
    options?: RequestOptions
  ): Promise<T> {
    const url = this.buildUrl(path);

    const requestInit: RequestInit = {
      method,
      headers: {
        "Content-Type": "application/json",
        ...options?.headers,
      },
    };

    if (body) {
      requestInit.body = JSON.stringify(body);
    }

    console.log(`[Direct API] ${method} ${url}`, {
      method,
      headers: requestInit.headers,
      bodyLength: body ? JSON.stringify(body).length : 0,
    });

    try {
      const response = await fetch(url, requestInit);

      console.log(
        `[Direct API] Response status: ${response.status} ${response.statusText}`
      );

      if (!response.ok) {
        const errorText = await response.text();
        console.error(`[Direct API] Error response: ${errorText}`);
        throw new Error(
          `HTTP error! status: ${response.status}, message: ${errorText}`
        );
      }

      const contentType = response.headers.get("content-type");
      if (contentType && contentType.includes("application/json")) {
        return response.json();
      } else {
        return response.text() as unknown as T;
      }
    } catch (error) {
      console.error(`[Direct API] Request failed:`, error);
      throw error;
    }
  }

  async get<T = any>(path: string, options?: RequestOptions): Promise<T> {
    return this.makeRequest<T>("GET", path, undefined, options);
  }

  async post<T = any>(
    path: string,
    body?: any,
    options?: RequestOptions
  ): Promise<T> {
    return this.makeRequest<T>("POST", path, body, options);
  }

  async put<T = any>(
    path: string,
    body?: any,
    options?: RequestOptions
  ): Promise<T> {
    return this.makeRequest<T>("PUT", path, body, options);
  }

  async delete<T = any>(path: string, options?: RequestOptions): Promise<T> {
    return this.makeRequest<T>("DELETE", path, undefined, options);
  }
}
