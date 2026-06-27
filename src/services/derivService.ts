/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import { Tick } from '../types';
import { safeLocalStorage } from '../lib/safeStorage';

export class DerivService {
  private ws: WebSocket | null = null;
  private appId: string = '33DvVLMkpn3LE0OFVU3GG'; // Default App ID
  private reconnectCount = 0;
  private maxReconnects = 999999;
  private minReconnectInterval = 2000;
  private maxReconnectInterval = 30000;
  private lastToken: string | undefined = undefined;
  private activeSubscriptions = new Set<string>();
  private subscriptionIds = new Map<string, string>();
  private isBalanceSubscribed: boolean = false;
  private authorizedQueue: any[] = [];
  private connectionQueue: any[] = [];
  public isAuthorized: boolean = false;
  public isGuestModePrivate: boolean = false;
  private simulatedContracts: any[] = [];
  private onMessageCallbacks: ((data: any) => void)[] = [];
  private onApiErrorCallback: (error: { code: string; message: string; req_id?: any; msg_type: string }) => void = () => {};
  private lastAuthorizeResponse: any = null;
  private lastBalanceResponse: any = null;
  private lastTickResponses = new Map<string, any>();
  private onOpenCallbacks: (() => void)[] = [];
  private onCloseCallback: () => void = () => {};
  private onErrorCallback: (error: any) => void = () => {};
  private onStatusChangeCallback: (status: 'connecting' | 'connected' | 'disconnected' | 'reconnecting', meta?: any) => void = () => {};
  private fallbackTickInterval: any = null;
  private fallbackLastQuote = new Map<string, number>();

  constructor(token?: string, appId?: string) {
    let initialToken = token;
    let initialAppId = appId;
    if (typeof window !== 'undefined') {
      if (!initialToken) {
        initialToken = safeLocalStorage.getItem('rayz_token') || undefined;
        if (initialToken === 'guest') {
          initialToken = undefined;
        }
      }
      if (!initialAppId) {
        initialAppId = safeLocalStorage.getItem('rayz_app_id') || undefined;
        if (!initialAppId) {
          initialAppId = '33DvVLMkpn3LE0OFVU3GG';
          safeLocalStorage.setItem('rayz_app_id', initialAppId);
        }
      }
    }
    if (initialAppId) {
      this.setAppId(initialAppId);
    }
    this.connect(initialToken);
  }

