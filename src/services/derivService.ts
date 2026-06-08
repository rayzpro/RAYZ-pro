/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import { Tick } from '../types';

export class DerivService {
  private ws: WebSocket | null = null;
  private appId: string = '1089'; // Default App ID
  private reconnectCount = 0;
  private maxReconnects = 999999;
  private minReconnectInterval = 2000;
  private maxReconnectInterval = 30000;
  private lastToken: string | undefined = undefined;
  private activeSubscriptions = new Set<string>();
  private isBalanceSubscribed: boolean = false;
  public isAuthorized: boolean = false;
  private onMessageCallbacks: ((data: any) => void)[] = [];
  private onApiErrorCallback: (error: { code: string; message: string; req_id?: any; msg_type: string }) => void = () => {};
  private onOpenCallback: () => void = () => {};
  private onCloseCallback: () => void = () => {};
  private onErrorCallback: (error: any) => void = () => {};
  private onStatusChangeCallback: (status: 'connecting' | 'connected' | 'disconnected' | 'reconnecting', meta?: any) => void = () => {};

  constructor(token?: string, appId?: string) {
    if (appId) {
      this.setAppId(appId);
    }
    this.connect(token);
  }

  public connect(token?: string) {
    const wsUrl = `wss://ws.binaryws.com/websockets/v3?app_id=${this.appId}`;
    this.onStatusChangeCallback('connecting');

    if (this.ws) {
      // Robust App ID comparison by checking the URL parameters
      let isSameAppId = false;
      try {
        const currentUrl = new URL(this.ws.url);
        const nextUrl = new URL(wsUrl);
        isSameAppId = currentUrl.searchParams.get('app_id') === nextUrl.searchParams.get('app_id');
      } catch (e) {
        // Fallback to string comparison if URL parsing fails
        isSameAppId = this.ws.url.includes(`app_id=${this.appId}`);
      }
      
      if (this.ws.readyState === WebSocket.OPEN) {
        if (isSameAppId) {
          // Update lastToken if a new one is provided
          const tokenChanged = token && token !== this.lastToken;
          if (token) this.lastToken = token;
          
          // Re-authorize if token changed or we're not currently authorized
          if (tokenChanged || (token && !this.isAuthorized)) {
            console.log(`DerivService: Token changed or unauthorized on open socket. Re-authorizing with App ID ${this.appId}...`);
            this.isAuthorized = false; // Reset before new attempt
            this.authorize(token);
          }
          this.onStatusChangeCallback('connected');
          return;
        }
        console.log(`DerivService: App ID mismatch (Current: ${this.ws.url}, Target: ${this.appId}). Reconnecting...`);
        // Different App ID, must reconnect. Unassign to ignore stale close events.
        const oldWs = this.ws;
        this.ws = null;
        oldWs.close();
      } else if (this.ws.readyState === WebSocket.CONNECTING) {
        if (isSameAppId) {
          if (token) {
            this.lastToken = token;
          }
          return;
        }
        const oldWs = this.ws;
        this.ws = null;
        oldWs.close();
      }
    }

    this.isAuthorized = false;
    this.isBalanceSubscribed = false;
    this.lastToken = token;
    
    try {
      this.ws = new WebSocket(wsUrl);
    } catch (e) {
      console.error('WebSocket creation failed:', e);
      this.onStatusChangeCallback('disconnected', { error: 'Failed to create connection' });
      return;
    }

    const currentWs = this.ws;

    currentWs.onopen = () => {
      if (currentWs !== this.ws) return;
      console.log('Connected to Deriv');
      this.reconnectCount = 0;
      this.onStatusChangeCallback('connected');
      // Always use the latest token stored in the service
      if (this.lastToken) {
        this.authorize(this.lastToken);
      }
      // Re-subscribe to active subscriptions on newly created websocket connection
      this.activeSubscriptions.forEach(symbol => {
        console.log(`DerivService: Auto re-subscribing ticks stream for ${symbol} on reconnection`);
        this.send({ 
          ticks_history: symbol, 
          subscribe: 1,
          end: 'latest',
          count: 75,
          style: 'ticks'
        });
      });
      if (this.isBalanceSubscribed) {
        console.log('DerivService: Auto re-subscribing balance stream on reconnection');
        this.send({ balance: 1, subscribe: 1 });
      }
      this.onOpenCallback();
      this.startKeepAlive();
    };

    currentWs.onmessage = (event) => {
      if (currentWs !== this.ws) return;
      try {
        const data = JSON.parse(event.data.toString());
        
        // Centralized Error Handling
        if (data.error) {
          console.error(`Deriv API Error [${data.msg_type}] (App ID: ${this.appId}):`, data.error);
          
          if (data.msg_type === 'authorize') {
            this.isAuthorized = false; // Ensure we reset on auth failure
            
            if (data.error.code === 'InvalidToken') {
               console.error(`DerivService: The token provided is invalid for App ID ${this.appId}. Token prefix: ${this.lastToken ? this.lastToken.substring(0, 4) : 'none'}...`);
               // Stop auto-reconnect on invalid token to avoid error loops
               this.reconnectCount = this.maxReconnects;
               console.warn('DerivService: Stopping auto-reconnect due to InvalidToken.');
            }
          }
          
          this.onApiErrorCallback({
            code: data.error.code,
            message: data.error.message,
            req_id: data.req_id,
            msg_type: data.msg_type
          });
        }

        if (data.msg_type === 'authorize' && !data.error) {
          this.isAuthorized = true;
        }
        this.onMessageCallbacks.forEach(cb => {
          try {
            cb(data);
          } catch (err) {
            console.error('Error in DerivService onMessage callback:', err);
          }
        });
      } catch (e) {
        console.error('Failed to parse Deriv message:', e);
      }
    };

    currentWs.onclose = () => {
      if (currentWs !== this.ws) {
        console.log('DerivService: Ignoring close of stale companion socket.');
        return;
      }
      console.log('Disconnected from Deriv');
      this.isAuthorized = false;
      this.isBalanceSubscribed = false;
      this.onCloseCallback();

      // Attempt reconnection with Exponential Backoff
      if (this.reconnectCount < this.maxReconnects) {
        this.reconnectCount++;
        // Calculate exponential interval: min * 2^(count-1), capped at max
        const interval = Math.min(
          this.minReconnectInterval * Math.pow(2, this.reconnectCount - 1),
          this.maxReconnectInterval
        );
        
        console.log(`Attempting reconnection ${this.reconnectCount}/${this.maxReconnects} in ${interval}ms...`);
        this.onStatusChangeCallback('reconnecting', { 
          attempt: this.reconnectCount, 
          maxAttempts: this.maxReconnects,
          delay: interval 
        });

        setTimeout(() => this.connect(this.lastToken), interval);
      } else {
        this.onStatusChangeCallback('disconnected', { error: 'Maximum reconnection attempts reached' });
      }
    };

    currentWs.onerror = (error) => {
      if (currentWs !== this.ws) return;
      console.error('Deriv WebSocket Error:', error);
      this.onErrorCallback(error);
    };
  }

