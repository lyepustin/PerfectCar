declare module 'web-push' {
  export interface PushSubscription { endpoint: string; keys: { p256dh: string; auth: string } }
  export interface VapidKeys { publicKey: string; privateKey: string }
  export interface RequestOptions {
    vapidDetails?: VapidKeys & { subject: string };
    TTL?: number;
    urgency?: 'very-low' | 'low' | 'normal' | 'high';
    topic?: string;
    timeout?: number;
  }
  export function generateVAPIDKeys(): VapidKeys;
  export function sendNotification(subscription: PushSubscription, payload: string, options?: RequestOptions): Promise<{ statusCode: number }>;
}