  public connect(token?: string) {
    const wsUrl = `wss://ws.binaryws.com/websockets/v3?app_id=${this.appId}`;
    this.onStatusChangeCallback('connecting');

    const cleanToken = (token && token !== 'guest') ? token : undefined;
    const tokenChanged = !!(cleanToken && cleanToken !== this.lastToken);

    this.isGuestModePrivate = !cleanToken;
    this.isAuthorized = false;
    this.reconnectCount = 0; // Reset reconnect count on explicit connection request

    if (this.isGuestModePrivate) {
      this.lastAuthorizeResponse = null;
      this.lastBalanceResponse = null;
      console.log('DerivService: Connecting in Guest Mode (local simulation active)');
      
      setTimeout(() => {
        this.onStatusChangeCallback('connected');
        this.triggerSimulatedAuthorize();
        this.startGuestFallbackTickGenerator();
        this.activeSubscriptions.forEach(symbol => {
          console.log(`DerivService: Auto re-subscribing ticks stream for ${symbol} on guest simulation`);
          this.send({ 
            ticks_history: symbol, 
            subscribe: 1,
            end: 'latest',
            count: 75,
            style: 'ticks'
          });
        });
        if (this.isBalanceSubscribed) {
          this.sendSimulatedBalance(this.getGuestBalance());
        }
      }, 50);
      return;
    }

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
          if (cleanToken) this.lastToken = cleanToken;
          
          // Re-authorize if token changed or we're not currently authorized
          if (cleanToken && (tokenChanged || !this.isAuthorized)) {
            console.log(`DerivService: Token changed or unauthorized on open socket. Re-authorizing with App ID ${this.appId}...`);
            this.isAuthorized = false; // Reset before new attempt
            this.authorize(cleanToken);
          } else if (this.isGuestModePrivate) {
            // Trigger simulated authorize instantly
            console.log("DerivService: Re-triggering simulated authorize on already open socket");
            setTimeout(() => {
              this.triggerSimulatedAuthorize();
            }, 50);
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
          if (cleanToken) {
            this.lastToken = cleanToken;
          }
          return;
        }
        const oldWs = this.ws;
        this.ws = null;
        oldWs.close();
      }
    }

    this.lastToken = cleanToken;
    
    try {
      this.ws = new WebSocket(wsUrl);
    } catch (e) {
      if (this.isGuestModePrivate) {
        console.warn('WebSocket creation failed (Guest Fallback Active):', e);
        this.onStatusChangeCallback('connected');
        this.startGuestFallbackTickGenerator();
        return;
      }
      console.warn('WebSocket creation failed:', e);
      this.onStatusChangeCallback('disconnected', { error: 'Failed to create connection' });
      return;
    }

    const currentWs = this.ws;

    currentWs.onopen = () => {
      if (currentWs !== this.ws) return;
      console.log('Connected to Deriv');
      this.reconnectCount = 0;
      this.onStatusChangeCallback('connected');
      
      if (this.lastToken) {
        this.authorize(this.lastToken);
      } else {
        // Guest mode / no token
        if (this.isGuestModePrivate) {
          setTimeout(() => {
            this.triggerSimulatedAuthorize();
          }, 50);
        }
      }

      // Re-subscribe to active subscriptions on newly created websocket connection (only for guest mode; auth-mode re-subscribes after successful authorization)
      if (this.isGuestModePrivate) {
        this.activeSubscriptions.forEach(symbol => {
          console.log(`DerivService: Auto re-subscribing ticks stream for ${symbol} on guest reconnection`);
          this.send({ 
            ticks_history: symbol, 
            subscribe: 1,
            end: 'latest',
            count: 75,
            style: 'ticks'
          });
        });
      }
      if (this.isBalanceSubscribed) {
        console.log('DerivService: Auto re-subscribing balance stream on reconnection');
        if (this.isGuestModePrivate) {
          this.sendSimulatedBalance(this.getGuestBalance());
        } else {
          if (this.isAuthorized) {
            this.send({ balance: 1, subscribe: 1 });
          } else {
            console.log('DerivService: Auto balance re-subscription deferred until authorized.');
          }
        }
      }
      if (this.connectionQueue.length > 0) {
        console.log(`[QUEUE] WebSocket is OPEN. Draining ${this.connectionQueue.length} queued public/connection messages.`);
        const toSend = [...this.connectionQueue];
        this.connectionQueue = [];
        toSend.forEach(payload => {
          this.send(payload);
        });
      }

      this.onOpenCallbacks.forEach(cb => {
        try { cb(); } catch (err) { console.error('Error in onOpenCallback:', err); }
      });
      this.startKeepAlive();
    };

    currentWs.onmessage = (event) => {
      if (currentWs !== this.ws) return;
      try {
        const data = JSON.parse(event.data.toString());
        
        // Cache live streams for instant, zero-delay UI rendering
        if (data.msg_type === 'authorize' && !data.error) {
          this.lastAuthorizeResponse = data;
        } else if (data.msg_type === 'balance' && !data.error) {
          this.lastBalanceResponse = data;
        } else if (data.msg_type === 'tick' && data.tick) {
          this.lastTickResponses.set(data.tick.symbol, data);
        }

        if (this.isGuestModePrivate && data.msg_type === 'tick' && data.tick) {
          this.tickSimulatedContracts(data.tick);
        }
        
        if (data.subscription && data.subscription.id) {
          const subId = data.subscription.id;
          let subSymbol = "";
          if (data.tick && data.tick.symbol) {
            subSymbol = data.tick.symbol;
          } else if (data.echo_req && (data.echo_req.ticks_history || data.echo_req.ticks)) {
            subSymbol = data.echo_req.ticks_history || data.echo_req.ticks;
          }
          if (subSymbol) {
            this.subscriptionIds.set(subSymbol, subId);
            if (!this.activeSubscriptions.has(subSymbol)) {
              console.log(`[RACE-GUARD] Forgetting unwanted async subscription received after unsubscription: ${subSymbol}`);
              this.send({ forget: subId });
              this.subscriptionIds.delete(subSymbol);
            }
          }
        }

        // Centralized Error Handling
        if (data.error) {
          const errMsg = data.error.message?.toLowerCase() || '';
          const isAlreadySubscribed = data.error.code === 'AlreadySubscribed' || errMsg.includes('already subscribed');
          
          if (isAlreadySubscribed) {
            console.log(`[RACE-GUARD] Silencing benign already-subscribed message: ${data.error.message}`);
          } else {
            const isAccountDisabled = errMsg.includes('account is disabled') ||
                                      errMsg.includes('account disabled') ||
                                      data.error.code?.toLowerCase().includes('accountdisabled');
            
            const errCode = data.error.code || '';
            const isInvalidToken = errCode === 'InvalidToken' || errMsg.includes('token is invalid') || errMsg.includes('invalid token');
            if (isAccountDisabled || isInvalidToken) {
              console.warn(`Deriv Account Issue [${data.msg_type}] (App ID: ${this.appId}): ${errCode} - ${data.error.message}`);
            } else {
              console.error(`Deriv API Error [${data.msg_type}] (App ID: ${this.appId}):`, data.error);
            }
            
            if (data.msg_type === 'authorize') {
              this.isAuthorized = false; // Ensure we reset on auth failure
              this.authorizedQueue = []; // Clear queue on auth failure
              
              const isFatalAuthError = data.error.code === 'InvalidToken' || 
                                       data.error.code?.includes('AppId') || 
                                       data.error.code?.includes('AppID') || 
                                       data.error.message?.toLowerCase().includes('token') ||
                                       data.error.message?.toLowerCase().includes('app id');
              
              if (isFatalAuthError) {
                 console.warn(`DerivService: Stopping auto-reconnect due to fatal auth/App ID error: ${data.error.code} - ${data.error.message}`);
                 this.reconnectCount = this.maxReconnects;
              }
            }
            
            this.onApiErrorCallback({
              code: data.error.code,
              message: data.error.message,
              req_id: data.req_id,
              msg_type: data.msg_type
            });
          }
        }

        if (data.msg_type === 'authorize' && !data.error) {
          this.isAuthorized = true;
          
          // Clear sub ids as successful authorization implicitly cancels any existing subscriptions on Deriv's end
          this.subscriptionIds.clear();
          
          if (this.isBalanceSubscribed && !this.isGuestModePrivate) {
            console.log('DerivService: Connection authorized, subscribing to live balance stream now.');
            this.send({ balance: 1, subscribe: 1 });
          }
          
          // Re-subscribe to active subscriptions now that authorization is fully acknowledged
          this.activeSubscriptions.forEach(symbol => {
            console.log(`DerivService: Re-subscribing ticks stream for ${symbol} after successful authorize`);
            this.send({ 
              ticks_history: symbol, 
              subscribe: 1,
              end: 'latest',
              count: 75,
              style: 'ticks'
            });
          });
          if (this.authorizedQueue.length > 0) {
            console.log(`DerivService: Authorized successfully. Draining ${this.authorizedQueue.length} queued messages.`);
            const toSend = [...this.authorizedQueue];
            this.authorizedQueue = [];
            toSend.forEach(payload => {
              this.send(payload);
            });
          }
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
      this.authorizedQueue = [];
      // Do NOT set isBalanceSubscribed to false to allow auto-resubscribe after reconnecting
      this.onCloseCallback();

      if (this.isGuestModePrivate) {
        console.log('DerivService: Guest fallback activated for network stream');
        this.onStatusChangeCallback('connected');
        this.startGuestFallbackTickGenerator();
      } else {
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
      }
    };

    currentWs.onerror = (error) => {
      if (currentWs !== this.ws) return;
      if (this.isGuestModePrivate) {
        console.warn('Deriv WebSocket Error (Guest Fallback Active):', error);
        this.onStatusChangeCallback('connected');
      } else {
        console.warn('Deriv WebSocket Error:', error);
        this.onErrorCallback(error);
      }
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
    if (this.isGuestModePrivate) {
      this.startGuestFallbackTickGenerator();
    }

    if (this.activeSubscriptions.has(symbol)) {
      // If already subscribed, request a one-off history payload so that newly selected 
      // views or digits flow are populated/refreshed instantly without waiting for ticks.
      this.send({
        ticks_history: symbol,
        end: 'latest',
        count: 75,
        style: 'ticks'
      });
      return;
    }
    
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
    if (this.isGuestModePrivate) {
      setTimeout(() => {
        this.sendSimulatedBalance(this.getGuestBalance());
      }, 50);
    } else {
      if (this.isAuthorized) {
        this.send({ balance: 1, subscribe: 1 });
      } else {
        console.log('DerivService: subscribeBalance deferred until authorized.');
      }
    }
  }

  public unsubscribeTicks(symbol?: string) {
    if (symbol) {
      this.activeSubscriptions.delete(symbol);
      const subId = this.subscriptionIds.get(symbol);
      if (subId) {
        this.send({ forget: subId });
        this.subscriptionIds.delete(symbol);
      }
    } else {
      const symbols = Array.from(this.activeSubscriptions);
      if (symbols.length > 0) {
        symbols.forEach(sym => {
          this.activeSubscriptions.delete(sym);
          const subId = this.subscriptionIds.get(sym);
          if (subId) {
            this.send({ forget: subId });
            this.subscriptionIds.delete(sym);
          }
        });
      } else {
        this.send({ forget_all: 'ticks' });
      }
      this.activeSubscriptions.clear();
      this.subscriptionIds.clear();
    }
  }

  public getActiveSubscriptions(): string[] {
    return Array.from(this.activeSubscriptions);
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
    if (this.isGuestModePrivate) {
      this.placeSimulatedTrade(params);
      return;
    }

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
      let timeoutId: any = null;
      
      const unsubscribe = this.onMessage((data) => {
        if (data.req_id === requestId) {
          unsubscribe();
          if (timeoutId) clearTimeout(timeoutId);
          if (data.error) reject(data.error);
          else resolve(data);
        }
      });

      if (!this.isGuestModePrivate && (!this.ws || (this.ws.readyState !== WebSocket.OPEN && this.ws.readyState !== WebSocket.CONNECTING))) {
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
      timeoutId = setTimeout(() => {
        unsubscribe();
        reject(new Error(`History request for ${symbol} timed out`));
      }, 15000);
    });
  }

  public send(request: any) {
    if (!request) return;

    // Find the primary fields in the request
    const knownVerbs = ['ping', 'active_symbols', 'ticks_history', 'ticks', 'authorize', 'forget', 'forget_all', 'buy', 'proposal_open_contract', 'balance', 'proposal', 'transaction'];
    let requestType = Object.keys(request).find(k => knownVerbs.includes(k));
    if (!requestType) {
      requestType = Object.keys(request).find(k => k !== 'req_id' && k !== 'passthrough' && k !== 'subscribe');
    }

    // If guest mode, ALWAYS intercept and answer simulated responses directly
    if (this.isGuestModePrivate) {
      setTimeout(() => {
        this.handleSimulatedPublicRequest(request, requestType);
      }, 50);
      return;
    }

    // Check if the request requires authorization.
    // Public non-authorized endpoints are: ping, ticks, ticks_history, authorize, forget, forget_all, active_symbols
    const publicTypes = ['ping', 'ticks', 'ticks_history', 'authorize', 'forget', 'forget_all', 'active_symbols'];

    // 1. If connection is NOT open, queue in connectionQueue
    if (!this.ws || this.ws.readyState !== WebSocket.OPEN) {
      console.log(`[QUEUE] Queueing request of type "${requestType || 'unknown'}" until WebSocket is OPEN.`);
      this.connectionQueue.push(request);
      return;
    }

    // 2. If open, check authorization requirements
    if (!this.isGuestModePrivate && !this.isAuthorized && requestType && !publicTypes.includes(requestType) && this.lastToken) {
      console.log(`DerivService: Queueing request of type "${requestType}" until connection is fully authorized.`);
      this.authorizedQueue.push(request);
      return;
    }

    try {
      this.ws.send(JSON.stringify(request));
    } catch (e) {
      console.error('DerivService: Failed to transmit message over WebSocket:', e);
    }
  }

  public onMessage(callback: (data: any) => void) {
    this.onMessageCallbacks.push(callback);

    // Replay cached authorize response immediately if available (for real or demo tokens)
    if (this.lastAuthorizeResponse) {
      const auth = this.lastAuthorizeResponse;
      setTimeout(() => {
        try { callback(auth); } catch (e) {}
      }, 0);
    }

    // Replay cached balance response immediately if available
    if (this.lastBalanceResponse) {
      const bal = this.lastBalanceResponse;
      setTimeout(() => {
        try { callback(bal); } catch (e) {}
      }, 0);
    }

    // Replay cached ticks immediately for any active subscriptions
    if (this.lastTickResponses.size > 0) {
      this.lastTickResponses.forEach((tickData) => {
        setTimeout(() => {
          try { callback(tickData); } catch (e) {}
        }, 0);
      });
    }

    // If guest mode is active, and no cached authorize exists, immediately replay simulated authorization
    // and balance to ensure components mounting post-connection are synchronized instantly.
    if (this.isGuestModePrivate && !this.lastAuthorizeResponse) {
      setTimeout(() => {
        this.triggerSimulatedAuthorize();
      }, 50);
    }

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
    this.onOpenCallbacks.push(callback);
    if (this.isConnected()) {
      try { callback(); } catch (err) { console.error(err); }
    }
    return () => {
      this.onOpenCallbacks = this.onOpenCallbacks.filter(cb => cb !== callback);
    };
  }

  public onClose(callback: () => void) {
    this.onCloseCallback = callback;
  }

  public onError(callback: (error: any) => void) {
    this.onErrorCallback = callback;
  }

  public isConnected() {
    if (this.isGuestModePrivate) return true;
    return this.ws && this.ws.readyState === WebSocket.OPEN;
  }

  public disconnect() {
    this.lastAuthorizeResponse = null;
    this.lastBalanceResponse = null;
    this.lastTickResponses.clear();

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

  private triggerSimulatedAuthorize() {
    const authResponse = {
      msg_type: 'authorize',
      authorize: {
        balance: this.getGuestBalance(),
        currency: 'USD',
        email: 'guest@rayz.pro',
        fullname: 'RAYZ Guest Pro',
        is_virtual: 1,
        loginid: 'GUEST12345',
        scopes: ['read', 'trade']
      }
    };
    this.lastAuthorizeResponse = authResponse;
    this.isAuthorized = true;
    this.triggerCallbacks(authResponse);

    const balanceResponse = {
      msg_type: 'balance',
      balance: {
        balance: this.getGuestBalance(),
        currency: 'USD',
        id: 'guest_balance_id',
        loginid: 'GUEST12345'
      }
    };
    this.lastBalanceResponse = balanceResponse;
    this.triggerCallbacks(balanceResponse);
  }

  private getGuestBalance(): number {
    const saved = safeLocalStorage.getItem('rayz_guest_balance');
    return saved ? parseFloat(saved) : 5000.0;
  }

  private setGuestBalance(bal: number) {
    safeLocalStorage.setItem('rayz_guest_balance', bal.toFixed(2));
    this.sendSimulatedBalance(bal);
  }

  private sendSimulatedBalance(bal: number) {
    const balanceMsg = {
      msg_type: 'balance',
      balance: {
        balance: bal,
        currency: 'USD',
        id: 'guest_balance_id',
        loginid: 'GUEST12345'
      }
    };
    this.triggerCallbacks(balanceMsg);
  }

  private triggerCallbacks(data: any) {
    this.onMessageCallbacks.forEach(cb => {
      try { cb(data); } catch (e) { console.error('Error in callback:', e); }
    });
  }

  private getLocalPricePrecision(symbol: string): number {
    if (symbol.includes('1HZ') || symbol.includes('100')) return 2;
    if (symbol.includes('10') || symbol.includes('25') || symbol.includes('50') || symbol.includes('75')) return 4;
    return 4; // default
  }

  private getLastDigit(price: number, symbol: string): number {
    const prec = this.getLocalPricePrecision(symbol);
    const str = price.toFixed(prec);
    return parseInt(str[str.length - 1], 10);
  }

  private getLocalProfitRatio(type: string, barrier: number): number {
    switch (type) {
      case 'DIGITMATCH': return 8.09;
      case 'DIGITDIFF': return 0.098;
      case 'DIGITEVEN':
      case 'DIGITODD': return 0.95;
      case 'DIGITOVER': {
        if (barrier === 1) return 0.18;
        if (barrier === 2) return 0.38;
        if (barrier === 3) return 0.57;
        if (barrier === 4) return 0.90;
        if (barrier === 5) return 1.35;
        return 0.5;
      }
      case 'DIGITUNDER': {
        if (barrier === 8) return 0.18;
        if (barrier === 7) return 0.38;
        if (barrier === 6) return 0.57;
        if (barrier === 5) return 0.90;
        if (barrier === 4) return 1.35;
        return 0.5;
      }
      default: return 0.95;
    }
  }

  private evaluateOutcome(type: string, barrier: number, entryPrice: number, exitPrice: number, symbol: string): boolean {
    const digit = this.getLastDigit(exitPrice, symbol);
    switch (type) {
      case 'DIGITMATCH': return digit === barrier;
      case 'DIGITDIFF': return digit !== barrier;
      case 'DIGITEVEN': return digit % 2 === 0;
      case 'DIGITODD': return digit % 2 !== 0;
      case 'DIGITOVER': return digit > barrier;
      case 'DIGITUNDER': return digit < barrier;
      default: return false;
    }
  }

  private placeSimulatedTrade(params: any) {
    const contractId = Math.floor(Math.random() * 100000000);
    const cost = params.amount;
    
    // Deduct from simulated balance!
    const currentBal = this.getGuestBalance();
    const newBal = Math.max(0, currentBal - cost);
    this.setGuestBalance(newBal);

    const newSimContract = {
      id: contractId,
      symbol: params.symbol,
      contractType: params.contract_type,
      barrier: params.barrier,
      amount: params.amount,
      duration: params.duration || 1,
      ticksReceived: 0,
      entryPrice: null as number | null,
      passthrough: params.passthrough
    };
    
    this.simulatedContracts.push(newSimContract);

    // Trigger buy message
    const buyResponse = {
      msg_type: 'buy',
      echo_req: {
        buy: 1,
        price: params.amount,
        req_id: Math.floor(Math.random() * 1000000),
        subscribe: 1,
        passthrough: params.passthrough,
        parameters: {
          amount: params.amount,
          basis: 'stake',
          contract_type: params.contract_type,
          currency: params.currency || 'USD',
          duration: params.duration || 1,
          duration_unit: params.duration_unit || 't',
          symbol: params.symbol,
          barrier: params.barrier?.toString()
        }
      },
      buy: {
        balance_after: newBal,
        buy_price: params.amount,
        contract_id: contractId,
        longcode: `Simulated ${params.contract_type} on ${params.symbol}`,
        payout: params.amount * (1 + this.getLocalProfitRatio(params.contract_type, params.barrier)),
        purchase_time: Math.floor(Date.now() / 1000),
        shortcode: "..."
      }
    };

    setTimeout(() => {
      this.triggerCallbacks(buyResponse);
    }, 50);
  }

  private tickSimulatedContracts(tick: { symbol: string; quote: number; epoch: number }) {
    this.simulatedContracts = this.simulatedContracts.filter(c => {
      if (c.symbol !== tick.symbol) return true;

      c.ticksReceived++;

      // Tick 1 (immediately after purchase) is the entry tick
      if (c.ticksReceived === 1) {
        c.entryPrice = tick.quote;
        this.sendSimulatedOpenContract(c, tick.quote, 'open', 0);
      }

      // Tick N is index count = c.duration. If duration is 1 tick, standard exit is on tick 2 or tick 1?
      // On Deriv, if duration = 1 tick, Tick 1 after purchase is entry tick, Tick 2 is exit tick.
      // Therefore, if duration = 1, ticksReceived needs to be > 1 to have an exit tick!
      if (c.ticksReceived > c.duration) {
        const entryPriceVal = c.entryPrice || tick.quote;
        const exitPriceVal = tick.quote;
        
        const isWin = this.evaluateOutcome(c.contractType, c.barrier, entryPriceVal, exitPriceVal, c.symbol);
        
        const ratio = this.getLocalProfitRatio(c.contractType, c.barrier);
        const profit = isWin ? c.amount * ratio : -c.amount;
        const payout = isWin ? c.amount * (1 + ratio) : 0;
        
        // Update balance!
        if (isWin) {
          const bal = this.getGuestBalance();
          this.setGuestBalance(bal + payout);
        }
        
        this.sendSimulatedOpenContract(c, exitPriceVal, isWin ? 'won' : 'lost', profit);
        
        return false; // remove from list
      }

      return true; // keep in list
    });
  }

  private sendSimulatedOpenContract(c: any, price: number, status: 'open' | 'won' | 'lost', profit: number) {
    const isFinished = status === 'won' || status === 'lost';
    const ratio = this.getLocalProfitRatio(c.contractType, c.barrier);
    const contract = {
      status,
      contract_id: c.id,
      contract_type: c.contractType,
      buy_price: c.amount,
      profit: isFinished ? profit : 0,
      payout: isFinished ? (status === 'won' ? c.amount * (1 + ratio) : 0) : 0,
      underlying: c.symbol,
      barrier: c.barrier?.toString(),
      is_sold: isFinished ? 1 : 0,
      current_spot: price,
      exit_tick: isFinished ? price : undefined
    };

    const openResponse = {
      msg_type: 'proposal_open_contract',
      echo_req: {
        passthrough: c.passthrough
      },
      proposal_open_contract: contract
    };

    this.triggerCallbacks(openResponse);
  }

  private startGuestFallbackTickGenerator() {
    if (this.fallbackTickInterval) return;
    
    this.fallbackTickInterval = setInterval(() => {
      // Only generate fallback ticks if we are in guest mode
      if (this.isGuestModePrivate) {
        this.activeSubscriptions.forEach(symbol => {
          this.generateFallbackTick(symbol);
        });
      }
    }, 1000); // 1-second ticks
  }

  private generateFallbackTick(symbol: string) {
    let lastQuote = this.fallbackLastQuote.get(symbol);
    if (lastQuote === undefined) {
      lastQuote = symbol.includes('100') ? 1000.0 : 250.0;
    }
    
    // Generate realistic price fluctuation
    const precision = this.getLocalPricePrecision(symbol);
    const changePercent = (Math.random() - 0.5) * 0.0005; // very small change
    let newQuote = lastQuote * (1 + changePercent);
    // ensure within range
    if (newQuote <= 0) newQuote = 1.0;
    
    this.fallbackLastQuote.set(symbol, newQuote);
    
    const tickMsg = {
      msg_type: 'tick',
      tick: {
        ask: newQuote + 0.02,
        bid: newQuote - 0.02,
        epoch: Math.floor(Date.now() / 1000),
        id: `fallback-tick-${symbol}-${Date.now()}`,
        pip_size: precision,
        quote: Number(newQuote.toFixed(precision)),
        symbol: symbol
      }
    };
    
    this.lastTickResponses.set(symbol, tickMsg);
    this.triggerCallbacks(tickMsg);
    this.tickSimulatedContracts(tickMsg.tick);
  }

  private handleSimulatedPublicRequest(request: any, requestType?: string) {
    const reqId = request.req_id;
    const passthrough = request.passthrough;

    if (requestType === 'ping') {
      this.triggerCallbacks({
        msg_type: 'ping',
        ping: 'pong',
        req_id: reqId
      });
    } else if (requestType === 'active_symbols') {
      const activeSymbolsList = [
        { symbol: '1HZ100V', display_name: 'Volatility 100 (1s) Index', precision: 2 },
        { symbol: '1HZ75V', display_name: 'Volatility 75 (1s) Index', precision: 4 },
        { symbol: '1HZ50V', display_name: 'Volatility 50 (1s) Index', precision: 4 },
        { symbol: '1HZ25V', display_name: 'Volatility 25 (1s) Index', precision: 4 },
        { symbol: '1HZ10V', display_name: 'Volatility 10 (1s) Index', precision: 4 },
        { symbol: 'R_100', display_name: 'Volatility 100 Index', precision: 2 },
        { symbol: 'R_75', display_name: 'Volatility 75 Index', precision: 4 },
        { symbol: 'R_50', display_name: 'Volatility 50 Index', precision: 4 },
        { symbol: 'R_25', display_name: 'Volatility 25 Index', precision: 4 },
        { symbol: 'R_10', display_name: 'Volatility 10 Index', precision: 4 },
        { symbol: 'JD10', display_name: 'Jump 10 Index', precision: 4 },
        { symbol: 'JD25', display_name: 'Jump 25 Index', precision: 4 },
        { symbol: 'JD50', display_name: 'Jump 50 Index', precision: 4 },
        { symbol: 'JD75', display_name: 'Jump 75 Index', precision: 4 },
        { symbol: 'JD100', display_name: 'Jump 100 Index', precision: 4 }
      ];
      this.triggerCallbacks({
        msg_type: 'active_symbols',
        active_symbols: activeSymbolsList,
        req_id: reqId
      });
    } else if (requestType === 'ticks_history') {
      const symbol = request.ticks_history;
      const count = request.count || 75;
      
      const prices: number[] = [];
      const times: number[] = [];
      
      let basePrice = symbol.includes('100') ? 1000.0 : 250.0;
      const precision = this.getLocalPricePrecision(symbol);
      const nowEpoch = Math.floor(Date.now() / 1000);
      
      for (let i = 0; i < count; i++) {
        const changePercent = (Math.random() - 0.5) * 0.001;
        basePrice = basePrice * (1 + changePercent);
        prices.push(Number(basePrice.toFixed(precision)));
        times.push(nowEpoch - (count - i));
      }
      
      this.fallbackLastQuote.set(symbol, basePrice);
      
      const historyResponse = {
        msg_type: 'history',
        echo_req: {
          ticks_history: symbol,
          req_id: reqId,
          passthrough
        },
        history: {
          prices,
          times
        },
        req_id: reqId
      };
      
      this.triggerCallbacks(historyResponse);

      // Start tick generator for the active subscription if requested
      if (request.subscribe === 1) {
        this.startGuestFallbackTickGenerator();
      }
    } else if (requestType === 'forget') {
      this.triggerCallbacks({
        msg_type: 'forget',
        forget: 1,
        req_id: reqId,
        echo_req: {
          forget: request.forget
        }
      });
    } else if (requestType === 'forget_all') {
      this.triggerCallbacks({
        msg_type: 'forget_all',
        forget_all: [],
        req_id: reqId,
        echo_req: {
          forget_all: request.forget_all
        }
      });
    }
  }
}

export const derivService = new DerivService();
