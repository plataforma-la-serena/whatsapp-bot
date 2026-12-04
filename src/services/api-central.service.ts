import type { AppConfig } from "../config";
import type {
  ApartmentContext,
  SessionPayload,
  StoredMessage,
} from "../types";

export interface DueFollowup {
  id: string;
  phoneNumber: string;
  customerName: string | null;
  lastUserMessageAt: string;
  wantsReservation: boolean;
}

export class ApiCentralService {
  constructor(private readonly config: AppConfig) {}

  context(): Promise<ApartmentContext[]> {
    return this.request<ApartmentContext[]>("/internal/context");
  }

  session(phone: string): Promise<SessionPayload> {
    return this.request<SessionPayload>(this.sessionPath(phone));
  }

  appendMessage(
    phone: string,
    role: StoredMessage["role"],
    content: string,
  ): Promise<unknown> {
    return this.request(`${this.sessionPath(phone)}/messages`, {
      method: "POST",
      body: JSON.stringify({ role, content }),
    });
  }

  setBotActive(phone: string, botActive: boolean): Promise<unknown> {
    return this.request(`${this.sessionPath(phone)}/bot`, {
      method: "PATCH",
      body: JSON.stringify({ botActive }),
    });
  }

  setLead(
    phone: string,
    data: {
      name?: string;
      wantsReservation?: boolean;
      wantsHuman?: boolean;
    },
  ): Promise<unknown> {
    return this.request(`${this.sessionPath(phone)}/lead`, {
      method: "PATCH",
      body: JSON.stringify(data),
    });
  }

  window(phone: string): Promise<{ open: boolean }> {
    return this.request(`${this.sessionPath(phone)}/window`);
  }

  dueFollowups(): Promise<DueFollowup[]> {
    return this.request<DueFollowup[]>("/internal/followups/due");
  }

  markFollowupSent(id: string, content: string): Promise<{ sent: boolean }> {
    return this.request<{ sent: boolean }>(
      `/internal/followups/${encodeURIComponent(id)}/sent`,
      {
        method: "POST",
        body: JSON.stringify({ content }),
      },
    );
  }

  private sessionPath(phone: string): string {
    return `/internal/chat-sessions/${encodeURIComponent(phone)}`;
  }

  private async request<T>(path: string, init?: RequestInit): Promise<T> {
    const response = await fetch(`${this.config.apiCentralUrl}${path}`, {
      ...init,
      headers: {
        "Content-Type": "application/json",
        "x-service-token": this.config.internalApiToken,
        ...(init?.headers ?? {}),
      },
      signal: AbortSignal.timeout(10_000),
    });

    if (!response.ok) {
      throw new Error(`api-central respondió ${response.status} en ${path}`);
    }

    return (await response.json()) as T;
  }
}
