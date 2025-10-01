import { get, post, put, del } from "aws-amplify/api";
import { ApiClient, RequestOptions } from "../core/ApiClient";
import { getJwtToken } from "../../components/Auth";

export class AmplifyApiClient implements ApiClient {
  private apiName: string;

  constructor(apiName: string) {
    this.apiName = apiName;
  }

  private async buildHeaders(
    options?: RequestOptions
  ): Promise<Record<string, string>> {
    const headers: Record<string, string> = {
      ...options?.headers,
    };

    // Add auth header if required (default is true)
    if (options?.requiresAuth !== false) {
      const token = await getJwtToken();
      if (token) {
        headers.Authorization = `Bearer ${token}`;
      }
    }

    return headers;
  }

  async get<T = any>(path: string, options?: RequestOptions): Promise<T> {
    const headers = await this.buildHeaders(options);

    console.log(`[Amplify API] GET ${path}`);

    const response = await get({
      apiName: this.apiName,
      path,
      options: {
        headers,
      },
    });

    const responseBody = await response.response;

    // Handle export endpoints that return text instead of JSON
    if (path.includes("/export")) {
      return responseBody.body.text() as unknown as T;
    }

    return responseBody.body.json() as unknown as T;
  }

  async post<T = any>(
    path: string,
    body?: any,
    options?: RequestOptions
  ): Promise<T> {
    const headers = await this.buildHeaders(options);

    if (body) {
      headers["Content-Type"] = "application/json";
    }

    console.log(`[Amplify API] POST ${path}`);

    const response = await post({
      apiName: this.apiName,
      path,
      options: {
        headers,
        body: body as any,
      },
    });

    return (await response.response).body.json() as unknown as T;
  }

  async put<T = any>(
    path: string,
    body?: any,
    options?: RequestOptions
  ): Promise<T> {
    const headers = await this.buildHeaders(options);

    if (body) {
      headers["Content-Type"] = "application/json";
    }

    console.log(`[Amplify API] PUT ${path}`);

    const response = await put({
      apiName: this.apiName,
      path,
      options: {
        headers,
        body: body as any,
      },
    });

    return (await response.response).body.json() as unknown as T;
  }

  async delete<T = any>(path: string, options?: RequestOptions): Promise<T> {
    const headers = await this.buildHeaders(options);

    console.log(`[Amplify API] DELETE ${path}`);

    const response = await del({
      apiName: this.apiName,
      path,
      options: {
        headers,
      },
    });

    // Handle case where delete might return no content
    const responseBody = await response.response;

    try {
      return responseBody.body.json() as unknown as T;
    } catch (error) {
      // Some DELETE operations return empty body
      return null as unknown as T;
    }
  }
}
