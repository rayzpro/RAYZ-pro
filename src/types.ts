/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

export enum TradeStatus {
  IDLE = 'IDLE',
  WATCHING = 'WATCHING',
  TRADING = 'TRADING',
  WIN = 'WIN',
  LOSS = 'LOSS',
  STOPPED = 'STOPPED',
}

export interface Market {
  symbol: string;
  display_name: string;
}

export interface Tick {
  tick: number;
  time: number;
  epoch: number;
  quote: number;
  isHistory?: boolean;
}

export interface TradeConfig {
  symbol: string;
  stake: number;
  martingale: number;
  takeProfit: number;
  stopLoss: number;
  autoTrade: boolean;
  prediction?: number;
  triggerDigit?: number;
  contractType?: 'DIGITOVER' | 'DIGITUNDER' | 'DIGITMATCH' | 'DIGITDIFF' | 'DIGITEVEN' | 'DIGITODD';
  virtualStake?: number;
  virtualLossThreshold?: number;
  virtualProfitThreshold?: number;
  scanAllMarkets?: boolean;
  dailyProfitTarget?: number;
  maxSessionsLimit?: number;
  autoTraderEnabled?: boolean;
}

export interface TradeSession {
  totalProfit: number;
  wins: number;
  losses: number;
  currentStake: number;
  consecutiveLosses: number;
  isRunning: boolean;
}

export type StrategyType = 'Scalp' | 'Martingale' | 'Digit Match' | 'Trend' | 'Reversal' | 'Difference' | 'Multi-Strategy';

export interface BotMetadata {
  id: string;
  name: string;
  description: string;
  strategyType: StrategyType;
  winRate: number;
  totalProfit: number;
  version: string;
  expectedYield: string;
  avgWinStreak: number;
  avgLossStreak: number;
  maxConsecutiveLosses: number;
  avgTradeDuration: string;
  isUserBot?: boolean;
}

export interface DerivHistoryItem {
  id: string;
  time: string;
  type: string;
  stake: number;
  payout: number;
  profit: number;
  status: 'win' | 'loss' | 'pending';
  balanceAfter?: number;
  symbol?: string;
  entrySpot?: number;
  exitSpot?: number;
  botName?: string;
}