  private keepAliveInterval: any = null;

  private startKeepAlive() {
    if (this.keepAliveInterval) {
      clearInterval(this.keepAliveInterval);
    }
    this.keepAliveInterval = setInterval(() => {
      if (this.ws?.readyState === WebSocket.OPEN) {
        this.send({ ping: 1 });
      }
    }, 15000);
  }

  public authorize(token: string) {
    // Strictly sanitize token to only allow alphanumeric, underscore, and hyphen characters
    // as per Deriv API requirements: ^[a-zA-Z0-9_-]{1,128}$
    const cleanToken = token.trim().replace(/[^a-zA-Z0-9_-]/g, '');
    
    if (!cleanToken) {
      console.warn('DerivService: Token is empty or contains invalid characters.');
      this.onApiErrorCallback({
        code: 'EmptyToken',
        message: 'The provided token is empty or contains invalid characters.',
        msg_type: 'authorize'
      });
      return;
    }

    if (cleanToken.length > 128) {
      console.warn(`DerivService: Token is too long (${cleanToken.length} chars).`);
      this.onApiErrorCallback({
        code: 'TokenTooLong',
        message: `The token exceeds the maximum length of 128 characters (current: ${cleanToken.length}).`,
        msg_type: 'authorize'
      });
      return;
    }
    
    // Update lastToken to ensure any subsequent onopen uses it
    this.lastToken = cleanToken;
    this.isAuthorized = false; // Reset before new attempt

    const wsState = this.ws ? this.ws.readyState : -1;
    if (wsState !== WebSocket.OPEN) {
      console.log(`DerivService: Delaying authorize until WS is open (current state: ${wsState}).`);
      // connect() should handle reopening if it's closed
      return;
    }
    
    console.log(`DerivService: Sending authorize request for App ID ${this.appId}. Token preview: ${cleanToken.substring(0, 4)}...`);
    this.send({ 
      authorize: cleanToken,
      req_id: Math.floor(Math.random() * 1000000)
    });
  }

  public subscribeTicks(symbol: string) {
    if (this.activeSubscriptions.has(symbol)) return;
    
    this.activeSubscriptions.add(symbol);
    // Use ticks_history with subscribe: 1 to get last 75 ticks + live stream
    this.send({ 
      ticks_history: symbol, 
      subscribe: 1,
      end: 'latest',
      count: 75,
      style: 'ticks'
    });
  }

  public subscribeBalance() {
    if (this.isBalanceSubscribed) return;
    this.isBalanceSubscribed = true;
    this.send({ balance: 1, subscribe: 1 });
  }

  public unsubscribeTicks(symbol?: string) {
    if (symbol) {
      if (this.activeSubscriptions.has(symbol)) {
        // Technically we should use forget with the ID, but forget_all for specific symbol 
        // doesn't exist in same way. We'll just stop tracking it.
        // To properly forget, we would need the subscription ID from the message.
        this.activeSubscriptions.delete(symbol);
      }
    } else {
      this.activeSubscriptions.clear();
      this.send({ forget_all: 'ticks' });
    }
  }

  public getActiveSymbols() {
    this.send({
      active_symbols: 'full',
      product_type: 'basic',
    });
  }

  public setAppId(id: string) {
    const cleanId = id.trim();
    if (cleanId && /^\d+$/.test(cleanId)) {
      this.appId = cleanId;
    }
  }

  public placeTrade(params: {
    symbol: string;
    amount: number;
    contract_type: 'DIGITOVER' | 'DIGITUNDER' | 'DIGITMATCH' | 'DIGITDIFF' | 'DIGITEVEN' | 'DIGITODD';
    duration: number;
    duration_unit: 't';
    barrier: number;
    currency?: string;
    passthrough?: any;
  }) {
    const stake = Number(params.amount.toFixed(2));
    const requestId = Math.floor(Math.random() * 1000000);
    
    const parameters: any = {
      amount: stake,
      basis: 'stake',
      contract_type: params.contract_type,
      currency: params.currency || 'USD',
      duration: params.duration,
      duration_unit: params.duration_unit,
      symbol: params.symbol,
    };

    if (params.contract_type !== 'DIGITEVEN' && params.contract_type !== 'DIGITODD') {
      parameters.barrier = params.barrier.toString();
    }

    this.send({
      buy: 1,
      price: stake,
      subscribe: 1,
      req_id: requestId,
      passthrough: params.passthrough,
      parameters,
    });
  }

  public async getTicksHistory(symbol: string, count: number = 50): Promise<any> {
    return new Promise((resolve, reject) => {
      const requestId = Math.floor(Math.random() * 1000000);
      
      const unsubscribe = this.onMessage((data) => {
        if (data.req_id === requestId) {
          unsubscribe();
          if (data.error) reject(data.error);
          else resolve(data);
        }
      });

      if (!this.ws || this.ws.readyState !== WebSocket.OPEN) {
        unsubscribe();
        reject(new Error('WebSocket is not connected'));
        return;
      }

      this.send({
        ticks_history: symbol,
        count: count,
        end: 'latest',
        style: 'ticks',
        req_id: requestId
      });

      // Timeout
      setTimeout(() => {
        unsubscribe();
        reject(new Error(`History request for ${symbol} timed out`));
      }, 15000);
    });
  }

  public send(request: any) {
    if (this.ws?.readyState === WebSocket.OPEN) {
      this.ws.send(JSON.stringify(request));
    }
  }

  public onMessage(callback: (data: any) => void) {
    this.onMessageCallbacks.push(callback);
    return () => {
      this.onMessageCallbacks = this.onMessageCallbacks.filter(cb => cb !== callback);
    };
  }

  public onApiError(callback: (error: { code: string; message: string; req_id?: any; msg_type: string }) => void) {
    this.onApiErrorCallback = callback;
  }

  public onStatusChange(callback: (status: 'connecting' | 'connected' | 'disconnected' | 'reconnecting', meta?: any) => void) {
    this.onStatusChangeCallback = callback;
  }

  public onOpen(callback: () => void) {
    this.onOpenCallback = callback;
    if (this.isConnected()) {
      callback();
    }
  }

  public onClose(callback: () => void) {
    this.onCloseCallback = callback;
  }

  public onError(callback: (error: any) => void) {
    this.onErrorCallback = callback;
  }

  public isConnected() {
    return this.ws && this.ws.readyState === WebSocket.OPEN;
  }

  public disconnect() {
    if (this.keepAliveInterval) {
      clearInterval(this.keepAliveInterval);
      this.keepAliveInterval = null;
    }
    const currentWs = this.ws;
    this.ws = null;
    this.isAuthorized = false;
    this.isBalanceSubscribed = false;
    this.reconnectCount = 0;
    if (currentWs) {
      currentWs.close();
    }
  }
}

export const derivService = new DerivService();
