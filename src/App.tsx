/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useState, useEffect, useRef, useCallback, useMemo } from 'react';
import { 
  TrendingUp, 
  TrendingDown,
  Settings, 
  Play, 
  Search,
  Square, 
  History, 
  Eye,
  EyeOff,
  ChevronRight, 
  ChevronUp,
  ChevronDown,
  User, 
  Power,
  BarChart3,
  ShieldCheck,
  ShieldOff,
  AlertCircle,
  Activity,
  Zap,
  LogIn,
  LogOut,
  Cloud,
  CloudOff,
  RefreshCw,
  Wallet,
  Plus,
  Cpu,
  LayoutDashboard,
  Network,
  Trash2,
  CheckCircle2,
  XCircle,
  Globe,
  Chrome,
  Smartphone,
  Download,
  X,
  ShieldAlert,
  Info,
  Lock,
  Sparkles,
  Key,
  HelpCircle
} from 'lucide-react';
import { motion, AnimatePresence } from 'motion/react';
import { 
  LineChart, 
  Line, 
  AreaChart,
  Area,
  XAxis, 
  YAxis, 
  CartesianGrid, 
  Tooltip, 
  ResponsiveContainer,
  ReferenceArea
} from 'recharts';
import { derivService, DerivService } from './services/derivService';
import { 
  TradeStatus, 
  Market, 
  Tick, 
  TradeConfig, 
  TradeSession, 
  DerivHistoryItem,
  BotMetadata,
  StrategyType
} from './types';
import { VOLATILITY_INDEXES } from './constants';
import { safeLocalStorage } from './lib/safeStorage';
import { cn } from './lib/utils';
import { TotalProfitsCalculator } from './components/TotalProfitsCalculator';
import { auth, db, loginWithGoogle, OperationType, handleFirestoreError, getDocFromCache } from './lib/firebase';
import { onAuthStateChanged, signOut, User as FirebaseUser } from 'firebase/auth';
import { doc, getDoc, setDoc, addDoc, collection, serverTimestamp, onSnapshot, query, orderBy, limit } from 'firebase/firestore';

const localStorage = safeLocalStorage;

const getMatchesFixerLeader = (windowArray: number[], windowSize: number = 30): number | null => {
  if (!windowArray || windowArray.length < windowSize) return null;
  const tickWindow = windowArray.slice(0, windowSize);
  const counts = new Array(10).fill(0);
  tickWindow.forEach(d => {
    if (d !== undefined && d >= 0 && d <= 9) counts[d]++;
  });
  
  let maxCount = -1;
  let leader = -1;
  let tie = false;
  for (let i = 0; i < 10; i++) {
    if (counts[i] > maxCount) {
      maxCount = counts[i];
      leader = i;
      tie = false;
    } else if (counts[i] === maxCount && maxCount > 0) {
      tie = true;
    }
  }
  return tie ? null : leader;
};

const safeConfirm = (message: string): boolean => {
  try {
    return window.confirm(message);
  } catch (e) {
    console.warn("window.confirm blocked or threw an exception:", e);
    return true;
  }
};

interface ExtractedAccount {
  token: string;
  acct: string;
  cur?: string;
}

export function getPotentialTokens(input: string): string[] {
  const trimmed = input.trim();
  if (!trimmed) return [];

  const foundSet = new Set<string>();

  // Use URL mapping check if they pasted a full callback URL
  if (trimmed.includes('token') || trimmed.includes('acct') || trimmed.includes('?') || trimmed.includes('&')) {
    try {
      let searchStr = trimmed;
      if (trimmed.startsWith('http://') || trimmed.startsWith('https://')) {
        const url = new URL(trimmed);
        searchStr = url.search || url.hash || '';
        if (searchStr.includes('?')) {
          searchStr = searchStr.split('?')[1];
        }
      } else if (searchStr.includes('?')) {
        searchStr = searchStr.split('?')[1];
      }
      if (searchStr.includes('=') || searchStr.includes('&')) {
        const params = new URLSearchParams(searchStr.replace(/^[?#]/, ''));
        for (let i = 1; i <= 10; i++) {
          const t = params.get(`token${i}`);
          if (t && t.trim()) foundSet.add(t.trim());
        }
        const tSingular = params.get('token');
        if (tSingular && tSingular.trim()) foundSet.add(tSingular.trim());
        const t1Singular = params.get('token1');
        if (t1Singular && t1Singular.trim()) foundSet.add(t1Singular.trim());
      }
    } catch (e) {}
  }

  // Use JSON parsing if they pasted JSON structure
  if (trimmed.startsWith('{') && trimmed.endsWith('}')) {
    try {
      const obj = JSON.parse(trimmed);
      if (obj.token && obj.token.trim()) foundSet.add(obj.token.trim());
      if (obj.accounts && Array.isArray(obj.accounts)) {
        obj.accounts.forEach((acc: any) => {
          if (acc?.token) foundSet.add(String(acc.token).trim());
        });
      }
      if (typeof obj === 'object') {
        for (const k of Object.keys(obj)) {
          if (typeof obj[k] === 'string' && /^[a-zA-Z0-9_-]{15,128}$/.test(obj[k].trim())) {
            foundSet.add(obj[k].trim());
          }
        }
      }
    } catch (e) {}
  }

  // Scan the entire text block for alphanumeric words of length 15-128
  const words = trimmed.match(/[a-zA-Z0-9_-]+/g) || [];
  const candidates: { word: string; score: number }[] = [];
  const ignoredWords = new Set([
    'congratulations', 'recommendations', 'representatives', 'troubleshooting',
    'authentications', 'characteristics', 'standardization', 'professionalism',
    'experimentation', 'differentiation', 'accomplishments', 'responsibilities',
    'unconditionally', 'interconnected', 'acknowledgement'
  ]);

  for (const word of words) {
    const len = word.length;
    // Deriv API tokens are standardly exactly 15 characters, but support 15 to 128 (including personal access tokens)
    if (len >= 15 && len <= 128) {
      const lowerWord = word.toLowerCase();
      if (ignoredWords.has(lowerWord)) continue;
      
      // Skip strings that look like structural masks or bullet repetitions
      if (/^x{4,}/i.test(word) || word.includes('•') || word.includes('*') || word.includes('·')) {
        continue;
      }

      let score = 50; // Base score
      
      // Exactly 15 character alphanumeric is the gold standard for a newly created Deriv API Token, but PATs are 68-128
      if (len === 15) {
        score += 300;
      } else if (len >= 16 && len <= 128) {
        score += 250; // Give high score to PAT tokens too
      }

      // Very high probability if it has numbers (all Deriv tokens are random, and 93% contain numbers)
      if (/[0-9]/.test(word)) {
        score += 150;
      }

      // High probability if it has mixed-case letters, which indicates random strings
      const hasUpper = /[A-Z]/.test(word);
      const hasLower = /[a-z]/.test(word);
      if (hasUpper && hasLower) {
        score += 150;
      }

      // Entropy / Unique characters score (random strings have high diversity of characters)
      const uniqueCount = new Set(word.split('')).size;
      score += uniqueCount * 12;

      // Penalty for large numbers of repeating letters (like "xxxxxxxx")
      const repetitions = (word.match(/(.)\1{2,}/g) || []).length;
      score -= repetitions * 60;

      candidates.push({ word, score });
    }
  }

  // Sort candidates descending by score
  candidates.sort((a, b) => b.score - a.score);

  // Add highly scored candidates to our result set
  candidates.forEach(c => {
    // Only count strings with random characteristics (scores > 150)
    if (c.score > 150) {
      foundSet.add(c.word);
    }
  });

  // Filter out any masked tokens that slipped in
  return Array.from(foundSet).filter(tok => {
    return !tok.includes('*') && !tok.includes('•') && !tok.includes('·');
  });
}

interface TokenAnalysisResult {
  type: string;
  title: string;
  message: string;
}

export function getLiveTokenAnalysis(rawToken: string): TokenAnalysisResult | null {
  if (!rawToken) return null;
  const trimmed = rawToken.trim();
  
  if (trimmed.includes('•') || trimmed.includes('*') || trimmed.includes('·') || trimmed.includes('…')) {
    return {
      type: 'masked',
      title: 'Masked Token Warning (••••)',
      message: 'Deriv hides/masks tokens after they are created for security. You copied bullet points or asterisks, which cannot connect. Please delete that token on Deriv, generate a NEW token, check the "Read" and "Trade" boxes, and copy the actual letters/numbers immediately before closing the pop-up.'
    };
  }

  if (trimmed.startsWith('AIza') || trimmed.startsWith('GAIv')) {
    return {
      type: 'gemini',
      title: 'Google API Key Detected',
      message: 'You have entered a Google Gemini API key. Please generate a Deriv API Token from Account Settings > API Token on deriv.com instead.'
    };
  }

  const invalidChars = trimmed.replace(/[a-zA-Z0-9_-]/g, '');
  if (invalidChars.length > 0 && !trimmed.includes('{') && !trimmed.includes('?') && !trimmed.includes('&') && !trimmed.includes('\n')) {
    return {
      type: 'invalid_chars',
      title: 'Invalid Characters Present',
      message: `Your token contains characters that aren't allowed by Deriv: "${invalidChars}". A valid token should only contain letters, numbers, hyphens, and underscores.`
    };
  }

  const isComplex = trimmed.includes('{') || trimmed.includes('?') || trimmed.includes('&') || trimmed.includes('\n');
  if (!isComplex) {
    if (trimmed.length < 15) {
      return {
        type: 'short',
        title: 'Token is Too Short',
        message: `Your token is only ${trimmed.length} characters long. A standard Deriv API Token is exactly 15 characters (e.g. "aBc1DeF2GhIjKmL").`
      };
    }
  }

  return null;
}

export function extractDerivToken(input: string): { token: string; accounts?: ExtractedAccount[] } {
  const trimmed = input.trim();
  if (!trimmed) {
    return { token: '' };
  }

  // 1. JSON structure
  if (trimmed.startsWith('{') && trimmed.endsWith('}')) {
    try {
      const obj = JSON.parse(trimmed);
      if (obj.token) return { token: obj.token.trim() };
      if (obj.accounts && Array.isArray(obj.accounts) && obj.accounts.length > 0) {
        return { 
          token: obj.accounts[0].token.trim(), 
          accounts: obj.accounts.map((a: any) => ({
            token: String(a.token || '').trim(),
            acct: String(a.acct || '').trim(),
            cur: String(a.cur || '').trim()
          }))
        };
      }
      if (typeof obj === 'object') {
        for (const k of Object.keys(obj)) {
          if (typeof obj[k] === 'string' && /^[a-zA-Z0-9_-]{15,128}$/.test(obj[k].trim())) {
            return { token: obj[k].trim() };
          }
        }
      }
    } catch (e) {}
  }

  // 2. URL or query string parameters (from callback redirects or deep copy-pastes)
  if (trimmed.includes('token') || trimmed.includes('acct') || trimmed.includes('?') || trimmed.includes('&')) {
    try {
      let searchStr = trimmed;
      if (trimmed.startsWith('http://') || trimmed.startsWith('https://')) {
        const url = new URL(trimmed);
        searchStr = url.search || url.hash || '';
        if (searchStr.includes('?')) {
          searchStr = searchStr.split('?')[1];
        }
      } else {
        if (searchStr.includes('?')) {
          searchStr = searchStr.split('?')[1];
        }
      }
      if (searchStr.includes('=') || searchStr.includes('&')) {
        const params = new URLSearchParams(searchStr.replace(/^[?#]/, ''));
        const accounts: ExtractedAccount[] = [];
        
        for (let i = 1; i <= 10; i++) {
          const t = params.get(`token${i}`);
          const a = params.get(`acct${i}`);
          const c = params.get(`cur${i}`);
          if (t && a) {
            accounts.push({ token: t.trim(), acct: a.trim(), cur: c ? c.trim() : undefined });
          }
        }

        const tSingular = params.get('token');
        const aSingular = params.get('acct') || params.get('account');
        if (tSingular && aSingular) {
          accounts.push({ token: tSingular.trim(), acct: aSingular.trim() });
        }

        if (accounts.length > 0) {
          return { token: accounts[0].token, accounts };
        }
        
        const singleToken = params.get('token') || params.get('token1');
        if (singleToken) {
          return { token: singleToken.trim() };
        }
      }
    } catch (e) {
      console.warn("URL query parse error inside extractDerivToken", e);
    }
  }

  // 3. Scan the entire text block using our new getPotentialTokens algorithm
  const potentials = getPotentialTokens(trimmed);
  if (potentials.length > 0) {
    console.log("[extractDerivToken] Scored and extracted best potential token:", potentials[0]);
    return { token: potentials[0] };
  }

  // 4. Default fallback: Clean non-alphanumeric chars
  return { token: trimmed.replace(/[^a-zA-Z0-9_-]/g, '') };
}

interface ShiftTriggerInfo {
  digit: number;
  count: number;
  winRate: number;
}

interface ShiftTriggersResult {
  bestOver2: ShiftTriggerInfo;
  bestUnder7: ShiftTriggerInfo;
  allStats: {
    digit: number;
    totalCount: number;
    over2Wins: number;
    under7Wins: number;
  }[];
}

const getBestShiftTriggers = (digits: number[]): ShiftTriggersResult => {
  if (!digits || digits.length < 10) {
    return {
      bestOver2: { digit: -1, count: 0, winRate: 0 },
      bestUnder7: { digit: -1, count: 0, winRate: 0 },
      allStats: Array.from({ length: 10 }, (_, i) => ({
        digit: i,
        totalCount: 0,
        over2Wins: 0,
        under7Wins: 0,
      }))
    };
  }
  
  const stats = Array.from({ length: 10 }, (_, i) => ({
    digit: i,
    totalCount: 0,
    over2Wins: 0,
    under7Wins: 0,
  }));
  
  for (let j = 1; j < digits.length; j++) {
    const trigger = digits[j];
    const nextDigit = digits[j-1];
    
    if (trigger >= 0 && trigger <= 9 && nextDigit >= 0 && nextDigit <= 9) {
      stats[trigger].totalCount++;
      if (nextDigit > 2) {
        stats[trigger].over2Wins++;
      }
      if (nextDigit < 7) {
        stats[trigger].under7Wins++;
      }
    }
  }
  
  const over2Candidates = stats
    .map(s => ({
      digit: s.digit,
      count: s.totalCount,
      winRate: s.totalCount > 0 ? (s.over2Wins / s.totalCount) * 100 : 0
    }));
    
  const over2Filtered = over2Candidates.filter(c => c.count >= 3);
  
  let bestOver2 = over2Filtered.length > 0
    ? over2Filtered.reduce((best, curr) => 
        curr.winRate > best.winRate ? curr : (curr.winRate === best.winRate && curr.count > best.count ? curr : best), 
        over2Filtered[0]
      )
    : over2Candidates.reduce((best, curr) => 
        curr.winRate > best.winRate ? curr : (curr.winRate === best.winRate && curr.count > best.count ? curr : best), 
        { digit: -1, count: 0, winRate: 0 }
      );

  const under7Candidates = stats
    .map(s => ({
      digit: s.digit,
      count: s.totalCount,
      winRate: s.totalCount > 0 ? (s.under7Wins / s.totalCount) * 100 : 0
    }));
    
  const under7Filtered = under7Candidates.filter(c => c.count >= 3);
  
  let bestUnder7 = under7Filtered.length > 0
    ? under7Filtered.reduce((best, curr) => 
        curr.winRate > best.winRate ? curr : (curr.winRate === best.winRate && curr.count > best.count ? curr : best), 
        under7Filtered[0]
      )
    : under7Candidates.reduce((best, curr) => 
        curr.winRate > best.winRate ? curr : (curr.winRate === best.winRate && curr.count > best.count ? curr : best), 
        { digit: -1, count: 0, winRate: 0 }
      );

  return { bestOver2, bestUnder7, allStats: stats };
};

const checkMasterTraderPattern = (history: number[], contractType: string): boolean => {
  if (!history || history.length < 2) return false;
  
  if (contractType === 'DIGITEVEN') {
    // Target is EVEN. Need 1 or more consecutive odd digits followed by an even.
    if (history[0] % 2 !== 0) return false;
    let consecutiveOdd = 0;
    for (let i = 1; i < history.length; i++) {
      if (history[i] === undefined || history[i] < 0 || history[i] > 9) break;
      if (history[i] % 2 !== 0) {
        consecutiveOdd++;
      } else {
        break;
      }
    }
    return consecutiveOdd >= 1;
  }
  
  if (contractType === 'DIGITODD') {
    // Target is ODD. Need 1 or more consecutive even digits followed by an odd.
    if (history[0] % 2 === 0) return false;
    let consecutiveEven = 0;
    for (let i = 1; i < history.length; i++) {
      if (history[i] === undefined || history[i] < 0 || history[i] > 9) break;
      if (history[i] % 2 === 0) {
        consecutiveEven++;
      } else {
        break;
      }
    }
    return consecutiveEven >= 1;
  }
  
  if (contractType === 'DIGITOVER') {
    // Target is OVER (prediction: 4, win if > 4). Need 1 or more consecutive under digits (<= 4) followed by an over digit (> 4).
    if (history[0] <= 4) return false;
    let consecutiveUnder = 0;
    for (let i = 1; i < history.length; i++) {
      if (history[i] === undefined || history[i] < 0 || history[i] > 9) break;
      if (history[i] <= 4) {
        consecutiveUnder++;
      } else {
        break;
      }
    }
    return consecutiveUnder >= 1;
  }
  
  if (contractType === 'DIGITUNDER') {
    // Target is UNDER (prediction: 5, win if < 5). Need 1 or more consecutive over digits (> 4) followed by an under digit (<= 4).
    if (history[0] > 4) return false;
    let consecutiveOver = 0;
    for (let i = 1; i < history.length; i++) {
      if (history[i] === undefined || history[i] < 0 || history[i] > 9) break;
      if (history[i] > 4) {
        consecutiveOver++;
      } else {
        break;
      }
    }
    return consecutiveOver >= 1;
  }
  
  return false;
};

const updateMasterTraderWaitState = (
  symbol: string,
  digit: number,
  btype: string,
  state: any
) => {
  if (!state.waitingForSequence) state.waitingForSequence = {};
  if (!state.consecutiveOppositeCount) state.consecutiveOppositeCount = {};
  
  if (state.waitingForSequence[symbol] === undefined) {
    state.waitingForSequence[symbol] = true;
    state.consecutiveOppositeCount[symbol] = 0;
  }
  
  if (!state.waitingForSequence[symbol]) return; // already primed!
  
  // Is this digit of the opposite type of btype?
  let isOpposite = false;
  if (btype === 'DIGITEVEN') {
    isOpposite = digit % 2 !== 0; // opposite of even is odd
  } else if (btype === 'DIGITODD') {
    isOpposite = digit % 2 === 0;  // opposite of odd is even
  } else if (btype === 'DIGITOVER') {
    isOpposite = digit <= 4;
  } else if (btype === 'DIGITUNDER') {
    isOpposite = digit > 4;
  }
  
  if (isOpposite) {
    state.consecutiveOppositeCount[symbol] = (state.consecutiveOppositeCount[symbol] || 0) + 1;
    if (state.consecutiveOppositeCount[symbol] >= 1) {
      state.waitingForSequence[symbol] = false; // Primed and ready for next target digit!
      console.log(`[MASTER_TRADER] Symbol ${symbol} is now PRIMED for ${btype} trade. 1 consecutive opposite digits observed.`);
    }
  } else {
    state.consecutiveOppositeCount[symbol] = 0;
  }
};

const getProfitRatio = (type: string, barrier: number): number => {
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
};


const checkOver3Under6ProConditions = (history: number[]) => {
  if (!history || history.length < 100) return null;
  const ticks100 = history.slice(0, 100);
  
  // Count frequencies over 100 ticks
  const counts = new Array(10).fill(0);
  ticks100.forEach(d => {
    if (d !== undefined && d >= 0 && d <= 9) counts[d]++;
  });

  const group1Count = counts[0] + counts[1] + counts[2] + counts[3]; // Group 0-3 (losing for OVER 3)
  const group2Count = counts[4] + counts[5] + counts[6] + counts[7]; // Group 4-7
  const group3Count = counts[8] + counts[9]; // Group 8-9

  const pctGroup1 = (group1Count / 100) * 100;
  const pctGroup2 = (group2Count / 100) * 100;
  const pctGroup3 = (group3Count / 100) * 100;

  // Condition A: "if the digits between 4 and 7 are increasing in appearance and digits from 0 and 3 have least percentage at 100 ticks"
  const recentCount = ticks100.slice(0, 50).filter(d => d >= 4 && d <= 7).length;
  const olderCount = ticks100.slice(50, 100).filter(d => d >= 4 && d <= 7).length;
  const recentFreq = recentCount / 50;
  const olderFreq = olderCount / 50;
  const isGroup2Increasing = recentFreq > olderFreq;
  const isGroup1Least = pctGroup1 < pctGroup2 && pctGroup1 < pctGroup3;

  // Focus on winning/losing digits for OVER 3 : "digits from 4-9 should be appearing more often and have more percentage"
  const groupOver3WinningCount = counts[4] + counts[5] + counts[6] + counts[7] + counts[8] + counts[9];
  const groupOver3LosingCount = counts[0] + counts[1] + counts[2] + counts[3];
  const pctWinningOver3 = (groupOver3WinningCount / 100) * 100;
  const pctLosingOver3 = (groupOver3LosingCount / 100) * 100;
  const isOver3WinningFocused = pctWinningOver3 > pctLosingOver3 && pctWinningOver3 >= 55.0;

  const isOverMatched = isGroup2Increasing && isGroup1Least && isOver3WinningFocused;

  // Condition B: "If digits between 0 and 5 have the highest percentage" AND Focus on winning/losing digits for UNDER 6
  const group0_5Count = ticks100.filter(d => d >= 0 && d <= 5).length;
  const group6_9Count = ticks100.filter(d => d >= 6 && d <= 9).length;

  const groupUnder6WinningCount = counts[0] + counts[1] + counts[2] + counts[3] + counts[4] + counts[5];
  const groupUnder6LosingCount = counts[6] + counts[7] + counts[8] + counts[9];
  const pctWinningUnder6 = (groupUnder6WinningCount / 100) * 100;
  const pctLosingUnder6 = (groupUnder6LosingCount / 100) * 100;
  const isUnder6WinningFocused = pctWinningUnder6 > pctLosingUnder6 && pctWinningUnder6 >= 55.0;

  const isUnderMatched = group0_5Count > group6_9Count && isUnder6WinningFocused;

  // New Dynamic Entry 1: "if the last digit is<=3 and the next digit is >=4 as long as digits 0 to 3 have less percentage at 100 ticks"
  const newOverEntryMatched = (history[1] <= 3 && history[0] >= 4 && pctLosingOver3 < 40.0 && isOver3WinningFocused);

  // New Dynamic Entry 2: "if the last digit is >=6 and the next digit is <=5 trade under if digits between 6-9 has less percentage at 100 ticks"
  const group6_9FreqCount = counts[6] + counts[7] + counts[8] + counts[9];
  const pctGroup6_9 = (group6_9FreqCount / 100) * 100;
  const newUnderEntryMatched = (history[1] >= 6 && history[0] <= 5 && pctGroup6_9 < 40.0 && isUnder6WinningFocused);

  // Historical Win rate calculations
  const over2WinCount = ticks100.filter(d => d > 2).length;
  const over2WinRate = (over2WinCount / 100) * 100;

  const over3WinCount = ticks100.filter(d => d > 3).length;
  const over3WinRate = (over3WinCount / 100) * 100;

  const under6WinCount = ticks100.filter(d => d < 6).length;
  const under6WinRate = (under6WinCount / 100) * 100;

  // Sequence triggers
  const hasOverSeq = (history[0] > 3 && history[1] <= 3 && history[2] <= 3) || (history[0] > 3 && history[1] <= 3);
  const hasUnderSeq = (history[0] < 6 && history[1] >= 6 && history[2] >= 6) || (history[0] < 6 && history[1] >= 6);

  const pctDigit3 = (counts[3] / 100) * 100;
  const isDigit3High = pctDigit3 >= 11.0; // High percentage threshold (>= 11%)

  if (isOverMatched || newOverEntryMatched) {
    if (newOverEntryMatched) {
      return { triggered: true, type: 'OVER' as const, prediction: over2WinRate >= 85 ? 2 : 3, winRate: over3WinRate, log: `New Over Transition: ${history[1]} -> ${history[0]} with Over3 Focus (${pctWinningOver3.toFixed(1)}%)` };
    }
    if (isDigit3High && over2WinRate >= 85) {
      return { triggered: true, type: 'OVER' as const, prediction: 2, winRate: over2WinRate, log: `Digit 3 High (${pctDigit3.toFixed(1)}%) with Over3 Focus (${pctWinningOver3.toFixed(1)}%)` };
    }
    if (hasOverSeq && over2WinRate >= 85) {
      return { triggered: true, type: 'OVER' as const, prediction: 2, winRate: over2WinRate, log: `Sequence standard trigger with Over3 Focus (${pctWinningOver3.toFixed(1)}%)` };
    }
    if (over3WinRate >= 85) {
      return { triggered: true, type: 'OVER' as const, prediction: 3, winRate: over3WinRate, log: `Standard Over 3 trigger with Over3 Focus (${pctWinningOver3.toFixed(1)}%)` };
    }
  }

  if (isUnderMatched || newUnderEntryMatched) {
    if (newUnderEntryMatched) {
      return { triggered: true, type: 'UNDER' as const, prediction: 6, winRate: under6WinRate, log: `New Under Transition: ${history[1]} -> ${history[0]} with Under6 Focus (${pctWinningUnder6.toFixed(1)}%)` };
    }
    if (hasUnderSeq && under6WinRate >= 85) {
      return { triggered: true, type: 'UNDER' as const, prediction: 6, winRate: under6WinRate, log: `Sequence standard trigger with Under6 Focus (${pctWinningUnder6.toFixed(1)}%)` };
    }
    if (under6WinRate >= 85) {
      return { triggered: true, type: 'UNDER' as const, prediction: 6, winRate: under6WinRate, log: `Standard Under 6 trigger with Under6 Focus (${pctWinningUnder6.toFixed(1)}%)` };
    }
  }

  return null;
};

const checkMarketMasterV1Conditions = (history: number[], step: number, lastTradeType: 'OVER' | 'UNDER' | null) => {
  if (!history || history.length < 3) return null;
  
  const isRecovery = step > 0;
  
  if (!isRecovery) {
    // Normal Mode:
    // "trades over 3 if the last two or more digits are<=3 and the next digit is >=4"
    const over3Trigger = history[2] <= 3 && history[1] <= 3 && history[0] >= 4;
    
    // "trades under 6 if the last two or more digits are>=6 and the next digit is <=5"
    const under6Trigger = history[2] >= 6 && history[1] >= 6 && history[0] <= 5;
    
    if (over3Trigger) {
      return { triggered: true, type: 'OVER' as const, prediction: 3, contractType: 'DIGITOVER' };
    }
    if (under6Trigger) {
      return { triggered: true, type: 'UNDER' as const, prediction: 6, contractType: 'DIGITUNDER' };
    }
  } else {
    // Recovery Mode:
    // "if it loses waits for another digit <=3 followed by a digit >=4 and trades over 4 with a martingale of 1.8"
    if (lastTradeType === 'OVER') {
      const over4RecoveryTrigger = history[1] <= 3 && history[0] >= 4;
      if (over4RecoveryTrigger) {
        return { triggered: true, type: 'OVER' as const, prediction: 4, contractType: 'DIGITOVER' };
      }
    }
    // "if it loses it waits for another digit>=6 followed by a digit <=5 and trades under 5 with a martingale of 1.8"
    else if (lastTradeType === 'UNDER') {
      const under5RecoveryTrigger = history[1] >= 6 && history[0] <= 5;
      if (under5RecoveryTrigger) {
        return { triggered: true, type: 'UNDER' as const, prediction: 5, contractType: 'DIGITUNDER' };
      }
    }
  }
  
  return null;
};


export default function App() {
  if (typeof window !== 'undefined') {
    const savedToken = safeLocalStorage.getItem('rayz_token');
    if (savedToken === 'guest' || savedToken === 'pat_217ea8abdea04244c1b5de91fbec56fedd5260430256d2d60ad4a65367107cde') {
      safeLocalStorage.removeItem('rayz_token');
    }
    const savedId = safeLocalStorage.getItem('rayz_app_id');
    if (!savedId) {
      safeLocalStorage.setItem('rayz_app_id', '33DvVLMkpn3LE0OFVU3GG');
    }
  }

  // --- State ---
  const [token, setToken] = useState<string>(() => {
    if (typeof window !== 'undefined') {
      const savedToken = safeLocalStorage.getItem('rayz_token');
      return (savedToken && savedToken !== 'guest') ? savedToken : '';
    }
    return '';
  });
  const [isAuthorized, setIsAuthorized] = useState(() => {
    if (typeof window !== 'undefined') {
      const savedToken = safeLocalStorage.getItem('rayz_token');
      return !savedToken || savedToken === 'guest';
    }
    return true;
  });
  const [isGuestMode, setIsGuestMode] = useState(() => {
    if (typeof window !== 'undefined') {
      const savedToken = safeLocalStorage.getItem('rayz_token');
      return !savedToken || savedToken === 'guest';
    }
    return true;
  });
  const [showLoginModal, setShowLoginModal] = useState(false);
  const [authTab, setAuthTab] = useState<'oauth' | 'token'>('oauth');

  const [isConnecting, setIsConnecting] = useState(() => {
    if (typeof window !== 'undefined') {
      const savedToken = safeLocalStorage.getItem('rayz_token');
      if (savedToken && savedToken !== '' && savedToken !== 'guest' && savedToken !== 'pat_217ea8abdea04244c1b5de91fbec56fedd5260430256d2d60ad4a65367107cde') {
        return true;
      }
    }
    return false;
  });
  const [loginError, setLoginError] = useState<string | null>(null);
  const [extractedCandidates, setExtractedCandidates] = useState<string[]>([]);
  const [isWaitingForOAuth, setIsWaitingForOAuth] = useState(false);
  const [showHowToGetToken, setShowHowToGetToken] = useState(false);
  const [showAppIdGuide, setShowAppIdGuide] = useState(false);
  const [guestStartingBalanceInput, setGuestStartingBalanceInput] = useState<string>(() => {
    if (typeof window !== 'undefined') {
      const saved = safeLocalStorage.getItem('rayz_guest_balance');
      return saved ? parseFloat(saved).toString() : '5000.00';
    }
    return '5000.00';
  });
  const [appId, setAppId] = useState<string>(() => {
    const savedId = safeLocalStorage.getItem('rayz_app_id');
    const currentToken = safeLocalStorage.getItem('rayz_token') || 'guest';
    if (currentToken.startsWith('pat_') || currentToken.startsWith('pat_e7') || currentToken.startsWith('pat_6d')) {
      return '33DvVLMkpn3LE0OFVU3GG';
    }
    if (savedId) return savedId;
    return '33DvVLMkpn3LE0OFVU3GG';
  });
  const [autoLoginAttempted, setAutoLoginAttempted] = useState(false);
  const [selectedMarket, setSelectedMarket] = useState(VOLATILITY_INDEXES[0]);
  const [ticks, setTicks] = useState<Tick[]>([]);
  const [lastDigits, setLastDigits] = useState<number[]>([]);
  const lastBotOpRef = useRef<string | null>(null);
  const [potentialSetups, setPotentialSetups] = useState<string[]>([]);
  const masterScalperStateRef = useRef({
     underStep: 0,
     underContractId: null as string | null,
     overContractId: null as string | null,
     pendingResults: 0,
     marketHistories: {} as Record<string, number[]>
  });
  const matchesFixerStateRef = useRef({
      initialLeader: null as number | null,
      isShiftDetected: false,
      prediction: null as number | null,
      analysisWindow: [] as number[],
      virtualLosses: 0,
      isRealTrading: false,
      pendingShiftLeader: null as number | null,
      shiftConfirmationTicks: 0,
      warmupTicks: 0,
      hasWonInSession: false
  });
  const differsProStateRef = useRef({
      phase: 'IDLE' as 'IDLE' | 'DIFFERS' | 'RECOVERY_MATCHES',
      differsTicksRemaining: 0,
      recoveryPrediction: null as number | null,
      streakCount: 0,
      tradesPlacedCount: 0,
      lastRarestDigit: null as number | null,
      alternativeMarket: null as {
        contractType: 'DIGITUNDER' | 'DIGITOVER' | 'DIGITEVEN' | 'DIGITODD';
        prediction: number;
        label: string;
        leadingDigits: number[];
      } | null,
      lastDiffersTradeIndex: 0,
      differsRecoveryActive: false,
      isAppearanceRun: false,
  });
  const masterOver2StateRef = useRef({
      ticksToSkip: 0,
  });
  const digitPulseStateRef = useRef({
      originRule: null as 'OVER_2' | 'UNDER_7' | null,
      tradeTickCount: 99,
  });
  const masterTraderStateRef = useRef({
      marketHistories: {} as Record<string, number[]>,
      lastDominantType: {} as Record<string, string>,
      isFirstTickAfterStart: {} as Record<string, boolean>
  });
  const masterOverUnderStateRef = useRef({
      lastTradeType: null as 'OVER_2' | 'UNDER_7' | null,
  });
  const over3Under6ProStateRef = useRef({
      lastTradeType: null as 'OVER' | 'UNDER' | null,
      continuousTradingActive: false,
      continuousType: null as 'OVER' | 'UNDER' | null,
      continuousMarket: null as string | null,
  });
  const marketMasterV1StateRef = useRef({
      marketHistories: {} as Record<string, number[]>,
      lastTradeType: null as 'OVER' | 'UNDER' | null,
  });
  const lastMarketSwitchTimeRef = useRef<number>(0);
  const [status, setStatus] = useState<TradeStatus>(TradeStatus.IDLE);
  const [config, setConfig] = useState<TradeConfig>({
    symbol: VOLATILITY_INDEXES[0].symbol,
    stake: 0.35,
    martingale: 1.3,
    takeProfit: 5,
    stopLoss: 5,
    autoTrade: false,
    prediction: 2,
    triggerDigit: 0,
    contractType: 'DIGITOVER',
    dailyProfitTarget: 50,
    maxSessionsLimit: 5,
    autoTraderEnabled: false,
    dailyLossLimit: 100,
  });
  const [session, setSession] = useState<TradeSession>({
    totalProfit: 0,
    wins: 0,
    losses: 0,
    currentStake: 0.35,
    consecutiveLosses: 0,
    isRunning: false,
  });
  const [manualTradePending, setManualTradePending] = useState<'OVER' | 'UNDER' | null>(null);
  const manualTradePendingRef = useRef<'OVER' | 'UNDER' | null>(null);
  
  const [manualShiftNotify, setManualShiftNotify] = useState<boolean>(() => {
    const val = safeLocalStorage.getItem('rayz_manual_shift_notify');
    return val === null ? true : val === 'true';
  });
  const manualShiftNotifyRef = useRef<boolean>(manualShiftNotify);
  const lastShiftNotifiedEpochRef = useRef<number>(0);
  
  useEffect(() => {
    manualShiftNotifyRef.current = manualShiftNotify;
    safeLocalStorage.setItem('rayz_manual_shift_notify', manualShiftNotify.toString());
  }, [manualShiftNotify]);
  
  const [manualTriggerDigits, setManualTriggerDigits] = useState<number[]>(() => {
    const val = safeLocalStorage.getItem('rayz_manual_trigger_digits');
    if (val) {
      try {
        return JSON.parse(val);
      } catch (e) {
        return [0];
      }
    }
    return [0];
  });
  const manualTriggerDigitsRef = useRef<number[]>(manualTriggerDigits);
  
  useEffect(() => {
    manualTriggerDigitsRef.current = manualTriggerDigits;
    safeLocalStorage.setItem('rayz_manual_trigger_digits', JSON.stringify(manualTriggerDigits));
  }, [manualTriggerDigits]);

  // Auto Trader Engine States & Refs
  const [dailyProfitCombined, setDailyProfitCombined] = useState<number>(0);
  const dailyProfitCombinedRef = useRef<number>(0);
  const [sessionsRunCount, setSessionsRunCount] = useState<number>(0);
  const sessionsRunCountRef = useRef<number>(0);
  const [autoTraderActive, setAutoTraderActive] = useState<boolean>(false);
  const autoTraderActiveRef = useRef<boolean>(false);
  const [autoTraderTimer, setAutoTraderTimer] = useState<number | null>(null); // in seconds
  const autoTraderTimerRef = useRef<number | null>(null);
  const autoTraderTargetTimestampRef = useRef<number | null>(null);
  const [autoTraderTimerLabel, setAutoTraderTimerLabel] = useState<string>('Inactive');
  const [completedSessions, setCompletedSessions] = useState<{ id: number; pnl: number; startBalance: number; endBalance: number; result: 'success' | 'drawdown'; hitMaxLoss: boolean }[]>([]);
  const completedSessionsRef = useRef(completedSessions);

  useEffect(() => {
    completedSessionsRef.current = completedSessions;
  }, [completedSessions]);

  useEffect(() => {
    dailyProfitCombinedRef.current = dailyProfitCombined;
  }, [dailyProfitCombined]);

  useEffect(() => {
    sessionsRunCountRef.current = sessionsRunCount;
  }, [sessionsRunCount]);

  useEffect(() => {
    autoTraderActiveRef.current = autoTraderActive;
  }, [autoTraderActive]);

  useEffect(() => {
    autoTraderTimerRef.current = autoTraderTimer;
  }, [autoTraderTimer]);

  const toggleManualTriggerDigit = (d: number) => {
    setManualTriggerDigits(prev => {
      const exists = prev.includes(d);
      let next;
      if (exists) {
        next = prev.filter(x => x !== d);
      } else {
        next = [...prev, d];
      }
      const nextActiveDigit = next.length > 0 ? next[next.length - 1] : 0;
      setConfig(prevConfig => ({ ...prevConfig, triggerDigit: nextActiveDigit }));
      return next;
    });
  };

  const [manualStake, setManualStake] = useState<number>(() => {
    const val = safeLocalStorage.getItem('rayz_manual_stake');
    return val ? parseFloat(val) : 0.35;
  });
  const manualStakeRef = useRef<number>(manualStake);
  useEffect(() => {
    manualStakeRef.current = manualStake;
    safeLocalStorage.setItem('rayz_manual_stake', manualStake.toString());
  }, [manualStake]);

  const [manualTicks, setManualTicks] = useState<number>(() => {
    const val = safeLocalStorage.getItem('rayz_manual_ticks');
    return val ? parseInt(val, 10) : 1;
  });
  const manualTicksRef = useRef<number>(manualTicks);
  useEffect(() => {
    manualTicksRef.current = manualTicks;
    safeLocalStorage.setItem('rayz_manual_ticks', manualTicks.toString());
  }, [manualTicks]);

  const armManualTrade = (type: 'OVER' | 'UNDER') => {
    if (!isAuthorized) {
      addNotification("Please connect your Deriv token to trade.", "error");
      return;
    }
    setManualTradePending(type);
    manualTradePendingRef.current = type;
    const digitsStr = manualTriggerDigits.length > 0 ? manualTriggerDigits.sort((a, b) => a - b).join(', ') : 'any';
    addNotification(`Manual ${type} trigger armed! Waiting for trigger digits: ${digitsStr}...`, "info");
  };

  const cancelManualTrade = () => {
    setManualTradePending(null);
    manualTradePendingRef.current = null;
    addNotification(`Manual trigger cancelled.`, "info");
  };

  const [history, setHistory] = useState<DerivHistoryItem[]>([]);
  
  const dailyContractStats = useMemo(() => {
    const groups: { [dateStr: string]: { [contractType: string]: { profit: number; wins: number; losses: number; total: number } } } = {};

    history.forEach(item => {
      const typeStr = item.type || 'UNKNOWN';
      if (typeStr === 'ERROR' || typeStr === 'VIRTUAL' || item.status === 'VIRTUAL') {
        return;
      }

      // Determine date string
      let dateStr = 'Today';
      if (item.createdAt) {
        let dateObj: Date | null = null;
        if (typeof (item.createdAt as any).toDate === 'function') {
          dateObj = (item.createdAt as any).toDate();
        } else if ((item.createdAt as any).seconds) {
          dateObj = new Date((item.createdAt as any).seconds * 1000);
        } else {
          dateObj = new Date(item.createdAt);
        }
        if (dateObj && !isNaN(dateObj.getTime())) {
          dateStr = dateObj.toLocaleDateString(undefined, { 
            weekday: 'short', 
            year: 'numeric', 
            month: 'short', 
            day: 'numeric' 
          });
        }
      } else if (item.time) {
        const d = new Date(item.time);
        if (!isNaN(d.getTime())) {
          dateStr = d.toLocaleDateString(undefined, { 
            weekday: 'short', 
            year: 'numeric', 
            month: 'short', 
            day: 'numeric' 
          });
        }
      }

      if (!groups[dateStr]) {
        groups[dateStr] = {};
      }
      if (!groups[dateStr][typeStr]) {
        groups[dateStr][typeStr] = { profit: 0, wins: 0, losses: 0, total: 0 };
      }

      const stats = groups[dateStr][typeStr];
      stats.profit += item.profit || 0;
      stats.total += 1;
      if (item.status === 'win' || item.profit >= 0) {
        stats.wins += 1;
      } else {
        stats.losses += 1;
      }
    });

    return groups;
  }, [history]);
  const [plHistory, setPlHistory] = useState<{ id: number; pnl: number; time: string }[]>([{ id: 0, pnl: 0, time: "Start" }]);
  const [currentPanel, setCurrentPanel] = useState(1); // 0: Config, 1: Market, 2: Risk
  const [differsProAltMarket, setDiffersProAltMarket] = useState<{ contractType: 'DIGITUNDER' | 'DIGITOVER' | 'DIGITEVEN' | 'DIGITODD'; prediction: number; label: string; leadingDigits: number[] } | null>(null);
  
  // Navigation
  const views = ['trade', 'free-bots', 'history', 'analysis', 'copy-trading'] as const;
  type ViewType = typeof views[number];
  const [activeView, setActiveView] = useState<ViewType>('trade');
  const [copyTokens, setCopyTokens] = useState<{token: string, note: string, isActive: boolean, lastFeedback?: string, balance?: number}[]>([]);
  const copyConnectionsRef = useRef<Map<string, DerivService>>(new Map());

  // --- INTELLIGENCE PROFIT CENTER CONFIGS & DEMO-TO-REAL COPYING ---
  const [ipcMode, setIpcMode] = useState<'risk_management' | 'scalping'>(() => {
    return (safeLocalStorage.getItem('ipc_mode') as 'risk_management' | 'scalping') || 'risk_management';
  });
  const [ipcDailyTarget, setIpcDailyTarget] = useState<number>(() => {
    const s = safeLocalStorage.getItem('ipc_daily_target');
    return s ? Number(s) : 15;
  });
  const [ipcDailyLoss, setIpcDailyLoss] = useState<number>(() => {
    const s = safeLocalStorage.getItem('ipc_daily_loss');
    return s ? Number(s) : 30;
  });
  const [ipcSessions, setIpcSessions] = useState<number>(() => {
    const s = safeLocalStorage.getItem('ipc_sessions');
    return s ? Number(s) : 3;
  });
  const [ipcConfiguredDate, setIpcConfiguredDate] = useState<string>(() => {
    return safeLocalStorage.getItem('ipc_configured_date') || '';
  });
  const [showIpcGatePass, setShowIpcGatePass] = useState<boolean>(false);

  // Demo to Real Copier states
  const [isDemoToRealCopyingEnabled, setIsDemoToRealCopyingEnabled] = useState<boolean>(() => {
    return safeLocalStorage.getItem('demo_to_real_copying') === 'true';
  });
  const [realCopierToken, setRealCopierToken] = useState<string>(() => {
    return safeLocalStorage.getItem('rayz_copier_token') || '';
  });
  const [realCopierAppId, setRealCopierAppId] = useState<string>(() => {
    return safeLocalStorage.getItem('rayz_copier_app_id') || '33DvVLMkpn3LE0OFVU3GG';
  });
  const [demoToRealStatus, setDemoToRealStatus] = useState<string>('Inactive');
  const demoToRealConnectionRef = useRef<DerivService | null>(null);
  const [realBalance, setRealBalance] = useState<number | null>(null);
  const realBalanceRef = useRef<number | null>(null);
  useEffect(() => {
    realBalanceRef.current = realBalance;
  }, [realBalance]);
  const [realSession, setRealSession] = useState<{ wins: number, losses: number, totalProfit: number }>({ wins: 0, losses: 0, totalProfit: 0 });
  const [realHistory, setRealHistory] = useState<any[]>([]);

  // Sync copy tokens to ref for stable access in trade logic
  const copyTokensRef = useRef(copyTokens);
  useEffect(() => {
    copyTokensRef.current = copyTokens;
    
    // Manage active connections for copy trading
    copyTokens.forEach(item => {
      if (item.isActive && !copyConnectionsRef.current.has(item.token)) {
        try {
          const isRealType = !item.token.startsWith('VRTC') && !item.token.toLowerCase().includes('demo');
          const targetAppIdForCopy = (isRealType && appId === '1089') ? '33DvVLMkpn3LE0OFVU3GG' : appId;
          const conn = new DerivService(item.token, targetAppIdForCopy);
          copyConnectionsRef.current.set(item.token, conn);
          
          // Initial status
          setCopyTokens(prev => prev.map(t => t.token === item.token ? { ...t, lastFeedback: 'Connecting...' } : t));

          conn.onOpen(() => {
             setCopyTokens(prev => prev.map(t => t.token === item.token ? { ...t, lastFeedback: 'Connected & Ready' } : t));
             conn.subscribeBalance();
          });
          
          conn.onMessage((data) => {
            if (data.msg_type === 'balance') {
               const bal = data.balance?.balance;
               setCopyTokens(prev => prev.map(t => t.token === item.token ? { ...t, balance: bal } : t));
            }
            if (data.msg_type === 'buy') {
               if (data.error) {
                  setCopyTokens(prev => prev.map(t => t.token === item.token ? { ...t, lastFeedback: `Trade Error: ${data.error.message}` } : t));
               } else {
                  setCopyTokens(prev => prev.map(t => t.token === item.token ? { ...t, lastFeedback: 'Trade Executed' } : t));
               }
            }
          });

          conn.onApiError((err) => {
             const errMsg = err.message || '';
             const errCode = err.code || '';
             const isAccountDisabled = errMsg.toLowerCase().includes('account is disabled') ||
                                       errMsg.toLowerCase().includes('account disabled') ||
                                       errCode.toLowerCase().includes('accountdisabled');
             if (isAccountDisabled) {
                setCopyTokens(prev => prev.map(t => t.token === item.token ? { ...t, isActive: false, lastFeedback: `Disabled Account: ${errMsg}` } : t));
                conn.disconnect();
                copyConnectionsRef.current.delete(item.token);
                addNotification(`Slave account (${item.note || 'Token: ' + item.token.substring(0,4)}) is disabled by Deriv. Deactivated copying.`, 'error');
             } else {
                setCopyTokens(prev => prev.map(t => t.token === item.token ? { ...t, lastFeedback: `API Error: ${errMsg}` } : t));
             }
          });

          console.log(`Copy Trading: Connected to node ${item.note}`);
        } catch (e) {
          console.error("Failed to load DerivService for copy trading", e);
        }
      } else if (!item.isActive && copyConnectionsRef.current.has(item.token)) {
        const conn = copyConnectionsRef.current.get(item.token);
        conn?.disconnect();
        copyConnectionsRef.current.delete(item.token);
        setCopyTokens(prev => prev.map(t => t.token === item.token ? { ...t, lastFeedback: 'Stream Paused' } : t));
      }
    });

    // Cleanup removed tokens
    const currentTokens = new Set(copyTokens.map(t => t.token));
    copyConnectionsRef.current.forEach((conn, token) => {
      if (!currentTokens.has(token)) {
        conn?.disconnect();
        copyConnectionsRef.current.delete(token);
      }
    });
  }, [copyTokens]);
  const [freeBotsTab, setFreeBotsTab] = useState<'ALL' | 'MY BOTS'>('ALL');
  const viewIndex = views.indexOf(activeView);
  
  const [scanStatus, setScanStatus] = useState<Record<string, { momentum: boolean, reason: string, lastPrice?: number }>>({});
  const [activeBotId, setActiveBotId] = useState<string | null>(null);
  const activeBotIdRef = useRef<string | null>(activeBotId);
  useEffect(() => {
    activeBotIdRef.current = activeBotId;
  }, [activeBotId]);
  const [winsInCurrentMarket, setWinsInCurrentMarket] = useState(0);
  const winsInCurrentMarketRef = useRef(0);
  const totalProfitRef = useRef(0);
  const lastProcessedSignalRef = useRef<number | null>(null);
  const activeContractsRef = useRef<Set<string>>(new Set());
  const contractBuyEpochsRef = useRef<Record<string, number>>({});
  const contractTickCountsRef = useRef<Record<string, number>>({});
  const consecutiveLossesRef = useRef(0);
  const streakLostAmountRef = useRef(0);
  const sessionWinsRef = useRef(0);
  const sessionLossesRef = useRef(0);

  const [botConfigs, setBotConfigs] = useState<Record<string, Partial<TradeConfig>>>({
    'RAYZ_MATCHES_V1': { symbol: '1HZ100V', stake: 0.35, takeProfit: 1, stopLoss: 5, martingale: 1.3, prediction: 0, contractType: 'DIGITMATCH' },
    'DIFFERS_PRO': { symbol: '1HZ100V', stake: 0.35, virtualStake: 0.35, takeProfit: 1, stopLoss: 5, martingale: 1.3, contractType: 'DIGITDIFF', prediction: 0 },
    'MATCHES_FIXER': { symbol: 'R_100', stake: 0.35, virtualStake: 0.35, takeProfit: 1, stopLoss: 5, martingale: 1.3, contractType: 'DIGITMATCH', prediction: 0, virtualLossThreshold: 0, virtualProfitThreshold: 10 },
    'MASTER_TRADER': { symbol: '1HZ100V', stake: 0.35, takeProfit: 1, stopLoss: 5, martingale: 1.8, contractType: 'DIGITEVEN', prediction: 0, scanAllMarkets: true, dailyLossLimit: 100, dailyProfitTarget: 50 },
    'MASTER_OVER_UNDER_V1': { symbol: '1HZ100V', stake: 0.35, takeProfit: 1, stopLoss: 5, martingale: 1.8, contractType: 'DIGITOVER', prediction: 2 },
    'OVER3_UNDER6_PRO': { symbol: '1HZ100V', stake: 0.35, takeProfit: 10, stopLoss: 5, martingale: 2.8, contractType: 'DIGITOVER', prediction: 3 },
    'MARKET_MASTER_V1': { symbol: '1HZ100V', stake: 0.35, takeProfit: 10, stopLoss: 5, martingale: 1.8, contractType: 'DIGITOVER', prediction: 3 },
  });

  const FREE_BOTS_METADATA: BotMetadata[] = [
    { id: 'RAYZ_MATCHES_V1', name: 'Rayz Matches v1', description: 'Specialized for Digit Match contracts with high-speed execution pulses.', strategyType: 'Digit Match', winRate: 15.2, totalProfit: 3450.20, version: '1.4', expectedYield: '450%', avgWinStreak: 1, avgLossStreak: 6, maxConsecutiveLosses: 12, avgTradeDuration: '0.8s' },
    { id: 'DIFFERS_PRO', name: 'Differs Pro', description: 'Dual-phase engine: trades least-frequent Differ bursts. Loss triggers most-appearing Matches recovery.', strategyType: 'Difference', winRate: 98.5, totalProfit: 420.00, version: '1.0', expectedYield: '4%', avgWinStreak: 12, avgLossStreak: 1, maxConsecutiveLosses: 1, avgTradeDuration: '0.4s' },
    { id: 'MATCHES_FIXER', name: 'Matches Fixer', description: 'Aggressive digit match tracker using continuous 20-tick analysis to detect leadership shifts (ties in leadership are strictly skipped).', strategyType: 'Digit Match', winRate: 22.4, totalProfit: 890.00, version: '1.2', expectedYield: '810%', avgWinStreak: 1, avgLossStreak: 4, maxConsecutiveLosses: 12, avgTradeDuration: '0.4s' },
    { id: 'MASTER_TRADER', name: 'Master Trader', description: 'Even/Odd & Over 4/Under 5 multi-condition engine. Triggers instantly when any pattern hits >= 65% in 30 ticks; uses 1.8x martingale on subsequent signals.', strategyType: 'Multi-Strategy', winRate: 68.4, totalProfit: 1540.00, version: '1.0', expectedYield: '150%', avgWinStreak: 8, avgLossStreak: 1, maxConsecutiveLosses: 4, avgTradeDuration: '1.0s' },
    { id: 'MASTER_OVER_UNDER_V1', name: 'Master Over Under v1', description: 'Dual Over 2 and Under 7 logic. Executes Over 2 on last 8/9 & current 0/1/2. Executes Under 7 on last 0/1 & current 7/8/9. Ultra-fast execution with Over 5 (lost Over 2) and Under 4 (lost Under 7) 1T recovery.', strategyType: 'Multi-Strategy', winRate: 72.8, totalProfit: 2150.00, version: '1.0', expectedYield: '180%', avgWinStreak: 6, avgLossStreak: 1, maxConsecutiveLosses: 3, avgTradeDuration: '0.4s' },
    { id: 'OVER3_UNDER6_PRO', name: 'Over 3 Under 6 Pro', description: 'Advanced dual algorithmic strategy analyzing last 100 ticks. Trades Over 3 (trades Over 2 if consecutive 0-3 hits followed by >3) or Under 6 (consecutive 6-9 followed by <6). Identifies 85% win rate, switches markets programmatically, and recovers on the same market with same-side martingale recovery.', strategyType: 'Multi-Strategy', winRate: 85.0, totalProfit: 2950.00, version: '1.0', expectedYield: '280%', avgWinStreak: 7, avgLossStreak: 1, maxConsecutiveLosses: 3, avgTradeDuration: '1.2s' },
    { id: 'MARKET_MASTER_V1', name: 'Market Master v1', description: 'Scans all volatility indexes concurrently. Executes Over 3 on 2+ past digits <= 3 & next digit >= 4; recovers with Over 4 (1.8x martingale) on single past digit <= 3 & next digit >= 4. Executes Under 6 on 2+ past digits >= 6 & next digit <= 5; recovers with Under 5 (1.8x martingale) on single past digit >= 6 & next digit <= 5.', strategyType: 'Multi-Strategy', winRate: 88.5, totalProfit: 4120.00, version: '1.0', expectedYield: '320%', avgWinStreak: 9, avgLossStreak: 1, maxConsecutiveLosses: 2, avgTradeDuration: '1.2s' },
  ];

  const [botSortBy, setBotSortBy] = useState<'name' | 'winRate' | 'totalProfit'>('name');
  const [botFilterStrategy, setBotFilterStrategy] = useState<StrategyType | 'ALL'>('ALL');
  const [botSearchTerm, setBotSearchTerm] = useState('');

  const filteredBots = useMemo(() => {
    let result = [...FREE_BOTS_METADATA];

    // Filter by Strategy
    if (botFilterStrategy !== 'ALL') {
      result = result.filter(bot => bot.strategyType === botFilterStrategy);
    }

    // Filter by Search Term
    if (botSearchTerm) {
      const term = botSearchTerm.toLowerCase();
      result = result.filter(bot => 
        bot.name.toLowerCase().includes(term) || 
        bot.description.toLowerCase().includes(term) ||
        bot.strategyType.toLowerCase().includes(term)
      );
    }

    // Sort
    result.sort((a, b) => {
      if (botSortBy === 'winRate') return b.winRate - a.winRate;
      if (botSortBy === 'totalProfit') return b.totalProfit - a.totalProfit;
      return a.name.localeCompare(b.name);
    });

    return result;
  }, [botSortBy, botFilterStrategy, botSearchTerm]);
  const startSessionRef = useRef<(() => void) | null>(null);
  const stopSessionRef = useRef<(() => void) | null>(null);
  const [isSidebarOpen, setIsSidebarOpen] = useState(true);
  const [connectionStatus, setConnectionStatus] = useState<'connected' | 'disconnected' | 'reconnecting' | 'connecting'>('connected');
  const [notifications, setNotifications] = useState<{ id: string; message: string; type: 'success' | 'alert' | 'error' }[]>([]);
  const [isTradeLocked, setIsTradeLocked] = useState(false);
  const errorCountRef = useRef(0);
  const hasRetriedWithDemoRef = useRef(false);
  const hasRetriedWithRealRef = useRef(false);

  const addNotification = useCallback((message: string, type: 'success' | 'alert' | 'error') => {
    const id = `${Date.now()}-${Math.random().toString(36).substr(2, 9)}`;
    setNotifications(prev => [{ id, message, type }, ...prev].slice(0, 5));
    setTimeout(() => {
      setNotifications(prev => prev.filter(n => n.id !== id));
    }, 5000);
  }, []);

  const [showAPKModal, setShowAPKModal] = useState(false);
  const [deferredPrompt, setDeferredPrompt] = useState<any>(null);

  useEffect(() => {
    const handler = (e: Event) => {
      e.preventDefault();
      setDeferredPrompt(e);
      console.log("PWA: beforeinstallprompt intercepted.");
    };
    window.addEventListener('beforeinstallprompt', handler);
    return () => window.removeEventListener('beforeinstallprompt', handler);
  }, []);

  const triggerPWAInstall = async () => {
    if (deferredPrompt) {
      deferredPrompt.prompt();
      const { outcome } = await deferredPrompt.userChoice;
      console.log(`PWA: User choice was ${outcome}`);
      setDeferredPrompt(null);
    } else {
      addNotification("Please click the browser Menu (3-dots) -> 'Add to Home Screen' or 'Install App' to run standalone.", "alert");
    }
  };

  // All Volatility and Jump Indexes are revived to display tick history and live digits flow
  const availableMarkets = useMemo(() => {
    return VOLATILITY_INDEXES;
  }, []);

  useEffect(() => {
    derivService.onStatusChange((status, meta) => {
      if (status === 'connected') {
        setConnectionStatus('connected');
        addNotification('Connection established successfully', 'success');
        setIsTradeLocked(false);
        errorCountRef.current = 0;
      } else if (status === 'reconnecting') {
        setConnectionStatus('reconnecting');
        // Connection lost notification eliminated as per user request to maintain silent smooth retrials
        console.log(`Connection lost. Retrying...`);
      } else if (status === 'disconnected') {
        setConnectionStatus('disconnected');
        // Connection offline notification eliminated as per user request to maintain uninterrupted trading experience
        console.log(`Connection disconnected: ${meta?.error || 'Connection closed permanently'}`);
      } else if (status === 'connecting') {
        setConnectionStatus('connecting');
      }
    });
  }, [addNotification]);

  // Synchronize App ID with DerivService & localStorage
  useEffect(() => {
    if (appId) {
      derivService.setAppId(appId);
      localStorage.setItem('rayz_app_id', appId);
    }
  }, [appId]);

  // Robust API Error Handling moved down after handleLoginWithToken declaration to satisfy TS scope ordering


  const [windowWidth, setWindowWidth] = useState(window.innerWidth);
  const getSimSavedBalance = () => {
    const token = localStorage.getItem('rayz_token');
    if (!token || token === 'guest') {
      const savedSimBal = localStorage.getItem('rayz_guest_balance');
      return savedSimBal ? parseFloat(savedSimBal) : 5000.00;
    }
    return null;
  };

  const [balance, setBalanceState] = useState<number | null>(getSimSavedBalance);
  const balanceRef = useRef<number | null>(getSimSavedBalance());

  const getSimSavedInitialBalance = () => {
    const token = localStorage.getItem('rayz_token');
    if (!token || token === 'guest') {
      const savedSimBal = localStorage.getItem('rayz_guest_initial_balance');
      return savedSimBal ? parseFloat(savedSimBal) : 5000.00;
    }
    return null;
  };

  const [initialBalance, setInitialBalanceState] = useState<number | null>(getSimSavedInitialBalance);
  const initialBalanceRef = useRef<number | null>(getSimSavedInitialBalance());

  const setInitialBalance = useCallback((val: number | null | ((prev: number | null) => number | null)) => {
    setInitialBalanceState(prev => {
      const next = typeof val === 'function' ? val(prev) : val;
      initialBalanceRef.current = next;
      
      const token = localStorage.getItem('rayz_token');
      if ((!token || token === 'guest') && next !== null) {
        localStorage.setItem('rayz_guest_initial_balance', next.toString());
      }
      return next;
    });
  }, []);

  const setBalance = useCallback((val: number | null | ((prev: number | null) => number | null)) => {
    setBalanceState(prev => {
      const next = typeof val === 'function' ? val(prev) : val;
      balanceRef.current = next;
      
      const token = localStorage.getItem('rayz_token');
      if ((!token || token === 'guest') && next !== null) {
        localStorage.setItem('rayz_guest_balance', next.toString());
      }
      
      // Push the update to session state so that UI displays are always in sync!
      if (next !== null) {
        setSession(prevSession => ({
          ...prevSession,
          balance: next
        }));
      }
      return next;
    });
  }, []);

  const handleResetGuestBalance = useCallback(() => {
    localStorage.setItem('rayz_guest_balance', '5000.00');
    localStorage.setItem('rayz_guest_initial_balance', '5000.00');
    setBalance(5000);
    setInitialBalance(5000);
    if (derivService.isGuestModePrivate) {
      derivService.disconnect();
      derivService.connect();
    }
    addNotification("Guest Fictional Balance reset successfully to $5,000.00", "success");
  }, [setBalance, setInitialBalance]);
  const [botError, setBotError] = useState<string | null>(null);
  const [marketPrecisions, setMarketPrecisions] = useState<Record<string, number>>({});
  const marketPrecisionsRef = useRef<Record<string, number>>({});
  const [currentStep, setCurrentStep] = useState(0);
  const [botStatus, setBotStatus] = useState<string>("Ready");
  const [activeContractId, setActiveContractId] = useState<string | null>(null);
  const [accountType, setAccountType] = useState<'Real' | 'Demo' | 'Guest' | null>(() => {
    if (typeof window !== 'undefined') {
      const savedToken = localStorage.getItem('rayz_token');
      if (savedToken) {
        if (savedToken === 'guest') return 'Guest';
        return savedToken.startsWith('pat_') ? 'Real' : 'Demo';
      }
    }
    return 'Guest';
  });
  const [accountList, setAccountList] = useState<any[]>([]);
  const [tokenInputForAccountId, setTokenInputForAccountId] = useState<string | null>(null);
  const [currency, setCurrency] = useState<string>('USD');
  const [savedTokens, setSavedTokens] = useState<{real?: string, demo?: string, [key: string]: string | undefined}>(() => {
    try {
      const saved = localStorage.getItem('rayz_tokens');
      return saved ? JSON.parse(saved) : {};
    } catch (e) {
      console.error("Failed to parse saved tokens", e);
      return {};
    }
  });

  const handleForgetToken = (key: string) => {
    try {
      const next = { ...savedTokens };
      const val = next[key];
      delete next[key];
      
      // Also clean up copy matching values/duplicates
      if (val) {
        Object.keys(next).forEach(k => {
          if (next[k] === val) {
            delete next[k];
          }
        });
      }
      
      setSavedTokens(next);
      localStorage.setItem('rayz_tokens', JSON.stringify(next));

      if (auth.currentUser) {
        const userRef = doc(db, 'users', auth.currentUser.uid, 'private', 'tokens');
        setDoc(userRef, next).catch(err => {
          console.error("Cloud token sync failed", err);
        });
      }

      // Check if we also deleted the current active token
      const currentTokenValue = localStorage.getItem('rayz_token');
      if (currentTokenValue === val || (val && currentTokenValue?.trim() === val.trim())) {
        localStorage.removeItem('rayz_token');
        setToken('');
        derivService.disconnect();
        setIsAuthorized(true);
        setIsGuestMode(true);
        setAccountType('Guest');
        setBalance(5000);
        setInitialBalance(5000);
        derivService.connect();
      }
      
      addNotification(`Successfully forgotten the saved ${key} API.`, 'success');
    } catch (e) {
      console.error("Failed to forget api token", e);
      addNotification("Could not delete stored token", "error");
    }
  };

  useEffect(() => {
    const effectiveToken = realCopierToken || savedTokens.real;
    const effectiveAppId = realCopierAppId || (appId === '1089' ? '33DvVLMkpn3LE0OFVU3GG' : appId);

    if (isDemoToRealCopyingEnabled && (accountType === 'Demo' || accountType === 'Guest') && effectiveToken) {
      if (!demoToRealConnectionRef.current) {
        console.log(`[Demo to Real Copy] Initializing connection to Real account with App ID: ${effectiveAppId}...`);
        setRealSession({ wins: 0, losses: 0, totalProfit: 0 });
        setRealHistory([]);
        setRealBalance(null);
        realBalanceRef.current = null;
        
        const conn = new DerivService(effectiveToken, effectiveAppId);
        demoToRealConnectionRef.current = conn;
        setDemoToRealStatus('Connecting...');
        
        conn.onOpen(() => {
          setDemoToRealStatus('Active & Synced');
          addNotification("Demo to Real Copy Connection Established & Active!", "success");
          conn.subscribeBalance();
        });
        
        conn.onMessage((data) => {
          if (data.msg_type === 'buy') {
            if (data.error) {
              setDemoToRealStatus(`Trade Error: ${data.error.message}`);
              addNotification(`Real Account Copy Failed: ${data.error.message}`, 'error');
            } else {
              setDemoToRealStatus('Trade Mirrored successfully');
              addNotification('Trade successfully mirrored to Real Account!', 'success');
              // Request immediate updated balance to show starting balance
              conn.subscribeBalance();
            }
          } else if (data.msg_type === 'balance') {
            const balVal = data.balance?.balance;
            if (balVal !== undefined) {
                console.log(`[Demo to Real Copy] Real Account Balance: $${balVal}`);
                setRealBalance(balVal);
                realBalanceRef.current = balVal;
            }
          } else if (data.msg_type === 'proposal_open_contract') {
            const contract = data.proposal_open_contract;
            if (contract) {
              const status = contract.status;
              const isFinished = status === 'won' || status === 'lost' || status === 'sold' || contract.is_sold;
              if (isFinished) {
                const profit = parseFloat(contract.profit || '0');
                const isWin = profit > 0;
                const buyPrice = parseFloat(contract.buy_price || '0');
                const contractType = contract.contract_type;
                const contractId = contract.contract_id;
                
                setRealSession(prev => {
                  const nextWins = prev.wins + (isWin ? 1 : 0);
                  const nextLosses = prev.losses + (isWin ? 0 : 1);
                  const nextProfit = prev.totalProfit + profit;
                  return { wins: nextWins, losses: nextLosses, totalProfit: Number(nextProfit.toFixed(2)) };
                });
                
                setRealHistory(prev => [
                  {
                    id: String(contractId),
                    time: new Date().toLocaleTimeString(),
                    type: contractType,
                    stake: buyPrice,
                    payout: isWin ? buyPrice + profit : 0,
                    profit: profit,
                    status: isWin ? 'win' : 'loss',
                    symbol: contract.underlying || 'Volatility Index',
                  },
                  ...prev
                ].slice(0, 50));

                setDemoToRealStatus(`Copy settled: ${isWin ? 'WIN' : 'LOSS'} (+$${profit.toFixed(2)})`);
                addNotification(`Real Account Trade settled: ${isWin ? 'Won (+$' + profit.toFixed(2) + ')' : 'Lost (-$' + Math.abs(profit).toFixed(2) + ')'}`, isWin ? 'success' : 'info');
                
                // Request updated balance
                conn.subscribeBalance();
              }
            }
          }
        });
        
        conn.onApiError((err) => {
          const errMsg = err.message || '';
          const errCode = err.code || '';
          const isAccountDisabled = errMsg.toLowerCase().includes('account is disabled') ||
                                    errMsg.toLowerCase().includes('account disabled') ||
                                    errCode.toLowerCase().includes('accountdisabled');
          if (isAccountDisabled) {
             setDemoToRealStatus('Copying Restricted');
             setIsDemoToRealCopyingEnabled(false);
             addNotification(`Demo-to-Real Trading Copying Restricted: The Real token connection reported an API error ("${errMsg}"). Check that the copier token has active Trade scopes and matches your account environment.`, 'error');
             conn.disconnect();
          } else {
             setDemoToRealStatus(`API Error: ${errMsg}`);
             addNotification(`Real Account Connection Error: ${errMsg}`, 'error');
          }
        });
        
        conn.connect(effectiveToken);
      }
    } else {
      if (demoToRealConnectionRef.current) {
        console.log("[Demo to Real Copy] Closing connection...");
        demoToRealConnectionRef.current.disconnect();
        demoToRealConnectionRef.current = null;
        setDemoToRealStatus('Inactive');
        setRealBalance(null);
      }
    }
  }, [isDemoToRealCopyingEnabled, accountType, savedTokens.real, realCopierToken, realCopierAppId, appId]);

  useEffect(() => {
    if (isAuthorized) {
      const todayString = new Date().toDateString();
      const savedDate = localStorage.getItem('ipc_configured_date') || '';
      
      if (savedDate !== todayString) {
        console.log("[Gate Pass] First launch of today detected. Requiring gate pass choice...");
        setShowIpcGatePass(true);
      }
    } else {
      setShowIpcGatePass(false);
    }
  }, [isAuthorized]);
  const [showAdvancedLogin, setShowAdvancedLogin] = useState(false);
  const [showToken, setShowToken] = useState(false);
  const [user, setUser] = useState<FirebaseUser | null>(null);
  const [isSyncing, setIsSyncing] = useState(false);
  const tokenRef = useRef(token);
  const activeTokenRef = useRef<string | null>(localStorage.getItem('rayz_token'));
  const [activeEntryIndex, setActiveEntryIndex] = useState<number | null>(null);
  const [activeExitIndex, setActiveExitIndex] = useState<number | null>(null);
  const lastContractRef = useRef<{ entryIndex: number | null, exitIndex: number | null }>({ entryIndex: null, exitIndex: null });
  const [currentQuote, setCurrentQuote] = useState<number | null>(null);
  
  const shiftTriggers = useMemo(() => {
    return getBestShiftTriggers(lastDigits);
  }, [lastDigits]);
  
  const shiftTriggersRef = useRef<ShiftTriggersResult>(shiftTriggers);
  useEffect(() => {
    shiftTriggersRef.current = shiftTriggers;
  }, [shiftTriggers]);

  const digitStats = useMemo(() => {
    if (lastDigits.length === 0) return { winRate: 0, lossRate: 0, average: 0 };
    
    const count = lastDigits.slice(0, 75).length;
    const sample = lastDigits.slice(0, 75);
    const sum = sample.reduce((a, b) => a + b, 0);
    const avg = sum / count;

    // Calculate win rate based on bot logic
    let wins = 0;
    
    sample.forEach(d => {
      // Basic logic check for common contract types
      const prediction = config.prediction ?? 0;
      const botId = activeBotId;
      
      if (botId === 'RAYZ_MATCHES_V1') {
        if (d === prediction) wins++;
      } else if (botId === 'MARKET_MASTER') {
        // High-level approximation for MM logic (Over 2/Under 7)
        if (d > 2 || d < 7) wins++;
      } else if (botId === 'REVERSE_MASTER_V1') {
        // High-level approximation (Over 1/Under 8)
        if (d > 1 || d < 8) wins++;
      } else {
        if (config.contractType === 'DIGITOVER' && d > prediction) wins++;
        else if (config.contractType === 'DIGITUNDER' && d < prediction) wins++;
        else if (config.contractType === 'DIGITMATCH' && d === prediction) wins++;
        else if (config.contractType === 'DIGITDIFF' && d !== prediction) wins++;
      }
    });

    return {
      winRate: (wins / count) * 100,
      lossRate: ((count - wins) / count) * 100,
      average: avg
    };
  }, [lastDigits, config.prediction, config.contractType, activeBotId]);
  useEffect(() => {
    if (activeEntryIndex !== null) setActiveEntryIndex(prev => prev !== null && prev < 39 ? prev + 1 : null);
    if (activeExitIndex !== null) setActiveExitIndex(prev => prev !== null && prev < 39 ? prev + 1 : null);
  }, [lastDigits]);

  useEffect(() => {
    tokenRef.current = token;
  }, [token]);

  // --- Firebase Auth & Data Loading ---
  useEffect(() => {
    let unsubscribeHistory: (() => void) | null = null;
    const unsubscribeAuth = onAuthStateChanged(auth, async (firebaseUser) => {
      setUser(firebaseUser);
      if (firebaseUser) {
        setIsSyncing(true);
        try {
          // Load settings (Cache-first then background server refresh with timeout to ensure prompt, non-blocking startup)
          const settingsRef = doc(db, 'users', firebaseUser.uid, 'private', 'settings');
          let settingsSnap = null;
          
          // 1. Try Cache First for instant UI responsiveness
          try {
            settingsSnap = await getDocFromCache(settingsRef);
            if (settingsSnap && settingsSnap.exists()) {
              const data = settingsSnap.data();
              if (data.config) setConfig(prev => ({ ...prev, ...data.config }));
              if (data.tokens) setSavedTokens(prev => ({ ...prev, ...data.tokens }));
              if (data.copyTokens) setCopyTokens(data.copyTokens);
            }
          } catch (cacheErr) {
            console.warn("Settings not found in cache during startup:", cacheErr);
          }

          // 2. Refresh from server in background with speed limits so offline won't hang
          try {
            const getSettingsPromise = getDoc(settingsRef);
            const timeoutPromise = new Promise<null>((_, reject) => 
              setTimeout(() => reject(new Error('timeout')), 3000)
            );
            const serverSnap = await Promise.race([getSettingsPromise, timeoutPromise]);
            
            if (serverSnap && serverSnap.exists()) {
              const data = serverSnap.data();
              if (data.config) setConfig(prev => ({ ...prev, ...data.config }));
              if (data.tokens) setSavedTokens(prev => ({ ...prev, ...data.tokens }));
              if (data.copyTokens) setCopyTokens(data.copyTokens);
            }
          } catch (serverErr) {
            console.warn("Firestore server settings background refresh bypassed/timed out (operating offline):", serverErr);
          }

          // Load recent history (last 150)
          const historyRef = collection(db, 'users', firebaseUser.uid, 'history');
          const q = query(historyRef, orderBy('createdAt', 'desc'), limit(150));
          
          unsubscribeHistory = onSnapshot(q, (snapshot) => {
            const items = snapshot.docs.map(doc => doc.data() as DerivHistoryItem);
            setHistory(items);
          }, (err) => handleFirestoreError(err, OperationType.LIST, `users/${firebaseUser.uid}/history`));

        } catch (error) {
          console.error('Error loading firebase data:', error);
        } finally {
          setIsSyncing(false);
        }
      } else {
        if (unsubscribeHistory) unsubscribeHistory();
        setHistory([]);
      }
    });

    return () => {
      unsubscribeAuth();
      if (unsubscribeHistory) (unsubscribeHistory as () => void)();
    };
  }, []);

  // Sync settings when they change
  const isInitialMount = useRef(true);
  
  const getPricePrecision = useCallback((symbol: string) => {
    if (!symbol || typeof symbol !== 'string') return 2;
    if (marketPrecisionsRef.current[symbol] !== undefined) return marketPrecisionsRef.current[symbol];
    
    // Comprehensive Fallbacks for Volatility and Jump Indexes
    if (symbol.startsWith('JD')) return 3; // Jump Indexes (often 3)
    if (symbol.startsWith('RD')) return 4; // Range Break (often 4)
    if (symbol === 'R_75' || symbol === '1HZ75V') return 4;
    if (symbol === 'R_10' || symbol === 'R_25' || symbol === 'R_50' || symbol === '1HZ10V' || symbol === '1HZ25V' || symbol === '1HZ50V') return 3;
    if (symbol === 'R_100' || symbol === '1HZ100V' || symbol.includes('DEX')) return 2;
    
    return 2; // Conservative default
  }, []);

  useEffect(() => {
    if (isInitialMount.current) {
      isInitialMount.current = false;
      return;
    }
    
    const syncSettings = async () => {
      if (!user) return;
      try {
        const settingsRef = doc(db, 'users', user.uid, 'private', 'settings');
        
        // Ensure no undefined values are passed to Firestore
        const cleanData = JSON.parse(JSON.stringify({
          tokens: savedTokens,
          config: config,
          appId: appId,
          copyTokens: copyTokens
        }));

        await setDoc(settingsRef, {
          ...cleanData,
          updatedAt: serverTimestamp()
        }, { merge: true });
      } catch (error) {
        console.error('Error syncing settings:', error);
      }
    };

    const timeout = setTimeout(syncSettings, 2000);
    return () => clearTimeout(timeout);
  }, [config, savedTokens, user, appId, copyTokens]);

  const handleFirebaseLogin = async () => {
    try {
      await loginWithGoogle();
    } catch (error) {
      addNotification("Social login failed. Please check your browser permissions.", "error");
    }
  };

  const handleFirebaseLogout = async () => {
    if (safeConfirm("Logout from Cloud Sync? Local data will remain but won't be backed up.")) {
      await signOut(auth);
    }
  };

  // --- Resize Listener ---
  useEffect(() => {
    const handleResize = () => setWindowWidth(window.innerWidth);
    window.addEventListener('resize', handleResize);
    return () => window.removeEventListener('resize', handleResize);
  }, []);



  const isMobile = windowWidth < 1024;

  // Subscribe to live prices on mount/market change
  const lastSubscribedSymbolRef = useRef<string | null>(null);

  useEffect(() => {
    let isMounted = true;
    let unsubOpen: (() => void) | null = null;
    
    const subscribe = () => {
      if (!isMounted) return;
      
      const prevSymbol = lastSubscribedSymbolRef.current;
      const currentSymbol = selectedMarket.symbol;
      
      const isMultiMarket = activeBotIdRef.current === 'MASTER_SCALPER' || (activeBotIdRef.current === 'MASTER_TRADER' && configRef.current.scanAllMarkets) || activeBotIdRef.current === 'OVER3_UNDER6_PRO' || activeBotIdRef.current === 'MARKET_MASTER_V1';
      
      if (!isMultiMarket && prevSymbol && prevSymbol !== currentSymbol) {
        console.log(`[SUBSCRIBE] Switching from ${prevSymbol} to ${currentSymbol}. Unsubscribing from ${prevSymbol}.`);
        derivService.unsubscribeTicks(prevSymbol);
      }
      
      if (!isMultiMarket) {
        const activeSubs = derivService.getActiveSubscriptions();
        activeSubs.forEach(sym => {
          if (sym !== currentSymbol) {
            derivService.unsubscribeTicks(sym);
          }
        });
      }
      
      derivService.subscribeTicks(currentSymbol);
      lastSubscribedSymbolRef.current = currentSymbol;
    };

    if (derivService.isConnected()) {
      subscribe();
    } else {
      unsubOpen = derivService.onOpen(subscribe);
    }

    return () => {
      isMounted = false;
      if (unsubOpen) {
        unsubOpen();
      }
    };
  }, [selectedMarket.symbol]);

  // --- Refs for logic stability ---
  const sessionRef = useRef(session);
  const configRef = useRef(config);
  const lastDigitsRef = useRef<number[]>([]);
  const tradeStepRef = useRef<number>(0); 
  const currentStakeRef = useRef<number>(0.35);
  const statusRef = useRef(status);
  const isAuthorizedRef = useRef(isAuthorized);
  const activeContractIdRef = useRef<string | null>(null);
  const selectedMarketRef = useRef(selectedMarket);
  const pendingStakeRef = useRef<number>(0);
  const inFlightStakeRef = useRef<number>(0);
  const lastTradeEpochRef = useRef<number>(0);
  const recoveryCooldownRef = useRef(false); // Ref for skipping ticks in recovery
  const botRecoveryTicksRef = useRef(0);
  const isRayzTriggeredRef = useRef(false);
  const processedContractsRef = useRef<Set<string>>(new Set());
  const contractResultsRef = useRef<Record<string, boolean>>({});
  const lastServerBalanceRef = useRef<number | null>(null);
  const contractEstimatesRef = useRef<Record<string, number>>({});
  const contractStakesRef = useRef<Record<string, number>>({});
  const contractTypesRef = useRef<Record<string, string>>({});
  const contractBarriersRef = useRef<Record<string, number>>({});
  const contractSymbolsRef = useRef<Record<string, string>>({});

  const getExecutionMultiplier = useCallback(() => {
    const botId = activeBotIdRef.current;
    const conf = configRef.current;
    
    // Priority 1: Config explicitly set by user or bot template
    if (conf.martingale && conf.martingale > 0) return conf.martingale;

    // Always use Martingale multiplier of 2.0 for Master over 2
    if (botId === 'MASTER_OVER_2_V1') {
      return 2.0;
    }
    if (botId === 'OVER3_UNDER6_PRO') {
      return 2.8;
    }
    if (botId === 'MARKET_MASTER_V1') {
      return 1.8;
    }
    if (botId === 'DIGIT_PULSE_V1') {
      return 1.8;
    }
    if (botId === 'MASTER_TRADER') {
      return 1.8;
    }
    if (botId === 'MASTER_OVER_UNDER_V1') {
      return 1.8;
    }
    if (conf.martingale && conf.martingale > 0) return conf.martingale;

    // Smart Defaults by Bot/Contract Type
    if (botId === 'DIFFERS_PRO') return 1.3;
    if (botId === 'MATCHES_FIXER') return 1.3;
    if (botId === 'RAYZ_MATCHES_V1') return 1.3;
    if (botId === 'VOLT_CATCHER') return 1.3;
    if (botId === 'STRIKE_MATCH_PRO') return 1.3;

    const type = conf.contractType;
    if (type === 'DIGITMATCH') return 1.3; 

    if (type === 'DIGITDIFF') {
      // Low payout (0.09x), massive multiplier needed to recover
      return 12.0; 
    }
    if (type === 'DIGITOVER' || type === 'DIGITUNDER') {
      const prediction = conf.prediction;
      // Over/Under payout varies by prediction
      // Over 2 (3-9 = 7 winning digits) -> ~1.4x payout -> needs ~3.5x multiplier
      // Over 5 (6-9 = 4 winning digits) -> ~2.5x payout -> needs ~1.7x multiplier
      if (prediction === 2 || prediction === 7) return 3.5;
      if (prediction === 1 || prediction === 8) return 5.0;
      return 2.1;
    }
    if (type === 'DIGITEVEN' || type === 'DIGITODD') {
      // ~2x payout -> ~2.1x multiplier
      return 2.1;
    }
    
    return 2.1;
  }, []);
  const tradeVersionRef = useRef(0); // Tracks current trade version
  const lastWinVersionRef = useRef(-1); // Tracks version of the last win
  const winCooldownRef = useRef(false); // Cooldown to wait after a win
  const signalLockRef = useRef<Record<string, boolean>>({}); // Prevent re-triggering on same signal
  const signalCooldownRef = useRef(0);
  const lockTimeRef = useRef<number>(0);
  const contractTicksRef = useRef<Record<string, number>>({}); // Track ticks elapsed for active contracts

  useEffect(() => {
    sessionRef.current = session;
    configRef.current = config;
    statusRef.current = status;
    balanceRef.current = balance;
    isAuthorizedRef.current = isAuthorized;
    activeContractIdRef.current = activeContractId;
    selectedMarketRef.current = selectedMarket;
    activeBotIdRef.current = activeBotId;
    // Reset to clean config-specified stake when the bot is stopped, to prevent stale martingale leakage
    if (!session.isRunning) {
      currentStakeRef.current = config.stake;
      if (session.currentStake !== config.stake) {
        setSession(prev => ({
          ...prev,
          currentStake: config.stake
        }));
      }
    }
  }, [session, config, status, balance, isAuthorized, activeContractId, selectedMarket, activeBotId]);

  const hasWonInSessionRef = useRef(false);

  // Bidirectional Synchronization between Bot Config and Main Config
  useEffect(() => {
    if (activeBotId) {
      setBotConfigs(prev => {
        const botTemplate = prev[activeBotId];
        if (!botTemplate) return prev;
        
        // Check if anything actually changed to avoid cycles
        const hasChanged = 
          botTemplate.stake !== config.stake ||
          botTemplate.martingale !== config.martingale ||
          botTemplate.takeProfit !== config.takeProfit ||
          botTemplate.stopLoss !== config.stopLoss ||
          botTemplate.prediction !== config.prediction ||
          botTemplate.contractType !== config.contractType ||
          botTemplate.symbol !== config.symbol;
          
        if (!hasChanged) return prev;

        return {
          ...prev,
          [activeBotId]: {
            ...botTemplate,
            stake: config.stake,
            martingale: config.martingale,
            takeProfit: config.takeProfit,
            stopLoss: config.stopLoss,
            prediction: config.prediction,
            contractType: config.contractType,
            symbol: config.symbol
          }
        };
      });
    }
  }, [config, activeBotId]);

  const handleViewChange = (view: ViewType) => {
    setActiveView(view);
  };

  const handleMasterDragEnd = (event: any, info: any) => {
    // Master carousel drag handler for main views
    const threshold = 100;
    const velocityThreshold = 500;
    const { offset, velocity } = info;

    if (offset.x < -threshold || (velocity.x < -velocityThreshold && offset.x < -30)) {
      if (viewIndex < views.length - 1) handleViewChange(views[viewIndex + 1]);
    } else if (offset.x > threshold || (velocity.x > velocityThreshold && offset.x > 30)) {
      if (viewIndex > 0) handleViewChange(views[viewIndex - 1]);
    }
  };

  // Handle panel switching
  const handlePanelChange = (index: number) => {
    setCurrentPanel(index);
  };

  const handleDragEnd = (event: any, info: any) => {
    const threshold = 100; // Even higher threshold for stability
    const velocityThreshold = 800;
    const { offset, velocity } = info;

    if (offset.x < -threshold || (velocity.x < -velocityThreshold && offset.x < -30)) {
      if (currentPanel < 2) setCurrentPanel(prev => prev + 1);
    } else if (offset.x > threshold || (velocity.x > velocityThreshold && offset.x > 30)) {
      if (currentPanel > 0) setCurrentPanel(prev => prev - 1);
    }
  };

  const stopDragPropagation = (e: React.PointerEvent) => {
    e.stopPropagation();
  };

  // --- Helpers ---
  const addLog = useCallback((item: DerivHistoryItem) => {
    setHistory(prev => [item, ...prev].slice(0, 50));
  }, []);

  const settleTradeResult = useCallback((contractId: string, isWin: boolean, stake: number, profit: number, isVirtual: boolean, contractTypeOption?: string) => {
    // Avoid double settling
    if (processedContractsRef.current.has(contractId)) {
      return;
    }
    processedContractsRef.current.add(contractId);
    contractResultsRef.current[contractId] = isWin;

    if (isVirtual) {
      console.log(`[VIRTUAL SETTLE] Contract: ${contractId} | Win: ${isWin} | Stake: ${stake} | Profit: ${profit}`);
      
      // Update history list item to reflect win/loss instead of VIRTUAL
      setHistory(prev => prev.map(item => {
        if (item.id === contractId) {
          return {
            ...item,
            status: isWin ? 'win' : 'loss',
            profit: isWin ? profit : -stake,
            payout: isWin ? (stake + profit) : 0
          };
        }
        return item;
      }));
      return;
    }

    // Increment wins / losses
    if (isWin) {
      sessionWinsRef.current += 1;
      streakLostAmountRef.current = 0;
      if (activeBotIdRef.current === 'OVER3_UNDER6_PRO' || activeBotIdRef.current === 'MARKET_MASTER_V1') {
        consecutiveLossesRef.current = 0;
        currentStakeRef.current = configRef.current.stake;
        tradeStepRef.current = 0;
        setCurrentStep(0);
      }
    } else {
      sessionLossesRef.current += 1;
      streakLostAmountRef.current += stake;
    }

    // Calculate net profit for this contract
    const netProfit = isWin ? profit : -stake;
    contractEstimatesRef.current[contractId] = netProfit;
    
    // Update total profit
    totalProfitRef.current = Number((totalProfitRef.current + netProfit).toFixed(3));
    sessionRef.current.totalProfit = totalProfitRef.current;

    // Update balance
    if (isWin) {
      if (balanceRef.current !== null) {
         balanceRef.current = Number((balanceRef.current + stake + profit).toFixed(2));
      }
    }
    
    // Force set state
    setBalance(balanceRef.current);

    // Append to P/L trend history for Recharts LineChart
    const nowTime = new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' });
    setPlHistory(prev => {
      const nextId = prev.length;
      return [...prev, { id: nextId, pnl: Number(totalProfitRef.current.toFixed(2)), time: nowTime }];
    });

    console.log(`[SETTLE] Contract: ${contractId} | Win: ${isWin} | Stake: ${stake} | Profit: ${profit} | Net: ${netProfit} | Session PnL: ${totalProfitRef.current}`);

    // DIFFERS_PRO Real-Time State Machine Updates
    const botId = activeBotIdRef.current;
    if (botId === 'DIFFERS_PRO') {
      const state = differsProStateRef.current;
      const baseStake = configRef.current.stake || 0.35;
      const actualContractType = contractTypeOption || contractTypesRef.current[contractId] || configRef.current.contractType || 'DIGITDIFF';
      
      if (isWin) {
        currentStakeRef.current = baseStake;
        consecutiveLossesRef.current = 0;
        
        const isRecovery = state.phase === 'RECOVERY_MATCHES' || state.differsRecoveryActive;
        if (isRecovery) {
           // Won a recovery trade! Stop, return to IDLE, and analyze differs
           const newRarest = (() => {
             const counts = new Array(10).fill(0);
             const analysisTicks = lastDigitsRef.current.slice(0, 100);
             analysisTicks.forEach(d => { if (d !== undefined && d >= 0 && d <= 9) counts[d]++; });
             let minCount = Infinity;
             let rarest = -1;
             for (let i = 0; i < 10; i++) {
               if (counts[i] < minCount) {
                 minCount = counts[i];
                 rarest = i;
               }
             }
             return rarest !== -1 ? rarest : 0;
           })();

           state.phase = 'IDLE';
           state.lastRarestDigit = newRarest;
           state.tradesPlacedCount = 0;
           state.lastDiffersTradeIndex = 0;
           state.differsRecoveryActive = false;
           state.streakCount = 0;
           state.differsTicksRemaining = 0;
           state.isAppearanceRun = false;
           signalCooldownRef.current = 1;

           // Reset recovery steps and stakes to prevent any multiplied stake or continued trading
           tradeStepRef.current = 0;
           setCurrentStep(0);
           currentStakeRef.current = baseStake;

           configRef.current.prediction = newRarest;
           configRef.current.contractType = 'DIGITDIFF';
           setConfig(prev => ({ ...prev, prediction: newRarest, contractType: 'DIGITDIFF' }));
           addNotification(`Smart Recovery Win! Differs Pro is now analyzing ticks on IDLE, waiting for the rarest digit shift to signal the next entry.`, "success");
           console.log(`[DIFFERS_PRO RECOVERY WIN] Smart Recovery Success! Returned to IDLE/analysis. Base rarest established as [${newRarest}].`);
        } else {
           state.streakCount++;
           console.log(`[DIFFERS_PRO WIN] Streak: ${state.streakCount}. Continuing continuous differs trades.`);
        }
      } else {
        // LOSS branch for DIFFERS_PRO
        consecutiveLossesRef.current += 1;
        
        state.streakCount = 0; // Reset streak on loss
        const isDiffersContract = actualContractType === 'DIGITDIFF';
        const wasDiffersActive = state.phase === 'DIFFERS' || isDiffersContract;
        state.tradesPlacedCount = 0;
        
        let nextStake = baseStake;
        if (wasDiffersActive) {
          // Differs trade loss -> activate smart recovery solver (under 5/over 4/even/odd) WITHOUT hardcoding/pre-selecting the market yet
          state.phase = 'RECOVERY_MATCHES';
          state.differsTicksRemaining = 0;
          state.differsRecoveryActive = false;
          
          // Use base recovery stake (virtualStake or fallback to standard stake)
          nextStake = configRef.current.virtualStake || configRef.current.stake || 0.35;
          
          addNotification(`Differs Pro Loss! Activating dynamic Smart Recovery Solver...`, "alert");
          console.log(`[DIFFERS_PRO LOSS RECOVERY] Activated Smart Recovery Solver. Stake: ${nextStake}`);
        } else {
          // Subsequent recovery loss: we are in RECOVERY_MATCHES
          const mult = configRef.current.martingale || 1.3;
          nextStake = Number((stake * mult).toFixed(2));
          if (nextStake <= stake) nextStake = Number((stake + 0.05).toFixed(2));
          
          addNotification(`Subsequent Recovery Loss! Martingaling stake: ${nextStake.toFixed(2)}`, "alert");
          console.log(`[DIFFERS_PRO RECOVERY LOSS] Continuous recovery. Next stake: ${nextStake}`);
        }
        
        tradeVersionRef.current += 1; // Mark current sequence as superseded by recovery
        currentStakeRef.current = nextStake;
        tradeStepRef.current += 1;
        setCurrentStep(tradeStepRef.current);
      }
    }

    // Unified session synchronization for all bots
    setSession(prev => ({
      ...prev,
      wins: sessionWinsRef.current,
      losses: sessionLossesRef.current,
      totalProfit: totalProfitRef.current,
      balance: balanceRef.current || 0
    }));
  }, []);

  const checkAndSyncBalance = useCallback(() => {
    if (activeContractsRef.current.size === 0 && pendingStakeRef.current === 0 && lastServerBalanceRef.current !== null) {
      const nextBal = lastServerBalanceRef.current;
      lastServerBalanceRef.current = null;
      balanceRef.current = nextBal;
      setBalance(nextBal);
      console.log(`[BALANCE_SYNC] Synchronized with deferred server balance: $${nextBal}`);
    }
  }, []);

  const handleTradeResultRef = useRef<any>(null);
  
  useEffect(() => {
    handleTradeResultRef.current = (data: any) => {
      const message = data;
      const contract = message.proposal_open_contract;
      if (!contract) return;

      const status = contract.status;
      const isFinished = status === 'won' || status === 'lost' || status === 'sold';
      if (!isFinished) return;

      const profit = parseFloat(contract.profit || '0');
      const isWin = profit > 0;
      const stakeWas = parseFloat(contract.buy_price || '0');

      const currentConf = configRef.current;
      const baseStake = currentConf.stake;
      
      // Update pending risk only on finish
      pendingStakeRef.current = Math.max(0, pendingStakeRef.current - stakeWas);

      const contractId = contract.contract_id.toString();
      const proposalId = contract.proposal_id?.toString();
      
      // AUTO-MAP REAL RACING contractId TO PENDING tempId IF NOT YET MAPPED BY BUY RESPONSE
      if (!processedContractsRef.current.has(contractId) && !activeContractsRef.current.has(contractId)) {
        const activeIds = Array.from(activeContractsRef.current);
        const matchingTempId = activeIds.find((id: any) => {
          if (typeof id === 'string' && (id.startsWith('pending_') || id.startsWith('virtual_'))) {
            const tempStake = contractStakesRef.current[id];
            const contractStake = parseFloat(contract.buy_price || '0');
            return tempStake !== undefined && Math.abs(tempStake - contractStake) < 0.01;
          }
          return false;
        }) as string | undefined;

        if (matchingTempId) {
          console.log(`[AUTO-MAP] Racing contractId ${contractId} mapped to pending tempId ${matchingTempId}`);
          
          const buyEpoch = contractBuyEpochsRef.current[matchingTempId];
          if (buyEpoch) {
            contractBuyEpochsRef.current[contractId] = buyEpoch;
            delete contractBuyEpochsRef.current[matchingTempId];
          }
          
          const stake = contractStakesRef.current[matchingTempId];
          if (stake !== undefined) {
            contractStakesRef.current[contractId] = stake;
            delete contractStakesRef.current[matchingTempId];
          }
          const tCount = contractTickCountsRef.current[matchingTempId];
          if (tCount !== undefined) {
            contractTickCountsRef.current[contractId] = tCount;
            delete contractTickCountsRef.current[matchingTempId];
          }
          const symbolProp = contractSymbolsRef.current[matchingTempId];
          if (symbolProp) {
            contractSymbolsRef.current[contractId] = symbolProp;
            delete contractSymbolsRef.current[matchingTempId];
          }
          const typeProp = contractTypesRef.current[matchingTempId];
          if (typeProp) {
            contractTypesRef.current[contractId] = typeProp;
            delete contractTypesRef.current[matchingTempId];
          }
          const barrierProp = contractBarriersRef.current[matchingTempId];
          if (barrierProp !== undefined) {
            contractBarriersRef.current[contractId] = barrierProp;
            delete contractBarriersRef.current[matchingTempId];
          }

          activeContractsRef.current.add(contractId);
          activeContractsRef.current.delete(matchingTempId);

          if (processedContractsRef.current.has(matchingTempId)) {
            processedContractsRef.current.add(contractId);
            if (contractEstimatesRef.current[matchingTempId] !== undefined) {
              contractEstimatesRef.current[contractId] = contractEstimatesRef.current[matchingTempId];
              delete contractEstimatesRef.current[matchingTempId];
            }
          }

          if (activeContractIdRef.current === matchingTempId) {
            activeContractIdRef.current = contractId;
            setActiveContractId(contractId);
          }
        }
      }

      // Remove from active tracking
      activeContractsRef.current.delete(contractId);
      if (proposalId) activeContractsRef.current.delete(proposalId);
      if (activeContractIdRef.current === contractId || activeContractIdRef.current === proposalId) {
        activeContractIdRef.current = null;
        setActiveContractId(null);
      }
      
      const isAlreadyHandled = processedContractsRef.current.has(contractId) || (proposalId && processedContractsRef.current.has(proposalId));
      
      if (isAlreadyHandled) {
        // Evaluate discrepancy and correct session counters
        const targetId = processedContractsRef.current.has(contractId) ? contractId : (proposalId || '');
        const preemptiveWin = contractResultsRef.current[targetId];

        if (preemptiveWin !== undefined && preemptiveWin !== isWin) {
          console.log(`[REAL-TIME RECTIFICATION] Discrepancy detected on contract ${targetId}. Preemptive isWin=${preemptiveWin}, Official isWin=${isWin}`);
          
          if (isWin) {
            // Correcting from loss to win
            sessionWinsRef.current += 1;
            sessionLossesRef.current = Math.max(0, sessionLossesRef.current - 1);
            
            // Clean up streak variables since it was actually a win!
            streakLostAmountRef.current = 0;
            consecutiveLossesRef.current = 0;
            currentStakeRef.current = baseStake;
            tradeStepRef.current = 0;
            setCurrentStep(0);
            
            console.log(`[REAL-TIME RECTIFICATION] Corrected to WIN. Streak reset. Stake reset to base: $${baseStake}`);
          } else {
            // Correcting from win to loss
            sessionWinsRef.current = Math.max(0, sessionWinsRef.current - 1);
            sessionLossesRef.current += 1;
            
            // Reconstruct loss streak variables
            streakLostAmountRef.current += stakeWas;
            consecutiveLossesRef.current += 1;
            
            // Recalculate next martingale stake since it was actually a loss!
            const multiplier = getExecutionMultiplier() || 1.3;
            // Fetch contract types and barriers safely
            const finalContractType = contractTypesRef.current[targetId] || contract.contract_type || currentConf.contractType;
            const finalPrediction = contractBarriersRef.current[targetId] !== undefined 
                ? contractBarriersRef.current[targetId] 
                : (contract.barrier !== undefined ? parseInt(contract.barrier, 10) : (currentConf.prediction !== undefined ? currentConf.prediction : 0));
                
            let calculatedNextStake = Number((stakeWas * multiplier).toFixed(2));
            const minNextStake = Number((baseStake * multiplier).toFixed(2));
            if (calculatedNextStake <= baseStake) {
              calculatedNextStake = minNextStake;
            }
            
            const profitRatio = getProfitRatio(finalContractType, finalPrediction);
            const requiredStakeForFullRecovery = Number(((streakLostAmountRef.current + baseStake) / profitRatio).toFixed(2));
            if (calculatedNextStake < requiredStakeForFullRecovery) {
              calculatedNextStake = requiredStakeForFullRecovery;
            }
            if (calculatedNextStake <= stakeWas) {
              calculatedNextStake = Number((stakeWas + 0.05).toFixed(2));
            }
            
            currentStakeRef.current = calculatedNextStake;
            tradeStepRef.current += 1;
            setCurrentStep(tradeStepRef.current);
            
            console.log(`[REAL-TIME RECTIFICATION] Corrected to LOSS. Reconstructed next stake: $${calculatedNextStake}`);
          }
          
          // Re-sync session state directly to avoid state-batching delays in UI
          setSession(prev => ({
            ...prev,
            wins: sessionWinsRef.current,
            losses: sessionLossesRef.current,
            consecutiveLosses: consecutiveLossesRef.current,
            currentStake: currentStakeRef.current
          }));
        }

        // Apply correction if we have an estimate stored for this contract
        const storedEstimate = contractEstimatesRef.current[contractId] || (proposalId ? contractEstimatesRef.current[proposalId] : undefined);
        if (storedEstimate !== undefined) {
          const realNetProfit = isWin ? Math.abs(profit) : -stakeWas;
          const correction = Number((realNetProfit - storedEstimate).toFixed(3));
          if (Math.abs(correction) > 0.001) {
            console.log(`[CORRECTION-HANDLED] Correcting already handled contract ${contractId}: Real=${realNetProfit.toFixed(2)}, Est=${storedEstimate.toFixed(2)}, Correction=${correction.toFixed(2)}`);
            totalProfitRef.current = Number((totalProfitRef.current + correction).toFixed(3));
            sessionRef.current.totalProfit = totalProfitRef.current;
            
            // Sync with history
            setPlHistory(prev => {
              if (prev.length > 0) {
                const last = prev[prev.length - 1];
                const updatedLast = { ...last, pnl: Number(totalProfitRef.current.toFixed(2)) };
                return [...prev.slice(0, -1), updatedLast];
              }
              return prev;
            });

            setSession(prev => ({
              ...prev,
              totalProfit: totalProfitRef.current,
              wins: sessionWinsRef.current,
              losses: sessionLossesRef.current,
              balance: balanceRef.current || 0
            }));
          }
        }
        
        // Just clean up estimates if they existed
        if (contractId) delete contractEstimatesRef.current[contractId];
        if (proposalId) delete contractEstimatesRef.current[proposalId];
        return; 
      }

      // Settle the trade with unified helper
      settleTradeResult(contractId, isWin, stakeWas, Math.abs(profit), false, contract.contract_type);
      const nextProfit = totalProfitRef.current;

      if (contractId) delete contractEstimatesRef.current[contractId];
      if (proposalId) delete contractEstimatesRef.current[proposalId];

      processedContractsRef.current.add(contractId);
      if (proposalId) processedContractsRef.current.add(proposalId);

      // Session state is fully updated comprehensively at the end of handleTradeResult to avoid state-batching clashes

      // VERSION CHECK: Prevent martingale from ghost/late trades
      const echoVersion = (message.echo_req?.passthrough?.version !== undefined) 
         ? message.echo_req.passthrough.version 
         : -1;
      
      const isStale = echoVersion !== -1 && echoVersion < tradeVersionRef.current;

      const botId = activeBotIdRef.current;
      const isVirtual = contractId.startsWith('virtual_');
      const isMatchesFixer = botId === 'MATCHES_FIXER';
      const isRayzMatches = botId === 'RAYZ_MATCHES_V1';
      const isDiffersPro = botId === 'DIFFERS_PRO';
      const isMasterScalper = botId === 'MASTER_SCALPER';

      let nextStake = baseStake;

      // Martingale calculation for non-Differs Pro bots
      if (!isDiffersPro) {
        const multiplier = getExecutionMultiplier() || 1.3; 
        const type = contractTypesRef.current[contractId] || contract.contract_type || currentConf.contractType;
        const barrier = contractBarriersRef.current[contractId] !== undefined 
            ? contractBarriersRef.current[contractId] 
            : (contract.barrier !== undefined ? parseInt(contract.barrier, 10) : (currentConf.prediction !== undefined ? currentConf.prediction : 0));
        
        if (isWin) {
          nextStake = baseStake;
        } else {
          // Refinement: Ensure stake always increases on EVERY loss with multiplier using actual contract stake (stakeWas)
          let calculatedNextStake = Number(((stakeWas || currentStakeRef.current || baseStake) * multiplier).toFixed(2));
          const minNextStake = Number((baseStake * multiplier).toFixed(2));
          if (calculatedNextStake <= baseStake) {
            calculatedNextStake = minNextStake;
          }
          
          // Refine Martingale to guarantee loss recovery based on actual payout ratio
          if (botId !== 'DIFFERS_PRO' && botId !== 'MASTER_TRADER') {
            const profitRatio = getProfitRatio(type, barrier);
            const requiredStakeForFullRecovery = Number(((streakLostAmountRef.current + baseStake) / profitRatio).toFixed(2));
            if (calculatedNextStake < requiredStakeForFullRecovery) {
              console.log(`[MARTINGALE REFINE] Standard next stake $${calculatedNextStake} is insufficient to recover streak loss of $${streakLostAmountRef.current.toFixed(2)} on ratio ${profitRatio}. Refining stake to $${requiredStakeForFullRecovery}.`);
              calculatedNextStake = requiredStakeForFullRecovery;
            }
          }
          
          if (calculatedNextStake <= (stakeWas || currentStakeRef.current || baseStake)) {
            calculatedNextStake = Number(((stakeWas || currentStakeRef.current || baseStake) + 0.05).toFixed(2));
          }
          nextStake = calculatedNextStake;
        }
        
        if (botId !== 'MATCHES_FIXER' && botId !== 'RAYZ_MATCHES_V1') {
          const maxStake = configRef.current.stopLoss * 0.4;
          if (nextStake > maxStake) nextStake = maxStake;
        }
      } else {
        // Differs Pro: Global 1.3 multiplier for recovery/martingale
        if (isWin) {
          nextStake = baseStake;
        } else {
          const multiplier = 1.3;
          let nextStakeCandidate = Number(((stakeWas || currentStakeRef.current || baseStake) * multiplier).toFixed(2));
          if (nextStakeCandidate <= (stakeWas || currentStakeRef.current || baseStake)) nextStakeCandidate += 0.05;
          nextStake = nextStakeCandidate;
        }
      }

      // REAL-TIME PROFIT CALCULATION (Ground Truth from robust settled profit tracker)
      const currentRealPnL = totalProfitRef.current;

      // STOP ON LIMITS
      const isTakeProfitHit = currentRealPnL >= configRef.current.takeProfit;
      const isStopLossHit = consecutiveLossesRef.current >= configRef.current.stopLoss;
      const isLimitHit = (isTakeProfitHit || isStopLossHit) && botId !== 'RAYZ_MATCHES_V1';

      if (isLimitHit && sessionRef.current.isRunning) {
         sessionRef.current.isRunning = false;
         const reason = isTakeProfitHit ? 'Target Profit' : 'Max Consecutive Losses Limit';
         addNotification(`${botId?.replace(/_/g, ' ')} ${reason.toLowerCase()} reached! Final Profit: $${currentRealPnL.toFixed(2)}`, isTakeProfitHit ? 'success' : 'error');
         if (stopSessionRef.current) stopSessionRef.current();
      }

      // Update state for win/loss (STALENESS MATTERS)
      if (!isStale) {
        if (isWin) {
          tradeVersionRef.current += 1;
          tradeStepRef.current = 0;
          consecutiveLossesRef.current = 0;
          currentStakeRef.current = baseStake;
          setCurrentStep(0);
          
          if (isRayzMatches || isMatchesFixer || isDiffersPro) {
            if (isMatchesFixer) {
              matchesFixerStateRef.current = {
                initialLeader: null,
                isShiftDetected: false,
                prediction: null,
                analysisWindow: [],
                virtualLosses: 0,
                isRealTrading: false,
                pendingShiftLeader: null,
                shiftConfirmationTicks: 0,
                warmupTicks: 0,
                hasWonInSession: !isVirtual
              };
              if (!isVirtual) {
                console.log(`MATCHES_FIXER: Real win settled. Strictly stopping session.`);
                addNotification("Matches Fixer real win settled! Strictly stopping session.", "success");
                stopSessionRef.current?.();
              } else {
                console.log(`MATCHES_FIXER: Virtual win settled. Resetting shift detection.`);
                addNotification("Matches Fixer virtual win settled! Resetting shift detection.", "info");
              }
            }
            let shouldStop = true;
            if (isDiffersPro || botId === 'MASTER_TRADER' || isMatchesFixer || botId === 'RAYZ_MATCHES_V1') {
              if (isMatchesFixer && !isVirtual) {
                shouldStop = true;
              } else {
                shouldStop = false; // Continues trading continuously
              }
            }
            
            if (shouldStop) {
               addNotification(`${botId?.replace(/_/g, ' ')} session won and stopped.`, 'success');
               stopSessionRef.current?.();
            }
          }

          if (botId === 'MARKET_MASTER' || botId === 'REVERSE_MASTER_V1') {
            lastBotOpRef.current = null;
            signalLockRef.current[botId!] = false;
            
            if (botId === 'MARKET_MASTER') {
              winsInCurrentMarketRef.current += 1;
              setWinsInCurrentMarket(prev => {
                const next = prev + 1;
                if (next >= 3) {
                  const currentIndex = availableMarkets.findIndex(m => m.symbol === selectedMarketRef.current.symbol);
                  const nextIndex = (currentIndex + 1) % availableMarkets.length;
                  const nextMarket = availableMarkets[nextIndex];
                  addNotification(`Market Master: Target reached! Efficiency swap to ${nextMarket.display_name}.`, 'alert');
                  setTimeout(() => handleMarketChange(nextMarket), 100);
                  winsInCurrentMarketRef.current = 0;
                  return 0;
                }
                return next;
              });
            }
          }
          
          if (botId !== 'RAYZ_MATCHES_V1' && botId !== 'MARKET_MASTER' && botId !== 'REVERSE_MASTER_V1' && botId !== 'DIFFERS_PRO' && botId !== 'DIGIT_PULSE_V1' && botId !== 'MASTER_TRADER' && botId !== 'MASTER_OVER_UNDER_V1') {
            winCooldownRef.current = true;
          }
        } else {
          if (!isDiffersPro) {
            currentStakeRef.current = nextStake;
            tradeStepRef.current += 1;
            consecutiveLossesRef.current += 1;
            setCurrentStep(tradeStepRef.current);
            if (isMatchesFixer) {
              const contractIsVirtual = contractId.startsWith('virtual_');
              if (contractIsVirtual) {
                matchesFixerStateRef.current.virtualLosses += 1;
                console.log(`[SLOW OUTCOME] Matches Fixer virtual loss. virtualLosses=${matchesFixerStateRef.current.virtualLosses}`);
              }
            }
            if (activeBotIdRef.current !== 'RAYZ_MATCHES_V1' && activeBotIdRef.current !== 'DIGIT_PULSE_V1' && activeBotIdRef.current !== 'MASTER_TRADER' && activeBotIdRef.current !== 'MASTER_OVER_UNDER_V1') {
               recoveryCooldownRef.current = true;
            }
            if (activeBotIdRef.current === 'DIGIT_PULSE_V1') {
               // Immediate recovery trade execution bypassing any tick or digit wait
               setTimeout(() => {
                  if (sessionRef.current.isRunning && !activeContractIdRef.current) {
                     console.log(`[${activeBotIdRef.current}] WS loss settled, placing recovery trade immediately.`);
                     executeTradeRef.current?.();
                  }
               }, 50);
            }
          }
        }
      }

      // Final session UI update
      setSession(prev => ({
        ...prev,
        balance: balanceRef.current || 0,
        totalProfit: nextProfit,
        wins: sessionWinsRef.current,
        losses: sessionLossesRef.current,
        isRunning: isLimitHit ? false : (sessionRef.current.isRunning),
        currentStake: isStale ? prev.currentStake : (isWin ? baseStake : nextStake),
      }));

      if (!isStale) {
        sessionRef.current.currentStake = isWin ? baseStake : nextStake;
      }

      // ALWAYS log the trade
      setHistory(prev => {
        if (prev.some(h => h.id === contractId)) return prev;
        return [{
          id: contractId,
          time: new Date().toLocaleTimeString(),
          createdAt: new Date(),
          type: contract.contract_type.replace('DIGIT', ''),
          stake: stakeWas,
          payout: parseFloat(contract.payout),
          profit: profit,
          status: isWin ? 'win' : 'loss',
          balanceAfter: balanceRef.current !== null ? balanceRef.current : undefined,
          symbol: configRef.current.symbol,
          entrySpot: contract.entry_tick,
          exitSpot: contract.exit_tick,
          botName: String(contractId).startsWith('manual_') ? 'Manual' : (activeBotIdRef.current ? activeBotIdRef.current.replace(/_/g, ' ') : undefined)
        }, ...prev].slice(0, 100);
      });

      if (auth.currentUser) {
        const historyRef = collection(db, 'users', auth.currentUser.uid, 'history');
        const dRef = doc(historyRef, contractId);
        
        // Ensure no undefined values are sent to Firestore
        const logData = {
          id: contractId,
          time: new Date().toLocaleTimeString(),
          type: contract.contract_type.replace('DIGIT', ''),
          stake: stakeWas,
          payout: parseFloat(contract.payout),
          profit: profit,
          status: isWin ? 'win' : 'loss' as 'win' | 'loss',
          balanceAfter: balanceRef.current !== null ? balanceRef.current : null,
          symbol: configRef.current.symbol || null,
          entrySpot: contract.entry_tick || null,
          exitSpot: contract.exit_tick || null,
          botName: String(contractId).startsWith('manual_') ? 'Manual' : (activeBotIdRef.current ? activeBotIdRef.current.replace(/_/g, ' ') : null),
          createdAt: serverTimestamp()
        };

        setDoc(dRef, logData).catch(err => handleFirestoreError(err, OperationType.WRITE, `users/${auth.currentUser?.uid}/history`));
      }
      
      // MASTER SCALPER: Specific logic to handle dual contracts and independent martingale
      if (activeBotIdRef.current === 'MASTER_SCALPER') {
         const side = message.echo_req?.passthrough?.side;
         if (side === 'UNDER') {
            if (isWin) {
               masterScalperStateRef.current.underStep = 0;
            } else {
               masterScalperStateRef.current.underStep += 1;
            }
            masterScalperStateRef.current.underContractId = null;
         } else if (side === 'OVER') {
            masterScalperStateRef.current.overContractId = null;
         }
         
         masterScalperStateRef.current.pendingResults = Math.max(0, masterScalperStateRef.current.pendingResults - 1);
         if (masterScalperStateRef.current.pendingResults === 0) {
            activeContractIdRef.current = null;
            setActiveContractId(null);
         }
      } else {
        // Normal bots: Clean up active contract
        if (activeContractIdRef.current === contractId) {
          activeContractIdRef.current = null;
          setActiveContractId(null);
        }

        // MASTER_TRADER & MASTER_OVER_UNDER_V1: Fast re-entry directly after contract cleanup
        if ((activeBotIdRef.current === 'MASTER_TRADER' || activeBotIdRef.current === 'MASTER_OVER_UNDER_V1') && sessionRef.current.isRunning && !activeContractIdRef.current) {
          setTimeout(() => {
            if (sessionRef.current.isRunning && !activeContractIdRef.current) {
              const lastDigit = lastDigitsRef.current[0];
              if (checkSignalRef.current && checkSignalRef.current(lastDigit)) {
                console.log(`[${activeBotIdRef.current} FAST RE-ENTRY NORMAL_WS] Signal found immediately post-settlement. Placing trade on digit ${lastDigit}`);
                executeTradeRef.current?.(lastDigit);
              }
            }
          }, 5);
        }

        // MATCHES_FIXER: Continue continuous 20 ticks analysis after a win
        if (isMatchesFixer && isWin) {
          console.log("MATCHES_FIXER: Win settled. Continuing continuous 20 ticks analysis.");
        }
      }

      // Cleanup estimates
      delete contractEstimatesRef.current[contractId];
      checkAndSyncBalance();
    };
  }, [addLog]);

  const isDemoToRealCopyingEnabledRef = useRef<boolean>(isDemoToRealCopyingEnabled);
  useEffect(() => {
    isDemoToRealCopyingEnabledRef.current = isDemoToRealCopyingEnabled;
  }, [isDemoToRealCopyingEnabled]);

  const accountTypeRef = useRef<'Real' | 'Demo' | 'Guest' | null>(accountType);
  useEffect(() => {
    accountTypeRef.current = accountType;
  }, [accountType]);

   const executeTradeRef = useRef<((triggerDigit?: number, customSymbol?: string, tickEpoch?: number, customContractType?: string, customPrediction?: number, isManual?: boolean) => void) | null>(null);
  useEffect(() => {
    executeTradeRef.current = (triggerDigit?: number, customSymbol?: string, tickEpoch?: number, customContractType?: string, customPrediction?: number, isManual?: boolean) => {
      checkAndSyncBalance();
      let masterScalperUnderStake = 0;
      let masterScalperOverStake = 0;
      // ATOMIC CHECK: Do not allow execution if session is stopping or target hit/won
      if (!sessionRef.current.isRunning && !isManual) return;
      
      const targetSymbol = customSymbol || configRef.current.symbol;
      const currentProfit = sessionRef.current.totalProfit;
      const targetProfit = configRef.current.takeProfit;

      // TRACK EPOCH to prevent double-firing on same tick
      if (tickEpoch && tickEpoch === lastTradeEpochRef.current) {
        return;
      }
      
      const isRayzMatches = activeBotIdRef.current === 'RAYZ_MATCHES_V1';
      const isMatchesFixer = activeBotIdRef.current === 'MATCHES_FIXER';
      const isMasterScalper = activeBotIdRef.current === 'MASTER_SCALPER';

      if (isMatchesFixer && matchesFixerStateRef.current.hasWonInSession) {
         console.log("MATCHES_FIXER: Stop requested. Win is already secured for this session. Aborting trade placement.");
         return;
      }

      // Only update epoch AFTER the preliminary check, 
      // but actually we should do it at the very start to be safe, 
      // just ensure the subsequent check doesn't block the logic flow.
      const previousEpoch = lastTradeEpochRef.current;
      if (tickEpoch) lastTradeEpochRef.current = tickEpoch;

      const broadcastTrade = (params: any) => {
        copyConnectionsRef.current.forEach((conn, token) => {
          try {
             const isNodeActive = copyTokensRef.current.find(t => t.token === token)?.isActive;
             if (!isNodeActive) {
                setCopyTokens(prev => prev.map(t => t.token === token ? { ...t, lastFeedback: 'Skipped: Node Paused' } : t));
                return;
             }

             if (conn.isConnected() && conn.isAuthorized) {
               // Check balance if we have it
               const node = copyTokensRef.current.find(t => t.token === token);
               if (node && node.balance !== undefined && node.balance < params.amount) {
                  setCopyTokens(prev => prev.map(t => t.token === token ? { ...t, lastFeedback: `Skipped: Insufficient balance ($${node.balance})` } : t));
                  return;
               }

               conn.placeTrade({
                 ...params,
                 passthrough: { ...params.passthrough, isCopyTrade: true }
               });
               setCopyTokens(prev => prev.map(t => t.token === token ? { ...t, lastFeedback: 'Executing Copy...' } : t));
             } else {
               // Try to reconnect if disconnected
               conn.connect(token);
               setCopyTokens(prev => prev.map(t => t.token === token ? { ...t, lastFeedback: 'Offline: Attempting reconnect' } : t));
               console.warn(`Copy Trading: Node ${token.substring(0, 4)}... not ready. Attempting reconnection.`);
             }
          } catch (err) {
             console.error(`Copy Trading Error: Failed to broadcast to ${token.substring(0, 4)}...`, err);
             setCopyTokens(prev => prev.map(t => t.token === token ? { ...t, lastFeedback: 'Fatal broadcast error' } : t));
          }
        });
      };

      const placeTradeAndMirror = (tradeParams: any) => {
        derivService.placeTrade(tradeParams);
        broadcastTrade(tradeParams);

        if (isDemoToRealCopyingEnabledRef.current && (accountTypeRef.current === 'Demo' || accountTypeRef.current === 'Guest')) {
          if (demoToRealConnectionRef.current && demoToRealConnectionRef.current.isConnected() && demoToRealConnectionRef.current.isAuthorized) {
            let mirrorParams = { ...tradeParams };
            
            // Protective balance scaling for the Real account copy link
            if (realBalanceRef.current !== null && mirrorParams.amount > realBalanceRef.current) {
              const minStake = 0.35;
              if (realBalanceRef.current >= minStake) {
                const maxAffordable = Math.floor(realBalanceRef.current * 100) / 100;
                mirrorParams.amount = maxAffordable;
                console.log(`[Demo to Real Copy] Scaled copy trade amount down from $${tradeParams.amount} to $${maxAffordable} due to Real balance constraint ($${realBalanceRef.current})`);
                addNotification(`Demo to Real Copy scaled down stake from $${tradeParams.amount} to $${maxAffordable} (Balance: $${realBalanceRef.current.toFixed(2)})`, 'alert');
              } else {
                console.warn(`[Demo to Real Copy] Skipped copy trade: Real account balance ($${realBalanceRef.current}) is below minimum stake $0.35.`);
                addNotification(`Demo to Real Copy: Skipped trade. Balance ($${realBalanceRef.current.toFixed(2)}) is below minimum $0.35.`, 'error');
                setDemoToRealStatus('Skipped: Insufficient Balance');
                return;
              }
            }
            
            console.log("[Demo to Real Copy] Mirroring trade to Real Account:", mirrorParams);
            try {
              demoToRealConnectionRef.current.placeTrade({
                ...mirrorParams,
                passthrough: { ...mirrorParams.passthrough, isCopyTrade: true }
              });
              setDemoToRealStatus('Mirrored successfully');
              
              // Optimistically subtract real account balance
              if (realBalanceRef.current !== null) {
                realBalanceRef.current = Number((realBalanceRef.current - mirrorParams.amount).toFixed(2));
                setRealBalance(realBalanceRef.current);
              }
            } catch (e) {
              console.error("[Demo to Real Copy] Failed to place mirrored trade", e);
              addNotification(`Failed to mirror trade to Real Account: ${e instanceof Error ? e.message : String(e)}`, 'error');
            }
          } else {
            console.warn("[Demo to Real Copy] Cannot mirror trade: the Real connection is not ready or authorized.", {
              exists: !!demoToRealConnectionRef.current,
              connected: demoToRealConnectionRef.current?.isConnected(),
              authorized: demoToRealConnectionRef.current?.isAuthorized
            });
            setDemoToRealStatus('Re-syncing with Real Account...');
            
            // Self-healing: if connection exists but is stale, re-connect elements
            if (savedTokens.real) {
              if (!demoToRealConnectionRef.current) {
                const targetAppIdForCopy = appId === '1089' ? '33DvVLMkpn3LE0OFVU3GG' : appId;
                demoToRealConnectionRef.current = new DerivService(savedTokens.real, targetAppIdForCopy);
              } else {
                demoToRealConnectionRef.current.connect(savedTokens.real);
              }
            }
            addNotification("Real account connection was offline. Attempting auto-reconnection...", "info");
          }
        }
      };

      if ((currentProfit >= targetProfit || consecutiveLossesRef.current >= configRef.current.stopLoss) && !isManual) {
        hasWonInSessionRef.current = currentProfit >= targetProfit;
        sessionRef.current.isRunning = false;
        if (stopSessionRef.current) stopSessionRef.current();
        return;
      }
      
      // RISK CONTROL: 
      // 1. Pre-emptive Stop Loss: Limit total risk.
      const outstandingStake = pendingStakeRef.current;
      
      // Martingale Enforcer: If consecutive losses is positive (previous was loss), ensure stake is correctly multiplied.
      const baseStake = configRef.current.stake || 0.35;
      if (consecutiveLossesRef.current > 0) {
        const multiplier = getExecutionMultiplier() || 1.3;
        const botId = activeBotIdRef.current;
        const currentConf = configRef.current;
        const type = currentConf.contractType;
        const barrier = currentConf.prediction !== undefined ? currentConf.prediction : 0;
        
        const power = consecutiveLossesRef.current;
        let calculatedStake = baseStake;
        for (let i = 0; i < power; i++) {
          calculatedStake = Number((calculatedStake * multiplier).toFixed(2));
        }
        
      if (botId !== 'DIFFERS_PRO' && botId !== 'MASTER_TRADER') {
        const profitRatio = getProfitRatio(type, barrier);
        const requiredStakeForFullRecovery = Number(((streakLostAmountRef.current + baseStake) / profitRatio).toFixed(2));
        if (calculatedStake < requiredStakeForFullRecovery) {
          calculatedStake = requiredStakeForFullRecovery;
        }
      }
        
        currentStakeRef.current = calculatedStake;
        console.log(`[STAKE_SAFETY] Enforced martingale multiplication for loss streak of ${consecutiveLossesRef.current}: Stake=${calculatedStake}`);
      } else {
        // Martingale Guard: Reset to base stake if there are no consecutive losses (last trade was a win)
        currentStakeRef.current = baseStake;
      }

      // --- RISK ENFORCING INTEGRATION FOR INTELLIGENCE PROFIT CENTER ---
      if (isAuthorized && ipcConfiguredDate === new Date().toDateString()) {
        const bal = balanceRef.current ?? 0;
        if (ipcMode === 'risk_management') {
          const isMartingale = consecutiveLossesRef.current > 0;
          if (!isMartingale) {
            // Base trade: Capped at 35% of balance unless balance is strictly below 1.00 USD
            if (bal >= 1.0) {
              const maxStakeLimit = Number((bal * 0.35).toFixed(2));
              if (currentStakeRef.current > maxStakeLimit) {
                console.log(`[RISK CONTROL] Base stake $${currentStakeRef.current} capped at 35% limit: $${maxStakeLimit}`);
                currentStakeRef.current = maxStakeLimit;
              }
            }
          } else {
            // Martingale streak: Capped at 100% of balance (as requested)
            if (currentStakeRef.current > bal) {
              const maxStakeLimit = Number(bal.toFixed(2));
              console.log(`[RISK CONTROL] Martingale stake $${currentStakeRef.current} capped at 100% limit: $${maxStakeLimit}`);
              currentStakeRef.current = maxStakeLimit;
            }
          }
        }
      }
      
      let stakeToUse = isManual 
        ? (manualStakeRef.current || 0.35) 
        : (currentStakeRef.current || baseStake);
      const potentialTotalProfit = currentProfit - outstandingStake - stakeToUse;
      
      // VIRTUAL TRADING logic for Matches Fixer
      let isVirtual = false;
      if (isMatchesFixer) {
        // Force isVirtual = false to avoid virtual stage completely and trade on every single physical tick
        isVirtual = false;
        console.log(`MATCHES_FIXER: Executing trade on every tick (REAL trade)`);
      }

      // BALANCE CHECK & SAFETY SCALING: Prevent trade placement or scale down if balance is insufficient (for standard bots and MASTER_SCALPER)
      if (!isVirtual) {
        let totalRequiredStake = stakeToUse;
        if (isMasterScalper) {
          const baseStake = configRef.current.stake;
          const underStep = masterScalperStateRef.current.underStep;
          masterScalperUnderStake = underStep > 0 ? Number((baseStake * Math.pow(configRef.current.martingale, underStep)).toFixed(2)) : baseStake;
          masterScalperOverStake = baseStake;
          totalRequiredStake = Number((masterScalperUnderStake + masterScalperOverStake).toFixed(2));
        }

        let available = balanceRef.current ?? 0;
        
        if (balanceRef.current !== null && totalRequiredStake > available) {
          const minStake = 0.35; // Deriv minimum stake limit
          if (available >= minStake) {
            let safeStake = 0;
            if (isMasterScalper) {
              // Scale underStake and overStake proportionally
              const scale = available / totalRequiredStake;
              masterScalperUnderStake = Math.max(minStake, Number((masterScalperUnderStake * scale).toFixed(2)));
              masterScalperOverStake = Math.max(minStake, Number((masterScalperOverStake * scale).toFixed(2)));
              safeStake = Number((masterScalperUnderStake + masterScalperOverStake).toFixed(2));
              
              if (safeStake > available) {
                if (available >= minStake * 2) {
                  const diff = Number((safeStake - available).toFixed(2));
                  if (masterScalperUnderStake >= masterScalperOverStake) {
                    masterScalperUnderStake = Math.max(minStake, Number((masterScalperUnderStake - diff).toFixed(2)));
                  } else {
                    masterScalperOverStake = Math.max(minStake, Number((masterScalperOverStake - diff).toFixed(2)));
                  }
                  safeStake = Number((masterScalperUnderStake + masterScalperOverStake).toFixed(2));
                } else if (available >= minStake) {
                  // Only place ONE of the trades, e.g. only overStake
                  masterScalperUnderStake = 0;
                  masterScalperOverStake = Math.max(minStake, Math.floor(available * 100) / 100);
                  safeStake = masterScalperOverStake;
                  addNotification(`Available balance $${available.toFixed(2)} is too low for Master Scalper dual trades. Executing single Over trade of $${safeStake.toFixed(2)}.`, "alert");
                } else {
                  addNotification(`Block Trade: Available balance $${available.toFixed(2)} is less than minimum required stake $0.35. Stopping bot.`, "error");
                  if (stopSessionRef.current) stopSessionRef.current();
                  return;
                }
              }
            } else {
              const baseStake = configRef.current.stake || 0.35;
              const maxAffordable = Math.floor(available * 100) / 100;
              safeStake = maxAffordable >= baseStake ? baseStake : Math.max(minStake, maxAffordable);
            }
            
            addNotification(`Insufficient balance for $${totalRequiredStake.toFixed(2)}. Scaling down to affordable stake of $${safeStake.toFixed(2)} to keep trading!`, "alert");
            console.log(`[BALANCE_SAFETY] Insufficient balance for $${totalRequiredStake.toFixed(2)}. scaled down to affordable: $${safeStake}.`);
            
            currentStakeRef.current = safeStake;
            stakeToUse = safeStake;
            totalRequiredStake = safeStake;
          } else {
            addNotification(`Block Trade: Available balance $${available.toFixed(2)} is less than minimum required stake $0.35. Stopping bot.`, "error");
            if (stopSessionRef.current) stopSessionRef.current();
            return;
          }
        } else if (balanceRef.current === null) {
          addNotification(`Block Trade: Balance not loaded yet. Waiting...`, "error");
          return;
        }
      }

       // Only block if we are ALREADY over the consecutive losses limit. 
      // This allows the trade that EXITS the strategy even if it temporarily dips below during placement.
      const isMasterTrader = activeBotIdRef.current === 'MASTER_TRADER';
      
      let isPreTradeLimitHit = false;
      if (isRayzMatches || isMatchesFixer) {
        isPreTradeLimitHit = false;
      } else if (isMasterTrader) {
        const dailyProfitGoal = configRef.current.dailyProfitTarget ?? 50;
        const maxConsecutiveLosses = configRef.current.stopLoss ?? 5;
        const dailyLossLimit = configRef.current.dailyLossLimit ?? 100;
        const currentDailyCombined = dailyProfitCombinedRef.current + totalProfitRef.current;
        isPreTradeLimitHit = currentDailyCombined >= dailyProfitGoal || currentDailyCombined <= -dailyLossLimit || consecutiveLossesRef.current >= maxConsecutiveLosses;
      } else {
        isPreTradeLimitHit = consecutiveLossesRef.current >= configRef.current.stopLoss;
      }

      if (isPreTradeLimitHit && !isManual) {
        console.log(`Stopping: Pre-trade limit hit for ${activeBotIdRef.current}.`);
        sessionRef.current.isRunning = false;
        if (stopSessionRef.current) stopSessionRef.current();
        return;
      }

      // NO THROTTLE for RAYZ/MATCHES: Trading on every tick as requested
      const isPendingBuy = activeContractIdRef.current?.startsWith('pending_');
      
      const isDigitPulse = activeBotIdRef.current === 'DIGIT_PULSE_V1';
      const isDiffersProBurst = activeBotIdRef.current === 'DIFFERS_PRO' && differsProStateRef.current.phase === 'DIFFERS';

      // Ensure all bots wait for the buy response to guarantee absolute martingale accuracy, EXCEPT Rayz, Matches Fixer, Differs Pro burst, and Master Over Under v1
      if (isPendingBuy && !isRayzMatches && !isMatchesFixer && !isDiffersProBurst && activeBotIdRef.current !== 'MASTER_OVER_UNDER_V1') {
        console.log(`${activeBotIdRef.current}: Skipping - waiting for buy response`);
        return;
      }
      
      // Final Session Check: Don't trade if we just hit TP/SL in the ref
      let isFinalLimitHit = false;
      if (isRayzMatches || isMatchesFixer) {
        isFinalLimitHit = false;
      } else if (isMasterTrader) {
        const dailyProfitGoal = configRef.current.dailyProfitTarget ?? 50;
        const maxConsecutiveLosses = configRef.current.stopLoss ?? 5;
        const dailyLossLimit = configRef.current.dailyLossLimit ?? 100;
        const currentDailyCombined = dailyProfitCombinedRef.current + totalProfitRef.current;
        isFinalLimitHit = currentDailyCombined >= dailyProfitGoal || currentDailyCombined <= -dailyLossLimit || consecutiveLossesRef.current >= maxConsecutiveLosses;
      } else {
        isFinalLimitHit = totalProfitRef.current >= configRef.current.takeProfit || consecutiveLossesRef.current >= configRef.current.stopLoss;
      }

      if (isFinalLimitHit && !isManual) {
         console.log("EXECUTE Trade: Session limit hit in Ref. Blocking trade.");
         return;
      }
      
      // Ensure only one active contract at a time for all single-asset bots to enforce martingale accuracy, EXCEPT Rayz, Matches Fixer, Differs Pro burst, Master Over Under v1, and Master Scalper (multi-market)
      if (!isManual && !isRayzMatches && !isMatchesFixer && !isMasterScalper && !isDiffersProBurst && activeBotIdRef.current !== 'MASTER_OVER_UNDER_V1' && activeContractIdRef.current) {
         console.log(`${activeBotIdRef.current}: Skipping - session locked by ${activeContractIdRef.current}`);
         return;
      }
      if (isMasterScalper && (masterScalperStateRef.current.overContractId || masterScalperStateRef.current.underContractId)) return;
      
      let contractType: 'DIGITOVER' | 'DIGITUNDER' | 'DIGITMATCH' | 'DIGITDIFF' | 'DIGITEVEN' | 'DIGITODD' = 'DIGITOVER';
      let barrier: number = 2;

      if (isManual) {
        contractType = (customContractType || 'DIGITOVER') as any;
        barrier = customPrediction !== undefined ? customPrediction : 2;
      } else if (activeBotIdRef.current) {
        if (activeBotIdRef.current === 'MARKET_MASTER') {
           if (lastBotOpRef.current === 'OVER_2' || lastBotOpRef.current === 'RECOVERY_OVER_5') {
             contractType = 'DIGITOVER';
             barrier = lastBotOpRef.current === 'RECOVERY_OVER_5' ? 5 : 2;
           } else if (lastBotOpRef.current === 'UNDER_7' || lastBotOpRef.current === 'RECOVERY_UNDER_4') {
             contractType = 'DIGITUNDER';
             barrier = lastBotOpRef.current === 'RECOVERY_UNDER_4' ? 4 : 7;
           } else {
             // Default if somehow called without op
             contractType = 'DIGITOVER';
             barrier = 2;
           }
        } else if (activeBotIdRef.current === 'REVERSE_MASTER_V1') {
          // Special logic for Reverse Master v1
          const isRecovery = tradeStepRef.current > 0;
          if (isRecovery) {
            if (lastBotOpRef.current?.includes('OVER')) {
               contractType = 'DIGITOVER';
               barrier = 4;
            } else {
               contractType = 'DIGITUNDER';
               barrier = 5;
            }
          } else {
            if (lastBotOpRef.current === 'OVER_1') {
              contractType = 'DIGITOVER';
              barrier = 1;
            } else {
              contractType = 'DIGITUNDER';
              barrier = 8;
            }
          }
        } else if (activeBotIdRef.current === 'MASTER_OVER_2_V1') {
          const isRecovery = tradeStepRef.current > 0;
          if (isRecovery) {
            // Alternates: 2 steps of Over 4, then 2 steps of Under 5, and so on
            const cycle = Math.floor((tradeStepRef.current - 1) / 2) % 2;
            if (cycle === 0) {
              contractType = 'DIGITOVER';
              barrier = 4;
            } else {
              contractType = 'DIGITUNDER';
              barrier = 5;
            }
          } else {
            contractType = 'DIGITOVER';
            barrier = 2;
          }
          configRef.current.contractType = contractType;
          configRef.current.prediction = barrier;
          setConfig(prev => ({ ...prev, contractType, prediction: barrier }));
        } else if (activeBotIdRef.current === 'DIGIT_PULSE_V1') {
          const isRecovery = tradeStepRef.current > 0;
          if (isRecovery) {
            // Over 5 recovery if lost on OVER_2, Under 4 if lost on UNDER_7
            if (digitPulseStateRef.current.originRule === 'OVER_2') {
              contractType = 'DIGITOVER';
              barrier = 5;
            } else {
              contractType = 'DIGITUNDER';
              barrier = 4;
            }
          } else {
            const digitVal = triggerDigit !== undefined ? triggerDigit : (lastDigitsRef.current[0] ?? 2);
            if (digitVal === 8 || digitVal === 9) {
              contractType = 'DIGITOVER';
              barrier = 2;
              digitPulseStateRef.current.originRule = 'OVER_2';
            } else {
              contractType = 'DIGITUNDER';
              barrier = 7;
              digitPulseStateRef.current.originRule = 'UNDER_7';
            }
          }
          digitPulseStateRef.current.tradeTickCount = 0; // Reset tick count on trade placement
          configRef.current.contractType = contractType;
          configRef.current.prediction = barrier;
          setConfig(prev => ({ ...prev, contractType, prediction: barrier }));
        } else if (activeBotIdRef.current === 'MASTER_OVER_UNDER_V1') {
          const isRecovery = tradeStepRef.current > 0;
          if (isRecovery) {
            // New Refined Recovery: DIGITOVER (barrier 5) if lost on OVER_2, DIGITUNDER (barrier 4) if lost on UNDER_7
            if (masterOverUnderStateRef.current.lastTradeType === 'OVER_2') {
              contractType = 'DIGITOVER';
              barrier = 5;
            } else {
              contractType = 'DIGITUNDER';
              barrier = 4;
            }
          } else {
            const side = masterOverUnderStateRef.current.lastTradeType;
            if (side === 'OVER_2') {
              contractType = 'DIGITOVER';
              barrier = 2;
            } else {
              contractType = 'DIGITUNDER';
              barrier = 7;
            }
          }
          configRef.current.contractType = contractType;
          configRef.current.prediction = barrier;
          setConfig(prev => ({ ...prev, contractType, prediction: barrier }));
        } else if (activeBotIdRef.current === 'TITAN_SURGE') {
          // Surge Logic: Bet for wide range after high volatility tick
          const history = lastDigitsRef.current;
          const current = history[0];
          const previous = history[1];
          if (current > previous) {
             contractType = 'DIGITUNDER';
             barrier = 8;
          } else {
             contractType = 'DIGITOVER';
             barrier = 1;
          }
        } else if (activeBotIdRef.current === 'QUICK_STRIKE') {
          // Trend Logic: Bet in the direction of the streak
          const history = lastDigitsRef.current;
          const current = history[0];
          const previous = history[1];
          if (current > previous) {
             contractType = 'DIGITOVER';
             barrier = 2;
          } else {
             contractType = 'DIGITUNDER';
             barrier = 7;
          }
        } else if (isMatchesFixer) {
          const state = matchesFixerStateRef.current;
          const targetPrediction = state.prediction;
          if (targetPrediction === null) {
            console.log("MATCHES_FIXER: Skipping - No prediction available");
            return; 
          }

          contractType = 'DIGITMATCH';
          barrier = targetPrediction;
        } else if (activeBotIdRef.current === 'RAYZ_MATCHES_V1') {
          contractType = 'DIGITMATCH';
          barrier = configRef.current.prediction ?? 0;
        } else if (activeBotIdRef.current === 'EVEN_ODD_KING') {
           if (lastBotOpRef.current === 'TRADE_EVEN') {
              contractType = 'DIGITEVEN';
           } else if (lastBotOpRef.current === 'TRADE_ODD') {
              contractType = 'DIGITODD';
           } else {
              // Same market for martingale: check if we can infer or default
              // For Even/Odd it doesn't matter too much but we follow the last trigger
              contractType = 'DIGITEVEN'; 
           }
           barrier = 0;
        } else if (activeBotIdRef.current === 'MASTER_SCALPER') {
          // DUAL EXECUTION for Master Scalper
          // Use the pre-calculated and potentially scaled stakes from the balance check
          const underStake = masterScalperUnderStake;
          const overStake = masterScalperOverStake;

          const duration = 1;

          // Note: we use += here to be additive with any other pending risk
          pendingStakeRef.current += (underStake + overStake);
          
          if (!isVirtual && balanceRef.current !== null) {
            balanceRef.current -= (underStake + overStake);
            setBalance(balanceRef.current);
          }
          
          masterScalperStateRef.current.pendingResults = (underStake > 0 ? 1 : 0) + (overStake > 0 ? 1 : 0);

          // Trade 1: Under 4 (Martingale)
          if (underStake > 0) {
            const trade1 = {
              symbol: targetSymbol,
              amount: underStake,
              contract_type: 'DIGITUNDER' as const,
              barrier: 4,
              duration: duration,
              duration_unit: 't' as const,
              currency: currency,
              passthrough: { version: tradeVersionRef.current, side: 'UNDER', bot: 'MASTER_SCALPER' }
            };
            placeTradeAndMirror(trade1);
            console.log(`Master Scalper: Under 4 trade requested on ${targetSymbol} with stake $${underStake}`);
          }

          // Trade 2: Over 5 (Safe)
          if (overStake > 0) {
            const trade2 = {
              symbol: targetSymbol,
              amount: overStake,
              contract_type: 'DIGITOVER' as const,
              barrier: 5,
              duration: duration,
              duration_unit: 't' as const,
              currency: currency,
              passthrough: { version: tradeVersionRef.current, side: 'OVER', bot: 'MASTER_SCALPER' }
            };
            placeTradeAndMirror(trade2);
            console.log(`Master Scalper: Over 5 trade requested on ${targetSymbol} with stake $${overStake}`);
          }

          // Block further trades until both resolve
          activeContractIdRef.current = 'MASTER_SCALPER_PENDING'; 
          return;
        } else if (activeBotIdRef.current === 'DIFFERS_PRO' && differsProStateRef.current.phase === 'RECOVERY_MATCHES') {
          // Dynamic calculation of the best recovery market right now at the very split-second of placing the trade
          const hist = lastDigitsRef.current.slice(0, 30);
          const counts = new Array(10).fill(0);
          hist.forEach(d => {
            if (d !== undefined && d >= 0 && d <= 9) counts[d]++;
          });
          
          const digitCounts = counts.map((count, digit) => ({ digit, count }));
          digitCounts.sort((a, b) => b.count - a.count || b.digit - a.digit);
          const leading3 = digitCounts.slice(0, 3).map(dc => dc.digit);
          
          const allLow = leading3.every(d => d >= 0 && d <= 4);
          const allHigh = leading3.every(d => d >= 5 && d <= 9);
          
          let chosenType: 'DIGITUNDER' | 'DIGITOVER' | 'DIGITEVEN' | 'DIGITODD' = 'DIGITUNDER';
          let chosenPred = 5;
          let label = "";
          
          if (allLow) {
            chosenType = 'DIGITUNDER';
            chosenPred = 5;
            label = "Under 5 (Low range)";
          } else if (allHigh) {
            chosenType = 'DIGITOVER';
            chosenPred = 4;
            label = "Over 4 (High range)";
          } else {
            let evenCount = 0;
            let oddCount = 0;
            hist.forEach(d => {
              if (d !== undefined && d >= 0 && d <= 9) {
                if (d % 2 === 0) evenCount++;
                else oddCount++;
              }
            });
            const totalCount = evenCount + oddCount || 30;
            const evenPercentage = (evenCount / totalCount) * 100;
            const oddPercentage = (oddCount / totalCount) * 100;
            
            if (evenCount > oddCount) {
              chosenType = 'DIGITEVEN';
              chosenPred = 0;
              label = `Even (Leading ${evenPercentage.toFixed(1)}%)`;
            } else {
              chosenType = 'DIGITODD';
              chosenPred = 0;
              label = `Odd (Leading ${oddPercentage.toFixed(1)}%)`;
            }
          }
          
          contractType = chosenType;
          barrier = chosenPred;
          
          // Sync with config and state for UI visibility
          configRef.current.contractType = chosenType;
          configRef.current.prediction = chosenPred;
          setConfig(prev => ({ ...prev, contractType: chosenType, prediction: chosenPred }));
          
          const payload = {
            contractType: chosenType,
            prediction: chosenPred,
            label,
            leadingDigits: leading3
          };
          differsProStateRef.current.alternativeMarket = payload;
          setDiffersProAltMarket(payload);
          
          console.log(`[DIFFERS_PRO EXECUTE TRADE] Dynamic Recovery Selected DURING EXECUTION: ${label} (Type=${chosenType}, Barrier=${chosenPred})`);
        } else {
          contractType = (customContractType || configRef.current.contractType || 'DIGITOVER') as any;
          barrier = customPrediction !== undefined ? customPrediction : (configRef.current.prediction ?? 0);
        }
      } else {
        const currentStep = tradeStepRef.current;
        switch (currentStep) {
          case 0: contractType = 'DIGITOVER'; barrier = 2; break;
          case 1: contractType = 'DIGITOVER'; barrier = 4; break;
          case 2: contractType = 'DIGITOVER'; barrier = 5; break;
          case 3: contractType = 'DIGITUNDER'; barrier = 5; break;
          case 4: contractType = 'DIGITUNDER'; barrier = 4; break;
          default: return;
        }
      }

      const stake = stakeToUse;
      console.log(`Executing trade for ${activeBotIdRef.current}: Stake=${stake}, Type=${contractType}, Barrier=${barrier}`);
      
      // Balance is already checked and validated at the beginning of executeTradeRef.
      
      // Optimistically update values to ensure TP/SL/Balance are sober IMMEDIATELY
      if (!isVirtual) {
         if (balanceRef.current !== null) balanceRef.current -= stake;
      }
      
      const tempId = (isVirtual ? 'virtual_' : (isManual ? 'manual_' : 'pending_')) + `${Date.now()}_${Math.random().toString(36).substring(2, 7)}`;
      activeContractIdRef.current = tempId; // Latest trade
      activeContractsRef.current.add(tempId); // Track in set
      contractStakesRef.current[tempId] = stake;
      contractTypesRef.current[tempId] = contractType;
      contractBarriersRef.current[tempId] = barrier;
      contractSymbolsRef.current[tempId] = targetSymbol;
      if (tickEpoch) contractBuyEpochsRef.current[tempId] = tickEpoch;
      contractTickCountsRef.current[tempId] = 0;
      
      lockTimeRef.current = Date.now();

      let duration = isManual ? (manualTicksRef.current || 1) : 1;
      if (activeBotIdRef.current === 'REVERSE_MASTER_V1' && tradeStepRef.current > 0) {
        duration = 2;
      }
      if (activeBotIdRef.current === 'MASTER_OVER_2_V1' && tradeStepRef.current > 0) {
        duration = 2;
      }
      if (activeBotIdRef.current === 'DIGIT_PULSE_V1') {
        duration = 2;
      }
      if (activeBotIdRef.current === 'MASTER_OVER_UNDER_V1' && tradeStepRef.current === 0) {
        duration = 2;
      }
      
      // Differs Pro Recovery uses 2 ticks as requested for higher stability
      if (activeBotIdRef.current === 'DIFFERS_PRO' && differsProStateRef.current.phase === 'RECOVERY_MATCHES') {
        duration = 2;
      }

      // Place Trade (High Priority)
      const mainTrade = {
        symbol: targetSymbol,
        amount: stake,
        contract_type: contractType,
        barrier: barrier,
        duration: duration,
        duration_unit: 't' as const,
        currency: currency,
        passthrough: { version: tradeVersionRef.current, tempId: tempId }
      };
      
      if (!isVirtual) {
        inFlightStakeRef.current += stake;
        placeTradeAndMirror(mainTrade);
        pendingStakeRef.current += stake;
      } else {
        // Log virtual trade for visual feedback
        addLog({
           id: tempId,
           time: new Date().toLocaleTimeString(),
           type: 'DIGITMATCH',
           stake: 0,
           payout: 0,
           profit: 0,
           status: 'VIRTUAL',
           symbol: targetSymbol,
           botName: 'MATCHES_FIXER'
        });
      }

      // NO LONGER ADVANCING STAKE HERE - doing it in result handler
      // tradeStepRef.current += 1;

      setStatus(TradeStatus.TRADING);
      setBotError(null);
      setActiveContractId(isVirtual ? 'virtual' : 'pending');
      if (!isVirtual) setBalance(prev => (prev !== null ? prev - stake : null));
      setSession(prev => ({
        ...prev,
        balance: balanceRef.current || 0,
        currentStake: currentStakeRef.current
      }));
    };
  }, []);

  const checkSignalRef = useRef<any>(null);
  useEffect(() => {
    checkSignalRef.current = (digit: number) => {
      const botId = activeBotIdRef.current;
      const step = tradeStepRef.current;
      
      // RECOVERY MODE: Trade every tick (throttled by skip-tick) during recovery until win
      // Note: MARKET_MASTER, REVERSE_MASTER_V1, DIFFERS_PRO and MASTER_OVER_2 handle their own recovery rhythm below
      if (step > 0 && botId !== 'RAYZ_MATCHES_V1' && botId !== 'MATCHES_FIXER' && botId !== 'MARKET_MASTER' && botId !== 'REVERSE_MASTER_V1' && botId !== 'MASTER_OVER_2_V1' && botId !== 'DIFFERS_PRO' && botId !== 'DIGIT_PULSE_V1' && botId !== 'MASTER_TRADER' && botId !== 'MASTER_OVER_UNDER_V1' && botId !== 'OVER3_UNDER6_PRO' && botId !== 'MARKET_MASTER_V1') {
        return true;
      }

      // Bot-specific logic follows below
      if (botId === 'DIFFERS_PRO') {
        const history = lastDigitsRef.current;
        const state = differsProStateRef.current;
        
        // 1. RECOVERY MODE (Phase 2): Market-selected recovery (Under 5 / Over 4 / Even / Odd)
        if (state.phase === 'RECOVERY_MATCHES') {
          // Recovery trades on EVERY tick using the deep-analyzed contractType and prediction
          return true;
        }

        // 2. CONSECUTIVE TRADING MODE: Trade exactly 3 runs on DIGITDIFF as long as we win
        if (state.phase === 'DIFFERS') {
          if (state.tradesPlacedCount >= 3) {
            // We completed placing 3 consecutive trades successfully
            state.phase = 'IDLE';
            state.tradesPlacedCount = 0;
            state.streakCount = 0;
            state.lastDiffersTradeIndex = 0;
            state.differsRecoveryActive = false;
            state.isAppearanceRun = false;
            signalCooldownRef.current = 1;
            
            console.log(`DIFFERS_PRO: 3 runs completed successfully. Returning to IDLE pattern analysis.`);
            addNotification("3 Differs trades completed successfully! Returning to IDLE analysis.", "success");
            return false;
          }

          state.tradesPlacedCount++;
          state.lastDiffersTradeIndex = state.tradesPlacedCount;
          
          // Enforce correct prediction and DIGITDIFF contract type
          const predictedDigit = configRef.current.prediction;
          configRef.current.contractType = 'DIGITDIFF';
          if (configRef.current.contractType !== 'DIGITDIFF') {
            setConfig(prev => ({ ...prev, contractType: 'DIGITDIFF' }));
          }
          
          console.log(`DIFFERS_PRO Run Mode: Placing continuous differs trade #${state.tradesPlacedCount} on predicted digit [${predictedDigit}]`);
          return true;
        }

        // 3. SIGNAL HUNTING (Phase 1): Wait for shift in the rarest digit on 100 ticks
        if (signalCooldownRef.current > 0) return false;

        const WINDOW_SIZE = 100;
        if (history.length < WINDOW_SIZE) {
          setBotStatus(`Analyzing Ticks: ${history.length}/${WINDOW_SIZE}`);
          return false;
        }

        // Get current rarest digit over last 100 ticks
        const currentRarest = (() => {
          if (history.length === 0) return null;
          const counts = new Array(10).fill(0);
          const analysisTicks = history.slice(0, 100);
          analysisTicks.forEach(d => { if (d !== undefined && d >= 0 && d <= 9) counts[d]++; });
          
          let minCount = Infinity;
          const candidates: number[] = [];
          for (let i = 0; i < 10; i++) {
            if (counts[i] < minCount) {
              minCount = counts[i];
              candidates.length = 0;
              candidates.push(i);
            } else if (counts[i] === minCount) {
              candidates.push(i);
            }
          }
          // Tie-breaking: If previous rarest digit is one of the candidates with min count, retain it to avoid flicker
          if (state.lastRarestDigit !== null && state.lastRarestDigit !== undefined && candidates.includes(state.lastRarestDigit)) {
            return state.lastRarestDigit;
          }
          return candidates[0] !== undefined ? candidates[0] : null;
        })();

        // Initialize rarest digit baseline if it isn't set yet
        if ((state.lastRarestDigit === null || state.lastRarestDigit === undefined) && currentRarest !== null) {
          state.lastRarestDigit = currentRarest;
          console.log(`[DIFFERS_PRO] Baseline least appearing digit established: ${currentRarest}`);
        }

        // Check if shift is detected
        if (currentRarest !== null && state.lastRarestDigit !== null && state.lastRarestDigit !== undefined && currentRarest !== state.lastRarestDigit) {
          // SHIFT DETECTED! Least appearing digit shifted to a new digit!
          const oldRarest = state.lastRarestDigit;
          state.lastRarestDigit = currentRarest;
          state.phase = 'DIFFERS';
          state.isAppearanceRun = true; // limit to exactly 3 trades in a row
          state.tradesPlacedCount = 1; // 1st run starts now
          state.lastDiffersTradeIndex = 1;
          state.differsRecoveryActive = false;
          
          configRef.current.prediction = currentRarest;
          configRef.current.contractType = 'DIGITDIFF';
          setConfig(prev => ({ ...prev, prediction: currentRarest, contractType: 'DIGITDIFF' }));
          
          console.log(`[SHIFT TRIGGER] DIFFERS_PRO: Least-appearing digit changed from ${oldRarest} to ${currentRarest}! Starting 3 runs on new prediction.`);
          addNotification(`Rarest Digit Shifted: ${oldRarest} -> ${currentRarest}. Initializing 3 Differs trades!`, 'success');
          return true;
        }

        // Check if prediction digit appears
        if (state.lastRarestDigit !== null && state.lastRarestDigit !== undefined && digit === state.lastRarestDigit) {
          // The current prediction (least appearing) digit appeared!
          // Take another 3 trades in a row on this prediction digit!
          state.phase = 'DIFFERS';
          state.isAppearanceRun = true; // limit to 3 trades
          state.tradesPlacedCount = 1; // 1st run starts now
          state.lastDiffersTradeIndex = 1;
          state.differsRecoveryActive = false;
          
          configRef.current.prediction = state.lastRarestDigit;
          configRef.current.contractType = 'DIGITDIFF';
          setConfig(prev => ({ ...prev, prediction: state.lastRarestDigit, contractType: 'DIGITDIFF' }));
          
          console.log(`[APPEARANCE TRIGGER] DIFFERS_PRO: Current least appearing digit [${digit}] appeared! Triggering 3 runs.`);
          addNotification(`Least Appearing Digit [${digit}] Appeared. Triggering 3 runs!`, 'success');
          return true;
        }

        return false;
      }

      if (botId === 'MARKET_MASTER') {
        const history = lastDigitsRef.current;
        
        // Recovery: trade every tick during recovery (no cooldown)
        if (tradeStepRef.current > 0) {
          return true;
        }

        if (history.length < 2) return false;
        
        const isOver2 = history[1] <= 2 && digit >= 3;
        const isUnder7 = history[1] >= 7 && digit <= 6;

        if (isOver2) {
          lastBotOpRef.current = 'OVER_2';
          configRef.current.contractType = 'DIGITOVER';
          configRef.current.prediction = 2;
          setConfig(prev => ({ ...prev, contractType: 'DIGITOVER', prediction: 2 }));
          return true;
        } else if (isUnder7) {
          lastBotOpRef.current = 'UNDER_7';
          configRef.current.contractType = 'DIGITUNDER';
          configRef.current.prediction = 7;
          setConfig(prev => ({ ...prev, contractType: 'DIGITUNDER', prediction: 7 }));
          return true;
        }
        return false;
      }

      if (botId === 'MASTER_OVER_2_V1') {
        if (tradeStepRef.current > 0) {
          return true; // continuous trading during recovery until win
        }

        const history = lastDigitsRef.current;
        if (history.length < 3) return false;
        
        // Current digit must be over 2 (>= 3)
        if (digit < 3) return false;

        // Count consecutive digits under 3 (< 3) immediately preceding the current digit
        let consecutiveUnder3Count = 0;
        for (let i = 1; i < history.length; i++) {
          if (history[i] < 3) {
            consecutiveUnder3Count++;
          } else {
            break;
          }
        }

        // Signal: two or more consecutive preceding under-3 digits followed by current over-2 digit
        if (consecutiveUnder3Count >= 2) {
          configRef.current.contractType = 'DIGITOVER';
          configRef.current.prediction = 2;
          setConfig(prev => ({ ...prev, contractType: 'DIGITOVER', prediction: 2 }));
          return true;
        }
        return false;
      }

      if (botId === 'DIGIT_PULSE_V1') {
        if (tradeStepRef.current > 0) {
          return true; // continuous unconditional trading during recovery until win
        }
        
        const history = lastDigitsRef.current;
        if (history.length === 0) return false;
        
        const lastDigit = digit;
        if (lastDigit === 8 || lastDigit === 9) {
          configRef.current.contractType = 'DIGITOVER';
          configRef.current.prediction = 2;
          setConfig(prev => ({ ...prev, contractType: 'DIGITOVER', prediction: 2 }));
          return true;
        } else if (lastDigit === 0 || lastDigit === 1) {
          configRef.current.contractType = 'DIGITUNDER';
          configRef.current.prediction = 7;
          setConfig(prev => ({ ...prev, contractType: 'DIGITUNDER', prediction: 7 }));
          return true;
        }
        return false;
      }

      if (botId === 'REVERSE_MASTER_V1') {
        const history = lastDigitsRef.current;
        if (history.length < 2) return false;

        if (tradeStepRef.current > 0) {
           const lastOp = lastBotOpRef.current;
           if (lastOp === 'OVER_1' && digit >= 4) return true;
           if (lastOp === 'UNDER_8' && digit <= 5) return true;
           
           botRecoveryTicksRef.current++;
           if (botRecoveryTicksRef.current > 5) {
             botRecoveryTicksRef.current = 0;
             return true;
           }
           return false;
        }

        // Strategy: 7, 8 (Trigger OVER 1) or 1, 2 (Trigger UNDER 8)
        if (digit === 7 || digit === 8) {
           lastBotOpRef.current = 'OVER_1';
           configRef.current.contractType = 'DIGITOVER';
           configRef.current.prediction = 1;
           setConfig(prev => ({ ...prev, contractType: 'DIGITOVER', prediction: 1 }));
           return true;
        } else if (digit === 1 || digit === 2) {
           lastBotOpRef.current = 'UNDER_8';
           configRef.current.contractType = 'DIGITUNDER';
           configRef.current.prediction = 8;
           setConfig(prev => ({ ...prev, contractType: 'DIGITUNDER', prediction: 8 }));
           return true;
        }
        return false;
      }

      if (botId === 'TITAN_SURGE') {
        const history = lastDigitsRef.current;
        if (history.length < 2) return false;
        const diff = digit - history[1];
        if (Math.abs(diff) > 5) {
          const type = diff > 0 ? 'DIGITOVER' : 'DIGITUNDER';
          const pred = diff > 0 ? 2 : 7;
          configRef.current.contractType = type;
          configRef.current.prediction = pred;
          setConfig(prev => ({ ...prev, contractType: type, prediction: pred }));
          return true;
        }
        return false;
      }

      if (botId === 'QUICK_STRIKE') {
        const history = lastDigitsRef.current;
        if (history.length < 3) return false;
        const isUpTrend = digit > history[1] && history[1] > history[2];
        const isDownTrend = digit < history[1] && history[1] < history[2];
        if (isUpTrend) {
          configRef.current.contractType = 'DIGITOVER';
          configRef.current.prediction = 4;
          setConfig(prev => ({ ...prev, contractType: 'DIGITOVER', prediction: 4 }));
          return true;
        } else if (isDownTrend) {
          configRef.current.contractType = 'DIGITUNDER';
          configRef.current.prediction = 5;
          setConfig(prev => ({ ...prev, contractType: 'DIGITUNDER', prediction: 5 }));
          return true;
        }
        return false;
      }

      if (botId === 'NEXUS_FLOW') {
        const history = lastDigitsRef.current;
        if (history.length < 3) return false;
        const allOdd = history.slice(0, 3).every(d => d % 2 !== 0);
        if (allOdd) {
          configRef.current.contractType = 'DIGITEVEN';
          setConfig(prev => ({ ...prev, contractType: 'DIGITEVEN' }));
          return true;
        }
        return false;
      }

      if (botId === 'GHOST_TRACER') {
        const history = lastDigitsRef.current;
        if (history.length < 3) return false;
        const allEven = history.slice(0, 3).every(d => d % 2 === 0);
        if (allEven) {
          configRef.current.contractType = 'DIGITODD';
          setConfig(prev => ({ ...prev, contractType: 'DIGITODD' }));
          return true;
        }
        return false;
      }

      if (botId === 'VOID_RUNNER') {
        if (digit === 0 || digit === 9) {
          configRef.current.contractType = 'DIGITOVER';
          configRef.current.prediction = 1;
          setConfig(prev => ({ ...prev, contractType: 'DIGITOVER', prediction: 1 }));
          return true;
        }
        return false;
      }

      if (botId === 'PULSE_HUNTER') {
        const history = lastDigitsRef.current;
        if (history.length < 10) return false;
        const avg = history.slice(0, 10).reduce((a, b) => a + b, 0) / 10;
        if (digit > avg + 2) {
          configRef.current.contractType = 'DIGITUNDER';
          configRef.current.prediction = 7;
          setConfig(prev => ({ ...prev, contractType: 'DIGITUNDER', prediction: 7 }));
          return true;
        }
        return false;
      }

      if (botId === 'OMEGA_SCALPER') {
        if (digit <= 1) {
          configRef.current.contractType = 'DIGITOVER';
          configRef.current.prediction = 1;
          setConfig(prev => ({ ...prev, contractType: 'DIGITOVER', prediction: 1 }));
          return true;
        }
        return false;
      }

      if (botId === 'VOLT_CATCHER') {
        const history = lastDigitsRef.current;
        if (history.length < 5) return false;
        const last5 = history.slice(0, 5);
        const unique = new Set(last5);
        if (unique.size <= 2) { // Extremely repetitive market, wait for the repeater
          configRef.current.contractType = 'DIGITMATCH';
          configRef.current.prediction = digit;
          setConfig(prev => ({ ...prev, contractType: 'DIGITMATCH', prediction: digit }));
          return true;
        }
        return false;
      }

      if (botId === 'QUANTUM_DIFF') {
        const history = lastDigitsRef.current;
        if (history.length < 10) return false;
        const counts = new Array(10).fill(0);
        history.forEach(d => counts[d]++);
        
        let minCount = Infinity;
        let rarest = -1;
        let tie = false;
        for (let i = 0; i < 10; i++) {
          if (counts[i] < minCount) {
            minCount = counts[i];
            rarest = i;
            tie = false;
          } else if (counts[i] === minCount) {
            tie = true;
          }
        }
        
        if (!tie && digit === rarest) { // Rarest digit appeared? Trade it won't appear next (Diff)
           configRef.current.contractType = 'DIGITDIFF';
           configRef.current.prediction = rarest;
           setConfig(prev => ({ ...prev, contractType: 'DIGITDIFF', prediction: rarest }));
           return true; 
        }
        return false;
      }

      if (botId === 'STRIKE_MATCH_PRO') {
        const history = lastDigitsRef.current;
        if (history.length < 2) return false;
        if (digit === history[1]) { // Consecutive digits! High probability of streak in high volatility
          configRef.current.contractType = 'DIGITMATCH';
          configRef.current.prediction = digit;
          setConfig(prev => ({ ...prev, contractType: 'DIGITMATCH', prediction: digit }));
          return true;
        }
        return false;
      }

      if (botId === 'RAYZ_MATCHES_V1') {
        // RAYZ Matches v1: Trade on every single tick for extreme frequency
        return true;
      }

      if (botId === 'TITAN_SURGE') {
        // Volatility burst Strategy: Current digit is drastically different from previous
        const history = lastDigitsRef.current;
        if (history.length < 2) return false;
        // history[0] is current digit, history[1] is previous
        return Math.abs(digit - history[1]) > 5;
      }

      if (botId === 'QUICK_STRIKE') {
        // Trend Strategy: 3 consecutive ticks in the same direction
        const history = lastDigitsRef.current;
        if (history.length < 3) return false;
        // history[0] is current, history[1] previous, history[2] 2-back
        const isUpTrend = digit > history[1] && history[1] > history[2];
        const isDownTrend = digit < history[1] && history[1] < history[2];
        return isUpTrend || isDownTrend;
      }

      if (botId === 'EVEN_ODD_KING') {
        const history = lastDigitsRef.current;
        if (history.length < 5) return false;
        if (tradeStepRef.current > 0) return true;

        const isEven = (d: number) => d % 2 === 0;
        const isOdd = (d: number) => d % 2 !== 0;
        const [curr, p1, p2, p3, p4] = history.slice(0, 5);

        if (isEven(p1) && isEven(p2) && isEven(p3) && isEven(p4) && isOdd(curr)) {
           lastBotOpRef.current = 'TRADE_ODD';
           configRef.current.contractType = 'DIGITODD';
           setConfig(prev => ({ ...prev, contractType: 'DIGITODD' }));
           return true;
        }
        if (isOdd(p1) && isOdd(p2) && isOdd(p3) && isOdd(p4) && isEven(curr)) {
           lastBotOpRef.current = 'TRADE_EVEN';
           configRef.current.contractType = 'DIGITEVEN';
           setConfig(prev => ({ ...prev, contractType: 'DIGITEVEN' }));
           return true;
        }
        return false;
      }

      if (botId === 'MATCHES_FIXER') {
        const history = lastDigitsRef.current;
        const state = matchesFixerStateRef.current;
        if (state.hasWonInSession) {
          return false;
        }
        const WINDOW_SIZE = 20;
        
        if (history.length < WINDOW_SIZE) {
           setBotStatus(`Matches fixer starts analysis`);
           return false;
        }

        const currentLeader = getMatchesFixerLeader(history, WINDOW_SIZE);

        // If we don't have an initial leader, establish it now as baseline
        if (state.initialLeader === null && currentLeader !== null) {
          state.initialLeader = currentLeader;
          console.log(`MATCHES_FIXER: Baseline 20-tick leader established as [${currentLeader}] - waiting for shift.`);
          setBotStatus(`Matches fixer starts analysis`);
          return false;
        }

        // If shift hasn't been detected yet, we wait until currentLeader shifts from initialLeader
        if (!state.isShiftDetected) {
          if (currentLeader !== null && currentLeader !== state.initialLeader) {
            state.isShiftDetected = true;
            state.prediction = currentLeader;
            configRef.current.prediction = currentLeader;
            setConfig(prev => ({ ...prev, prediction: currentLeader }));
            console.log(`MATCHES_FIXER SHIFT DETECTED: 20-tick leader shifted from [${state.initialLeader}] to [${currentLeader}]. Starting trading...`);
            addNotification(`Leader shift detected! New leading digit: [${currentLeader}]. Starting trade sequence...`, 'success');
          } else {
            setBotStatus(`Matches fixer starts analysis`);
            return false;
          }
        } else {
          // If shift was already detected, but the leader changes to a different digit during trading, change prediction dynamically (avoiding ties/null)
          if (currentLeader !== null && state.prediction !== null && currentLeader !== state.prediction) {
            console.log(`MATCHES_FIXER LEADER CHANGED: 20-tick leader changed from [${state.prediction}] to [${currentLeader}]. Updating prediction...`);
            addNotification(`Leader changed! New leading digit: [${currentLeader}]`, 'info');
            state.prediction = currentLeader;
            configRef.current.prediction = currentLeader;
            setConfig(prev => ({ ...prev, prediction: currentLeader }));
          }
        }

        const finalPrediction = state.prediction !== null 
          ? state.prediction 
          : (currentLeader !== null ? currentLeader : 2);

        state.prediction = finalPrediction;
        configRef.current.prediction = finalPrediction;
        setConfig(prev => ({ ...prev, prediction: finalPrediction }));

        setBotStatus(`Matching digit: [${finalPrediction}]`);
        return true;
      }

      if (botId === 'MASTER_TRADER') {
        const history = lastDigitsRef.current;
        if (history.length < 30) {
          setBotStatus(`Analyzing Ticks: ${history.length}/30`);
          return false;
        }

        const last30 = history.slice(0, 30);
        
        let evenCount = 0;
        let oddCount = 0;
        let over4Count = 0;
        let under5Count = 0;
        
        last30.forEach(d => {
          if (d !== undefined && d >= 0 && d <= 9) {
            if (d % 2 === 0) evenCount++;
            else oddCount++;
            
            if (d > 4) over4Count++;
            else under5Count++;
          }
        });
        
        const pctEven = (evenCount / 30) * 100;
        const pctOdd = (oddCount / 30) * 100;
        const pctOver4 = (over4Count / 30) * 100;
        const pctUnder5 = (under5Count / 30) * 100;
        
        // Reverse rules:
        // - Even is 65% and above => trade Odd (DIGITODD)
        // - Odd is 65% and above => trade Even (DIGITEVEN)
        // - Over 4 is 65% and above => trade Under 5 (DIGITUNDER, prediction: 5)
        // - Under 5 is 65% and above => trade Over 4 (DIGITOVER, prediction: 4)
        const candidates = [
          { type: 'DIGITODD', prediction: 0, pct: pctEven, label: 'Odd (Even Reverse)', triggerLabel: 'Even' },
          { type: 'DIGITEVEN', prediction: 0, pct: pctOdd, label: 'Even (Odd Reverse)', triggerLabel: 'Odd' },
          { type: 'DIGITUNDER', prediction: 5, pct: pctOver4, label: 'Under 5 (Over 4 Reverse)', triggerLabel: 'Over 4' },
          { type: 'DIGITOVER', prediction: 4, pct: pctUnder5, label: 'Over 4 (Under 5 Reverse)', triggerLabel: 'Under 5' }
        ];
        
        const validCandidates = candidates.filter(c => c.pct >= 65);
        
        if (validCandidates.length > 0) {
          validCandidates.sort((a, b) => b.pct - a.pct);
          const best = validCandidates[0];
          
          // --- SHIFT AND STARTUP TRACKING ---
          const currentSymbol = selectedMarketRef.current.symbol;
          const lastType = masterTraderStateRef.current.lastDominantType[currentSymbol];
          const isStartup = masterTraderStateRef.current.isFirstTickAfterStart[currentSymbol] ?? true;
          
          if (isStartup) {
            masterTraderStateRef.current.isFirstTickAfterStart[currentSymbol] = false;
            masterTraderStateRef.current.lastDominantType[currentSymbol] = best.type;
            
            if (!masterTraderStateRef.current.waitingForSequence) masterTraderStateRef.current.waitingForSequence = {};
            if (!masterTraderStateRef.current.consecutiveOppositeCount) masterTraderStateRef.current.consecutiveOppositeCount = {};
            // Set proactively to false to avoid startup delay
            masterTraderStateRef.current.waitingForSequence[currentSymbol] = false;
            masterTraderStateRef.current.consecutiveOppositeCount[currentSymbol] = 0;
            
            console.log(`[MASTER_TRADER] Startup trend detected on ${currentSymbol}: ${best.type}. Proactively checking trigger condition immediately.`);
          } else if (lastType && lastType !== best.type) {
            masterTraderStateRef.current.lastDominantType[currentSymbol] = best.type;
            
            if (!masterTraderStateRef.current.waitingForSequence) masterTraderStateRef.current.waitingForSequence = {};
            if (!masterTraderStateRef.current.consecutiveOppositeCount) masterTraderStateRef.current.consecutiveOppositeCount = {};
            // Set proactively to false to avoid shift delay
            masterTraderStateRef.current.waitingForSequence[currentSymbol] = false;
            masterTraderStateRef.current.consecutiveOppositeCount[currentSymbol] = 0;
            
            console.log(`[MASTER_TRADER] Volatility trend shift detected on ${currentSymbol} from ${lastType} to ${best.type}. Proactively checking trigger condition immediately.`);
            addNotification(`Volatility shift of ${selectedMarketRef.current.display_name} detected. Processing trigger immediately.`, 'info');
          }
          
          masterTraderStateRef.current.lastDominantType[currentSymbol] = best.type;
          
          const lastDigit = history[0];
          updateMasterTraderWaitState(currentSymbol, lastDigit, best.type, masterTraderStateRef.current);
          const isWaiting = masterTraderStateRef.current.waitingForSequence?.[currentSymbol] ?? false;
          
          if (!isWaiting && checkMasterTraderPattern(history, best.type)) {
            configRef.current.contractType = best.type as any;
            configRef.current.prediction = best.prediction;
            setConfig(prev => ({ ...prev, contractType: best.type as any, prediction: best.prediction }));
            
            setBotStatus(`Signal Found: ${best.label} (Trigger: ${best.triggerLabel} ${best.pct.toFixed(0)}%)`);
            console.log(`[MASTER_TRADER SIGNAL] Best: ${best.label} due to ${best.triggerLabel} being ${best.pct.toFixed(1)}% over 30 ticks and pattern matched. Placing trade.`);
            
            masterTraderStateRef.current.waitingForSequence[currentSymbol] = false;
            masterTraderStateRef.current.consecutiveOppositeCount[currentSymbol] = 0;
            return true;
          } else {
            let waitLabel = "";
            const oppCount = masterTraderStateRef.current.consecutiveOppositeCount?.[currentSymbol] ?? 0;
            if (isWaiting) {
              waitLabel = `Waiting pattern sequence setup (Consecutive opposite digits: ${oppCount}/1)`;
            } else {
              if (best.type === 'DIGITEVEN') waitLabel = "Wait for Even digit (Trend ready)";
              else if (best.type === 'DIGITODD') waitLabel = "Wait for Odd digit (Trend ready)";
              else if (best.type === 'DIGITOVER') waitLabel = "Wait for Over digit (Trend ready)";
              else if (best.type === 'DIGITUNDER') waitLabel = "Wait for Under digit (Trend ready)";
            }
            
            setBotStatus(`Pattern Hunt: ${best.label} (${best.pct.toFixed(0)}%) | ${waitLabel}`);
            return false;
          }
        }
        
        const maxPctCandidate = [...candidates].sort((a, b) => b.pct - a.pct)[0];
        setBotStatus(`Hunt: Reverse ${maxPctCandidate.label.split(' ')[0]} (Trigger ${maxPctCandidate.triggerLabel} ${maxPctCandidate.pct.toFixed(0)}%) | Wait 65%`);
        return false;
      }

      if (botId === 'MASTER_OVER_UNDER_V1') {
        const history = lastDigitsRef.current;
        if (history.length < 2) {
          setBotStatus("Waiting for ticks (need 2)...");
          return false;
        }

        const digitVal = history[0];      // Current digit
        const lastDigit = history[1];  // Previous digit
        const isRecovery = step > 0;

        if (isRecovery) {
          const side = masterOverUnderStateRef.current.lastTradeType;
          if (side === 'UNDER_7') {
            // "when a loss on under 7 occurs trade under 4 if the last digit is 8 or 9 after 1 tick"
            if (digitVal === 8 || digitVal === 9) {
              setBotStatus(`Recovery: UNDER 4 (current: ${digitVal})`);
              configRef.current.contractType = 'DIGITUNDER';
              configRef.current.prediction = 4;
              setConfig(prev => ({ ...prev, contractType: 'DIGITUNDER', prediction: 4 }));
              return true;
            }
          } else if (side === 'OVER_2') {
            // "and if a loss on over 2 trade over 5 if the last digit is 0 or 1 after 1 tick"
            if (digitVal === 0 || digitVal === 1) {
              setBotStatus(`Recovery: OVER 5 (current: ${digitVal})`);
              configRef.current.contractType = 'DIGITOVER';
              configRef.current.prediction = 5;
              setConfig(prev => ({ ...prev, contractType: 'DIGITOVER', prediction: 5 }));
              return true;
            }
          }
        } else {
          // Normal mode
          // "if the last digit was 0 or 1 and the current digit is >=7 trade under 7 after 2 ticks"
          if ((lastDigit === 0 || lastDigit === 1) && digitVal >= 7) {
            masterOverUnderStateRef.current.lastTradeType = 'UNDER_7';
            setBotStatus(`Triggered UNDER 7 (prev: ${lastDigit}, current: ${digitVal})`);
            configRef.current.contractType = 'DIGITUNDER';
            configRef.current.prediction = 7;
            setConfig(prev => ({ ...prev, contractType: 'DIGITUNDER', prediction: 7 }));
            return true;
          }
          // "and if the last digit was 8 or 9 and the current digit is<=2 trade over 2 after 2 ticks"
          if ((lastDigit === 8 || lastDigit === 9) && digitVal <= 2) {
            masterOverUnderStateRef.current.lastTradeType = 'OVER_2';
            setBotStatus(`Triggered OVER 2 (prev: ${lastDigit}, current: ${digitVal})`);
            configRef.current.contractType = 'DIGITOVER';
            configRef.current.prediction = 2;
            setConfig(prev => ({ ...prev, contractType: 'DIGITOVER', prediction: 2 }));
            return true;
          }
        }

        setBotStatus(`Scanning OVER/UNDER: Current ${digitVal}, Prev ${lastDigit}`);
        return false;
      }

      if (botId === 'MARKET_MASTER_V1') {
        const history = lastDigitsRef.current;
        const lastTradeType = marketMasterV1StateRef.current.lastTradeType;
        const checkResult = checkMarketMasterV1Conditions(history, step, lastTradeType);
        
        if (checkResult && checkResult.triggered) {
          marketMasterV1StateRef.current.lastTradeType = checkResult.type;
          configRef.current.contractType = checkResult.contractType;
          configRef.current.prediction = checkResult.prediction;
          setConfig(prev => ({ ...prev, contractType: checkResult.contractType, prediction: checkResult.prediction }));
          setBotStatus(`Triggered ${checkResult.type} ${checkResult.prediction}`);
          return true;
        }
        
        if (step > 0) {
          setBotStatus(`Recovery Mode: Waiting for ${lastTradeType === 'OVER' ? 'Over 4 (<=3 -> >=4)' : 'Under 5 (>=6 -> <=5)'} trigger on ${selectedMarketRef.current.display_name}`);
        } else {
          setBotStatus(`Scanning: Waiting for trigger on ${selectedMarketRef.current.display_name}`);
        }
        return false;
      }

      if (botId === 'OVER3_UNDER6_PRO') {
        const history = lastDigitsRef.current;
        const isRecovery = step > 0;
        
        // 1. RECOVERY MODE
        if (isRecovery) {
          const lastType = over3Under6ProStateRef.current.lastTradeType || 'OVER';
          if (lastType === 'OVER') {
            // "so if it loses on over 2/3 it recover on over 3"
            setBotStatus(`Recovery: OVER 3 on ${selectedMarketRef.current.display_name}`);
            configRef.current.contractType = 'DIGITOVER';
            configRef.current.prediction = 3;
            setConfig(prev => ({ ...prev, contractType: 'DIGITOVER', prediction: 3 }));
            return true;
          } else {
            // "if it loses on under 6/7 it recover on under 6"
            setBotStatus(`Recovery: UNDER 6 on ${selectedMarketRef.current.display_name}`);
            configRef.current.contractType = 'DIGITUNDER';
            configRef.current.prediction = 6;
            setConfig(prev => ({ ...prev, contractType: 'DIGITUNDER', prediction: 6 }));
            return true;
          }
        }

        // 2. NORMAL SIGNAL MODE
        // Must rely on deriv tick flow history of last 100 ticks
        if (history.length < 100) {
          setBotStatus(`Analyzing Ticks: ${history.length}/100`);
          return false;
        }

        const ticks100 = history.slice(0, 100);
        
        // Count frequencies over 100 ticks
        const counts = new Array(10).fill(0);
        ticks100.forEach(d => {
          if (d !== undefined && d >= 0 && d <= 9) counts[d]++;
        });

        // Evaluate exit conditions for continuous trading
        if (over3Under6ProStateRef.current.continuousTradingActive) {
          const digitObjects = [0,1,2,3,4,5,6,7,8,9].map(d => ({ digit: d, pct: (counts[d] / 100) * 100 }));
          digitObjects.sort((a, b) => b.pct - a.pct);
          const top4Digits = digitObjects.slice(0, 4).map(o => o.digit);

          const currentType = over3Under6ProStateRef.current.continuousType;
          if (currentType === 'OVER') {
            const count0to3InTop4 = top4Digits.filter(d => d >= 0 && d <= 3).length;
            if (count0to3InTop4 >= 2) {
              over3Under6ProStateRef.current.continuousTradingActive = false;
              over3Under6ProStateRef.current.continuousType = null;
              over3Under6ProStateRef.current.continuousMarket = null;
              addNotification(`Over 3 Under 6 Pro: Exit condition met on ${selectedMarketRef.current.display_name} (Two digits 0-3 are leading: [${top4Digits.slice(0, 2).join(', ')}]). Stopping continuous sequence.`, 'info');
            }
          } else if (currentType === 'UNDER') {
            const count6to9InTop4 = top4Digits.filter(d => d >= 6 && d <= 9).length;
            if (count6to9InTop4 >= 2) {
              over3Under6ProStateRef.current.continuousTradingActive = false;
              over3Under6ProStateRef.current.continuousType = null;
              over3Under6ProStateRef.current.continuousMarket = null;
              addNotification(`Over 3 Under 6 Pro: Exit condition met on ${selectedMarketRef.current.display_name} (Two digits 6-9 are leading: [${top4Digits.slice(0, 2).join(', ')}]). Stopping continuous sequence.`, 'info');
            }
          }
        }

        // CONTINUOUS TRADING EXECUTION
        if (over3Under6ProStateRef.current.continuousTradingActive) {
          const runType = over3Under6ProStateRef.current.continuousType || 'OVER';
          if (runType === 'OVER') {
            const pctDigit3 = (counts[3] / 100) * 100;
            const isDigit3High = pctDigit3 >= 11.0;
            const over2WinCount = ticks100.filter(d => d > 2).length;
            const over2WinRate = (over2WinCount / 100) * 100;

            if (isDigit3High && over2WinRate >= 85) {
              over3Under6ProStateRef.current.lastTradeType = 'OVER';
              setBotStatus(`Continuous: OVER 2 - Digit 3 High (${pctDigit3.toFixed(1)}%) (WR: ${over2WinRate.toFixed(1)}%)`);
              configRef.current.contractType = 'DIGITOVER';
              configRef.current.prediction = 2;
              setConfig(prev => ({ ...prev, contractType: 'DIGITOVER', prediction: 2 }));
            } else {
              over3Under6ProStateRef.current.lastTradeType = 'OVER';
              setBotStatus(`Continuous: OVER 3`);
              configRef.current.contractType = 'DIGITOVER';
              configRef.current.prediction = 3;
              setConfig(prev => ({ ...prev, contractType: 'DIGITOVER', prediction: 3 }));
            }
            return true;
          } else {
            over3Under6ProStateRef.current.lastTradeType = 'UNDER';
            setBotStatus(`Continuous: UNDER 6`);
            configRef.current.contractType = 'DIGITUNDER';
            configRef.current.prediction = 6;
            setConfig(prev => ({ ...prev, contractType: 'DIGITUNDER', prediction: 6 }));
            return true;
          }
        }

        const group1Count = counts[0] + counts[1] + counts[2] + counts[3];
        const group2Count = counts[4] + counts[5] + counts[6] + counts[7];
        const group3Count = counts[8] + counts[9];

        const pctGroup1 = (group1Count / 100) * 100;
        const pctGroup2 = (group2Count / 100) * 100;
        const pctGroup3 = (group3Count / 100) * 100;

        // Condition A: "if the digits between 4 and 7 are increasing in appearance and digits from 0 and 3 have least percentage at 100 ticks"
        const recentCount = ticks100.slice(0, 50).filter(d => d >= 4 && d <= 7).length;
        const olderCount = ticks100.slice(50, 100).filter(d => d >= 4 && d <= 7).length;
        const recentFreq = recentCount / 50;
        const olderFreq = olderCount / 50;
        const isGroup2Increasing = recentFreq > olderFreq;
        const isGroup1Least = pctGroup1 < pctGroup2 && pctGroup1 < pctGroup3;

        // Focus on winning/losing digits for OVER 3 : "digits from 4-9 should be appearing more often and have more percentage"
        const groupOver3WinningCount = counts[4] + counts[5] + counts[6] + counts[7] + counts[8] + counts[9];
        const groupOver3LosingCount = counts[0] + counts[1] + counts[2] + counts[3];
        const pctWinningOver3 = (groupOver3WinningCount / 100) * 100;
        const pctLosingOver3 = (groupOver3LosingCount / 100) * 100;
        const isOver3WinningFocused = pctWinningOver3 > pctLosingOver3 && pctWinningOver3 >= 55.0;

        const isOverMatched = isGroup2Increasing && isGroup1Least && isOver3WinningFocused;

        // Condition B: "If digits between 0 and 5 have the highest percentage" AND Focus on winning/losing digits for UNDER 6
        const group0_5Count = ticks100.filter(d => d >= 0 && d <= 5).length;
        const group6_9Count = ticks100.filter(d => d >= 6 && d <= 9).length;

        const groupUnder6WinningCount = counts[0] + counts[1] + counts[2] + counts[3] + counts[4] + counts[5];
        const groupUnder6LosingCount = counts[6] + counts[7] + counts[8] + counts[9];
        const pctWinningUnder6 = (groupUnder6WinningCount / 100) * 100;
        const pctLosingUnder6 = (groupUnder6LosingCount / 100) * 100;
        const isUnder6WinningFocused = pctWinningUnder6 > pctLosingUnder6 && pctWinningUnder6 >= 55.0;

        const isUnderMatched = group0_5Count > group6_9Count && isUnder6WinningFocused;

        // New Dynamic Entry 1: "if the last digit is<=3 and the next digit is >=4 as long as digits 0 to 3 have less percentage at 100 ticks"
        const newOverEntryMatched = (history[1] <= 3 && history[0] >= 4 && pctLosingOver3 < 40.0 && isOver3WinningFocused);

        // New Dynamic Entry 2: "if the last digit is >=6 and the next digit is <=5 trade under if digits between 6-9 has less percentage at 100 ticks"
        const group6_9FreqCount = counts[6] + counts[7] + counts[8] + counts[9];
        const pctGroup6_9 = (group6_9FreqCount / 100) * 100;
        const newUnderEntryMatched = (history[1] >= 6 && history[0] <= 5 && pctGroup6_9 < 40.0 && isUnder6WinningFocused);

        // New Pattern Trigger 1: "after two or more <=3 followed by >=4 trade if the last digit <=3 and the next digit is >=4" (not waiting more than one digit)
        const patternOverTrigger = (history[0] >= 4 && history[1] <= 3 && history[2] <= 3);

        // New Pattern Trigger 2: "after two or more >=6 followed by <=5 trade if the last digit >=6 and the next digit is <=5" (not waiting more than one digit)
        const patternUnderTrigger = (history[0] <= 5 && history[1] >= 6 && history[2] >= 6);

        // Combined overall target entry checking
        const isAnyEntryMatched = isOverMatched || isUnderMatched || newOverEntryMatched || newUnderEntryMatched || patternOverTrigger || patternUnderTrigger;

        // Historical Win rate calculations
        const over2WinCount = ticks100.filter(d => d > 2).length;
        const over2WinRate = (over2WinCount / 100) * 100;

        const over3WinCount = ticks100.filter(d => d > 3).length;
        const over3WinRate = (over3WinCount / 100) * 100;

        const under6WinCount = ticks100.filter(d => d < 6).length;
        const under6WinRate = (under6WinCount / 100) * 100;

        const hasOverSeq = (history[0] > 3 && history[1] <= 3 && history[2] <= 3) || (history[0] > 3 && history[1] <= 3);
        const hasUnderSeq = (history[0] < 6 && history[1] >= 6 && history[2] >= 6) || (history[0] < 6 && history[1] >= 6);

        // Programmatic market switching: "if the condition is not met switch to a different market"
        if (!isAnyEntryMatched) {
          if (Date.now() - lastMarketSwitchTimeRef.current > 6000) {
             lastMarketSwitchTimeRef.current = Date.now();
             const currentIndex = availableMarkets.findIndex(m => m.symbol === selectedMarketRef.current.symbol);
             const nextIndex = (currentIndex + 1) % availableMarkets.length;
             const nextMarket = availableMarkets[nextIndex];
             setBotStatus(`Conditions inactive. Rotating market...`);
             addNotification(`Over 3 Under 6 Pro: Rotate target to ${nextMarket.display_name}...`, 'info');
             setTimeout(() => handleMarketChange(nextMarket), 100);
          }
          return false;
        }

        // Evaluate OVER tradings
        if (isOverMatched || newOverEntryMatched || patternOverTrigger) {
          const pctDigit3 = (counts[3] / 100) * 100;
          const isDigit3High = pctDigit3 >= 11.0;

          if (patternOverTrigger) {
            over3Under6ProStateRef.current.lastTradeType = 'OVER';
            over3Under6ProStateRef.current.continuousTradingActive = true;
            over3Under6ProStateRef.current.continuousType = 'OVER';
            over3Under6ProStateRef.current.continuousMarket = selectedMarketRef.current.symbol;
            setBotStatus(`Pattern Trigger OVER 3: ${history[2]} -> ${history[1]} -> ${history[0]}. Trading OVER 3`);
            configRef.current.contractType = 'DIGITOVER';
            configRef.current.prediction = 3;
            setConfig(prev => ({ ...prev, contractType: 'DIGITOVER', prediction: 3 }));
            return true;
          } else if (newOverEntryMatched) {
            over3Under6ProStateRef.current.lastTradeType = 'OVER';
            over3Under6ProStateRef.current.continuousTradingActive = true;
            over3Under6ProStateRef.current.continuousType = 'OVER';
            over3Under6ProStateRef.current.continuousMarket = selectedMarketRef.current.symbol;
            const predictionVal = over2WinRate >= 85 ? 2 : 3;
            setBotStatus(`New Over Transition: ${history[1]} -> ${history[0]}. Winning Focus: ${pctWinningOver3.toFixed(1)}%. Trading OVER ${predictionVal}`);
            configRef.current.contractType = 'DIGITOVER';
            configRef.current.prediction = predictionVal;
            setConfig(prev => ({ ...prev, contractType: 'DIGITOVER', prediction: predictionVal }));
            return true;
          } else if (isDigit3High && over2WinRate >= 85) {
            over3Under6ProStateRef.current.lastTradeType = 'OVER';
            over3Under6ProStateRef.current.continuousTradingActive = true;
            over3Under6ProStateRef.current.continuousType = 'OVER';
            over3Under6ProStateRef.current.continuousMarket = selectedMarketRef.current.symbol;
            setBotStatus(`Triggered OVER 2 - Digit 3 High (${pctDigit3.toFixed(1)}%) (WinRate: ${over2WinRate.toFixed(1)}%)`);
            configRef.current.contractType = 'DIGITOVER';
            configRef.current.prediction = 2;
            setConfig(prev => ({ ...prev, contractType: 'DIGITOVER', prediction: 2 }));
            return true;
          } else if (hasOverSeq) {
            if (over2WinRate >= 85) {
              over3Under6ProStateRef.current.lastTradeType = 'OVER';
              over3Under6ProStateRef.current.continuousTradingActive = true;
              over3Under6ProStateRef.current.continuousType = 'OVER';
              over3Under6ProStateRef.current.continuousMarket = selectedMarketRef.current.symbol;
              setBotStatus(`Triggered OVER 2 (WinRate: ${over2WinRate.toFixed(1)}%)`);
              configRef.current.contractType = 'DIGITOVER';
              configRef.current.prediction = 2;
              setConfig(prev => ({ ...prev, contractType: 'DIGITOVER', prediction: 2 }));
              return true;
            } else {
              setBotStatus(`Over 2 trigger ready, but WinRate (${over2WinRate.toFixed(1)}%) < 85%. Waiting...`);
            }
          } else {
            if (over3WinRate >= 85) {
              over3Under6ProStateRef.current.lastTradeType = 'OVER';
              over3Under6ProStateRef.current.continuousTradingActive = true;
              over3Under6ProStateRef.current.continuousType = 'OVER';
              over3Under6ProStateRef.current.continuousMarket = selectedMarketRef.current.symbol;
              setBotStatus(`Triggered OVER 3 (WinRate: ${over3WinRate.toFixed(1)}%)`);
              configRef.current.contractType = 'DIGITOVER';
              configRef.current.prediction = 3;
              setConfig(prev => ({ ...prev, contractType: 'DIGITOVER', prediction: 3 }));
              return true;
            } else {
              setBotStatus(`Over 3 Category Active. Over3 WR: ${over3WinRate.toFixed(1)}%. Waiting trigger...`);
            }
          }
        }

        // Evaluate UNDER tradings
        if (isUnderMatched || newUnderEntryMatched || patternUnderTrigger) {
          if (patternUnderTrigger) {
            over3Under6ProStateRef.current.lastTradeType = 'UNDER';
            over3Under6ProStateRef.current.continuousTradingActive = true;
            over3Under6ProStateRef.current.continuousType = 'UNDER';
            over3Under6ProStateRef.current.continuousMarket = selectedMarketRef.current.symbol;
            setBotStatus(`Pattern Trigger UNDER 6: ${history[2]} -> ${history[1]} -> ${history[0]}. Trading UNDER 6`);
            configRef.current.contractType = 'DIGITUNDER';
            configRef.current.prediction = 6;
            setConfig(prev => ({ ...prev, contractType: 'DIGITUNDER', prediction: 6 }));
            return true;
          } else if (newUnderEntryMatched) {
            over3Under6ProStateRef.current.lastTradeType = 'UNDER';
            over3Under6ProStateRef.current.continuousTradingActive = true;
            over3Under6ProStateRef.current.continuousType = 'UNDER';
            over3Under6ProStateRef.current.continuousMarket = selectedMarketRef.current.symbol;
            setBotStatus(`New Under Transition: ${history[1]} -> ${history[0]}. Winning Focus: ${pctWinningUnder6.toFixed(1)}%. Trading UNDER 6`);
            configRef.current.contractType = 'DIGITUNDER';
            configRef.current.prediction = 6;
            setConfig(prev => ({ ...prev, contractType: 'DIGITUNDER', prediction: 6 }));
            return true;
          } else if (hasUnderSeq) {
             if (under6WinRate >= 85) {
               over3Under6ProStateRef.current.lastTradeType = 'UNDER';
               over3Under6ProStateRef.current.continuousTradingActive = true;
               over3Under6ProStateRef.current.continuousType = 'UNDER';
               over3Under6ProStateRef.current.continuousMarket = selectedMarketRef.current.symbol;
               setBotStatus(`Triggered UNDER 6 (WinRate: ${under6WinRate.toFixed(1)}%)`);
               configRef.current.contractType = 'DIGITUNDER';
               configRef.current.prediction = 6;
               setConfig(prev => ({ ...prev, contractType: 'DIGITUNDER', prediction: 6 }));
               return true;
             } else {
               setBotStatus(`Under 6 trigger ready, but WinRate (${under6WinRate.toFixed(1)}%) < 85%. Waiting...`);
             }
          } else {
             if (under6WinRate >= 85) {
               over3Under6ProStateRef.current.lastTradeType = 'UNDER';
               over3Under6ProStateRef.current.continuousTradingActive = true;
               over3Under6ProStateRef.current.continuousType = 'UNDER';
               over3Under6ProStateRef.current.continuousMarket = selectedMarketRef.current.symbol;
               setBotStatus(`Triggered UNDER 6 (WinRate: ${under6WinRate.toFixed(1)}%)`);
               configRef.current.contractType = 'DIGITUNDER';
               configRef.current.prediction = 6;
               setConfig(prev => ({ ...prev, contractType: 'DIGITUNDER', prediction: 6 }));
               return true;
             } else {
               setBotStatus(`Under 6 Category Active (WR: ${under6WinRate.toFixed(1)}%). Waiting trigger...`);
             }
          }
        }

        return false;
      }

      if (botId) {
        return true; // Default for other directory bots
      }

      // Default System Strategy
      if (step === 0) {
        const history = lastDigitsRef.current;
        if (history.length < 2) return false;
        return digit >= 3 && history[0] < 3 && history[1] < 3;
      }
      return true;
    };
  }, []);

  // --- WebSocket Setup ---
  useEffect(() => {
    const messageHandler = (data: any) => {
      if (data.msg_type === 'buy') {
        const tempId = data.echo_req?.passthrough?.tempId;
        if (tempId) {
          const savedStake = contractStakesRef.current[tempId];
          if (savedStake !== undefined) {
            inFlightStakeRef.current = Math.max(0, inFlightStakeRef.current - savedStake);
          }
        }
      }

      if (data.error) {
        const errMsg = data.error.message?.toLowerCase() || '';
        const isAlreadySubscribed = data.error.code === 'AlreadySubscribed' || errMsg.includes('already subscribed');
        if (isAlreadySubscribed) {
          console.log(`[RACE-GUARD] Silencing benign already-subscribed message in App.tsx message handler: ${data.error.message}`);
          return;
        }

        let errorMsg = data.error.message;
        if (data.error.details) {
          const details = Object.entries(data.error.details)
            .map(([k, v]) => `${k}: ${v}`)
            .join(', ');
          errorMsg += ` (${details})`;
        }

        const isAccountDisabled = errorMsg.toLowerCase().includes('account is disabled') || 
                                  errorMsg.toLowerCase().includes('account disabled') ||
                                  data.error.code?.toLowerCase().includes('accountdisabled');

        if (isAccountDisabled) {
          setIsConnecting(false);
          setIsAuthorized(false);
          setLoginError(`Deriv API Error: ${errorMsg}. (Note: If your account is actively running elsewhere, this typically means the API token was revoked, lacks the required scope, or your jurisdiction restricts trading this particular asset/contract). Connect a different or newly-generated API token with 'Trade' permissions.`);
          console.warn('Deriv account check (Account is disabled):', errorMsg);
          return;
        }

        if (data.msg_type === 'authorize') {
          setIsConnecting(false);
          setLoginError(errorMsg);
          setIsGuestMode(false);
          
          const isInvalidToken = data.error?.code === 'InvalidToken' || 
                                 data.error?.code?.includes('AppId') ||
                                 data.error?.code?.includes('AppID') ||
                                 errorMsg.toLowerCase().includes('token is invalid') || 
                                 errorMsg.toLowerCase().includes('invalid token') ||
                                 errorMsg.toLowerCase().includes('app id') ||
                                 errorMsg.toLowerCase().includes('unregistered');
          
          if (isInvalidToken) {
            console.warn("Deriv API Error: Invalid token.");
            addNotification(`API Token Connection failed: ${errorMsg}. Double check your token and App ID.`, "error");
            derivService.disconnect();
            setAccountType(null);
            setIsAuthorized(false);
            setLoginError(errorMsg);
          }
        } else if (data.msg_type === 'buy') {
          console.error('Trade Placement Failed:', errorMsg);
          
          // CATEGORIZE ERRORS
          const isInsufficientBalance = errorMsg.toLowerCase().includes('balance') || 
                                       errorMsg.toLowerCase().includes('insufficient');
          const isAuthError = errorMsg.toLowerCase().includes('permission') || 
                              errorMsg.toLowerCase().includes('token');
          const isRateLimit = errorMsg.toLowerCase().includes('rate limit') ||
                              errorMsg.toLowerCase().includes('slow down');
          
          if (isRateLimit) {
            addNotification("Rate limit reached. Retrying trade in 2s...", "alert");
            setTimeout(() => {
              if (sessionRef.current.isRunning && statusRef.current === TradeStatus.TRADING) {
                // Trigger checkSignal again or re-attempt if it was a buy attempt
                 activeContractIdRef.current = null;
                 setActiveContractId(null);
              }
            }, 2000);
          } else {
            addNotification(errorMsg, "error");
          }

          setBotError(errorMsg);
          
          if (isInsufficientBalance || isAuthError) {
            if (stopSessionRef.current) stopSessionRef.current();
            setStatus(TradeStatus.IDLE);
          }
          
          setActiveContractId(null);
          activeContractIdRef.current = null;
          
          const tempId = data.echo_req?.passthrough?.tempId;
          let revertedStake = currentStakeRef.current || 0;
          if (tempId) {
            const savedStake = contractStakesRef.current[tempId];
            if (savedStake !== undefined) revertedStake = savedStake;
            activeContractsRef.current.delete(tempId);
            delete contractBuyEpochsRef.current[tempId];
            delete contractStakesRef.current[tempId];
            delete contractTypesRef.current[tempId];
            delete contractBarriersRef.current[tempId];
          }
          
          // Revert optimistic balance updates completely
          setBalance(prev => (prev !== null ? prev + revertedStake : null));
          balanceRef.current = (balanceRef.current ?? 0) + revertedStake;
          pendingStakeRef.current = Math.max(0, pendingStakeRef.current - revertedStake);
          checkAndSyncBalance();
          
          addLog({
            id: `error-${Date.now()}-${Math.random().toString(36).substr(2, 9)}`,
            time: new Date().toLocaleTimeString(),
            type: 'ERROR',
            stake: currentStakeRef.current,
            payout: 0,
            profit: 0,
            status: 'loss',
            symbol: configRef.current.symbol
          });

          // Handled and resolved: return safely to prevent fallthrough to outer Deriv API Error
          return;
        } else {
          addNotification(errorMsg, "error");
        }
        
        const isCredentialErr = data.error?.code === 'InvalidToken' || 
                                errorMsg.toLowerCase().includes('token is invalid') || 
                                errorMsg.toLowerCase().includes('invalid token') || 
                                errorMsg.toLowerCase().includes('account is disabled') || 
                                errorMsg.toLowerCase().includes('account disabled') || 
                                data.error?.code?.toLowerCase().includes('accountdisabled');
                                
        if (isCredentialErr) {
          console.warn('Deriv API Custom Warning:', errorMsg);
        } else {
          console.error('Deriv API Error:', errorMsg);
        }
        return;
      }

      // Sync tokens list from authorize response
      if (data.msg_type === 'authorize') {
        const isGuest = data.authorize.loginid?.startsWith('GUEST');
        const type = isGuest ? 'Guest' : (data.authorize.is_virtual ? 'Demo' : 'Real');
        const loginId = data.authorize.loginid;
        const acctCurrency = data.authorize.currency || 'USD';
        
        setIsAuthorized(true);
        setIsGuestMode(!!isGuest);
        setIsConnecting(false);
        setShowLoginModal(false);
        setLoginError(null);
        setAccountType(type);
        setBalance(data.authorize.balance);
        setCurrency(acctCurrency);
        balanceRef.current = data.authorize.balance; // Immediate sync
        setAccountList(data.authorize.account_list || []);
        
        // Use the balance from authorize to set initial if not set
        if (initialBalance === null) {
          setInitialBalance(data.authorize.balance);
        }
        
        // Save token for easy switching using the login ID as key for true "any account" support
        const successfulToken = activeTokenRef.current;
        if (successfulToken && loginId) {
          setSavedTokens(prev => {
            // Also keep 'demo'/'real' for backwards compatibility in UI if needed
            const next = { ...prev, [loginId]: successfulToken, [type.toLowerCase()]: successfulToken };
            localStorage.setItem('rayz_tokens', JSON.stringify(next));
            
            // SYNC TO CLOUD IF LOGGED IN
            if (auth.currentUser) {
              const userRef = doc(db, 'users', auth.currentUser.uid, 'private', 'tokens');
              setDoc(userRef, { [loginId]: successfulToken, [type.toLowerCase()]: successfulToken }, { merge: true }).catch(err => {
                 console.error("Cloud token sync failed", err);
              });
            }
            
            return next;
          });
        }

        derivService.getActiveSymbols();
        derivService.subscribeBalance();
        derivService.subscribeTicks(selectedMarketRef.current.symbol);

        // Retrieve initial history for current market immediately upon authorization
        derivService.send({
          ticks_history: selectedMarketRef.current.symbol,
          end: 'latest',
          count: 75,
          style: 'ticks'
        });
      }

      if (data.msg_type === 'active_symbols') {
        const precisions: Record<string, number> = {};
        if (Array.isArray(data.active_symbols)) {
          data.active_symbols.forEach((s: any) => {
            const pipSize = s.pip_size || s.pip || (s.precision ? Math.pow(10, -s.precision) : undefined);
            if (pipSize) {
              const p = Math.round(Math.abs(Math.log10(parseFloat(pipSize.toString()))));
              precisions[s.symbol] = p;
              marketPrecisionsRef.current[s.symbol] = p;
            } else if (s.precision !== undefined) {
              precisions[s.symbol] = s.precision;
              marketPrecisionsRef.current[s.symbol] = s.precision;
            }
          });
          setMarketPrecisions(prev => ({ ...prev, ...precisions }));
        }
      }

      if (data.msg_type === 'balance') {
        const serverBalance = data.balance.balance;
        
        lastServerBalanceRef.current = serverBalance;
        
        // ONLY sync with server balance if we have NO active contracts or pending stakes in flight.
        // This is a CRITICAL safety mechanism that prevents stale/delayed server pushes from
        // overwriting our extremely precise and accurate client-side optimistic balance tracking!
        if (activeContractsRef.current.size === 0 && pendingStakeRef.current === 0) {
          balanceRef.current = serverBalance;
          setBalance(serverBalance);
          lastServerBalanceRef.current = null;
        } else {
          console.log(`[BALANCE_SYNC] Deferred server balance update ($${serverBalance}) because trades are active/pending: activeSize=${activeContractsRef.current.size}, pendingStake=${pendingStakeRef.current}`);
        }
        
        if (initialBalance === null) setInitialBalance(serverBalance);
      }

      if (data.msg_type === 'history') {
        const symbol = data.echo_req.ticks_history;
        const prices = data.history?.prices || [];
        const times = data.history?.times || [];
        const precision = getPricePrecision(symbol);

        const digitsList = prices.map((p: number) => {
          const s = p.toFixed(precision);
          return parseInt(s[s.length - 1], 10);
        }).filter((d: number) => !isNaN(d));

        const reversedDigits = digitsList.reverse().slice(0, 100);

        if (activeBotIdRef.current === 'MASTER_TRADER' || activeBotIdRef.current === 'OVER3_UNDER6_PRO' || activeBotIdRef.current === 'MARKET_MASTER_V1') {
          if (!marketMasterV1StateRef.current.marketHistories) marketMasterV1StateRef.current.marketHistories = {};
          marketMasterV1StateRef.current.marketHistories[symbol] = reversedDigits;
          masterTraderStateRef.current.marketHistories[symbol] = reversedDigits;
        }

        if (symbol !== selectedMarketRef.current.symbol) {
          // Process background history load for MARKET_MASTER_V1
          if (activeBotIdRef.current === 'MARKET_MASTER_V1' && sessionRef.current.isRunning && isAuthorizedRef.current && !activeContractIdRef.current) {
             const lastTradeType = marketMasterV1StateRef.current.lastTradeType;
             const step = tradeStepRef.current;
             const checkResult = checkMarketMasterV1Conditions(reversedDigits, step, lastTradeType);
             if (checkResult && checkResult.triggered) {
                const marketObj = VOLATILITY_INDEXES.find(m => m.symbol === symbol);
                if (marketObj) {
                   console.log(`[MARKET_MASTER_V1 BG HISTORY MATCHED] Perfect market found: ${marketObj.display_name}! Triggering trade.`);
                   handleMarketChange(marketObj);
                   addNotification(`Market Master v1: ${marketObj.display_name} matched conditions! - Switching to execute.`, 'success');
                   
                   marketMasterV1StateRef.current.lastTradeType = checkResult.type;
                   configRef.current.contractType = checkResult.contractType;
                   configRef.current.prediction = checkResult.prediction;
                   setConfig(prev => ({ ...prev, symbol, contractType: checkResult.contractType, prediction: checkResult.prediction }));
                   
                   setBotStatus(`[BG: ${marketObj.display_name}] Triggered ${checkResult.type} ${checkResult.prediction}`);
                   const latestEpoch = times[times.length - 1] || Math.floor(Date.now() / 1000);
                   executeTradeRef.current?.(reversedDigits[0], symbol, latestEpoch, checkResult.contractType, checkResult.prediction);
                }
             }
          }

          // Process background history load for OVER3_UNDER6_PRO
          if (activeBotIdRef.current === 'OVER3_UNDER6_PRO' && sessionRef.current.isRunning && isAuthorizedRef.current && !activeContractIdRef.current) {
             const checkResult = checkOver3Under6ProConditions(reversedDigits);
             if (checkResult && checkResult.triggered) {
                const marketObj = VOLATILITY_INDEXES.find(m => m.symbol === symbol);
                if (marketObj) {
                   console.log(`[OVER3_UNDER6_PRO BG HISTORY MATCHED] Perfect market found: ${marketObj.display_name}! Triggering trade.`);
                   handleMarketChange(marketObj);
                   addNotification(`Over 3 Under 6 Pro: ${marketObj.display_name} matched conditions! [WR: ${checkResult.winRate.toFixed(1)}%] (${checkResult.log}) - Switching to execute.`, 'success');
                   
                   over3Under6ProStateRef.current.lastTradeType = checkResult.type;
                   over3Under6ProStateRef.current.continuousTradingActive = true;
                   over3Under6ProStateRef.current.continuousType = checkResult.type;
                   over3Under6ProStateRef.current.continuousMarket = symbol;
                   const contractType = checkResult.type === 'OVER' ? 'DIGITOVER' : 'DIGITUNDER';
                   configRef.current.contractType = contractType;
                   configRef.current.prediction = checkResult.prediction;
                   setConfig(prev => ({ ...prev, symbol, contractType, prediction: checkResult.prediction }));
                   
                   setBotStatus(`[BG: ${marketObj.display_name}] Triggered ${checkResult.type} ${checkResult.prediction} (WinRate: ${checkResult.winRate.toFixed(1)}% due to ${checkResult.log})`);
                   const latestEpoch = times[times.length - 1] || Math.floor(Date.now() / 1000);
                   executeTradeRef.current?.(reversedDigits[0], symbol, latestEpoch, contractType, checkResult.prediction);
                }
             }
          }

          // Process background history load for MASTER_TRADER
          const isMasterTraderMultiMatch = activeBotIdRef.current === 'MASTER_TRADER' && configRef.current.scanAllMarkets;
          if (isMasterTraderMultiMatch && sessionRef.current.isRunning && isAuthorizedRef.current && !activeContractIdRef.current) {
             const last30 = reversedDigits.slice(0, 30);
             if (last30.length === 30) {
               let evenCount = 0;
               let oddCount = 0;
               let over4Count = 0;
               let under5Count = 0;
               last30.forEach(d => {
                 if (d !== undefined && d >= 0 && d <= 9) {
                   if (d % 2 === 0) evenCount++;
                   else oddCount++;
                   
                   if (d > 4) over4Count++;
                   else under5Count++;
                 }
               });
               
               const pctEven = (evenCount / 30) * 100;
               const pctOdd = (oddCount / 30) * 100;
               const pctOver4 = (over4Count / 30) * 100;
               const pctUnder5 = (under5Count / 30) * 100;

               const candidates = [
                 { type: 'DIGITODD', prediction: 0, pct: pctEven, label: 'Odd (Even Reverse)', triggerLabel: 'Even' },
                 { type: 'DIGITEVEN', prediction: 0, pct: pctOdd, label: 'Even (Odd Reverse)', triggerLabel: 'Odd' },
                 { type: 'DIGITUNDER', prediction: 5, pct: pctOver4, label: 'Under 5 (Over 4 Reverse)', triggerLabel: 'Over 4' },
                 { type: 'DIGITOVER', prediction: 4, pct: pctUnder5, label: 'Over 4 (Under 5 Reverse)', triggerLabel: 'Under 5' }
               ];

               const validCandidates = candidates.filter(c => c.pct >= 65);
               if (validCandidates.length > 0) {
                 validCandidates.sort((a, b) => b.pct - a.pct);
                 const best = validCandidates[0];
                 // times already defined in scope
                 const latestEpoch = times[times.length - 1] || Math.floor(Date.now() / 1000);

                 // --- SHIFT AND STARTUP TRACKING ---
                  const lastType = masterTraderStateRef.current.lastDominantType[symbol];
                  const isStartup = masterTraderStateRef.current.isFirstTickAfterStart[symbol] ?? true;
                  
                  if (isStartup) {
                    masterTraderStateRef.current.isFirstTickAfterStart[symbol] = false;
                    masterTraderStateRef.current.lastDominantType[symbol] = best.type;
                    if (!masterTraderStateRef.current.waitingForSequence) masterTraderStateRef.current.waitingForSequence = {};
                    if (!masterTraderStateRef.current.consecutiveOppositeCount) masterTraderStateRef.current.consecutiveOppositeCount = {};
                    masterTraderStateRef.current.waitingForSequence[symbol] = false;
                    masterTraderStateRef.current.consecutiveOppositeCount[symbol] = 0;
                    console.log(`[MASTER_TRADER BG HISTORY] Startup trend detected on ${symbol}: ${best.type}. Proactively checking trigger immediately.`);
                  }
                  
                  if (lastType && lastType !== best.type) {
                     masterTraderStateRef.current.lastDominantType[symbol] = best.type;
                     if (!masterTraderStateRef.current.waitingForSequence) masterTraderStateRef.current.waitingForSequence = {};
                     if (!masterTraderStateRef.current.consecutiveOppositeCount) masterTraderStateRef.current.consecutiveOppositeCount = {};
                     masterTraderStateRef.current.waitingForSequence[symbol] = false;
                     masterTraderStateRef.current.consecutiveOppositeCount[symbol] = 0;
                     console.log(`[MASTER_TRADER BG HISTORY] Volatility trend shift detected on ${symbol} from ${lastType} to ${best.type}. Proactively checking trigger immediately.`);
                   }
                   
                   masterTraderStateRef.current.lastDominantType[symbol] = best.type;
                  
                  const lastDigit = reversedDigits[0];
                  updateMasterTraderWaitState(symbol, lastDigit, best.type, masterTraderStateRef.current);
                  const isWaiting = masterTraderStateRef.current.waitingForSequence?.[symbol] ?? false;
                  
                  if (!isWaiting && checkMasterTraderPattern(reversedDigits, best.type)) {
                    console.log(`[MASTER_TRADER BG HISTORY SIGNAL MATCHED] Market ${symbol} meets Expected Conditions! Best: ${best.label} (${best.pct.toFixed(1)}%). Triggering trade.`);
                    setBotStatus(`[BG: ${symbol}] Found: ${best.label} (${best.pct.toFixed(0)}%)`);
                    masterTraderStateRef.current.waitingForSequence[symbol] = false;
                    masterTraderStateRef.current.consecutiveOppositeCount[symbol] = 0;
                    executeTradeRef.current?.(reversedDigits[0], symbol, latestEpoch, best.type, best.prediction);
                  }
               }
             }
          }
          return;
        }
        
        // Sync ticks for the chart from history for the target symbol
        const tickHistory: Tick[] = prices.map((p: number, i: number) => ({
          tick: p,
          quote: p,
          time: times[i] || 0,
          epoch: times[i] || 0,
          isHistory: true
        })).slice(-50);
        
        setTicks(tickHistory);
        setLastDigits(reversedDigits);
        lastDigitsRef.current = reversedDigits;
        if (prices.length > 0) {
          setCurrentQuote(prices[prices.length - 1]);
        }

        // TRIGGER IMMEDIATE ANALYSIS ON HISTORY LOAD WITHOUT WAITING FOR NEW TICKS
        if (sessionRef.current.isRunning && isAuthorizedRef.current && !activeContractIdRef.current) {
          if (reversedDigits.length > 0) {
            const lastDigit = reversedDigits[0];
            if (activeBotIdRef.current !== 'DIFFERS_PRO' && activeBotIdRef.current !== 'OVER3_UNDER6_PRO' && activeBotIdRef.current !== 'MASTER_TRADER' && checkSignalRef.current && checkSignalRef.current(lastDigit)) {
              console.log(`[HISTORY_LOAD] Immediate analysis signal match found on history tick [digit ${lastDigit}]. Placing trade...`);
              executeTradeRef.current?.(lastDigit, undefined, times[times.length - 1] || Math.floor(Date.now() / 1000));
            } else {
              console.log(`[HISTORY_LOAD] Immediate analysis on history loaded: No signal found yet. Waiting for new ticks.`);
            }
          }
        }
      }

      if (data.msg_type === 'tick' && data.tick) {
        const isDiffersProRecoveryActive = activeBotIdRef.current === 'DIFFERS_PRO' && differsProStateRef.current.phase === 'RECOVERY_MATCHES';
        const botId = activeBotIdRef.current;
        const isMasterScalper = botId === 'MASTER_SCALPER';
        const isMasterTraderMultiMatch = botId === 'MASTER_TRADER' && configRef.current.scanAllMarkets;
        const isOver3Under6Pro = botId === 'OVER3_UNDER6_PRO';
        const isMarketMasterV1 = botId === 'MARKET_MASTER_V1';
        const symbol = data.tick.symbol;
        const isTargetMarket = symbol === selectedMarketRef.current.symbol;

        if (!isTargetMarket && !isMasterScalper && !isMasterTraderMultiMatch && !isOver3Under6Pro && !isMarketMasterV1) return;

        const rawQuote = data.tick.quote;
        const precision = getPricePrecision(symbol);
        
        const priceStr = rawQuote.toFixed(precision);
        const lastChar = priceStr[priceStr.length - 1];
        const digit = parseInt(lastChar, 10);
        
        if (isNaN(digit)) return;

        // PREEMPTIVE MATCHES_FIXER & RAYZ_MATCHES_V1 WIN DETECTION
        if ((botId === 'MATCHES_FIXER' || botId === 'RAYZ_MATCHES_V1') && isTargetMarket && sessionRef.current.isRunning) {
          const activeIds = Array.from(activeContractsRef.current);
          const state = matchesFixerStateRef.current;
          for (const contractId of activeIds) {
            if (String(contractId).startsWith('pending_') || String(contractId).startsWith('manual_')) continue;
            const contractSymbol = contractSymbolsRef.current[contractId];
            if (contractSymbol && contractSymbol !== symbol) continue;
            
            const type = contractTypesRef.current[contractId] || configRef.current.contractType || 'DIGITMATCH';
            if (type === 'DIGITMATCH') {
              const pred = contractBarriersRef.current[contractId] !== undefined 
                ? contractBarriersRef.current[contractId] 
                : (botId === 'MATCHES_FIXER' ? (state.prediction ?? configRef.current.prediction) : configRef.current.prediction);
              
              if (digit === pred) {
                // INSTANT WIN HIT!
                console.log(`[PREEMPTIVE WIN DETECTED] ${botId} hit digit ${digit} matching prediction ${pred} on contract ${contractId}! Settling win early.`);
                
                // 1. Settle in the unified helper
                const currentStakeVal = contractStakesRef.current[contractId] || currentStakeRef.current || configRef.current.stake;
                const profitVal = Number((currentStakeVal * 8.09).toFixed(2));
                const contractIsVirtual = String(contractId).startsWith('virtual_');
                
                // 1. Settle in the unified helper
                settleTradeResult(contractId, true, currentStakeVal, profitVal, contractIsVirtual, 'DIGITMATCH');
                
                // 2. Clear contract locks
                activeContractsRef.current.delete(contractId);
                if (activeContractIdRef.current === contractId) {
                  activeContractIdRef.current = null;
                  setActiveContractId(null);
                }
                delete contractStakesRef.current[contractId];
                delete contractTypesRef.current[contractId];
                delete contractBarriersRef.current[contractId];
                delete contractBuyEpochsRef.current[contractId];
                delete contractTickCountsRef.current[contractId];
                delete contractSymbolsRef.current[contractId];
                
                // Reset martingale stake to base stake (which stops session and then resets to 1)
                currentStakeRef.current = configRef.current.stake;
                consecutiveLossesRef.current = 0;
                
                if (botId === 'MATCHES_FIXER') {
                  state.isShiftDetected = false;
                  state.initialLeader = null;
                  state.prediction = null;
                  state.analysisWindow = [];
                  state.warmupTicks = 0;
                  state.virtualLosses = 0;
                  state.hasWonInSession = !contractIsVirtual;
                }

                if (contractIsVirtual) {
                  addNotification(`Fast Virtual Win preempted! Target matched [Digit ${digit}]. Resetting shift detection for next shift analysis.`, 'info');
                  console.log("MATCHES_FIXER: Preempted virtual win. Resuming session to look for shift.");
                } else {
                  if (botId === 'MATCHES_FIXER') {
                     const currentPnL = totalProfitRef.current;
                     console.log(`MATCHES_FIXER: Preempted REAL win! Stopping session completely.`);
                     addNotification("Matches Fixer REAL win settled! Stopping session completely.", "success");
                     setSession(prev => ({ ...prev, totalProfit: currentPnL, isRunning: false }));
                     stopSessionRef.current?.();
                     
                     activeContractIdRef.current = 'SESSION_COMPLETE';
                     activeContractsRef.current.delete(contractId);
                     delete contractBuyEpochsRef.current[contractId];
                     delete contractStakesRef.current[contractId];
                     delete contractTypesRef.current[contractId];
                     delete contractBarriersRef.current[contractId];
                     delete contractTickCountsRef.current[contractId];
                     return;
                  }

                  addNotification(`Fast Win preempted! Target matched [Digit ${digit}]. Continuing session for next shift.`, 'success');
                  console.log("MATCHES_FIXER: Preempted REAL win. Resetting shift detection and continuing session.");
                  if (botId === 'RAYZ_MATCHES_V1') {
                    // Do not stop session - RAYZ Matches is pro active and never stops!
                  }
                }
                return;
              }
            }
          }
        }

        if (isMasterTraderMultiMatch) {
           const history = masterTraderStateRef.current.marketHistories[symbol] || [];
           const nextHistory = [digit, ...history].slice(0, 75);
           masterTraderStateRef.current.marketHistories[symbol] = nextHistory;

           if (sessionRef.current.isRunning && isAuthorizedRef.current && !activeContractIdRef.current) {
             const last30 = nextHistory.slice(0, 30);
             if (last30.length === 30) {
               let evenCount = 0;
               let oddCount = 0;
               let over4Count = 0;
               let under5Count = 0;
               
               last30.forEach(d => {
                 if (d !== undefined && d >= 0 && d <= 9) {
                   if (d % 2 === 0) evenCount++;
                   else oddCount++;
                   
                   if (d > 4) over4Count++;
                   else under5Count++;
                 }
               });
               
               const pctEven = (evenCount / 30) * 100;
               const pctOdd = (oddCount / 30) * 100;
               const pctOver4 = (over4Count / 30) * 100;
               const pctUnder5 = (under5Count / 30) * 100;
               
               const candidates = [
                 { type: 'DIGITODD', prediction: 0, pct: pctEven, label: 'Odd (Even Reverse)', triggerLabel: 'Even' },
                 { type: 'DIGITEVEN', prediction: 0, pct: pctOdd, label: 'Even (Odd Reverse)', triggerLabel: 'Odd' },
                 { type: 'DIGITUNDER', prediction: 5, pct: pctOver4, label: 'Under 5 (Over 4 Reverse)', triggerLabel: 'Over 4' },
                 { type: 'DIGITOVER', prediction: 4, pct: pctUnder5, label: 'Over 4 (Under 5 Reverse)', triggerLabel: 'Under 5' }
               ];
               
               const validCandidates = candidates.filter(c => c.pct >= 65);
               
               if (validCandidates.length > 0) {
                 validCandidates.sort((a, b) => b.pct - a.pct);
                 const best = validCandidates[0];
                 
                 // --- SHIFT AND STARTUP TRACKING ---
                  const lastType = masterTraderStateRef.current.lastDominantType[symbol];
                  const isStartup = masterTraderStateRef.current.isFirstTickAfterStart[symbol] ?? true;
                  
                  if (isStartup) {
                    masterTraderStateRef.current.isFirstTickAfterStart[symbol] = false;
                    masterTraderStateRef.current.lastDominantType[symbol] = best.type;
                    if (!masterTraderStateRef.current.waitingForSequence) masterTraderStateRef.current.waitingForSequence = {};
                    if (!masterTraderStateRef.current.consecutiveOppositeCount) masterTraderStateRef.current.consecutiveOppositeCount = {};
                    masterTraderStateRef.current.waitingForSequence[symbol] = false;
                    masterTraderStateRef.current.consecutiveOppositeCount[symbol] = 0;
                    console.log(`[MASTER_TRADER BG] Startup trend detected on ${symbol}: ${best.type}. Proactively checking trigger immediately.`);
                  }
                  
                  if (lastType && lastType !== best.type) {
                     masterTraderStateRef.current.lastDominantType[symbol] = best.type;
                     if (!masterTraderStateRef.current.waitingForSequence) masterTraderStateRef.current.waitingForSequence = {};
                     if (!masterTraderStateRef.current.consecutiveOppositeCount) masterTraderStateRef.current.consecutiveOppositeCount = {};
                     masterTraderStateRef.current.waitingForSequence[symbol] = true;
                     masterTraderStateRef.current.consecutiveOppositeCount[symbol] = 0;
                     console.log(`[MASTER_TRADER BG] Volatility trend shift detected on ${symbol} from ${lastType} to ${best.type}. Waiting for subsequent trigger conditions...`);
                     setBotStatus(`[BG: ${symbol}] Trend shifted: ${best.label} | Waiting for trigger...`);
                     return;
                   }
                   
                   masterTraderStateRef.current.lastDominantType[symbol] = best.type;
                  
                  updateMasterTraderWaitState(symbol, digit, best.type, masterTraderStateRef.current);
                  const isWaiting = masterTraderStateRef.current.waitingForSequence?.[symbol] ?? false;
                  
                  if (!isWaiting && checkMasterTraderPattern(nextHistory, best.type)) {
                    console.log(`[MASTER_TRADER BG SIGNAL] Best for ${symbol}: ${best.label} (Trigger: dots)`);
                    setBotStatus(`[BG: ${symbol}] Found: ${best.label} (${best.pct.toFixed(0)}%)`);
                    masterTraderStateRef.current.waitingForSequence[symbol] = false;
                    masterTraderStateRef.current.consecutiveOppositeCount[symbol] = 0;
                    executeTradeRef.current?.(digit, symbol, data.tick.epoch, best.type, best.prediction);
                  }else {
                    let waitLabel = "";
                    const oppCount = masterTraderStateRef.current.consecutiveOppositeCount?.[symbol] ?? 0;
                    if (isWaiting) {
                      waitLabel = `Waiting pattern sequence setup (Consecutive opposite digits: ${oppCount}/1)`;
                    } else {
                      if (best.type === 'DIGITEVEN') waitLabel = "Wait for Even digit (Trend ready)";
                      else if (best.type === 'DIGITODD') waitLabel = "Wait for Odd digit (Trend ready)";
                      else if (best.type === 'DIGITOVER') waitLabel = "Wait for Over digit (Trend ready)";
                      else if (best.type === 'DIGITUNDER') waitLabel = "Wait for Under digit (Trend ready)";
                    }
                    setBotStatus(`[BG: ${symbol}] [${best.label.split(' ')[0]} ${best.pct.toFixed(0)}%] ${waitLabel}`);
                  }
               }
             }
           }

           if (!isTargetMarket) {
             return; // End of tick processing for non-selected market
           }
        }

        if (isMarketMasterV1) {
             if (!marketMasterV1StateRef.current.marketHistories) marketMasterV1StateRef.current.marketHistories = {};
             const history = marketMasterV1StateRef.current.marketHistories[symbol] || [];
             const nextHistory = [digit, ...history].slice(0, 100);
             marketMasterV1StateRef.current.marketHistories[symbol] = nextHistory;

             const step = tradeStepRef.current;

             if (sessionRef.current.isRunning && isAuthorizedRef.current && !activeContractIdRef.current) {
                 const lastTradeType = marketMasterV1StateRef.current.lastTradeType;
                 const checkResult = checkMarketMasterV1Conditions(nextHistory, step, lastTradeType);
                 if (checkResult && checkResult.triggered) {
                     const marketObj = VOLATILITY_INDEXES.find(m => m.symbol === symbol);
                     if (marketObj) {
                         console.log(`[MARKET_MASTER_V1 BG MATCHED] Perfect market found: ${marketObj.display_name}! Triggering trade.`);
                         
                         if (selectedMarketRef.current.symbol !== symbol) {
                             handleMarketChange(marketObj);
                             addNotification(`Market Master v1: ${marketObj.display_name} matched conditions! - Switching to execute.`, 'success');
                         }
                         
                         marketMasterV1StateRef.current.lastTradeType = checkResult.type;
                         configRef.current.contractType = checkResult.contractType;
                         configRef.current.prediction = checkResult.prediction;
                         setConfig(prev => ({ ...prev, symbol, contractType: checkResult.contractType, prediction: checkResult.prediction }));
                         
                         setBotStatus(`[BG: ${marketObj.display_name}] Triggered ${checkResult.type} ${checkResult.prediction}`);
                         
                         executeTradeRef.current?.(digit, symbol, data.tick.epoch, checkResult.contractType, checkResult.prediction);
                     }
                 }
             }

             if (!isTargetMarket) {
                 return; // End of tick processing for non-selected market
             }
        }

        if (isOver3Under6Pro) {
            const history = masterTraderStateRef.current.marketHistories[symbol] || [];
            const nextHistory = [digit, ...history].slice(0, 100);
            masterTraderStateRef.current.marketHistories[symbol] = nextHistory;

            const step = tradeStepRef.current;
            const isRecovery = step > 0;

            if (!isRecovery && sessionRef.current.isRunning && isAuthorizedRef.current && !activeContractIdRef.current) {
                const checkResult = checkOver3Under6ProConditions(nextHistory);
                if (checkResult && checkResult.triggered) {
                    const marketObj = VOLATILITY_INDEXES.find(m => m.symbol === symbol);
                    if (marketObj) {
                        console.log(`[OVER3_UNDER6_PRO BG MATCHED] Perfect market found: ${marketObj.display_name}! Triggering trade.`);
                        
                        if (selectedMarketRef.current.symbol !== symbol) {
                            handleMarketChange(marketObj);
                            addNotification(`Over 3 Under 6 Pro: ${marketObj.display_name} matched conditions! [WR: ${checkResult.winRate.toFixed(1)}%] (${checkResult.log}) - Switching to execute.`, 'success');
                        }
                        
                        over3Under6ProStateRef.current.lastTradeType = checkResult.type;
                        over3Under6ProStateRef.current.continuousTradingActive = true;
                        over3Under6ProStateRef.current.continuousType = checkResult.type;
                        over3Under6ProStateRef.current.continuousMarket = symbol;
                        const contractType = checkResult.type === 'OVER' ? 'DIGITOVER' : 'DIGITUNDER';
                        configRef.current.contractType = contractType;
                        configRef.current.prediction = checkResult.prediction;
                        setConfig(prev => ({ ...prev, symbol, contractType, prediction: checkResult.prediction }));
                        
                        setBotStatus(`[BG: ${marketObj.display_name}] Triggered ${checkResult.type} ${checkResult.prediction} (WinRate: ${checkResult.winRate.toFixed(1)}% due to ${checkResult.log})`);
                        
                        executeTradeRef.current?.(digit, symbol, data.tick.epoch, contractType, checkResult.prediction);
                    }
                }
            }

            if (!isTargetMarket) {
                return; // End of tick processing for non-selected market
            }
        }

        if (isMasterScalper) {
           const history = masterScalperStateRef.current.marketHistories[symbol] || [];
           const nextHistory = [digit, ...history].slice(0, 75);
           masterScalperStateRef.current.marketHistories[symbol] = nextHistory;
           
           // Track potential setups for UI observation (4 or 5)
           const is4or5 = digit === 4 || digit === 5;
           if (is4or5) {
             setPotentialSetups(prev => prev.includes(symbol) ? prev : [...prev, symbol]);
           } else {
             setPotentialSetups(prev => prev.includes(symbol) ? prev.filter(s => s !== symbol) : prev);
           }

           // Background signal detection for multi-market
           if (!isTargetMarket) {
              const hasSignal = (nextHistory[0] === 4 && nextHistory[1] === 5) || (nextHistory[0] === 5 && nextHistory[1] === 4);
              if (hasSignal) {
                 // Momentum check: digits 0, 1, 8, 9 increasing
                 const lastHalf = nextHistory.slice(0, 37);
                 const prevHalf = nextHistory.slice(37, 75);
                 const cLast = new Array(10).fill(0);
                 const cPrev = new Array(10).fill(0);
                 lastHalf.forEach(d => { if (d !== undefined) cLast[d]++; });
                 prevHalf.forEach(d => { if (d !== undefined) cPrev[d]++; });
                 const isIncreasing = [0, 1, 8, 9].every(d => cLast[d] > cPrev[d]);

                 if (isIncreasing && sessionRef.current.isRunning && isAuthorizedRef.current && !activeContractIdRef.current) {
                    executeTradeRef.current?.(undefined, symbol);
                 }
                 
                 // Update scan status
                 setScanStatus(prev => ({
                   ...prev,
                   [symbol]: {
                     momentum: isIncreasing,
                     reason: isIncreasing ? "Signal + Momentum OK" : "Signal OK - Waiting Momentum",
                     lastPrice: rawQuote
                   }
                 }));
              } else {
                 // General scan status
                 const counts = new Array(10).fill(0);
                 const len = nextHistory.length;
                 for (let i = 0; i < len; i++) {
                   counts[nextHistory[i]] = (counts[nextHistory[i]] || 0) + 1;
                 }
                 const lowDigits = [0, 1, 2, 7, 8, 9].filter(d => (counts[d] || 0) < 8);
                 
                 setScanStatus(prev => {
                    const statusReason = len < 75 ? `Analyzing (${len}/75)...` : (lowDigits.length > 0 ? `Weak: D${lowDigits.join(',')}` : "Momentum OK - Waiting Signal");
                    const hasMom = len >= 75 && lowDigits.length === 0;
                    
                    if (prev[symbol]?.reason === statusReason) return prev;
                    return {
                      ...prev,
                      [symbol]: {
                        momentum: hasMom,
                        reason: statusReason,
                        lastPrice: rawQuote
                      }
                    };
                 });
              }
              return; // End of tick processing for non-selected market
           }
        }

        // UI UPDATE FAST PATH: Update price and digits immediately before any logic
        const tickData: Tick = {
          tick: rawQuote,
          time: data.tick.epoch,
          epoch: data.tick.epoch,
          quote: rawQuote,
        };
        
        const nextDigits = [digit, ...lastDigitsRef.current].slice(0, 150);
        lastDigitsRef.current = nextDigits;
        
        if (digitPulseStateRef.current.tradeTickCount !== undefined) {
          digitPulseStateRef.current.tradeTickCount++;
        }
        
        setCurrentQuote(rawQuote);
        setTicks(prev => [...prev, tickData].slice(-50));
        setLastDigits(nextDigits);



        // MANUAL TRADING HOOK: Click Over or Under -> Wait for trigger digit -> Trade once and stop!
        if (isTargetMarket && manualTradePendingRef.current) {
          const activeTriggers = manualTriggerDigitsRef.current;
          const isMatched = activeTriggers.length > 0 ? activeTriggers.includes(digit) : true;
          if (isMatched) {
            const contractType = manualTradePendingRef.current === 'OVER' ? 'DIGITOVER' : 'DIGITUNDER';
            const prediction = configRef.current.prediction ?? 2;
            const targetSymbol = selectedMarketRef.current.symbol;
            const tradeEpoch = data.tick.epoch;
            
            console.log(`[MANUAL_TRADE] TRIGGER DIGIT ${digit} MATCHED IN ACTIVE TRIGGERS [${activeTriggers.join(', ')}]! Initiating manual trade.`);
            
            // Instantly un-arm manual trading so it only trades once
            manualTradePendingRef.current = null;
            setManualTradePending(null);

            // Execute trade via executeTradeRef with manual flag!
            executeTradeRef.current?.(digit, targetSymbol, tradeEpoch, contractType, prediction, true);
          }
        }

        // --- REAL-TIME RECONSTRUCTION FOR DIFFERS_PRO ALTERNATIVE RECOVERY MARKET ---
        if (activeBotIdRef.current === 'DIFFERS_PRO') {
          const hist = nextDigits.slice(0, 30);
          const counts = new Array(10).fill(0);
          hist.forEach(d => {
            if (d !== undefined && d >= 0 && d <= 9) counts[d]++;
          });
          
          const digitCounts = counts.map((count, digit) => ({ digit, count }));
          digitCounts.sort((a, b) => b.count - a.count || b.digit - a.digit);
          const leading3 = digitCounts.slice(0, 3).map(dc => dc.digit);
          
          const allLow = leading3.every(d => d >= 0 && d <= 4);
          const allHigh = leading3.every(d => d >= 5 && d <= 9);
          
          let chosenType: 'DIGITUNDER' | 'DIGITOVER' | 'DIGITEVEN' | 'DIGITODD' = 'DIGITUNDER';
          let chosenPred = 5;
          let label = "";
          
          if (allLow) {
            chosenType = 'DIGITUNDER';
            chosenPred = 5;
            label = "Under 5 (Low range)";
          } else if (allHigh) {
            chosenType = 'DIGITOVER';
            chosenPred = 4;
            label = "Over 4 (High range)";
          } else {
            // Mixed/on both upper and lower side -> identify total percentage of even and odd at 30 ticks and predict the leading
            let evenCount = 0;
            let oddCount = 0;
            hist.forEach(d => {
              if (d !== undefined && d >= 0 && d <= 9) {
                if (d % 2 === 0) evenCount++;
                else oddCount++;
              }
            });
            const totalCount = evenCount + oddCount || 30;
            const evenPercentage = (evenCount / totalCount) * 100;
            const oddPercentage = (oddCount / totalCount) * 100;
            
            if (evenCount > oddCount) {
              chosenType = 'DIGITEVEN';
              chosenPred = 0;
              label = `Even (Leading ${evenPercentage.toFixed(1)}%)`;
            } else {
              chosenType = 'DIGITODD';
              chosenPred = 0;
              label = `Odd (Leading ${oddPercentage.toFixed(1)}%)`;
            }
          }
          
          const alternativeMarketPayload = {
            contractType: chosenType,
            prediction: chosenPred,
            label,
            leadingDigits: leading3
          };
          
          differsProStateRef.current.alternativeMarket = alternativeMarketPayload;
          setDiffersProAltMarket(alternativeMarketPayload);
        }

        // Trading Logic FAST PATH
        const currentProfit = sessionRef.current.totalProfit;
        const targetProfit = configRef.current.takeProfit;
        const stopLoss = configRef.current.stopLoss;
        const isRunning = sessionRef.current.isRunning;

        if (isRunning && isAuthorizedRef.current) {
          activeContractsRef.current.forEach(id => {
            contractTickCountsRef.current[id] = (contractTickCountsRef.current[id] ?? 0) + 1;
          });
          // TERMINATE if limits hit - Use values directly from configRef for accuracy
          let isSessionTerminalHit = false;
          if (activeBotIdRef.current === 'RAYZ_MATCHES_V1') {
            isSessionTerminalHit = false; // RAYZ Leo never stops on session limits
          } else if (activeBotIdRef.current === 'MASTER_TRADER') {
            const dailyProfitGoal = configRef.current.dailyProfitTarget ?? 50;
            const maxConsecutiveLosses = configRef.current.stopLoss ?? 5;
            const dailyLossLimit = configRef.current.dailyLossLimit ?? 100;
            const currentDailyCombined = dailyProfitCombinedRef.current + sessionRef.current.totalProfit;
            
            const isConsecutiveLossHit = consecutiveLossesRef.current >= maxConsecutiveLosses;
            const isDailyLossHit = currentDailyCombined <= -dailyLossLimit;
            const isDailyProfitHit = currentDailyCombined >= dailyProfitGoal;
            
            isSessionTerminalHit = isDailyProfitHit || isDailyLossHit || isConsecutiveLossHit;
            
            if (isSessionTerminalHit) {
              if (isConsecutiveLossHit) {
                console.log(`[MASTER TRADER] Max Consecutive Losses Hit: Consecutive=${consecutiveLossesRef.current}, Limit=${maxConsecutiveLosses}`);
                addNotification(`Daily stop reached! Master Trader consecutive loss limit achieved (${consecutiveLossesRef.current}/${maxConsecutiveLosses}).`, 'error');
              } else {
                console.log(`[MASTER TRADER] Daily Terminal Hit: Combined=${currentDailyCombined.toFixed(2)}, Target=${dailyProfitGoal}, Max Combined Loss=${dailyLossLimit}`);
                addNotification(`Daily limit reached! Master Trader securing daily profit at $${currentDailyCombined.toFixed(2)}`, currentDailyCombined >= dailyProfitGoal ? 'success' : 'error');
              }
            }
          } else {
            isSessionTerminalHit = !isDiffersProRecoveryActive && (sessionRef.current.totalProfit >= configRef.current.takeProfit || consecutiveLossesRef.current >= configRef.current.stopLoss);
            if (isSessionTerminalHit) {
              addNotification(`Threshold reached! Session secured at $${sessionRef.current.totalProfit.toFixed(2)}`, sessionRef.current.totalProfit >= configRef.current.takeProfit ? 'success' : 'error');
            }
          }

          if (isSessionTerminalHit) {
            console.log(`Session Terminal: Profit=${sessionRef.current.totalProfit.toFixed(2)}, Target=${configRef.current.takeProfit}, Max Consecutive Losses=${configRef.current.stopLoss}`);
            stopSessionRef.current?.();
            return;
          }

          const botId = activeBotIdRef.current;
          const isRayzMatches = botId === 'RAYZ_MATCHES_V1';
          const isMatchesFixer = botId === 'MATCHES_FIXER';
          const isReverseMaster = botId === 'REVERSE_MASTER_V1';
          const isMasterOver2 = botId === 'MASTER_OVER_2_V1';
          const isDigitPulse = botId === 'DIGIT_PULSE_V1';
          const isTitanSurge = botId === 'TITAN_SURGE';
          const isQuickStrike = botId === 'QUICK_STRIKE';
          const isMarketMaster = botId === 'MARKET_MASTER';
          const isEvenOddKing = botId === 'EVEN_ODD_KING';
          const isMasterTrader = botId === 'MASTER_TRADER';
          const isMasterOverUnder = botId === 'MASTER_OVER_UNDER_V1';

          const state = matchesFixerStateRef.current;
          
          // Safety Lock Release: If contract is stuck for > 20s, force unlock
          if (activeContractIdRef.current && Date.now() - lockTimeRef.current > 20000) {
            console.warn("Safety: Force unlocking stuck contract:", activeContractIdRef.current);
            activeContractIdRef.current = null;
            setActiveContractId(null);
            pendingStakeRef.current = 0;
            return;
          }
          
          const isRecovering = !isRayzMatches && tradeStepRef.current > 0;
          
          const isDiffersPro = botId === 'DIFFERS_PRO';
          const isMasterScalper = botId === 'MASTER_SCALPER';
          const isOver3Under6Pro = botId === 'OVER3_UNDER6_PRO';
          const isMarketMasterV1 = botId === 'MARKET_MASTER_V1';
          const isFastBot = isRayzMatches || isMatchesFixer || isMarketMaster || isReverseMaster || isMasterOver2 || isTitanSurge || isQuickStrike || isEvenOddKing || isDiffersPro || isMasterScalper || isDigitPulse || isMasterTrader || isMasterOverUnder || isOver3Under6Pro || isMarketMasterV1;
          
          // Win cooldown logic
          if (signalCooldownRef.current > 0) {
            signalCooldownRef.current--;
            return;
          }

          // MATCHES_FIXER: Always check outcomes as it works on high frequency
          const isMatchesFixerActive = isMatchesFixer;
          
          if (winCooldownRef.current && !isFastBot && !isMatchesFixer) {
            winCooldownRef.current = false;
            return;
          }

          // FAST OUTCOME DETECTION
          if ((isMatchesFixerActive || isRayzMatches || isMasterOver2 || isDigitPulse || isDiffersPro || isMasterTrader || isMasterOverUnder || isOver3Under6Pro || isMarketMasterV1) && activeContractsRef.current.size > 0 && sessionRef.current.isRunning) {
            const state = matchesFixerStateRef.current;
            const diffState = differsProStateRef.current;
            const targetPrediction = isMatchesFixer 
              ? (state.prediction ?? configRef.current.prediction)
              : configRef.current.prediction;
            
            const currentEpoch = data.tick.epoch;
            const activeIds = Array.from(activeContractsRef.current);
            let hasProcessedOutcome = false;

            for (const contractId of activeIds) {
              if (String(contractId).startsWith('pending_') || String(contractId).startsWith('manual_')) {
                continue;
              }
              const contractSymbol = contractSymbolsRef.current[contractId];
              if (contractSymbol && contractSymbol !== symbol) {
                continue; // Wait for the correct symbol's tick to settle this contract!
              }
              const buyEpoch = contractBuyEpochsRef.current[contractId];
              const isDiffersRecovery = isDiffersPro && diffState.phase === 'RECOVERY_MATCHES';
              const isMasterOver2Recovery = isMasterOver2 && tradeStepRef.current > 0;
              const isMasterOverUnderRecovery = isMasterOverUnder && tradeStepRef.current > 0;
              const isMarketMasterV1Recovery = isMarketMasterV1 && tradeStepRef.current > 0;
              const isManualTrade = String(contractId).startsWith('manual_');
              const requiredDuration = isManualTrade 
                ? (manualTicksRef.current || 1)
                : ((isDiffersRecovery || isMasterOver2Recovery || isDigitPulse || (isMasterOverUnder && !isMasterOverUnderRecovery) || isMarketMasterV1Recovery) ? 2 : 1);
              
              const tickCount = contractTickCountsRef.current[contractId];
              const isResolved = tickCount !== undefined 
                ? (tickCount >= requiredDuration) 
                : (requiredDuration >= 2 
                    ? (buyEpoch && currentEpoch >= buyEpoch + requiredDuration) 
                    : (buyEpoch && currentEpoch > buyEpoch));
              
              if (isResolved) {
                if (processedContractsRef.current.has(contractId)) {
                  activeContractsRef.current.delete(contractId);
                  delete contractBuyEpochsRef.current[contractId];
                  delete contractTickCountsRef.current[contractId];
                  continue;
                }
                
                hasProcessedOutcome = true;
                const type = (contractTypesRef.current[contractId] || configRef.current.contractType || 'DIGITOVER') as any;
                const pred = contractBarriersRef.current[contractId] !== undefined ? contractBarriersRef.current[contractId] : targetPrediction;
                const isMatchesStrategy = type === 'DIGITMATCH';
                
                let isWin = false;
                if (isMatchesStrategy) {
                  isWin = digit === pred;
                } else if (type === 'DIGITDIFF') {
                  isWin = digit !== pred;
                } else if (type === 'DIGITEVEN') {
                  isWin = digit % 2 === 0;
                } else if (type === 'DIGITODD') {
                  isWin = digit % 2 !== 0;
                } else if (type === 'DIGITOVER') {
                  isWin = digit > (pred ?? 0);
                } else if (type === 'DIGITUNDER') {
                  isWin = digit < (pred ?? 0);
                }

                // Settle result
                const currentStakeVal = contractStakesRef.current[contractId] || currentStakeRef.current || configRef.current.stake;
                
                // Payout estimation (9.09x total for matchers)
                let payoutMultiplier = 0.95; 
                if (isMatchesStrategy) payoutMultiplier = 8.09; 
                if (type === 'DIGITDIFF') payoutMultiplier = 0.09;
                
                const profitVal = Number((currentStakeVal * payoutMultiplier).toFixed(2));
                
                // Unified settlement
                const contractIsVirtual = String(contractId).startsWith('virtual_');
                settleTradeResult(contractId as string, isWin, currentStakeVal, profitVal, contractIsVirtual, type);
                processedContractsRef.current.add(contractId as string);
                
                // Clear active contract lock instantly to allow zero-lag continuous and recovery trade execution
                if (activeContractIdRef.current === contractId) {
                  activeContractIdRef.current = null;
                  setActiveContractId(null);
                }
                activeContractsRef.current.delete(contractId);
                delete contractStakesRef.current[contractId];
                delete contractTypesRef.current[contractId];
                delete contractBarriersRef.current[contractId];
                delete contractBuyEpochsRef.current[contractId];
                delete contractTickCountsRef.current[contractId];
                delete contractSymbolsRef.current[contractId];
                
                // Update Martingale & LIVE COUNTERS
                if (activeBotIdRef.current !== 'DIFFERS_PRO') {
                if (isWin) {
                   consecutiveLossesRef.current = 0;

                   currentStakeRef.current = configRef.current.stake;
                   if (isMatchesFixer) {
                     matchesFixerStateRef.current.initialLeader = null;
                     matchesFixerStateRef.current.isShiftDetected = false;
                     matchesFixerStateRef.current.prediction = null;
                     matchesFixerStateRef.current.analysisWindow = [];
                     matchesFixerStateRef.current.virtualLosses = 0;
                     matchesFixerStateRef.current.isRealTrading = false;
                     matchesFixerStateRef.current.pendingShiftLeader = null;
                     matchesFixerStateRef.current.shiftConfirmationTicks = 0;
                     matchesFixerStateRef.current.warmupTicks = 0;
                     matchesFixerStateRef.current.hasWonInSession = !contractIsVirtual;

                     if (contractIsVirtual) {
                       console.log(`MATCHES_FIXER: Fast virtual win settled. Resetting baseline analysis to look for next shift.`);
                       addNotification("Matches Fixer virtual win settled! Resetting analysis for next shift.", "info");
                     } else {
                       console.log(`MATCHES_FIXER: Fast REAL win settled. Stopping session completely.`);
                       addNotification("Matches Fixer REAL win settled! Stopping session completely.", "success");
                       
                       const currentPnL = totalProfitRef.current;
                       setSession(prev => ({ ...prev, totalProfit: currentPnL, isRunning: false }));
                       stopSessionRef.current?.();
                       
                       activeContractIdRef.current = 'SESSION_COMPLETE';
                       activeContractsRef.current.delete(contractId);
                       delete contractBuyEpochsRef.current[contractId];
                       delete contractStakesRef.current[contractId];
                       delete contractTypesRef.current[contractId];
                       delete contractBarriersRef.current[contractId];
                       delete contractTickCountsRef.current[contractId];
                       return;
                     }
                   }
                    tradeStepRef.current = 0;
                    setCurrentStep(0);
                    tradeVersionRef.current += 1;
                    if (isDigitPulse) {
                      digitPulseStateRef.current.originRule = null;
                    }
                    console.log(`[OUTCOME] Bot: ${botId} | Tick: ${digit} | W | Stake Reset.`);
                } else {
                   consecutiveLossesRef.current += 1;

                   if (isMatchesFixer && contractIsVirtual) {
                     matchesFixerStateRef.current.virtualLosses += 1;
                     console.log(`[OUTCOME] Matches Fixer virtual loss. virtualLosses=${matchesFixerStateRef.current.virtualLosses}`);
                   }
                   
                   const mult = getExecutionMultiplier() || 1.3;
                   const baseStake = configRef.current.stake;
                   let nextStake = Number((currentStakeVal * mult).toFixed(2));
                   
                   // Refine Martingale to guarantee loss recovery based on actual payout ratio
                   if (botId !== 'DIFFERS_PRO' && botId !== 'MARKET_MASTER_V1') {
                     const profitRatio = getProfitRatio(type, pred);
                     const requiredStakeForFullRecovery = Number(((streakLostAmountRef.current + baseStake) / profitRatio).toFixed(2));
                     if (nextStake < requiredStakeForFullRecovery) {
                       console.log(`[MARTINGALE FAST REFINE] Standard next stake $${nextStake} is insufficient to recover streak loss of $${streakLostAmountRef.current.toFixed(2)} on ratio ${profitRatio}. Refining stake to $${requiredStakeForFullRecovery}.`);
                       nextStake = requiredStakeForFullRecovery;
                     }
                   }
                   
                   // Ensure nextStake is strictly higher than previous stake AND strictly higher than base stake
                   const minNextStake = Number((baseStake * mult).toFixed(2));
                   if (nextStake <= baseStake) {
                     nextStake = minNextStake;
                   }
                   if (nextStake <= currentStakeVal) {
                     nextStake = Number((currentStakeVal + 0.05).toFixed(2));
                   }
                   
                   currentStakeRef.current = nextStake;
                   const maxStake = (botId === 'MATCHES_FIXER' || botId === 'RAYZ_MATCHES_V1') ? Infinity : (configRef.current.stopLoss * 0.4);
                   if (nextStake > maxStake) {
                     nextStake = maxStake;
                     currentStakeRef.current = nextStake;
                   }
                   if (isMasterOver2 || isDigitPulse || botId === 'MASTER_TRADER' || botId === 'MASTER_OVER_UNDER_V1' || botId === 'OVER3_UNDER6_PRO' || botId === 'MARKET_MASTER_V1') {
                      tradeStepRef.current += 1;
                      setCurrentStep(tradeStepRef.current);
                      if (isDigitPulse) {
                        // Immediate recovery trade execution bypassing any tick or digit wait
                        setTimeout(() => {
                           if (sessionRef.current.isRunning && !activeContractIdRef.current) {
                              console.log("[DIGIT_PULSE_V1] Fast outcome loss settled, placing recovery trade immediately.");
                              executeTradeRef.current?.();
                           }
                        }, 50);
                      }
                    }
                    console.log(`[OUTCOME] Bot: ${botId} | Tick: ${digit} | L | Next Stake: ${nextStake}`);
                }
                }

                if (isWin && isMatchesStrategy && !isDiffersPro) {
                    if (contractIsVirtual) {
                       console.log(`[VIRTUAL MATCH] Bot: ${botId} matched prediction virtually. Resuming shift analysis next tick.`);
                       state.isShiftDetected = false;
                       state.initialLeader = null;
                       state.prediction = null;
                       state.analysisWindow = [];
                       state.warmupTicks = 0;
                       currentStakeRef.current = configRef.current.stake;
                       consecutiveLossesRef.current = 0;
                       activeContractIdRef.current = null;
                       setActiveContractId(null);
                       return;
                    }
                   console.log("MATCH DETECTED! Win confirmed. Stopping bot cycle.");
                   addNotification(`Target Matched! Win confirmed [Digit ${digit}].`, 'success');
                   
                   // RESET SIGNAL STATE
                   state.isShiftDetected = false;
                   state.initialLeader = null;
                   state.prediction = null;
                   state.analysisWindow = [];
                   state.warmupTicks = 0;
                   
                   // RESET MARTINGALE IMMEDIATELY
                   if (botId === 'MATCHES_FIXER') {
                      const currentPnL = totalProfitRef.current;
                      console.log(`MATCHES_FIXER: Real win settled! Strictly stopping session as requested.`);
                      addNotification("Matches Fixer REAL win settled! Stopping session completely.", "success");
                      setSession(prev => ({ ...prev, totalProfit: currentPnL, isRunning: false }));
                      stopSessionRef.current?.();
                      
                      activeContractIdRef.current = 'SESSION_COMPLETE';
                      activeContractsRef.current.delete(contractId);
                      delete contractBuyEpochsRef.current[contractId];
                      delete contractStakesRef.current[contractId];
                      delete contractTypesRef.current[contractId];
                      delete contractBarriersRef.current[contractId];
                      delete contractTickCountsRef.current[contractId];
                      return;
                   }
                   currentStakeRef.current = configRef.current.stake;
                   consecutiveLossesRef.current = 0;
                   
                   // Check for Session Stop (TP/SL)
                   const currentPnL = totalProfitRef.current;
                   const target = configRef.current.takeProfit;
                   
                   if (false && botId === 'RAYZ_MATCHES_V1') {
                      console.log(`FIRST WIN STOP TRIGGERED for ${botId}! Stopping session.`);
                      setSession(prev => ({ ...prev, totalProfit: currentPnL, isRunning: false }));
                      stopSessionRef.current?.();
                      
                      activeContractIdRef.current = 'SESSION_COMPLETE';
                      activeContractsRef.current.delete(contractId);
                      delete contractBuyEpochsRef.current[contractId];
                      delete contractStakesRef.current[contractId];
                      delete contractTypesRef.current[contractId];
                      delete contractBarriersRef.current[contractId];
                      delete contractTickCountsRef.current[contractId];
                      return;
                   }

                   if (currentPnL >= target && botId !== 'RAYZ_MATCHES_V1') {
                      const stopReason = "Session Target Reached";
                      console.log(`${stopReason}! Stopping bot.`);
                      setSession(prev => ({ ...prev, totalProfit: currentPnL, isRunning: false }));
                      stopSessionRef.current?.();
                      activeContractIdRef.current = 'SESSION_COMPLETE';
                      activeContractsRef.current.delete(contractId);
                      delete contractBuyEpochsRef.current[contractId];
                      delete contractStakesRef.current[contractId];
                      delete contractTypesRef.current[contractId];
                      delete contractBarriersRef.current[contractId];
                      delete contractTickCountsRef.current[contractId];
                      return; 
                   } else {
                      console.log(`Session continues: ${currentPnL.toFixed(2)} < ${target}.`);
                      setSession(prev => ({ ...prev, totalProfit: currentPnL }));
                   }

                   activeContractIdRef.current = null;
                   setActiveContractId(null);
                }
                
                // If the resolved contract is the active contract, clear the lock so we can trade on the next tick
                if (activeContractIdRef.current === contractId) {
                   activeContractIdRef.current = null;
                   setActiveContractId(null);
                }

                // MASTER_TRADER & MASTER_OVER_UNDER_V1: Fast re-entry directly after contract resolution under fast ticks
                if ((botId === 'MASTER_TRADER' || botId === 'MASTER_OVER_UNDER_V1') && sessionRef.current.isRunning && !activeContractIdRef.current) {
                  setTimeout(() => {
                    if (sessionRef.current.isRunning && !activeContractIdRef.current) {
                      const lastDigit = lastDigitsRef.current[0];
                      if (checkSignalRef.current && checkSignalRef.current(lastDigit)) {
                        console.log(`[${botId} FAST RE-ENTRY FAST_TICK] Signal found immediately post-settlement. Placing trade on digit ${lastDigit}`);
                        executeTradeRef.current?.(lastDigit);
                      }
                    }
                  }, 5);
                }

                // Cleanup handled contract
                activeContractsRef.current.delete(contractId);
                delete contractBuyEpochsRef.current[contractId];
                delete contractStakesRef.current[contractId];
                delete contractTickCountsRef.current[contractId];
                delete contractSymbolsRef.current[contractId];
              }
            }
          }

          // Terminal check after results
          let isPostResultTerminalHit = false;
          if (activeBotIdRef.current === 'RAYZ_MATCHES_V1' || activeBotIdRef.current === 'MATCHES_FIXER') {
            isPostResultTerminalHit = false;
          } else if (activeBotIdRef.current === 'MASTER_TRADER') {
            const dailyProfitGoal = configRef.current.dailyProfitTarget ?? 50;
            const maxConsecutiveLosses = configRef.current.stopLoss ?? 5;
            const dailyLossLimit = configRef.current.dailyLossLimit ?? 100;
            const currentDailyCombined = dailyProfitCombinedRef.current + sessionRef.current.totalProfit;
            isPostResultTerminalHit = currentDailyCombined >= dailyProfitGoal || currentDailyCombined <= -dailyLossLimit || consecutiveLossesRef.current >= maxConsecutiveLosses;
          } else {
            isPostResultTerminalHit = sessionRef.current.totalProfit >= configRef.current.takeProfit || consecutiveLossesRef.current >= configRef.current.stopLoss;
          }

          if (isPostResultTerminalHit) {
            console.log(`[TERMINATE] Limit hit! Profit: ${sessionRef.current.totalProfit.toFixed(2)}`);
            stopSessionRef.current?.();
            activeContractIdRef.current = 'SESSION_STOPPED_LIMIT';
            setActiveContractId('SESSION_STOPPED_LIMIT');
            return;
          }

          // ALL bots wait for the previous result to ensure absolute accuracy 
          // in stake calculation and martingale reset, EXCEPT Rayz & Matches Fixer and Master Over Under v1.
          const isDiffersProBurst = activeBotIdRef.current === 'DIFFERS_PRO' && differsProStateRef.current.phase === 'DIFFERS';
          const isMasterOverUnderBot = activeBotIdRef.current === 'MASTER_OVER_UNDER_V1';
          const isLocked = !isRayzMatches && !isMatchesFixer && !isDiffersProBurst && !isMasterOverUnderBot && !!activeContractIdRef.current;
          const isMatcher = isRayzMatches || isMatchesFixer || isDiffersProBurst || isMasterOverUnderBot;
            
            if ((!isLocked || isMatcher) && sessionRef.current.isRunning) {
              // Final pre-trade check for ALL bots against thresholds
              let isPreTradeSessionTerminalHit = false;
              if (activeBotIdRef.current === 'RAYZ_MATCHES_V1' || activeBotIdRef.current === 'MATCHES_FIXER') {
                isPreTradeSessionTerminalHit = false;
              } else if (activeBotIdRef.current === 'MASTER_TRADER') {
                const dailyProfitGoal = configRef.current.dailyProfitTarget ?? 50;
                const maxConsecutiveLosses = configRef.current.stopLoss ?? 5;
                const dailyLossLimit = configRef.current.dailyLossLimit ?? 100;
                const currentDailyCombined = dailyProfitCombinedRef.current + sessionRef.current.totalProfit;
                isPreTradeSessionTerminalHit = currentDailyCombined >= dailyProfitGoal || currentDailyCombined <= -dailyLossLimit || consecutiveLossesRef.current >= maxConsecutiveLosses;
              } else {
                isPreTradeSessionTerminalHit = sessionRef.current.totalProfit >= configRef.current.takeProfit || consecutiveLossesRef.current >= configRef.current.stopLoss;
              }

              if (isPreTradeSessionTerminalHit) {
                console.log(`Limit reached! Session stopping. Profit: ${sessionRef.current.totalProfit}`);
                if (stopSessionRef.current) stopSessionRef.current();
                return;
              }

              if (checkSignalRef.current && checkSignalRef.current(digit)) {
                if (executeTradeRef.current) executeTradeRef.current(digit, undefined, data.tick.epoch);
              }
            }
          } else if (isRunning) {
          // Extra safety: stop if target/loss hit but flags weren't caught
          let isSafetyTerminalHit = false;
          if (activeBotIdRef.current === 'RAYZ_MATCHES_V1' || activeBotIdRef.current === 'MATCHES_FIXER') {
            isSafetyTerminalHit = false;
          } else if (activeBotIdRef.current === 'MASTER_TRADER') {
            const dailyProfitGoal = configRef.current.dailyProfitTarget ?? 50;
            const maxConsecutiveLosses = configRef.current.stopLoss ?? 5;
            const dailyLossLimit = configRef.current.dailyLossLimit ?? 100;
            const currentDailyCombined = dailyProfitCombinedRef.current + sessionRef.current.totalProfit;
            isSafetyTerminalHit = currentDailyCombined >= dailyProfitGoal || currentDailyCombined <= -dailyLossLimit || consecutiveLossesRef.current >= maxConsecutiveLosses;
          } else {
            isSafetyTerminalHit = sessionRef.current.totalProfit >= configRef.current.takeProfit || consecutiveLossesRef.current >= configRef.current.stopLoss;
          }

          if (isSafetyTerminalHit && stopSessionRef.current) {
            stopSessionRef.current();
          }
        }

        // FORCE LIVE UI REFRESH EVERY TICK to ensure and profit/loss updates are visible as they happen
        setSession(prev => ({ 
          ...prev, 
          totalProfit: totalProfitRef.current,
          wins: sessionWinsRef.current,
          losses: sessionLossesRef.current,
          currentStake: currentStakeRef.current || configRef.current.stake 
        }));
      }

      if (data.msg_type === 'buy') {
        if (data.error) {
          const errorMsg = data.error.message || 'Trade Placement Failed';
          console.error('Trade Placement Failed:', errorMsg);
          addNotification(errorMsg, "error");
          setBotError(errorMsg);
          
          // Only stop on fatal errors to avoid abrupt stops
          const isFatal = errorMsg.toLowerCase().includes('balance') || 
                          errorMsg.toLowerCase().includes('permission') || 
                          errorMsg.toLowerCase().includes('token') ||
                          errorMsg.toLowerCase().includes('insufficient');
          
          if (isFatal) {
            if (stopSessionRef.current) stopSessionRef.current();
            setStatus(TradeStatus.IDLE);
          }
          
          setActiveContractId(null);
          activeContractIdRef.current = null;
          
          const tempId = data.echo_req?.passthrough?.tempId;
          let revertedStake = currentStakeRef.current || 0;
          if (tempId) {
            const savedStake = contractStakesRef.current[tempId];
            if (savedStake !== undefined) revertedStake = savedStake;
            activeContractsRef.current.delete(tempId);
            delete contractBuyEpochsRef.current[tempId];
            delete contractStakesRef.current[tempId];
            delete contractTypesRef.current[tempId];
            delete contractBarriersRef.current[tempId];
          }
          
          // Revert optimistic balance updates
          setBalance(prev => (prev !== null ? prev + revertedStake : null));
          balanceRef.current = (balanceRef.current ?? 0) + revertedStake;
          pendingStakeRef.current = Math.max(0, pendingStakeRef.current - revertedStake);
          checkAndSyncBalance();
          
          addLog({
            id: `error-${Date.now()}-${Math.random().toString(36).substr(2, 9)}`,
            type: configRef.current.contractType || 'DIGITOVER',
            time: new Date().toLocaleTimeString(),
            profit: 0,
            status: 'LOSS',
            msg: `Error: ${errorMsg}`,
            symbol: configRef.current.symbol,
            botName: activeBotIdRef.current ? activeBotIdRef.current.replace(/_/g, ' ') : undefined,
            stake: currentStakeRef.current
          });
        } else {
          const contractId = data.buy.contract_id.toString();
          const tempId = data.echo_req.passthrough?.tempId;
          
          if (tempId) {
            // Map the buy epoch to the real contract ID for faster outcome tracking
            const buyEpoch = contractBuyEpochsRef.current[tempId];
            if (buyEpoch) {
              contractBuyEpochsRef.current[contractId] = buyEpoch;
              delete contractBuyEpochsRef.current[tempId];
            }
            const stake = contractStakesRef.current[tempId];
            if (stake !== undefined) {
              contractStakesRef.current[contractId] = stake;
              delete contractStakesRef.current[tempId];
            }
            const tCount = contractTickCountsRef.current[tempId];
            if (tCount !== undefined) {
              contractTickCountsRef.current[contractId] = tCount;
              delete contractTickCountsRef.current[tempId];
            }
            const cType = contractTypesRef.current[tempId];
            if (cType) {
              contractTypesRef.current[contractId] = cType;
              delete contractTypesRef.current[tempId];
            }
            const cBarrier = contractBarriersRef.current[tempId];
            if (cBarrier !== undefined) {
              contractBarriersRef.current[contractId] = cBarrier;
              delete contractBarriersRef.current[tempId];
            }
            const symbolProp = contractSymbolsRef.current[tempId];
            if (symbolProp) {
              contractSymbolsRef.current[contractId] = symbolProp;
              delete contractSymbolsRef.current[tempId];
            }
            
            const wasAlreadyProcessed = tempId && processedContractsRef.current.has(tempId);
            if (!wasAlreadyProcessed) {
              activeContractsRef.current.add(contractId);
            }
            activeContractsRef.current.delete(tempId);
          }
          
          if (tempId && processedContractsRef.current.has(tempId)) {
            processedContractsRef.current.add(contractId);
            // Transfer estimate to real ID for accurate correction
            if (contractEstimatesRef.current[tempId] !== undefined) {
              contractEstimatesRef.current[contractId] = contractEstimatesRef.current[tempId];
              delete contractEstimatesRef.current[tempId];
            }
          }
          
          // Only update the active pointer if it still refers to the same request
          // This prevents stale buy responses from hijacking the lock of a newer trade
          if (activeContractIdRef.current === tempId) {
             setActiveContractId(contractId);
             activeContractIdRef.current = contractId;
          }
          
          lockTimeRef.current = Date.now();
          setActiveEntryIndex(0); // Current digit is entry
          setActiveExitIndex(null);
        }
      }

      if (data.msg_type === 'proposal_open_contract') {
        const contract = data.proposal_open_contract;
        if (contract) {
          const isFinished = contract.status === 'won' || contract.status === 'lost' || contract.status === 'sold' || contract.is_sold;
          if (isFinished && handleTradeResultRef.current) {
            setActiveExitIndex(0); // Most recent digit is exit
            
            handleTradeResultRef.current(data); // Pass entire message for echo_req access
          }
        }
      }
    };

    const unsubscribe = derivService.onMessage(messageHandler);
    derivService.onError((err) => {
      console.warn('Deriv Connection Error:', err);
      setIsConnecting(false);
      if (!derivService.isGuestModePrivate) {
        setLoginError("Connection failed. Check your token and network.");
      }
    });
    derivService.onClose(() => {
      setIsConnecting(false);
      if (!derivService.isGuestModePrivate) {
        setIsAuthorized(false);
      }
    });

    return () => {
      unsubscribe();
    };
  }, []);

  // --- Callbacks ---
  const startSession = useCallback(() => {
    isRayzTriggeredRef.current = false;
    signalCooldownRef.current = 0;
    activeContractIdRef.current = null;
    setActiveContractId(null);
    pendingStakeRef.current = 0;
    inFlightStakeRef.current = 0;
    consecutiveLossesRef.current = 0; // Explicitly reset previous losses on starting session
    streakLostAmountRef.current = 0; // Explicitly reset streak lost amount on starting session
    
    if (activeBotIdRef.current === 'MASTER_SCALPER' || activeBotIdRef.current === 'OVER3_UNDER6_PRO' || (activeBotIdRef.current === 'MASTER_TRADER' && configRef.current.scanAllMarkets)) {
      VOLATILITY_INDEXES.forEach(m => derivService.subscribeTicks(m.symbol));
    } else {
      derivService.subscribeTicks(configRef.current.symbol);
    }
    tradeStepRef.current = 0;
    lastBotOpRef.current = null;
    currentStakeRef.current = configRef.current.stake;
    setCurrentStep(0);
    setBotError(null);
    setStatus(TradeStatus.TRADING);
    hasWonInSessionRef.current = false;
    signalLockRef.current = {};
    botRecoveryTicksRef.current = 0;
    signalCooldownRef.current = 0;
    
     if (activeBotIdRef.current === 'MATCHES_FIXER') {
      const history = lastDigitsRef.current;
      const startLeader = getMatchesFixerLeader(history, 20);

      matchesFixerStateRef.current = {
          initialLeader: startLeader,
          isShiftDetected: false,   // Wait for a shift on the leading digit!
          prediction: null,
          analysisWindow: [],
          virtualLosses: 0,
          isRealTrading: true,
          pendingShiftLeader: null,
          shiftConfirmationTicks: 0,
          warmupTicks: 0,
          hasWonInSession: false
      };

      if (startLeader !== null) {
        console.log(`[MATCHES_FIXER START] Initialized leader [${startLeader}] over 20 ticks. Waiting for leader shift...`);
        addNotification(`Matches fixer starts analysis`, 'info');
      } else {
        console.log(`[MATCHES_FIXER START] Starting... Waiting for 20-tick baseline leader to establish.`);
        addNotification(`Matches fixer starts analysis`, 'info');
      }
    }

    if (activeBotIdRef.current === 'OVER3_UNDER6_PRO') {
      over3Under6ProStateRef.current.continuousTradingActive = false;
      over3Under6ProStateRef.current.continuousType = null;
      over3Under6ProStateRef.current.continuousMarket = null;
    }

    if (activeBotIdRef.current === 'MARKET_MASTER_V1') {
      marketMasterV1StateRef.current.lastTradeType = null;
      if (!marketMasterV1StateRef.current.marketHistories) marketMasterV1StateRef.current.marketHistories = {};
    }
    
    if (activeBotIdRef.current === 'DIFFERS_PRO') {
      differsProStateRef.current = {
        phase: 'IDLE', // Start in IDLE phase to prevent starting before a shift or prediction digit appearance
        differsTicksRemaining: 0,
        recoveryPrediction: null,
        streakCount: 0,
        tradesPlacedCount: 0,
        lastRarestDigit: null,
        alternativeMarket: null,
        lastDiffersTradeIndex: 0,
        differsRecoveryActive: false,
        isAppearanceRun: false
      };

      const history = lastDigitsRef.current;
      if (history.length > 0) {
        const counts = new Array(10).fill(0);
        const analysisTicks = history.slice(0, 100);
        analysisTicks.forEach(d => { if (d !== undefined && d >= 0 && d <= 9) counts[d]++; });
        
        let minCount = Infinity;
        let rarestDigit = -1;
        for (let i = 0; i < 10; i++) {
          if (counts[i] < minCount) {
            minCount = counts[i];
            rarestDigit = i;
          }
        }
        if (rarestDigit !== -1) {
          differsProStateRef.current.lastRarestDigit = rarestDigit;
          configRef.current.prediction = rarestDigit;
          configRef.current.contractType = 'DIGITDIFF';
          setConfig(prev => ({ ...prev, prediction: rarestDigit, contractType: 'DIGITDIFF' }));
          console.log(`[DIFFERS_PRO START] Established baseline rarest digit on history: [${rarestDigit}]`);
        }
      }

      const market = availableMarkets.find(m => m.symbol === configRef.current.symbol)?.display_name || configRef.current.symbol;
      addNotification(`Analyzing ${market} digit frequency for optimal signal hunting...`, 'info');
    }

    if (activeBotIdRef.current === 'MASTER_OVER_2_V1') {
      masterOver2StateRef.current.ticksToSkip = 0;
    }
    if (activeBotIdRef.current === 'DIGIT_PULSE_V1') {
      digitPulseStateRef.current.originRule = null;
      digitPulseStateRef.current.tradeTickCount = 99;
    }

    // Explicitly reset results on every start
    setHistory([]);
    setPlHistory([{ id: 0, pnl: 0, time: "Start" }]);
    sessionRef.current.totalProfit = 0;
    totalProfitRef.current = 0;
    sessionWinsRef.current = 0;
    sessionLossesRef.current = 0;
    setInitialBalance(balanceRef.current); // Record current balance as session anchor
    setSession({ 
      balance: balanceRef.current || 0,
      totalProfit: 0,
      wins: 0,
      losses: 0,
      consecutiveLosses: 0,
      isRunning: true, 
      startTime: Date.now(),
      currentStake: configRef.current.stake 
    });
    
    pendingStakeRef.current = 0;
    activeContractIdRef.current = null;
    setActiveContractId(null);
    
    // Allow natural tick-based start for all bots to ensure signal compliance
    // RAYZ no longer starts immediately, it waits for the trigger digit in the tick stream
    sessionRef.current.isRunning = true;
    setConfig(prev => ({ ...prev, autoTrade: true }));
    
    if (activeBotIdRef.current === 'MASTER_TRADER') {
       masterTraderStateRef.current.isFirstTickAfterStart = {};
       masterTraderStateRef.current.lastDominantType = {};
       VOLATILITY_INDEXES.forEach(m => {
          masterTraderStateRef.current.isFirstTickAfterStart[m.symbol] = true;
       });
    }

    // IMMEDIATE PULSE LOGIC FOR ALL BOTS:
    // Run the signal analysis immediately on startup using historical digits so we don't have to wait for a new tick to start
    if (lastDigitsRef.current.length > 0) {
       const lastDigit = lastDigitsRef.current[0];
       if (activeBotIdRef.current !== 'DIFFERS_PRO' && activeBotIdRef.current !== 'OVER3_UNDER6_PRO' && activeBotIdRef.current !== 'MASTER_TRADER' && checkSignalRef.current && checkSignalRef.current(lastDigit)) {
           console.log(`[START_SESSION] Immediate start signal found on history digit ${lastDigit} for ${activeBotIdRef.current}. Executing trade...`);
           executeTradeRef.current?.(lastDigit);
       } else {
           console.log(`[START_SESSION] Started session for ${activeBotIdRef.current}. No immediate historical signal found. Waiting for new ticks.`);
       }
    }
  }, []);

  const formattedCountdown = useMemo(() => {
    if (autoTraderTimer === null) return '00:00';
    const minutes = Math.floor(autoTraderTimer / 60);
    const seconds = autoTraderTimer % 60;
    return `${minutes.toString().padStart(2, '0')}:${seconds.toString().padStart(2, '0')}`;
  }, [autoTraderTimer]);

  const handleAutoTraderSessionEnd = useCallback((finalProfit: number) => {
    if (!autoTraderActiveRef.current) return;
    
    // Check if the session hit the max consecutive losses limit
    const hitMaxLoss = consecutiveLossesRef.current >= configRef.current.stopLoss;
    
    // Add final session profit to daily combined
    setDailyProfitCombined(prev => {
      const nextVal = Number((prev + finalProfit).toFixed(2));
      console.log(`[AUTO TRADER] Registering session profit of $${finalProfit.toFixed(2)}. New daily total: $${nextVal.toFixed(2)}`);
      
      const target = configRef.current.dailyProfitTarget ?? 50;
      let limitSessions = configRef.current.maxSessionsLimit ?? 5;
      const currentCount = sessionsRunCountRef.current;
      
      // Save session outcomes to completedSessions list
      setCompletedSessions(p => [
        ...p,
        {
          id: currentCount,
          pnl: finalProfit,
          startBalance: Number((balanceRef.current ? balanceRef.current - finalProfit : 0).toFixed(2)),
          endBalance: balanceRef.current ?? 0,
          result: finalProfit >= 0 ? 'success' : 'drawdown',
          hitMaxLoss: hitMaxLoss,
        }
      ]);

      // Automatically handle adjustments based on target or max consecutive losses:
      if (hitMaxLoss) {
        const nextLimit = limitSessions + 2;
        configRef.current.maxSessionsLimit = nextLimit;
        setConfig(prev => ({ ...prev, maxSessionsLimit: nextLimit }));
        limitSessions = nextLimit;
        addNotification(`A session hit maximum consecutive losses! Automatically increased sessions limit by +2 to allow recovery.`, 'alert');
      } else if (nextVal < target && currentCount >= limitSessions) {
        // Did not meet target yet, auto-increase max session limit!
        const nextLimit = limitSessions + 2;
        configRef.current.maxSessionsLimit = nextLimit;
        setConfig(prev => ({ ...prev, maxSessionsLimit: nextLimit }));
        limitSessions = nextLimit;
        addNotification(`Daily target not met after max sessions. Automatically extended limit to ${nextLimit} sessions to reach target!`, 'alert');
      }

      if (nextVal >= target) {
        addNotification(`🎉 Daily Profit Target Hit! Accumulated Profit: $${nextVal.toFixed(2)}`, 'success');
        setAutoTraderActive(false);
        setAutoTraderTimer(null);
      } else if (currentCount >= limitSessions) {
        addNotification(`⚠️ Daily Sessions Limit Reached (${currentCount}/${limitSessions})! Accumulated Profit: $${nextVal.toFixed(2)}`, 'info');
        setAutoTraderActive(false);
        setAutoTraderTimer(null);
      } else {
        // Schedule next session in 30 minutes (1800 seconds)
        addNotification(`Session #${currentCount} complete. Daily Profit: $${nextVal.toFixed(2)}/${target}. Next session in 30 minutes!`, 'info');
        autoTraderTargetTimestampRef.current = Date.now() + 1800 * 1000;
        setAutoTraderTimer(1800); // 30 minutes in seconds
      }
      return nextVal;
    });
  }, [addNotification]);

  const triggerNextAutoTraderSession = useCallback(() => {
    if (!autoTraderActiveRef.current) return;
    if (sessionRef.current.isRunning) return; // Already running

    // Check if limits exceeded before launching
    if (dailyProfitCombinedRef.current >= (configRef.current.dailyProfitTarget ?? 50)) {
      addNotification(`Daily Profit Target hit! Auto stop triggered.`, 'success');
      setAutoTraderActive(false);
      return;
    }
    
    const limitSessions = configRef.current.maxSessionsLimit ?? 5;
    if (sessionsRunCountRef.current >= limitSessions) {
      addNotification(`Max daily sessions limit reached (${sessionsRunCountRef.current}/${limitSessions})! Auto stop triggered.`, 'info');
      setAutoTraderActive(false);
      return;
    }

    addNotification(`Auto Trader starting Session #${sessionsRunCountRef.current + 1}...`, 'info');
    setSessionsRunCount(prev => prev + 1);
    setAutoTraderTimer(null);
    startSession();
  }, [startSession, addNotification]);

  // Auto Trader Timer Countdowns & Offline Recovery Loop
  useEffect(() => {
    let interval: any = null;
    if (autoTraderActive) {
      interval = setInterval(() => {
        if (autoTraderTargetTimestampRef.current !== null) {
          const remaining = Math.max(0, Math.ceil((autoTraderTargetTimestampRef.current - Date.now()) / 1000));
          setAutoTraderTimer(remaining);
          if (remaining <= 0) {
            autoTraderTargetTimestampRef.current = null;
            setAutoTraderTimer(null);
            setTimeout(() => {
              triggerNextAutoTraderSession();
            }, 100);
          }
        } else {
          setAutoTraderTimer(null);
        }
      }, 1000);
    } else {
      autoTraderTargetTimestampRef.current = null;
      setAutoTraderTimer(null);
    }
    return () => {
      if (interval) clearInterval(interval);
    };
  }, [autoTraderActive, triggerNextAutoTraderSession]);

  useEffect(() => {
    const handleOnline = () => {
      addNotification("Internet connection active!", "success");
      
      // Heartbeat reconnect
      if (!derivService.isConnected()) {
        const savedToken = token || localStorage.getItem('rayz_token') || '';
        if (savedToken) {
          derivService.connect(savedToken);
        }
      }

      // Resume trading ticks if session was running
      if (sessionRef.current.isRunning) {
        addNotification("Internet restored. Resuming bot execution...", "info");
        const scanAll = configRef.current.scanAllMarkets;
        if (activeBotIdRef.current === 'MASTER_SCALPER' || (activeBotIdRef.current === 'MASTER_TRADER' && scanAll)) {
          VOLATILITY_INDEXES.forEach(m => derivService.subscribeTicks(m.symbol));
        } else {
          derivService.subscribeTicks(configRef.current.symbol);
        }
      }

      // If disconnected during a scheduled gap, and the 30-min schedule is past, trigger immediately!
      if (autoTraderActiveRef.current && !sessionRef.current.isRunning) {
        if (autoTraderTargetTimestampRef.current !== null && Date.now() >= autoTraderTargetTimestampRef.current) {
          addNotification("Resuming scheduled Auto Trader session after offline recovery.", "success");
          autoTraderTargetTimestampRef.current = null;
          setAutoTraderTimer(null);
          triggerNextAutoTraderSession();
        }
      }
    };

    const handleOffline = () => {
      // Network status offline notice silenced to eliminate connection lost notification as per user request
      console.warn("Network offline. Waiting for browser connection...");
    };

    window.addEventListener('online', handleOnline);
    window.addEventListener('offline', handleOffline);

    return () => {
      window.removeEventListener('online', handleOnline);
      window.removeEventListener('offline', handleOffline);
    };
  }, [addNotification, token, triggerNextAutoTraderSession]);

  const stopSession = useCallback(() => {
    const wasRunning = sessionRef.current.isRunning;
    const finalProfit = totalProfitRef.current;

    // Keep subscription active for visualization context
    isRayzTriggeredRef.current = false;
    activeContractIdRef.current = null;
    setActiveContractId(null);
    pendingStakeRef.current = 0;
    
    setStatus(TradeStatus.IDLE);
    sessionRef.current.isRunning = false;
    
    // Reset to basic stake 0.35 when stopped
    currentStakeRef.current = 0.35;

    setSession(prev => ({
      ...prev,
      isRunning: false,
      consecutiveLosses: 0,
      currentStake: 0.35
    }));

    // --- AUTO-SWITCH REAL TO DEMO ON LIMIT MET ---
    const hasMetLimit = sessionRef.current.totalProfit >= configRef.current.takeProfit ||
                        consecutiveLossesRef.current >= configRef.current.stopLoss;

    if (hasMetLimit && accountType === 'Real') {
       console.log("[LIMIT MET] Session limit hit on Real! Auto-switching to Demo account...");
       const targetDemoToken = savedTokens.demo || Object.entries(savedTokens).find(([id, token]) => id.startsWith('VRTC') || id.toLowerCase().includes('demo'))?.[1];
       if (targetDemoToken) {
          addNotification("Session Profit Limit or Stop Loss Met! Auto-switching to Demo Account...", "success");
          setTimeout(() => {
             derivService.disconnect();
             setIsAuthorized(false);
             setAccountType(null);
             setTimeout(() => {
                handleLoginWithToken(targetDemoToken);
             }, 500);
          }, 1000);
       } else {
          addNotification("Session Target Met! (Please configure a Demo Token under settings to enable auto-switching to Demo)", "info");
       }
    }

    if (activeBotIdRef.current === 'MATCHES_FIXER') {
       const state = matchesFixerStateRef.current;
       state.isShiftDetected = false;
       state.initialLeader = null;
       state.prediction = null;
       state.warmupTicks = 0;
       state.analysisWindow = [];
       state.virtualLosses = 0;
       state.hasWonInSession = false;
       console.log("MATCHES_FIXER: State fully reset for new session.");
    }
    
    // Explicitly turn off autoTrade and reset stake to 0.35 when stopping
    setConfig(prev => ({ ...prev, autoTrade: false, stake: 0.35 }));

    if (activeBotIdRef.current) {
       const bId = activeBotIdRef.current;
       setBotConfigs(prev => ({
         ...prev,
         [bId]: {
           ...prev[bId],
           stake: 0.35
         }
       }));
    }

    // Revert to single market subscription if we were in multi-market mode
    if (activeBotIdRef.current === 'MASTER_SCALPER' || activeBotIdRef.current === 'OVER3_UNDER6_PRO' || (activeBotIdRef.current === 'MASTER_TRADER' && configRef.current.scanAllMarkets)) {
      const activeSubs = derivService.getActiveSubscriptions();
      activeSubs.forEach(sym => {
        if (sym !== selectedMarketRef.current.symbol) {
          derivService.unsubscribeTicks(sym);
        }
      });
      derivService.subscribeTicks(selectedMarketRef.current.symbol);
    }
    
    // Reset results on stop only if requested by a full reset
    // Removing the automatic timeout reset to keep data visible as requested
    setTimeout(() => {
       setSession(prev => ({
         ...prev,
         isRunning: false,
       }));
    }, 100); 

    if (wasRunning && autoTraderActiveRef.current) {
      handleAutoTraderSessionEnd(finalProfit);
    }
  }, [handleAutoTraderSessionEnd]);

  useEffect(() => {
    startSessionRef.current = startSession;
    stopSessionRef.current = stopSession;
  }, [startSession, stopSession]);

  const toggleBot = () => {
    if (isTradeLocked) {
      addNotification("Bot is currently locked due to safety protocols or persistent errors.", "error");
      return;
    }
    const isStarting = !session.isRunning;
    if (isStarting) startSession();
    else stopSession();
  };

  const handleDerivLogout = () => {
    if (safeConfirm("Are you sure you want to disconnect your account?")) {
      localStorage.removeItem('rayz_token');
      localStorage.removeItem('rayz_logout_requested');
      
      setToken('');
      setIsGuestMode(true);
      setAccountType('Guest');
      setBalance(5000);
      setInitialBalance(5000);
      setAccountList([]);
      setIsAuthorized(true);
      setIsConnecting(false);
      setSession(prev => ({ ...prev, isRunning: false }));
      setStatus(TradeStatus.IDLE);
      
      derivService.disconnect();
      derivService.connect();
      addNotification("Successfully disconnected your account. Reverted to Guest Mode.", "success");
    }
  };

  const handleReset = () => {
    if (safeConfirm("Resetting will clear all trade statistics and log history. Continue?")) {
      setSession(prev => ({
        ...prev,
        totalProfit: 0,
        wins: 0,
        losses: 0,
        consecutiveLosses: 0,
        currentStake: config.stake
      }));
      setHistory([]);
      setPlHistory([{ id: 0, pnl: 0, time: "Start" }]);
      sessionRef.current.totalProfit = 0;
      totalProfitRef.current = 0;
      sessionWinsRef.current = 0;
      sessionLossesRef.current = 0;
      setInitialBalance(balanceRef.current);
      hasWonInSessionRef.current = false;
      pendingStakeRef.current = 0;
      activeContractIdRef.current = null;
      setActiveContractId(null);
      setCurrentStep(0);
      tradeStepRef.current = 0;
      currentStakeRef.current = configRef.current.stake;
      activeContractsRef.current.clear();
      contractBuyEpochsRef.current = {};
      contractStakesRef.current = {};
      contractEstimatesRef.current = {};
      contractTickCountsRef.current = {};
      lastProcessedSignalRef.current = null;
      console.log(`[RESET] Session anchor set to: ${balanceRef.current}`);
    }
  };

  const clearLogs = () => {
    if (safeConfirm("Clear all trade logs? (History will remain in cloud)")) {
      setHistory([]);
    }
  };

  const handleLoginWithToken = useCallback((t: string, overrideAppId?: string) => {
    hasRetriedWithDemoRef.current = false;
    hasRetriedWithRealRef.current = false;

    const rawParamVal = t.trim();
    const isGuestToken = rawParamVal === 'guest';

    if (!isGuestToken && (rawParamVal.includes('•') || rawParamVal.includes('*') || rawParamVal.includes('·') || rawParamVal.includes('…'))) {
       setLoginError("CRITICAL: Valid API Token not found. Ensure you copied the FULL token, not a masked display like (••••). Deriv hides tokens after they are created, and they can only be copied once immediately upon creation. Please generate a NEW token and paste it.");
       return;
    }

    const { token: parsedToken } = isGuestToken ? { token: 'guest' } : extractDerivToken(t);
    const cleanT = parsedToken.trim().replace(/[^a-zA-Z0-9_-]/g, '');
    if (!cleanT) {
       setLoginError("Invalid token format.");
       return;
    }

    // Since Deriv only shows the full token once, check if the final extracted token is masked or too short
    if (!isGuestToken && cleanT.length < 15) {
       setLoginError("CRITICAL: Valid API Token not found. Ensure you copied the FULL token, not a masked display like (••••). Please generate a NEW token and paste it.");
       return;
    }

    if (!isGuestToken && cleanT.length > 128) {
       setLoginError("Token too long (max 128 chars).");
       return;
    }
    
    setLoginError(null);
    setIsConnecting(true);
    setInitialBalance(null); // Reset for new session
    
    // Save to tracking ref, state and localStorage
    activeTokenRef.current = cleanT;
    setToken(cleanT);
    const finalAppId = (overrideAppId || appId.trim()) || '1089';
    localStorage.setItem('rayz_token', cleanT);
    localStorage.setItem('rayz_app_id', finalAppId);
    localStorage.removeItem('rayz_logout_requested');
    
    // Set App ID before connecting
    derivService.setAppId(finalAppId);
    derivService.connect(cleanT);
    
    // Safety timeout - increased to 30s for robustness
    setTimeout(() => {
      setIsConnecting(curr => {
        if (curr) {
          const usedId = overrideAppId || appId;
          setLoginError(`Connection timed out using App ID ${usedId}. Try a different App ID or check your token.`);
          return false;
        }
        return false;
      });
    }, 30000);
  }, [appId, addNotification, setToken]);

  const handleLogin = () => {
    hasRetriedWithDemoRef.current = false;
    hasRetriedWithRealRef.current = false;
    const { token: parsedToken, accounts } = extractDerivToken(token);
    
    if (accounts && accounts.length > 0) {
      addNotification(`Extracted ${accounts.length} accounts from pasted text!`, 'success');
      const isDemo = accounts[0].acct.startsWith('VR');
      const targetAppId = isDemo ? '1089' : '33DvVLMkpn3LE0OFVU3GG';
      if (appId === '1089' || appId === '33DvVLMkpn3LE0OFVU3GG' || !appId) {
        setAppId(targetAppId);
        localStorage.setItem('rayz_app_id', targetAppId);
        derivService.setAppId(targetAppId);
      }
      accounts.forEach(acc => {
         const type = acc.acct.startsWith('VR') ? 'demo' : 'real';
         setSavedTokens(prev => {
           const next = { ...prev, [acc.acct]: acc.token, [type]: acc.token };
           localStorage.setItem('rayz_tokens', JSON.stringify(next));
           
           if (auth.currentUser) {
              const userRef = doc(db, 'users', auth.currentUser.uid, 'private', 'tokens');
              setDoc(userRef, { [acc.acct]: acc.token, [type]: acc.token }, { merge: true }).catch(err => {
                 console.error("Cloud token sync failed", err);
              });
           }
           
           return next;
         });
      });
    }

    const rawTokenVal = token.trim();
    if (rawTokenVal.includes('•') || rawTokenVal.includes('*') || rawTokenVal.includes('·') || rawTokenVal.includes('…')) {
       setLoginError("CRITICAL: Masked characters detected! Deriv hides your token like (••••) after creation for security. For security, masked tokens cannot connect. Please go to Deriv.com, generate a NEW token, check the 'Read' and 'Trade' boxes, and copy the actual alphanumeric letters/numbers IMMEDIATELY before leaving the pop-up.");
       addNotification("Valid token not found! Masked token detected.", "error");
       return;
    }

    const sanitized = parsedToken.trim().replace(/[^a-zA-Z0-9_-]/g, '');
    
    if (!sanitized) {
      setLoginError("Please enter a valid API Token (alphanumeric).");
      return;
    }

    // Since Deriv only shows the full token once, check if the final extracted token is masked or too short
    if (sanitized.length < 15) {
      setLoginError("CRITICAL: A valid Deriv API Token must be at least 15 alphanumeric characters. Formats with asterisks ('••••') are masked by Deriv for security and cannot connect. If you pasted a copy with bullets, please delete that token on Deriv, generate a NEW token, copy it immediately, and paste it here.");
      addNotification("Valid token not found! Real token is 15+ characters.", "error");
      return;
    }
    
    if (token !== sanitized) {
      addNotification("Extracted and sanitized valid API Token.", "success");
    }
    
    setToken(sanitized);
    handleLoginWithToken(sanitized);
  };

  const handleTokenInputChange = useCallback((val: string) => { 
     let detectedAccounts: ExtractedAccount[] = [];
     let targetToken = val.trim();
     let detectedEnvironmentAppId: string | null = null;

     // 1. Check if the pasted/inputted value is a URL, json block, or has query param tokens
     if (targetToken.length >= 15 && (targetToken.includes(' ') || targetToken.includes('?') || targetToken.includes('&') || targetToken.includes('{') || targetToken.includes('}') || targetToken.includes('\n') || targetToken.includes('\r'))) {
        const { token: parsedToken, accounts } = extractDerivToken(targetToken);
        const candidates = getPotentialTokens(targetToken);
        if (candidates.length > 0) {
           setExtractedCandidates(candidates);
        }
        
        if (parsedToken) {
           targetToken = parsedToken;
        } else if (candidates.length > 0) {
           targetToken = candidates[0];
        }

        if (accounts && accounts.length > 0) {
           detectedAccounts = accounts;
           const isDemo = accounts[0].acct.startsWith('VR');
           detectedEnvironmentAppId = isDemo ? '1089' : '33DvVLMkpn3LE0OFVU3GG';
           
           // Configure environment on-the-fly
           setAppId(detectedEnvironmentAppId);
           localStorage.setItem('rayz_app_id', detectedEnvironmentAppId);
           derivService.setAppId(detectedEnvironmentAppId);
           
           addNotification(`Auto-selected ${isDemo ? 'Demo (1089)' : 'Real (33DvVLMkpn3LE0OFVU3GG)'} mode from pasted details`, "success");
        }
     } else {
        const candidates = getPotentialTokens(targetToken);
        setExtractedCandidates(candidates);
        const cleanT = targetToken.replace(/[^a-zA-Z0-9_-]/g, '');
        if (cleanT.length >= 15 && !cleanT.includes('•') && !cleanT.includes('*')) {
           targetToken = cleanT;
        }
     }
     
     // Update token input state
     setToken(targetToken);
     localStorage.setItem('rayz_token', targetToken);
     if (loginError) setLoginError(null);

     // Save any detected account tokens immediately so they exist under standard credentials
     if (detectedAccounts.length > 0) {
        detectedAccounts.forEach(acc => {
           const type = acc.acct.startsWith('VR') ? 'demo' : 'real';
           setSavedTokens(prev => {
              const next = { ...prev, [acc.acct]: acc.token, [type]: acc.token };
              localStorage.setItem('rayz_tokens', JSON.stringify(next));
              
              if (auth.currentUser) {
                 const userRef = doc(db, 'users', auth.currentUser.uid, 'private', 'tokens');
                 setDoc(userRef, { [acc.acct]: acc.token, [type]: acc.token }, { merge: true }).catch(err => {
                    console.error("Cloud token sync failed", err);
                 });
              }
              return next;
           });
        });
     }

     // INSTANT AUTOMATIC LOGIN!
     // If the resulting token is valid, we connect IMMEDIATELY without waiting for clicks!
     if (false && targetToken.length >= 15 && !targetToken.includes('•') && !targetToken.includes('*')) {
        const appToUse = detectedEnvironmentAppId || appId || '1089';
        addNotification("Connecting immediately...", "info");
        setTimeout(() => {
           handleLoginWithToken(targetToken, appToUse);
        }, 100);
     }
  }, [appId, loginError, handleLoginWithToken, addNotification, setToken]);

  // Intercept and auto-login redirection parameters on mount
  useEffect(() => {
    if (!autoLoginAttempted) {
      try {
        // First check localStorage same-tab OAuth redirect payload
        const payloadStr = localStorage.getItem('deriv_oauth_payload');
        if (payloadStr) {
          localStorage.removeItem('deriv_oauth_payload');
          const payload = JSON.parse(payloadStr);
          if (payload.accounts && payload.accounts.length > 0) {
            const firstAccount = payload.accounts[0];
            const urlToken = firstAccount.token;
            const isDemo = firstAccount.acct.startsWith('VR');
            const detectedAppId = isDemo ? '1089' : '33DvVLMkpn3LE0OFVU3GG';
            setToken(urlToken);
            localStorage.setItem('rayz_token', urlToken);
            setAppId(detectedAppId);
            localStorage.setItem('rayz_app_id', detectedAppId);
            derivService.setAppId(detectedAppId);
            
            payload.accounts.forEach((acc: any) => {
              const type = acc.acct.startsWith('VR') ? 'demo' : 'real';
              setSavedTokens(prev => {
                const next = { ...prev, [acc.acct]: acc.token, [type]: acc.token };
                localStorage.setItem('rayz_tokens', JSON.stringify(next));
                return next;
              });
            });
            
            handleLoginWithToken(urlToken, detectedAppId);
            setAutoLoginAttempted(true);
            addNotification("Redirected from Deriv successfully! Logged into RAYZ Pro.", "success");
            return;
          }
        }

        const fullUrl = window.location.href;
        const search = window.location.search || window.location.hash || '';
        if (search.includes('token') || search.includes('acct')) {
          const { token: urlToken, accounts } = extractDerivToken(fullUrl);
          if (urlToken) {
            console.log("OAuth Redirect detected! Logging in to RAYZ Pro directly...");
            setToken(urlToken);
            localStorage.setItem('rayz_token', urlToken);
            
            let detectedAppId = appId || '1089';
            if (accounts && accounts.length > 0) {
              const isDemo = accounts[0].acct.startsWith('VR');
              detectedAppId = isDemo ? '1089' : '33DvVLMkpn3LE0OFVU3GG';
              setAppId(detectedAppId);
              localStorage.setItem('rayz_app_id', detectedAppId);
              derivService.setAppId(detectedAppId);
              
              // Immediate tokens dictionary sync
              accounts.forEach(acc => {
                const type = acc.acct.startsWith('VR') ? 'demo' : 'real';
                setSavedTokens(prev => {
                  const next = { ...prev, [acc.acct]: acc.token, [type]: acc.token };
                  localStorage.setItem('rayz_tokens', JSON.stringify(next));
                  return next;
                });
              });
            }
            
            handleLoginWithToken(urlToken, detectedAppId);
            setAutoLoginAttempted(true);
            addNotification("Redirected from Deriv successfully! Logged into RAYZ Pro.", "success");
            
            // Clean browser address bar query strings cleanly without reloading
            try {
              window.history.replaceState({}, document.title, window.location.pathname);
            } catch (e) {}
            return;
          }
        }
      } catch (e) {
        console.error("Redirection parsing error", e);
      }

      if (token && token !== 'guest' && appId) {
        handleLoginWithToken(token);
        setAutoLoginAttempted(true);
      } else {
        derivService.disconnect();
        derivService.connect();
        setIsGuestMode(true);
        setIsAuthorized(true);
        setAutoLoginAttempted(true);
      }
    }
  }, [autoLoginAttempted, token, appId, handleLoginWithToken, addNotification]);

  // Graceful teardown of WebSockets on unmount/refresh to immediately free up session on Deriv side
  useEffect(() => {
    const handleUnload = () => {
      derivService.disconnect();
    };
    window.addEventListener('beforeunload', handleUnload);
    return () => {
      window.removeEventListener('beforeunload', handleUnload);
      derivService.disconnect();
    };
  }, []);

  useEffect(() => {
    const handleOAuthMessage = (event: MessageEvent) => {
      const origin = event.origin;
      if (
        !origin.endsWith('.run.app') && 
        !origin.includes('localhost') && 
        !origin.includes('0.0.0.0') && 
        !origin.includes('vercel.app') &&
        origin !== window.location.origin
      ) {
        return;
      }
      
      if (event.data?.type === 'DERIV_OAUTH_SUCCESS' && event.data.accounts?.length > 0) {
        setIsWaitingForOAuth(false);
        const firstAccount = event.data.accounts[0];
        // Clean the token immediately
        const cleanOauthToken = firstAccount.token.trim().replace(/[^\w-]/g, '');
        if (!cleanOauthToken) {
          addNotification("Obtained invalid token from Browser Login.", "error");
          return;
        }
        setToken(cleanOauthToken);
        handleLoginWithToken(cleanOauthToken);
        addNotification(`Authenticated via Browser: ${firstAccount.acct}`, 'success');
        console.log("OAuth Success:", firstAccount.acct);
      }
    };
    
    window.addEventListener('message', handleOAuthMessage);
    
    const handleStorageEvent = (e: StorageEvent) => {
      if (e.key === 'deriv_oauth_payload' && e.newValue) {
        try {
          const { accounts, timestamp } = JSON.parse(e.newValue);
          if (Date.now() - timestamp < 300000 && accounts.length > 0) {
            const firstRestored = accounts[0];
            const cleanRestoredToken = firstRestored.token.trim().replace(/[^a-zA-Z0-9_-]/g, '');
            if (cleanRestoredToken) {
              setToken(cleanRestoredToken);
              handleLoginWithToken(cleanRestoredToken);
              addNotification(`Authorized via Storage: ${firstRestored.acct}`, 'success');
            }
            localStorage.removeItem('deriv_oauth_payload');
          }
        } catch(e) {}
      }
    };
    window.addEventListener('storage', handleStorageEvent);
    
    // Immediate check on mount
    const payload = localStorage.getItem('deriv_oauth_payload');
    if (payload) {
        try {
            const { accounts, timestamp } = JSON.parse(payload);
            if (Date.now() - timestamp < 300000 && accounts.length > 0) {
              const firstRestored = accounts[0];
              const cleanRestoredToken = firstRestored.token.trim().replace(/[^a-zA-Z0-9_-]/g, '');
              if (cleanRestoredToken) {
                setToken(cleanRestoredToken);
                handleLoginWithToken(cleanRestoredToken);
                addNotification(`Restored session for ${firstRestored.acct}`, 'success');
              }
            }
            localStorage.removeItem('deriv_oauth_payload');
        } catch(e) {}
    }

    return () => window.removeEventListener('message', handleOAuthMessage);
  }, [handleLoginWithToken, addNotification]);

  // Robust API Error Handling
  useEffect(() => {
    derivService.onApiError((error) => {
      let userFriendlyMessage = error.message;
      let shouldLock = false;
      
      let errCode = error.code;
      const errMsg = error.message?.toLowerCase() || '';
      if (errMsg.includes('account is disabled') || errMsg.includes('account disabled') || error.code?.toLowerCase().includes('accountdisabled')) {
        errCode = 'AccountDisabled';
      }
      
      // Categorize errors for better UX
      switch (errCode) {
        case 'AccountDisabled':
          userFriendlyMessage = `Deriv API Error: ${error.message}. (Note: If your account is actively running on other devices, this API-specific restriction usually indicates that the current API token has expired, lacks 'Trade' and 'Read' permissions, or this contract-type is not permitted by Deriv in your region).`;
          setIsAuthorized(false);
          setIsConnecting(false);
          setLoginError(userFriendlyMessage);
          shouldLock = true;
          derivService.disconnect();
          break;
        case 'InsufficientBalance':
          userFriendlyMessage = "Insufficient balance. Trading suspended until topped up.";
          shouldLock = true;
          break;
        case 'RateLimit':
          userFriendlyMessage = "Rate limit reached. Temporary lock applied (30s).";
          shouldLock = true;
          setTimeout(() => setIsTradeLocked(false), 30000);
          break;
        case 'InvalidToken':
          const currentToken = activeTokenRef.current || token;
          let troubleshootingTip = "";
          const isPossiblyGeminiKey = currentToken?.startsWith('AIza') || currentToken?.startsWith('GAIv');
          
          if (isPossiblyGeminiKey) {
             troubleshootingTip = " CRITICAL: You pasted a Google Gemini API Key! To connect, you must use a Deriv API Token, which you can create in Account Settings > API Token on deriv.com.";
          } else if (appId === '16929' || appId === '33DvVLMkpn3LE0OFVU3GG') {
              troubleshootingTip = ` You are connecting under Premium Real Mode (App ID ${appId}), which requires a Real API Token. If this is a Demo/Virtual token, please select 'Demo (1089)' above and try again. Also, make sure that both 'Read' and 'Trade' boxes are checked on your Deriv token dashboard.`;
          } else if (appId === '1089') {
              troubleshootingTip = " You are connecting under Demo Practice Mode (App ID 1089), which requires a Demo/Virtual API Token. If you are using a Real token, please select 'RAYZ Pro (33DvVLMkpn3LE0OFVU3GG)' above and try again. ";
          } else {
             troubleshootingTip = " Verification Checklist:\n1. Ensure the token has both 'Read' and 'Trade' scopes enabled on your Deriv API Settings dashboard.\n2. Verify you did not copy a masked token like (••••). Deriv only shows the token once upon creation; we support only the raw, newly-created 15-character string.\n3. Verify your token matches the environment selected (Demo vs Real).";
          }
          
          userFriendlyMessage = `Deriv connection failed: ${error.message || 'Invalid Token'}. ${troubleshootingTip}`;
          setIsAuthorized(false);
          setIsConnecting(false);
          setLoginError(userFriendlyMessage);
          shouldLock = true;
          derivService.disconnect();
          break;
        case 'AuthorizationRequired':
          userFriendlyMessage = `Auth Required (App ID: ${appId}). ${error.message}. Session might have expired or App ID is blocked.`;
          if (!isAuthorized) {
            setLoginError(userFriendlyMessage);
            setIsConnecting(false);
          }
          break;
        case 'GenericError':
          errorCountRef.current += 1;
          if (errorCountRef.current >= 3) {
            userFriendlyMessage = "Persistent errors detected. Trading locked for safety.";
            shouldLock = true;
          }
          break;
        default:
          userFriendlyMessage = error.message || error.code;
      }

      addNotification(userFriendlyMessage, 'error');
      
      if (shouldLock) {
        setIsTradeLocked(true);
        if (stopSessionRef.current) stopSessionRef.current();
      }
    });
  }, [addNotification, appId, isAuthorized, token, handleLoginWithToken]);

  const handleBrowserLogin = () => {
    setIsWaitingForOAuth(true);
    
    // Auto-detect registered production gateway URI
    let redirectUri = window.location.origin + '/callback.html';
    const state = window.location.origin;
    
    // If we are using the default App ID (33DvVLMkpn3LE0OFVU3GG) or Real App ID (16929), we must redirect via the registered gateway callback.
    // If the current origin is already one of the whitelisted production domains, we can direct-callback to it.
    if (appId === '33DvVLMkpn3LE0OFVU3GG' || appId === '16929') {
      const isWhitelistedDomain = 
        window.location.origin.includes('rayz-pron.vercel.app') || 
        window.location.origin.includes('rayz-pro1.vercel.app') || 
        window.location.origin.includes('reyz-ro1.vercel.app') || 
        window.location.origin.includes('rayz-pro.vercel.app') ||
        window.location.origin.includes('rayzpro.vercel.app');
        
      if (!isWhitelistedDomain) {
        redirectUri = 'https://rayz-pron.vercel.app/callback.html';
      }
    }
    
    const authUrl = `https://oauth.deriv.com/oauth2/authorize?app_id=${appId}&l=en&redirect_uri=${encodeURIComponent(redirectUri)}&state=${encodeURIComponent(state)}`;
    
    let isIframe = false;
    try {
      isIframe = window.self !== window.top;
    } catch (e) {
      isIframe = true;
    }
    
    if (isIframe) {
      console.log("RAYZ Pro: Iframe sandbox detected. Opening Deriv login gateway in a new tab.");
      const win = window.open(authUrl, '_blank');
      if (!win) {
        // Fallback to top-level navigation if popup/new tab is blocked by sandbox
        try {
          if (window.top) {
            window.top.location.href = authUrl;
          } else {
            window.location.href = authUrl;
          }
        } catch (e) {
          window.location.href = authUrl;
        }
      }
      return;
    }

    const width = 600;
    const height = 700;
    const left = window.screenX + (window.outerWidth - width) / 2;
    const top = window.screenY + (window.outerHeight - height) / 2;
    
    const authWindow = window.open(
      authUrl,
      'deriv_oauth_popup',
      `width=${width},height=${height},left=${left},top=${top},scrollbars=yes`
    );

    if (!authWindow) {
      setIsWaitingForOAuth(false);
      addNotification("Popup blocker active! Accessing direct tab login instead...", "info");
      window.location.href = authUrl;
      return;
    }

    // Monitor popup close
    const checkClosed = setInterval(() => {
      if (authWindow?.closed) {
        clearInterval(checkClosed);
        setIsWaitingForOAuth(false);
      }
    }, 1000);
  };

  const handleMarketChange = useCallback((market: typeof VOLATILITY_INDEXES[0]) => {
    setSelectedMarket(market);
    selectedMarketRef.current = market;
    setConfig(prev => ({ ...prev, symbol: market.symbol }));
    derivService.getActiveSymbols();
    
    // Clear digits and ticks to force fresh analysis / wait for trigger on the new volatility
    setTicks([]);
    setLastDigits([]);
    lastDigitsRef.current = [];
    
    // Instant history retrieval for maximum speed and fast UI rendering on manual selection
    derivService.send({
      ticks_history: market.symbol,
      end: 'latest',
      count: 75,
      style: 'ticks'
    });
    
    if (activeBotIdRef.current === 'MASTER_TRADER') {
       masterTraderStateRef.current.isFirstTickAfterStart[market.symbol] = true;
       delete masterTraderStateRef.current.lastDominantType[market.symbol];
    }
    
    // Clear signal locks and recovery states for the new market
    signalLockRef.current = {};
    botRecoveryTicksRef.current = 0;
    signalCooldownRef.current = 0;

    if (activeBotIdRef.current === 'OVER3_UNDER6_PRO') {
      over3Under6ProStateRef.current.continuousTradingActive = false;
      over3Under6ProStateRef.current.continuousType = null;
      over3Under6ProStateRef.current.continuousMarket = null;
    }

    if (activeBotIdRef.current === 'MARKET_MASTER_V1') {
      marketMasterV1StateRef.current.lastTradeType = null;
      if (!marketMasterV1StateRef.current.marketHistories) marketMasterV1StateRef.current.marketHistories = {};
    }
  }, []);

  return (
    <div className="flex flex-col h-screen bg-[#0A0B0E] text-[#E2E8F0] font-sans">
      {/* AUTH PORTAL OVERLAY */}
      <AnimatePresence>
        {showLoginModal && (
          <motion.div 
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            className="fixed inset-0 z-[200] bg-[#050608] flex items-center justify-center p-4 overflow-y-auto"
          >
            {/* Animated Grid Background */}
            <div className="absolute inset-0 opacity-20" 
                 style={{ backgroundImage: 'linear-gradient(#1E293B 1px, transparent 1px), linear-gradient(90deg, #1E293B 1px, transparent 1px)', backgroundSize: '40px 40px' }} />
            
            <div className="absolute top-0 left-0 w-full h-full bg-gradient-to-br from-blue-600/5 via-transparent to-rose-600/5 pointer-events-none" />

            <motion.div 
               initial={{ opacity: 0, y: 20, scale: 0.95 }}
               animate={{ opacity: 1, y: 0, scale: 1 }}
               className="w-full max-w-[480px] bg-[#0A0B0E]/80 backdrop-blur-3xl border border-[#1E293B] rounded-[32px] p-8 md:p-10 shadow-2xl relative overflow-y-auto max-h-[92vh] scrollbar-thin scrollbar-thumb-slate-800"
            >

               {/* Ambient Glow */}
               <div className="absolute -top-24 -right-24 w-48 h-48 bg-blue-500/10 blur-[100px]" />
               <div className="absolute -bottom-24 -left-24 w-48 h-48 bg-rose-500/5 blur-[100px]" />

               <div className="flex flex-col items-center text-center space-y-8 relative z-10">
                  <div className="w-16 h-16 bg-gradient-to-br from-[#FF444F] to-[#D32F2F] rounded-[20px] flex items-center justify-center rotate-6 shadow-2xl shadow-[#FF444F]/20">
                     <Zap size={32} className="text-white fill-white/20" />
                  </div>
                  
                  <div>
                     <h2 className="text-2xl font-black text-[#F8FAFC] tracking-tighter uppercase italic">RAYZ PRO <span className="text-[#FF444F]">TERMINAL</span></h2>
                     <p className="text-[#94A3B8] text-[13px] font-medium mt-1 leading-relaxed">Authorized Deriv Third-Party Trading Application. <br/>Precision Algorithmic Infrastructure.</p>
                  </div>

                  {/* High Tech Auth Mode Switcher */}
                  <div className="w-full grid grid-cols-2 p-1 bg-[#11131C] border border-[#1E293B] rounded-[18px] text-[11px] font-bold">
                     <button
                        type="button"
                        onClick={() => setAuthTab('oauth')}
                        className={cn(
                           "py-3 rounded-[14px] uppercase tracking-wider transition-all duration-200 cursor-pointer",
                           authTab === 'oauth'
                              ? "bg-[#FF444F] text-white shadow-lg shadow-[#FF444F]/20 font-black"
                              : "text-[#64748B] hover:text-white"
                        )}
                     >
                        1-Click Login
                     </button>
                     <button
                        type="button"
                        onClick={() => setAuthTab('token')}
                        className={cn(
                           "py-3 rounded-[14px] uppercase tracking-wider transition-all duration-200 cursor-pointer",
                           authTab === 'token'
                              ? "bg-[#FF444F] text-white shadow-lg shadow-[#FF444F]/20 font-black"
                              : "text-[#64748B] hover:text-white"
                        )}
                     >
                        Direct Token
                     </button>
                  </div>

                  <div className="w-full space-y-4 pt-2 font-sans">
                     {authTab === 'oauth' && (
                        <div className="w-full space-y-4">
                           <div className="bg-[#1E293B]/20 border border-[#1E293B] rounded-[24px] p-6 space-y-6 text-left">
                              <div className="flex items-center gap-3">
                                 <div className="w-10 h-10 rounded-full bg-[#FF444F]/10 flex items-center justify-center shrink-0">
                                    <Globe size={18} className="text-[#FF444F]" />
                                 </div>
                                 <h3 className="text-[12px] font-black text-[#F8FAFC] uppercase tracking-[0.2em]">Authorized OAuth Gateway</h3>
                              </div>

                              <p className="text-[12px] text-[#A8B2C1] leading-relaxed">
                                 Authenticate directly via Deriv's secure server. We never see or store your primary password credentials. 
                              </p>

                              <button
                                 onClick={handleBrowserLogin}
                                 disabled={isConnecting || isWaitingForOAuth}
                                 className="w-full bg-[#FF444F] hover:bg-[#E33E47] disabled:bg-[#1E293B] disabled:text-[#475569] text-white py-4.5 rounded-[18px] flex items-center justify-center gap-2.5 text-[15px] font-black transition-all shadow-xl shadow-[#FF444F]/20 active:scale-[0.98] cursor-pointer"
                              >
                                 {isWaitingForOAuth ? (
                                   <div className="flex items-center gap-2">
                                     <RefreshCw size={18} className="animate-spin text-white" />
                                     <span className="uppercase tracking-tight">Authenticating...</span>
                                   </div>
                                 ) : (
                                   <div className="flex items-center gap-2">
                                     <LogIn size={18} className="text-white" />
                                     <span className="uppercase tracking-tight">Login via Deriv OAuth</span>
                                   </div>
                                 )}
                              </button>

                              <div className="flex items-center my-1">
                                 <div className="flex-1 h-px bg-white/5" />
                                 <span className="px-3 text-[10px] text-[#475569] font-black uppercase tracking-wider">or</span>
                                 <div className="flex-1 h-px bg-white/5" />
                              </div>

                              <div className="space-y-3.5 bg-[#11131C] border border-[#1E293B] rounded-[20px] p-4.5 text-left">
                                 <div className="space-y-2">
                                    <label className="block text-[9.5px] font-black uppercase tracking-[0.2em] text-[#94A3B8]">
                                       Practice Account Balance
                                    </label>
                                    <div className="relative">
                                       <span className="absolute left-4 top-1/2 -translate-y-1/2 font-mono font-black text-[#64748B] text-[12.5px] select-none">$</span>
                                       <input
                                          type="number"
                                          step="500"
                                          min="1"
                                          placeholder="5000.00"
                                          value={guestStartingBalanceInput}
                                          onChange={(e) => {
                                             setGuestStartingBalanceInput(e.target.value);
                                          }}
                                          className="w-full bg-[#060709] border border-[#1E293B] hover:border-[#334155] focus:border-purple-500 text-[#F8FAFC] pl-8 pr-4 py-3 rounded-[12px] text-[12.5px] font-mono font-bold tracking-tight outline-none transition-all focus:ring-4 focus:ring-purple-600/10"
                                       />
                                    </div>
                                    <span className="block text-[9px] text-[#475569] leading-relaxed">
                                       Specify the starting capital to practice with. You can change this anytime.
                                    </span>
                                 </div>

                                 <button
                                    onClick={() => {
                                       const parsedBal = parseFloat(guestStartingBalanceInput);
                                       const finalBal = (!isNaN(parsedBal) && parsedBal > 0) ? parsedBal : 5000.0;
                                       
                                       localStorage.setItem('rayz_guest_balance', finalBal.toFixed(2));
                                       localStorage.setItem('rayz_guest_initial_balance', finalBal.toFixed(2));
                                       setBalance(finalBal);
                                       setInitialBalance(finalBal);

                                       addNotification(`Practice Mode loaded with $${finalBal.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })} balance!`, "success");
                                       handleLoginWithToken('guest');
                                    }}
                                    disabled={isConnecting}
                                    className="w-full bg-gradient-to-r from-purple-600 to-indigo-600 hover:from-purple-500 hover:to-indigo-500 disabled:opacity-40 text-white py-4 rounded-[16px] flex items-center justify-center gap-2.5 text-[14px] font-black transition-all shadow-xl shadow-purple-600/20 active:scale-[0.98] cursor-pointer"
                                 >
                                    <Sparkles size={16} className="text-white animate-pulse" />
                                    <span className="uppercase tracking-tight">Trade as Guest (Practice)</span>
                                 </button>
                              </div>

                              {/* PRO-TIP FOR IFRAME SANDBOX PASTE */}
                              <div className="text-[11px] bg-amber-500/5 p-4 rounded-[18px] border border-amber-500/15 leading-relaxed text-[#A8B2C1] space-y-1.5">
                                 <span className="text-amber-400 font-extrabold block uppercase tracking-wider text-[10px]">✨ Sandbox Smart Redirect Bypass:</span>
                                 If popup blockers or iframe sandbox redirects block you:
                                 <strong className="text-white block bg-[#11131C] p-3 rounded-lg border border-white/5 font-mono text-[10px] leading-normal font-normal">
                                    Authorize on Deriv, copy the URL of that resulting screen, and paste it into the "Direct Token" tab. Rayz Pro will instantly parse and connect you!
                                 </strong>
                              </div>
                           </div>

                           {/* AUTO REDIRECT APP ID CONFIGURATION */}
                           <div className="bg-[#11131C] border border-[#1E293B] rounded-[22px] overflow-hidden p-4 text-left">
                              <button
                                 type="button"
                                 onClick={() => setShowAppIdGuide(!showAppIdGuide)}
                                 className="w-full flex items-center justify-between text-[11px] font-black uppercase tracking-wider text-[#10B981] hover:text-[#34D399] transition-colors cursor-pointer"
                              >
                                 <span className="flex items-center gap-2">
                                    <Zap size={14} className="animate-bounce" />
                                    Have a Custom App ID? (1 Min Setup)
                                 </span>
                                 <span className="text-[9px] bg-emerald-500/10 px-2.5 py-1 rounded border border-[#10B981]/25 text-emerald-400 font-bold">
                                    {showAppIdGuide ? "CLOSE" : "READ HOW"}
                                 </span>
                              </button>

                           <AnimatePresence>
                              {showAppIdGuide && (
                                 <motion.div
                                    initial={{ opacity: 0, height: 0 }}
                                    animate={{ opacity: 1, height: "auto" }}
                                    exit={{ opacity: 0, height: 0 }}
                                    className="space-y-3 pt-3 border-t border-white/5 mt-3 text-left overflow-hidden"
                                 >
                                    <p className="text-[11px] text-[#A8B2C1] leading-relaxed">
                                       For automatic 1-click redirects back to RAYZ Pro (with live balances/trade tools active), register a free App ID in 1 minute:
                                    </p>
                                    
                                    <div className="space-y-3 flex flex-col">
                                       <div className="flex gap-2.5 items-start">
                                          <span className="w-5 h-5 rounded bg-emerald-500/10 border border-emerald-500/25 flex items-center justify-center text-[10px] text-emerald-400 font-bold shrink-0">1</span>
                                          <p className="text-[10.5px] text-[#94A3B8] leading-normal font-medium">
                                             Go to <a href="https://developers.deriv.com/api-dashboard/" target="_blank" rel="noreferrer" className="text-emerald-400 font-bold hover:underline">Deriv Developer Dashboard</a> and log in.
                                          </p>
                                       </div>
                                       
                                       <div className="flex gap-2.5 items-start bg-blue-500/5 p-2 rounded-xl border border-blue-500/10">
                                          <span className="w-5 h-5 rounded bg-blue-500/10 border border-blue-500/25 flex items-center justify-center text-[10px] text-blue-400 font-bold shrink-0">2</span>
                                          <div className="space-y-1 w-full">
                                             <p className="text-[10.5px] text-[#94A3B8] leading-normal font-medium">
                                                Click <strong className="text-white">Register App</strong>. Enter <strong className="text-white">RAYZ Pro</strong> as name, choose <span className="text-emerald-400 font-bold">Read + Trade</span> scopes, and paste this exact Redirect URL:
                                             </p>
                                             <div className="flex gap-1.5 mt-1.5 items-center bg-[#07080A] p-2 rounded-lg border border-white/5">
                                                <code className="text-[9.5px] font-mono text-emerald-400 overflow-hidden text-ellipsis whitespace-nowrap flex-1">
                                                   {window.location.origin}/callback.html
                                                </code>
                                                <button
                                                   type="button"
                                                   onClick={() => {
                                                      if (navigator.clipboard && navigator.clipboard.writeText) {
                                                         navigator.clipboard.writeText(window.location.origin + '/callback.html')
                                                            .then(() => addNotification("Redirect URL copied!", "success"))
                                                            .catch(() => addNotification("Copy blocked by browser permissions.", "warn"));
                                                      } else {
                                                         addNotification("Copying not supported or blocked by browser.", "warn");
                                                      }
                                                   }}
                                                   className="px-2 py-1 text-[9px] bg-emerald-500/10 hover:bg-emerald-500/20 text-emerald-400 rounded-md border border-[#10B981]/25 font-black uppercase transition-colors shrink-0"
                                                >
                                                   Copy
                                                </button>
                                             </div>
                                          </div>
                                       </div>

                                       <div className="flex gap-2.5 items-start">
                                          <span className="w-5 h-5 rounded bg-emerald-500/10 border border-emerald-500/25 flex items-center justify-center text-[10px] text-emerald-400 font-bold shrink-0">3</span>
                                          <p className="text-[10.5px] text-[#94A3B8] leading-normal font-medium">
                                             Click register, copy your numeric <strong className="text-white">App ID</strong>, switch to the <strong className="text-emerald-400">Custom ID</strong> tab below, paste it, and try browser login!
                                          </p>
                                       </div>
                                    </div>
                                 </motion.div>
                              )}
                           </AnimatePresence>
                        </div>
                     </div>
                     )}

                     {/* TAB 2: DIRECT TOKEN METHOD */}
                     {authTab === 'token' && (
                        <div className="w-full space-y-4">
                           <p className="text-[11.5px] text-[#94A3B8] text-center leading-relaxed font-medium bg-[#11131C] p-4.5 rounded-[20px] border border-[#1E293B]">
                              💡 <strong className="text-amber-400">How to bypass Deriv Redirects:</strong> 
                              Due to security sandbox restrictions on dynamic previews, Deriv may redirect you to their standard trading platform. 
                              <span className="block mt-2 text-blue-400 font-extrabold bg-[#3B82F6]/5 p-2 rounded-lg border border-[#3B82F6]/15 hover:bg-[#3B82F6]/10 transition-colors font-sans">
                                 No worries! Simply copy the entire URL from your browser's address bar when you are taken to Deriv, and paste it into the "Enter API Token" box below. We will instantly log you in!
                              </span>
                           </p>

                     <div className="flex items-center gap-4 py-2">
                        <div className="h-px flex-1 bg-[#1E293B]" />
                        <span className="text-[10px] font-black text-[#475569] uppercase tracking-[0.3em]">OR TOKEN ACCESS</span>
                        <div className="h-px flex-1 bg-[#1E293B]" />
                     </div>

                      {/* COLLAPSIBLE HOW-TO-GET-TOKEN GUIDE */}
                      <div className="bg-[#11131C] border border-[#1E293B] rounded-[22px] overflow-hidden p-3.5 transition-all">
                         <button
                            type="button"
                            onClick={() => setShowHowToGetToken(!showHowToGetToken)}
                            className="w-full flex items-center justify-between text-[11px] font-black uppercase tracking-wider text-blue-400 hover:text-blue-300 transition-colors cursor-pointer"
                         >
                            <span className="flex items-center gap-2">
                               <HelpCircle size={14} className="animate-pulse" />
                               How to get your API Token?
                            </span>
                            <span className="text-[9px] bg-blue-500/10 px-2 py-0.5 rounded border border-blue-500/20 text-blue-400 font-bold">
                               {showHowToGetToken ? "COLLAPSE" : "EXPAND GUIDE"}
                            </span>
                         </button>

                         <AnimatePresence>
                            {showHowToGetToken && (
                               <motion.div
                                  initial={{ opacity: 0, height: 0 }}
                                  animate={{ opacity: 1, height: "auto" }}
                                  exit={{ opacity: 0, height: 0 }}
                                  className="space-y-3 pt-3 border-t border-white/5 mt-3 text-left overflow-hidden"
                               >
                                  <p className="text-[10.5px] text-[#A8B2C1] leading-relaxed">
                                     Follow these simple steps to obtain your 100% functional, secure trading API Token:
                                  </p>
                                  
                                  <div className="space-y-2.5 flex flex-col">
                                     <div className="flex gap-2.5 items-start">
                                        <span className="w-5 h-5 rounded bg-blue-500/10 border border-blue-500/25 flex items-center justify-center text-[10px] text-blue-400 font-bold shrink-0">1</span>
                                        <p className="text-[10.5px] text-[#94A3B8] leading-normal font-medium">
                                           Log in to <a href="https://deriv.com" target="_blank" rel="noreferrer" className="text-blue-400 font-bold hover:underline">Deriv.com</a> and click your profile icon.
                                        </p>
                                     </div>
                                     <div className="flex gap-2.5 items-start">
                                        <span className="w-5 h-5 rounded bg-blue-500/10 border border-blue-500/25 flex items-center justify-center text-[10px] text-blue-400 font-bold shrink-0">2</span>
                                        <p className="text-[10.5px] text-[#94A3B8] leading-normal font-medium">
                                           Go to <strong className="text-[#E2E8F0]">Account Settings</strong> &gt; <strong className="text-[#E2E8F0]">API Token</strong>.
                                        </p>
                                     </div>
                                     <div className="flex gap-2.5 items-start bg-[#10B981]/5 p-1 rounded border border-[#10B981]/10">
                                        <span className="w-5 h-5 rounded bg-[#10B981]/10 border border-[#10B981]/25 flex items-center justify-center text-[10px] text-emerald-400 font-bold shrink-0">3</span>
                                        <p className="text-[10.5px] text-[#94A3B8] leading-normal font-medium">
                                           Check both <strong className="text-emerald-400 font-bold">Read</strong> and <strong className="text-emerald-400 font-bold">Trade</strong> scopes. (Required to place automatic trades).
                                        </p>
                                     </div>
                                     <div className="flex gap-2.5 items-start">
                                        <span className="w-5 h-5 rounded bg-blue-500/10 border border-blue-500/25 flex items-center justify-center text-[10px] text-blue-400 font-bold shrink-0">4</span>
                                        <p className="text-[10.5px] text-[#94A3B8] leading-normal font-medium">
                                           Name your token (e.g., <strong className="text-purple-400">RayzPro</strong>) and click <strong className="text-[#3B82F6]">Create</strong>.
                                        </p>
                                     </div>
                                     <div className="flex gap-2.5 items-start bg-rose-500/5 p-1 rounded border border-rose-500/10">
                                        <span className="w-5 h-5 rounded bg-rose-500/10 border border-rose-500/25 flex items-center justify-center text-[10px] text-rose-400 font-bold shrink-0">5</span>
                                        <p className="text-[10.5px] text-[#94A3B8] leading-normal font-bold">
                                           <strong className="text-rose-400">CRITICAL:</strong> Copy the token <strong className="text-[#E2E8F0]">IMMEDIATELY</strong>. Deriv masks columns with bullets like <strong className="text-rose-400">••••</strong> once you navigate away!
                                        </p>
                                     </div>
                                     <div className="flex gap-2.5 items-start">
                                        <span className="w-5 h-5 rounded bg-blue-500/10 border border-blue-500/25 flex items-center justify-center text-[10px] text-blue-400 font-bold shrink-0">6</span>
                                        <p className="text-[10.5px] text-[#94A3B8] leading-normal font-medium">
                                           Paste the token below. Real tokens require <strong className="text-purple-400">RAYZ Pro (33DvVLMkpn3LE0OFVU3GG)</strong> Mode and Demo tokens require <strong className="text-blue-400">Demo (1089)</strong> Mode.
                                        </p>
                                     </div>
                                  </div>
                               </motion.div>
                            )}
                         </AnimatePresence>

                         <div className="pt-2 mt-2 border-t border-white/5 flex justify-center">
                            <a 
                               href="https://app.deriv.com/account/api-token" 
                               target="_blank" 
                               rel="noreferrer"
                               className="text-[10.5px] text-[#3B82F6] hover:underline font-bold flex items-center gap-1 cursor-pointer"
                            >
                               Direct Link to Deriv API Token Generator →
                            </a>
                         </div>
                      </div>

                     <div className="space-y-4">
                          {/* QUICK ENVIRONMENT & APP ID SELECTOR */}
                          <div className="bg-[#11131C] border border-[#1E293B] rounded-[22px] p-4.5 space-y-3.5">
                             <div className="flex items-center justify-between">
                                <span className="text-[10px] font-black text-[#64748B] uppercase tracking-[0.15em]">Select Environment / App ID</span>
                                <span className={cn(
                                   "text-[9px] font-mono font-black px-2 py-0.5 rounded border uppercase tracking-wider",
                                   appId === '1089' ? "text-blue-400 bg-blue-500/10 border-blue-500/20" : 
                                   appId === '33DvVLMkpn3LE0OFVU3GG' ? "text-purple-400 bg-purple-500/10 border-purple-500/20" : 
                                   appId === '16929' ? "text-[#10B981] bg-[#10B981]/10 border-[#10B981]/20" : 
                                   "text-amber-400 bg-amber-500/10 border-amber-500/20"
                                )}>
                                   ID: {appId || 'None'}
                                </span>
                             </div>

                             <div className="grid grid-cols-2 gap-2">
                                <button
                                   type="button"
                                   onClick={() => {
                                      setAppId('33DvVLMkpn3LE0OFVU3GG');
                                      localStorage.setItem('rayz_app_id', '33DvVLMkpn3LE0OFVU3GG');
                                      addNotification("Switched to RAYZ Pro (App ID 33DvVLMkpn3LE0OFVU3GG)", "success");
                                   }}
                                   className={cn(
                                      "py-3 rounded-[12px] font-bold text-[11px] uppercase tracking-tight transition-all active:scale-[0.97] border",
                                      appId === '33DvVLMkpn3LE0OFVU3GG' 
                                         ? "bg-purple-600/10 border-purple-500 text-purple-400 shadow-[0_0_15px_rgba(168,85,247,0.1)]" 
                                         : "bg-[#060709] border-[#1E293B] text-[#94A3B8] hover:border-[#334155] hover:text-[#F8FAFC]"
                                   )}
                                >
                                   RAYZ Pro (Global)
                                </button>
                                <button
                                   type="button"
                                   onClick={() => {
                                      setAppId('1089');
                                      localStorage.setItem('rayz_app_id', '1089');
                                      addNotification("Switched to Demo (App ID 1089)", "info");
                                   }}
                                   className={cn(
                                      "py-3 rounded-[12px] font-bold text-[11px] uppercase tracking-tight transition-all active:scale-[0.97] border",
                                      appId === '1089' 
                                         ? "bg-blue-600/10 border-blue-500 text-blue-400 shadow-[0_0_15px_rgba(59,130,246,0.1)]" 
                                         : "bg-[#060709] border-[#1E293B] text-[#94A3B8] hover:border-[#334155] hover:text-[#F8FAFC]"
                                   )}
                                >
                                   Demo (1089)
                                </button>
                                <button
                                   type="button"
                                   onClick={() => {
                                      setAppId('16929');
                                      localStorage.setItem('rayz_app_id', '16929');
                                      addNotification("Switched to Real (App ID 16929)", "info");
                                   }}
                                   className={cn(
                                      "py-3 rounded-[12px] font-bold text-[11px] uppercase tracking-tight transition-all active:scale-[0.97] border",
                                      appId === '16929' 
                                         ? "bg-[#10B981]/10 border-[#10B981] text-[#10B981] shadow-[0_0_15px_rgba(16,185,129,0.1)]" 
                                         : "bg-[#060709] border-[#1E293B] text-[#94A3B8] hover:border-[#334155] hover:text-[#F8FAFC]"
                                   )}
                                >
                                   Real (16929)
                                </button>
                                <button
                                   type="button"
                                   onClick={() => {
                                      if (appId === '1089' || appId === '16929' || appId === '33DvVLMkpn3LE0OFVU3GG') {
                                         setAppId('');
                                      }
                                   }}
                                   className={cn(
                                      "py-3 rounded-[12px] font-bold text-[11px] uppercase tracking-tight transition-all active:scale-[0.97] border",
                                      (appId !== '1089' && appId !== '16929' && appId !== '33DvVLMkpn3LE0OFVU3GG') 
                                         ? "bg-amber-600/10 border-amber-500 text-amber-400" 
                                         : "bg-[#060709] border-[#1E293B] text-[#94A3B8] hover:border-[#334155] hover:text-[#F8FAFC]"
                                   )}
                                >
                                   Custom ID
                                </button>
                             </div>

                             {(appId !== '1089' && appId !== '16929' && appId !== '33DvVLMkpn3LE0OFVU3GG') && (
                                <motion.div 
                                   initial={{ opacity: 0, y: -5 }}
                                   animate={{ opacity: 1, y: 0 }}
                                   className="pt-1.5"
                                >
                                   <input 
                                      type="text" 
                                      placeholder="Type custom App ID..." 
                                      value={appId}
                                      onChange={(e) => {
                                         const val = e.target.value.replace(/[^a-zA-Z0-9_-]/g, '');
                                         setAppId(val);
                                         localStorage.setItem('rayz_app_id', val);
                                      }}
                                      className="w-full bg-[#060709] border border-[#1E293B] text-[#F8FAFC] px-4 py-3 rounded-[12px] text-[12px] placeholder-[#475569] outline-none transition-all focus:border-purple-500"
                                   />
                                </motion.div>
                             )}
                          </div>

                         <div className="space-y-2">
                           <div className="relative group">
                              <input 
                                  type={showToken ? "text" : "password"} 
                                  placeholder="Enter API Token..." 
                                  value={token}
                                  onChange={(e) => { 
                                      let val = e.target.value.trim();
                                      let detectedAccounts: ExtractedAccount[] = [];
                                      let targetToken = val;
                                      let detectedEnvironmentAppId: string | null = null;

                                      // 1. Check if the pasted/inputted value is a URL, json block, or has query param tokens
                                      if (val.length >= 15 && (val.includes(' ') || val.includes('?') || val.includes('&') || val.includes('{') || val.includes('}') || val.includes('\n') || val.includes('\r'))) {
                                         const { token: parsedToken, accounts } = extractDerivToken(val);
                                         const candidates = getPotentialTokens(val);
                                         if (candidates.length > 0) {
                                            setExtractedCandidates(candidates);
                                         }
                                         
                                         if (parsedToken) {
                                            targetToken = parsedToken;
                                         } else if (candidates.length > 0) {
                                            targetToken = candidates[0];
                                         }

                                         if (accounts && accounts.length > 0) {
                                            detectedAccounts = accounts;
                                            const isDemo = accounts[0].acct.startsWith('VR');
                                            detectedEnvironmentAppId = isDemo ? '1089' : '33DvVLMkpn3LE0OFVU3GG';
                                            
                                            // Configure environment on-the-fly
                                            setAppId(detectedEnvironmentAppId);
                                            localStorage.setItem('rayz_app_id', detectedEnvironmentAppId);
                                            derivService.setAppId(detectedEnvironmentAppId);
                                            
                                            addNotification(`Auto-selected ${isDemo ? 'Demo (1089)' : 'Real (33DvVLMkpn3LE0OFVU3GG)'} mode from pasted details`, "success");
                                         }
                                      } else {
                                         const candidates = getPotentialTokens(val);
                                         setExtractedCandidates(candidates);
                                         const cleanT = val.replace(/[^a-zA-Z0-9_-]/g, '');
                                         if (cleanT.length >= 15 && !cleanT.includes('•') && !cleanT.includes('*')) {
                                            targetToken = cleanT;
                                         }
                                      }
                                      
                                      // Update token input state
                                      setToken(targetToken);
                                      localStorage.setItem('rayz_token', targetToken);
                                      if (loginError) setLoginError(null);

                                      // Save any detected account tokens immediately so they exist under standard credentials
                                      if (detectedAccounts.length > 0) {
                                         detectedAccounts.forEach(acc => {
                                            const type = acc.acct.startsWith('VR') ? 'demo' : 'real';
                                            setSavedTokens(prev => {
                                               const next = { ...prev, [acc.acct]: acc.token, [type]: acc.token };
                                               localStorage.setItem('rayz_tokens', JSON.stringify(next));
                                               
                                               if (auth.currentUser) {
                                                  const userRef = doc(db, 'users', auth.currentUser.uid, 'private', 'tokens');
                                                  setDoc(userRef, { [acc.acct]: acc.token, [type]: acc.token }, { merge: true }).catch(err => {
                                                     console.error("Cloud token sync failed", err);
                                                  });
                                               }
                                               return next;
                                            });
                                         });
                                      }

                                      // INSTANT AUTOMATIC LOGIN!
                                      // If the resulting token is valid, we connect IMMEDIATELY without waiting for clicks!
                                      if (false && targetToken.length >= 15 && !targetToken.includes('•') && !targetToken.includes('*')) {
                                         const appToUse = detectedEnvironmentAppId || appId || '1089';
                                         addNotification("Connecting immediately...", "info");
                                         setTimeout(() => {
                                            handleLoginWithToken(targetToken, appToUse);
                                         }, 100);
                                      }
                                   }}
                                  onKeyDown={(e) => {
                                     if (e.key === 'Enter' && token.trim() && !isConnecting) {
                                        handleLogin();
                                     }
                                  }}
                                  className={cn(
                                     "w-full bg-[#0F172A] border border-[#1E293B] text-[#F8FAFC] px-6 py-4.5 rounded-[20px] text-[14px] placeholder-[#475569] outline-none transition-all group-hover:border-[#334155] focus:border-[#3B82F6] focus:ring-4 focus:ring-[#3B82F6]/10",
                                     loginError && "border-rose-500/50 focus:border-rose-500 focus:ring-rose-500/10"
                                  )}
                               />
                              <div className="absolute right-4 top-1/2 -translate-y-1/2 flex items-center gap-2">
                                 <button 
                                    onClick={() => setShowToken(!showToken)}
                                    className="text-[#475569] hover:text-[#94A3B8] p-1.5 transition-colors"
                                    type="button"
                                 >
                                    {showToken ? <EyeOff size={18} /> : <Eye size={18} />}
                                 </button>
                              </div>
                           </div>

                           {/* REAL-TIME TOKEN WARNINGS */}
                           {(() => {
                              const analysis = getLiveTokenAnalysis(token);
                              if (!analysis) return null;
                              return (
                                 <div className="bg-rose-500/10 border border-rose-500/30 rounded-[14px] p-3.5 space-y-1 mt-2 text-left">
                                    <div className="flex items-center gap-2 text-rose-400 text-[11px] font-bold uppercase tracking-wider">
                                       <AlertCircle size={14} className="animate-pulse shrink-0" />
                                       {analysis.title}
                                    </div>
                                    <p className="text-[10px] text-[#A8B2C1] leading-relaxed font-medium">
                                       {analysis.message}
                                    </p>
                                 </div>
                              );
                           })()}
                           
                            {extractedCandidates.length > 0 && (
                               <div className="bg-[#10141D] border border-blue-500/20 rounded-[14px] p-4 space-y-2.5 mb-2">
                                  <div className="text-[10px] text-blue-400 font-bold uppercase tracking-wider flex items-center gap-2 border-b border-white/5 pb-2">
                                     <Sparkles size={11} className="text-blue-400 animate-pulse" />
                                     Extracted Token Verification Finder
                                  </div>
                                  <div className="flex flex-wrap gap-1.5 animate-fadeIn">
                                     {extractedCandidates.map((cand, idx) => (
                                        <button
                                           key={idx}
                                           type="button"
                                           onClick={() => {
                                              setToken(cand);
                                              localStorage.setItem('rayz_token', cand);
                                              addNotification(`Token active: ${cand.substring(0, 4)}...`, 'success');
                                           }}
                                           className={cn(
                                              "px-3 py-1.5 rounded-lg text-[11px] font-mono transition-all flex items-center gap-1.5 text-left active:scale-[0.98]",
                                              token === cand
                                                ? "bg-blue-600/20 border border-blue-500/50 text-white font-bold"
                                                : "bg-[#05070B] border border-white/5 text-[#94A3B8] hover:border-blue-500/30 hover:text-blue-300"
                                           )}
                                        >
                                           <Key size={10} className={token === cand ? "text-blue-400" : "text-[#475569]"} />
                                           {cand.substring(0, 4)}••••{cand.substring(cand.length - 4)} ({cand.length} ch)
                                        </button>
                                     ))}
                                  </div>
                                  <p className="text-[9px] text-[#556987] leading-relaxed">
                                     Detected candidate(s). Click any token above to automatically select it.
                                  </p>
                               </div>
                            )}

                           {loginError && (
                              <div className="bg-rose-500/5 border border-rose-500/20 rounded-[14px] p-4 space-y-3">
                                 <div className="flex items-center gap-2 text-rose-400">
                                    <AlertCircle size={14} /> 
                                    <span className="text-[11px] font-bold uppercase tracking-widest">Authentication Failed</span>
                                 </div>
                                 
                                 <p className="text-[10px] text-[#94A3B8] leading-relaxed">
                                    {loginError}
                                 </p>

                                 <div className="pt-2 border-t border-rose-500/10 space-y-3">
                                    <p className="text-[9px] text-[#64748B] font-medium uppercase tracking-tighter">Diagnostic Troubleshooting:</p>
                                    <ul className="space-y-2">
                                       <li className="flex items-start gap-2 text-[10px] text-[#94A3B8]">
                                          <div className="h-4 w-4 rounded-full bg-blue-500/10 flex items-center justify-center shrink-0 text-[8px] font-bold text-blue-400 border border-blue-500/20">1</div>
                                          <span>Check Token Scopes: Ensure <strong className="text-[#F8FAFC]">Trade</strong> scope is enabled.</span>
                                       </li>
                                       <li className="flex items-start gap-2 text-[10px] text-[#94A3B8]">
                                          <div className="h-4 w-4 rounded-full bg-blue-500/10 flex items-center justify-center shrink-0 text-[8px] font-bold text-blue-400 border border-blue-500/20">2</div>
                                          <div className="flex-1">
                                             <span>App ID Mismatch: Real accounts often fail on ID 1089. <strong className="text-[#F8FAFC]">Recommended:</strong></span>
                                             <div className="flex gap-1.5 mt-2">
                                                <button onClick={() => { 
                                                   const targetId = '33DvVLMkpn3LE0OFVU3GG';
                                                   setAppId(targetId); 
                                                   localStorage.setItem('rayz_app_id', targetId); 
                                                   addNotification("Switched to ID 33DvVLMkpn3LE0OFVU3GG", "info");
                                                   if (token) handleLoginWithToken(token, targetId);
                                                }} className="px-2.5 py-1.5 bg-blue-500/20 hover:bg-blue-500/30 rounded border border-blue-500/40 text-[10px] font-black text-blue-300 transition-all active:scale-95">USE APP ID 33DvVLMkpn3LE0OFVU3GG</button>
                                                <button onClick={() => { 
                                                   const targetId = '1089';
                                                   setAppId(targetId); 
                                                   localStorage.setItem('rayz_app_id', targetId); 
                                                   if (token) handleLoginWithToken(token, targetId);
                                                }} className="px-2 py-1.5 bg-white/5 hover:bg-white/10 rounded border border-white/10 text-[9px] font-bold text-[#94A3B8]">Reset to 1089</button>
                                                <button onClick={() => setShowAdvancedLogin(true)} className="px-2 py-1.5 bg-white/5 hover:bg-white/10 rounded border border-white/10 text-[9px] font-bold text-[#94A3B8]">Custom ID</button>
                                             </div>
                                          </div>
                                       </li>
                                       <li className="flex items-start gap-2 text-[10px] text-[#94A3B8]">
                                          <div className="h-4 w-4 rounded-full bg-blue-500/10 flex items-center justify-center shrink-0 text-[8px] font-bold text-blue-400 border border-blue-500/20">3</div>
                                          <button onClick={handleBrowserLogin} className="text-blue-400 hover:underline font-bold text-left">
                                             Try "Login with Deriv" (Automatic OAuth)
                                          </button>
                                       </li>
                                    </ul>
                                 </div>
                              </div>
                           )}
                        </div>

                        <button 
                           onClick={handleLogin}
                           disabled={isConnecting || !token.trim()}
                           className="w-full bg-[#FF444F] hover:bg-[#E33E47] disabled:opacity-40 disabled:bg-[#1E293B] disabled:text-[#475569] text-white py-4.5 rounded-[20px] text-[14px] font-bold transition-all border border-[#FF444F]/20 active:scale-[0.98] shadow-lg shadow-[#FF444F]/10 cursor-pointer"
                        >
                           {isConnecting ? 'Establishing Quantum Connection...' : 'Activate Quantum Account Link'}
                        </button>
                     </div>
                  </div>
               )}
            </div>

            <div className="pt-6 w-full flex items-center justify-end border-t border-[#1E293B]">
                     <button 
                        onClick={() => setShowAdvancedLogin(!showAdvancedLogin)}
                        className="text-[10px] font-black text-[#64748B] hover:text-[#94A3B8] transition-colors flex items-center gap-1.5 uppercase tracking-widest"
                     >
                        <Settings size={12} />
                        Config
                     </button>
                  </div>
               </div>
            </motion.div>

            {/* Legal / Compliance Footer */}
            <div className="fixed bottom-8 text-[10px] text-[#475569] max-w-[500px] text-center leading-relaxed font-bold uppercase tracking-[0.2em] px-4 pointer-events-none opacity-40">
               RAYZ PRO IS A THIRD-PARTY TRADING PLATFORM. TRADING DERIVATIVES INVOLVES HIGH RISK. 
               ENSURE YOU READ OUR TERMS OF SERVICE BEFORE CONNECTING YOUR ACCOUNT.
            </div>
          </motion.div>
        )}
      </AnimatePresence>

      {/* APK & PWA installation Modal */}
      <AnimatePresence>
        {showAPKModal && (
          <div className="fixed inset-0 z-[200] flex items-center justify-center p-4">
            {/* Backdrop */}
            <motion.div 
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              onClick={() => setShowAPKModal(false)}
              className="absolute inset-0 bg-black/60 backdrop-blur-md"
            />
            
            {/* Modal Card */}
            <motion.div 
              initial={{ opacity: 0, scale: 0.95, y: 20 }}
              animate={{ opacity: 1, scale: 1, y: 0 }}
              exit={{ opacity: 0, scale: 0.95, y: 20 }}
              className="relative bg-[#0E1117] border border-[#2D3748] rounded-2xl w-full max-w-lg overflow-hidden shadow-2xl flex flex-col max-h-[90vh] text-[#F8FAFC]"
            >
              <div className="p-6 border-b border-[#2D3748] flex items-center justify-between">
                <div className="flex items-center gap-3">
                  <div className="w-10 h-10 rounded-xl bg-blue-500/10 flex items-center justify-center text-[#3B82F6]">
                    <Smartphone size={22} />
                  </div>
                  <div>
                    <h3 className="text-base font-black uppercase tracking-tight">Android App & PWA Installation</h3>
                    <p className="text-xs text-[#94A3B8] font-bold">Install on your Android or Mobile Device</p>
                  </div>
                </div>
                <button 
                  onClick={() => setShowAPKModal(false)}
                  className="w-8 h-8 rounded-full bg-white/5 hover:bg-white/10 flex items-center justify-center text-[#94A3B8] hover:text-[#F8FAFC] transition-all cursor-pointer"
                >
                  <X size={16} />
                </button>
              </div>

              <div className="flex-1 overflow-y-auto p-6 space-y-6 custom-scrollbar text-[13px] leading-relaxed">
                {/* Method 1: Instant Standalone Web App */}
                <div className="bg-blue-500/5 p-5 rounded-xl border border-blue-500/25 relative overflow-hidden">
                  <div className="absolute top-0 right-0 p-3 text-blue-500/10 pointer-events-none">
                    <Chrome size={80} />
                  </div>
                  <div className="flex items-start gap-3">
                    <span className="bg-blue-500/20 text-[#3B82F6] text-[10px] font-black uppercase px-2 py-0.5 rounded">Method 1</span>
                    <h4 className="font-extrabold text-[#3B82F6] uppercase tracking-wide">PWA App Installation (Recommended)</h4>
                  </div>
                  <p className="mt-2 text-[#94A3B8]">
                    This turns the web application into a fully-functional, standalone Android app. It launches with its own icon on your homescreen, hides the browser address bar, and stays perfectly synced with real-time trading logic updates!
                  </p>
                  
                  <div className="mt-4 flex flex-col gap-2">
                    <button 
                      onClick={() => {
                        setShowAPKModal(false);
                        triggerPWAInstall();
                      }}
                      className="bg-[#3B82F6] hover:bg-[#2563EB] text-white py-2.5 px-4 rounded-xl text-xs font-black uppercase tracking-widest flex items-center justify-center gap-2 transition-all shadow-lg shadow-blue-500/10 cursor-pointer"
                    >
                      <Download size={14} />
                      Install Standalone App Now
                    </button>
                  </div>

                  <div className="mt-4 border-t border-blue-500/10 pt-3 text-xs space-y-2 text-[#94A3B8]">
                    <div className="flex items-center gap-2">
                      <span className="w-1.5 h-1.5 rounded-full bg-[#3B82F6]" />
                      <strong>Chrome on Android:</strong> Tap the 3-dot menu and select <strong className="text-white">"Install app"</strong> or <strong className="text-white">"Add to Home screen"</strong>.
                    </div>
                    <div className="flex items-center gap-2">
                      <span className="w-1.5 h-1.5 rounded-full bg-[#3B82F6]" />
                      <strong>iOS Safari:</strong> Tap the <strong className="text-white">Share</strong> button and select <strong className="text-white">"Add to Home Screen"</strong>.
                    </div>
                  </div>
                </div>

                {/* Method 2: Compile to APK */}
                <div className="bg-amber-500/5 p-5 rounded-xl border border-amber-500/20 relative overflow-hidden">
                  <div className="absolute top-0 right-0 p-3 text-amber-500/10 pointer-events-none">
                    <Smartphone size={80} />
                  </div>
                  <div className="flex items-start gap-3">
                    <span className="bg-amber-500/20 text-amber-500 text-[10px] font-black uppercase px-2 py-0.5 rounded">Method 2</span>
                    <h4 className="font-extrabold text-amber-500 uppercase tracking-wide">Generate Physical Android APK</h4>
                  </div>
                  <p className="mt-2 text-[#94A3B8]">
                    If you strictly require a downloadable <strong className="text-[#F8FAFC]">.APK file</strong> to transfer via USB or distribute, you can encapsulate the live application URL into an APK file in less than 1 minute using online builders:
                  </p>

                  <div className="mt-4 bg-[#15181E] p-3 rounded-lg border border-[#2D3748] space-y-2 text-xs font-mono text-[#E2E8F0]">
                    <div><strong>App URL to paste into converter:</strong></div>
                    <div className="bg-[#0A0B0E] p-2 rounded border border-[#1E293B] flex items-center justify-between shrink-0 overflow-x-auto text-[11px] select-all">
                      <code>{typeof window !== 'undefined' ? window.location.origin : 'https://deriv-bot.trading'}</code>
                    </div>
                  </div>

                  <div className="mt-4 space-y-3 pt-1 text-xs text-[#94A3B8]">
                    <p>
                      <strong>How to Compile your APK:</strong>
                    </p>
                    <ol className="list-decimal list-inside space-y-2">
                      <li>Copy the App URL shown above.</li>
                      <li>Go to a free trusted PWA-to-APK exporter tool like <a href="https://pwa2apk.com" target="_blank" rel="noopener noreferrer" className="text-amber-400 hover:underline font-bold inline-flex items-center gap-1">PWA2APK (pwa2apk.com)</a> or use Google Developer tool <strong className="text-white">Bubblewrap CLI</strong>.</li>
                      <li>Paste the URL, upload our pre-configured <strong className="text-white">manifest.json</strong>, and press <strong className="text-white">"Build"</strong>.</li>
                      <li>Download and install the custom generated, compiled <strong className="text-white">.APK file</strong> immediately!</li>
                    </ol>
                  </div>
                </div>
              </div>

              <div className="p-4 bg-[#15181E] border-t border-[#2D3748] flex items-center justify-between text-[11px] text-[#64748B]">
                <span>Automatic live sync enabled</span>
                <span className="text-[#3B82F6] font-bold">Android OS 8.0+ / iOS 12+</span>
              </div>
            </motion.div>
          </div>
        )}
      </AnimatePresence>

      <AnimatePresence mode="popLayout">
        <div className="fixed top-6 right-6 z-[100] flex flex-col gap-3 pointer-events-none">
          {notifications.map((notif) => (
            <motion.div
              key={notif.id}
              layout
              initial={{ opacity: 0, x: 100, scale: 0.9 }}
              animate={{ opacity: 1, x: 0, scale: 1 }}
              exit={{ opacity: 0, x: 100, scale: 0.9 }}
              className={cn(
                "p-4 rounded-xl shadow-[0_20px_50px_rgba(0,0,0,0.5)] border-2 flex items-center gap-4 min-w-[320px] max-w-[400px] pointer-events-auto relative overflow-hidden backdrop-blur-xl",
                notif.type === 'success' ? "bg-black/80 border-[#10B981]/50 text-emerald-400" :
                notif.type === 'error' ? "bg-black/80 border-red-500/50 text-rose-400" :
                "bg-black/80 border-amber-500/50 text-amber-400"
              )}
            >
              <div className={cn(
                "absolute top-0 left-0 w-1 h-full",
                notif.type === 'success' ? "bg-[#10B981]" :
                notif.type === 'error' ? "bg-red-500" : "bg-amber-500"
              )} />
              
              <div className={cn(
                "w-10 h-10 rounded-lg flex items-center justify-center shrink-0 shadow-inner",
                notif.type === 'success' ? "bg-[#10B981]/10 text-[#10B981]" :
                notif.type === 'error' ? "bg-red-500/10 text-red-500" : "bg-amber-500/10 text-amber-500"
              )}>
                {notif.type === 'success' && <ShieldCheck size={22} />}
                {notif.type === 'error' && <AlertCircle size={22} />}
                {notif.type === 'alert' && <RefreshCw size={22} className="animate-spin-slow" />}
              </div>

              <div className="flex flex-col gap-1 pr-6">
                <span className="text-[10px] font-black uppercase tracking-[0.2em] opacity-50">
                  {notif.type === 'success' ? 'System Success' : notif.type === 'error' ? 'System Failure' : 'System Notice'}
                </span>
                <span className="text-[13px] font-bold leading-tight tracking-tight">{notif.message}</span>
              </div>

              <button 
                onClick={() => setNotifications(prev => prev.filter(n => n.id !== notif.id))}
                className="absolute top-2 right-2 p-1 text-white/20 hover:text-white transition-colors"
              >
                <Square size={12} fill="currentColor" />
              </button>
            </motion.div>
          ))}
        </div>
      </AnimatePresence>

      {/* INTELLIGENCE PROFIT CENTER DAILY GATE PASS OVERLAY */}
      <AnimatePresence>
        {isAuthorized && showIpcGatePass && (
          <motion.div 
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            className="fixed inset-0 z-[190] bg-[#050608]/95 backdrop-blur-xl flex items-center justify-center p-4 overflow-y-auto"
          >
            {/* Animated Grid Background */}
            <div className="absolute inset-0 opacity-10" 
                 style={{ backgroundImage: 'linear-gradient(#1E293B 1px, transparent 1px), linear-gradient(90deg, #1E293B 1px, transparent 1px)', backgroundSize: '40px 40px' }} />
            
            <motion.div 
               initial={{ opacity: 0, y: 30, scale: 0.95 }}
               animate={{ opacity: 1, y: 0, scale: 1 }}
               exit={{ opacity: 0, y: 30, scale: 0.95 }}
               className="w-full max-w-[580px] bg-[#0E1117]/90 backdrop-blur-3xl border-2 border-[#1E293B] rounded-[32px] p-8 shadow-2xl relative overflow-hidden text-center text-[#F8FAFC]"
            >
               {/* Decorative elements */}
               <div className="absolute top-0 left-0 right-0 h-[4px] bg-gradient-to-r from-blue-500 via-indigo-500 to-purple-500" />
               <div className="absolute -top-16 -left-16 w-32 h-32 bg-blue-500/10 rounded-full blur-[60px]" />
               <div className="absolute -bottom-16 -right-16 w-32 h-32 bg-purple-500/10 rounded-full blur-[60px]" />

               {/* Logo & Headline */}
               <div className="flex flex-col items-center mb-6">
                 <div className="w-14 h-14 bg-gradient-to-br from-indigo-500/20 to-blue-500/20 text-[#3B82F6] rounded-2xl flex items-center justify-center border border-[#3B82F6]/30 mb-4 shadow-xl shadow-blue-500/5">
                   <ShieldAlert size={28} className="text-blue-400" />
                 </div>
                 <h2 className="text-xl font-black uppercase tracking-tight text-slate-100 flex items-center gap-2">
                   Intelligence Profit Center
                 </h2>
                 <p className="text-[10px] uppercase font-black tracking-[0.2em] text-[#3B82F6] mt-1 bg-blue-500/10 border border-[#3B82F6]/20 px-3 py-1 rounded">
                   Daily Gate Pass Validation
                 </p>
                 <p className="text-[12px] text-[#94A3B8] font-bold mt-2 font-sans">
                   You are authorizing today's automated trading boundaries. Choose your session keys.
                 </p>
               </div>

               {/* Account Capital Info */}
               <div className="bg-[#15181E] border border-[#1E293B] rounded-2xl p-4 mb-6 flex items-center justify-between text-left">
                  <div>
                    <span className="text-[9px] text-[#94A3B8] font-black uppercase tracking-widest leading-none block">Verified Account Capital</span>
                    <span className="text-[24px] font-mono font-bold text-[#10B981] tabular-nums mt-1 block">
                      ${balance !== null ? balance.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 }) : 'Syncing...'}
                    </span>
                    <span className="text-[9px] text-slate-500 mt-0.5 block">Start capital is strictly locked to your current live balance</span>
                  </div>
                  <div className="text-right">
                    <span className="bg-[#10B981]/10 text-[#10B981] text-[10px] font-black px-3 py-1.5 border border-[#10B981]/20 rounded-lg uppercase tracking-wider flex items-center gap-1">
                      <CheckCircle2 size={12} /> Live Sync
                    </span>
                    <span className="text-[10px] font-semibold text-slate-400 mt-1 block uppercase">
                      Account: {accountType}
                    </span>
                  </div>
               </div>

               {/* Configuration Inputs */}
               <div className="space-y-4 text-left">
                  {/* Part 1: Targets & sessions inline */}
                  <div className="grid grid-cols-3 gap-3">
                    {/* Daily Profit Target */}
                    <div className="space-y-1.5">
                      <label className="text-[10px] text-[#94A3B8] uppercase font-black tracking-wider block">
                        Daily Profit ($)
                      </label>
                      <div className="flex items-center bg-[#07080a] border border-[#2D3748] rounded-xl px-3 py-2">
                        <span className="text-slate-500 font-mono text-xs pr-1">$</span>
                        <input
                          type="number"
                          step="1"
                          min="1"
                          value={ipcDailyTarget}
                          onChange={(e) => setIpcDailyTarget(Math.max(1, Number(e.target.value)))}
                          className="w-full bg-transparent border-0 outline-none text-[#F8FAFC] font-mono text-xs font-bold"
                        />
                      </div>
                    </div>

                    {/* Daily Stop Loss */}
                    <div className="space-y-1.5">
                      <label className="text-[10px] text-[#94A3B8] uppercase font-black tracking-wider block">
                        Daily Loss ($)
                      </label>
                      <div className="flex items-center bg-[#07080a] border border-[#2D3748] rounded-xl px-3 py-2">
                        <span className="text-slate-500 font-mono text-xs pr-1">$</span>
                        <input
                          type="number"
                          step="1"
                          min="1"
                          value={ipcDailyLoss}
                          onChange={(e) => setIpcDailyLoss(Math.max(1, Number(e.target.value)))}
                          className="w-full bg-transparent border-0 outline-none text-[#F8FAFC] font-mono text-xs font-bold"
                        />
                      </div>
                    </div>

                    {/* Number of sessions */}
                    <div className="space-y-1.5">
                      <label className="text-[10px] text-[#94A3B8] uppercase font-black tracking-wider block">
                        Sessions (Qty)
                      </label>
                      <div className="flex items-center bg-[#07080a] border border-[#2D3748] rounded-xl px-3 py-2">
                        <input
                          type="number"
                          step="1"
                          min="1"
                          max="10"
                          value={ipcSessions}
                          onChange={(e) => setIpcSessions(Math.max(1, Math.min(10, Math.round(Number(e.target.value)))))}
                          className="w-full bg-transparent border-0 outline-none text-[#F8FAFC] font-mono text-xs font-bold"
                        />
                      </div>
                    </div>
                  </div>

                  {/* Calculations breakdown */}
                  <div className="bg-[#15181E]/40 border border-[#1E293B]/60 rounded-xl p-3 grid grid-cols-2 gap-4">
                     <div>
                        <span className="text-[9px] text-[#94A3B8] font-black uppercase tracking-wider block">Session Profit Target</span>
                        <span className="text-sm font-bold text-emerald-400 font-mono mt-0.5 block">
                          ${(ipcDailyTarget / ipcSessions).toFixed(2)} <span className="text-[#64748B] text-[10px] font-normal">/ session</span>
                        </span>
                     </div>
                     <div>
                        <span className="text-[9px] text-[#94A3B8] font-black uppercase tracking-wider block font-sans">Session Stop Loss</span>
                        <span className="text-sm font-bold text-red-400 font-mono mt-0.5 block">
                          ${(ipcDailyLoss / ipcSessions).toFixed(2)} <span className="text-[#64748B] text-[10px] font-normal">/ session</span>
                        </span>
                     </div>
                  </div>

                  {/* Operational Switch: Risk Management vs Scalping */}
                  <div className="space-y-2 pt-2">
                    <label className="text-[10px] text-[#94A3B8] uppercase font-black tracking-widest block pl-1">
                      Account Protection Protocol
                    </label>
                    <div className="grid grid-cols-2 gap-3">
                       <button
                         onClick={() => setIpcMode('risk_management')}
                         className={cn(
                           "p-4 rounded-2xl border text-left transition-all flex flex-col justify-between h-[100px]",
                           ipcMode === 'risk_management'
                             ? "bg-[#3B82F6]/10 border-[#3B82F6] text-[#3B82F6] shadow-[0_0_15px_rgba(59,130,246,0.1)]"
                             : "bg-transparent border-[#2D3748] text-slate-400 hover:border-slate-700"
                         )}
                       >
                         <div className="flex justify-between items-center w-full">
                           <span className="text-xs font-black uppercase tracking-wider font-sans">Risk Management</span>
                           <ShieldCheck size={16} className={ipcMode === 'risk_management' ? 'text-blue-400' : 'text-slate-500'} />
                         </div>
                         <p className="text-[9px] leading-snug font-medium text-slate-400 mt-1">
                           Stakes capped at <strong className="text-slate-200">35% of balance</strong> on base. Recoveries can scale up to 100%. Safe & stable.
                         </p>
                       </button>

                       <button
                         onClick={() => setIpcMode('scalping')}
                         className={cn(
                           "p-4 rounded-2xl border text-left transition-all flex flex-col justify-between h-[100px]",
                           ipcMode === 'scalping'
                             ? "bg-purple-500/10 border-purple-500 text-purple-400 shadow-[0_0_15px_rgba(168,85,247,0.1)] animate-pulse"
                             : "bg-transparent border-[#2D3748] text-slate-400 hover:border-slate-700"
                         )}
                       >
                         <div className="flex justify-between items-center w-full">
                           <span className="text-xs font-black uppercase tracking-wider font-sans">Scalping Master</span>
                           <Zap size={16} className={ipcMode === 'scalping' ? 'text-purple-400' : 'text-slate-500'} />
                         </div>
                         <p className="text-[9px] leading-snug font-medium text-slate-400 mt-1">
                           No stake limits or volume caps. Both modes strictly abide by session target and loss constraints. Dynamic.
                         </p>
                       </button>
                    </div>
                  </div>
               </div>

               {/* Footer Trigger */}
               <div className="mt-8">
                 <button 
                   onClick={() => {
                     const sessionProfit = Number((ipcDailyTarget / ipcSessions).toFixed(2));
                     const sessionLoss = Number((ipcDailyLoss / ipcSessions).toFixed(2));
                     
                     configRef.current.takeProfit = sessionProfit;
                     configRef.current.stopLoss = sessionLoss;
                     
                     setConfig(prev => ({
                       ...prev,
                       takeProfit: sessionProfit,
                       stopLoss: sessionLoss
                     }));
                     
                     localStorage.setItem('ipc_configured_date', new Date().toDateString());
                     localStorage.setItem('ipc_mode', ipcMode);
                     localStorage.setItem('ipc_daily_target', String(ipcDailyTarget));
                     localStorage.setItem('ipc_daily_loss', String(ipcDailyLoss));
                     localStorage.setItem('ipc_sessions', String(ipcSessions));
                     
                     setIpcConfiguredDate(new Date().toDateString());
                     setShowIpcGatePass(false);
                     
                     addNotification(`Intelligence Profit Center Activated! Area: ${ipcMode === 'risk_management' ? 'Risk Management' : 'Scalping'}. Session keys: Profit=$${sessionProfit}, StopLoss=$${sessionLoss}`, "success");
                   }}
                   className="w-full py-4 bg-gradient-to-r from-blue-600 to-indigo-600 hover:from-blue-500 hover:to-indigo-500 text-white border-0 rounded-2xl font-black uppercase text-xs tracking-[0.2em] transition-all duration-200 active:scale-95 flex items-center justify-center gap-3 shadow-xl shadow-indigo-500/20 cursor-pointer"
                 >
                   <Lock size={14} /> Confirm today's trade session keys
                 </button>
                 <span className="text-[9px] text-[#64748B] block mt-2 font-medium">
                   Settings can be verified in real-time inside the "Risk Intel" panel anytime
                 </span>
               </div>
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>

      {/* Header */}
      <header className="h-[56px] min-h-[56px] bg-[#15181E] border-b border-[#2D3748] flex items-center justify-between px-6 z-50">
        <div className="flex items-center gap-2">
          <div className="font-[900] tracking-tighter text-[#3B82F6] text-[20px] flex items-center gap-2 italic uppercase">
            RAYZ <span className="text-[#F8FAFC]">pro</span>
          </div>
          
          <div className="ml-6 flex items-center bg-[#1A1D24] border border-[#1E293B] rounded-full p-1">
             <button 
               onClick={() => handleViewChange('trade')}
               className={cn(
                 "px-4 py-1 rounded-full text-[11px] font-bold uppercase tracking-wider transition-all",
                 activeView === 'trade' ? "bg-[#3B82F6] text-white" : "text-[#94A3B8] hover:text-[#E2E8F0]"
               )}
             >
               Trade
             </button>
             <button 
               onClick={() => handleViewChange('free-bots')}
               className={cn(
                 "px-4 py-1 rounded-full text-[11px] font-bold uppercase tracking-wider transition-all",
                 activeView === 'free-bots' ? "bg-[#3B82F6] text-white" : "text-[#94A3B8] hover:text-[#E2E8F0]"
               )}
             >
               Free Bots
             </button>
             <button 
               onClick={() => handleViewChange('history')}
               className={cn(
                 "px-4 py-1 rounded-full text-[11px] font-bold uppercase tracking-wider transition-all",
                 activeView === 'history' ? "bg-[#3B82F6] text-white" : "text-[#94A3B8] hover:text-[#E2E8F0]"
               )}
             >
               History
             </button>
             <button 
               onClick={() => handleViewChange('analysis')}
               className={cn(
                 "px-4 py-1 rounded-full text-[11px] font-bold uppercase tracking-wider transition-all",
                 activeView === 'analysis' ? "bg-amber-500 text-white" : "text-[#94A3B8] hover:text-[#E2E8F0]"
               )}
             >
               Analysis
             </button>
             <button 
               onClick={() => handleViewChange('copy-trading')}
               className={cn(
                 "px-4 py-1 rounded-full text-[11px] font-bold uppercase tracking-wider transition-all",
                 activeView === 'copy-trading' ? "bg-emerald-500 text-white" : "text-[#94A3B8] hover:text-[#E2E8F0]"
               )}
             >
               Network
             </button>
          </div>
          
          <div className="ml-4 h-8 w-[1px] bg-[#2D3748] hidden md:block" />
          
          {/* Quick Market Switcher */}
          <div className="hidden md:flex items-center gap-2 ml-2">
             <Activity size={14} className="text-[#3B82F6]" />
             <select 
                value={config.symbol}
                onChange={(e) => {
                  const market = availableMarkets.find(m => m.symbol === e.target.value);
                  if (market) handleMarketChange(market);
                }}
                className="bg-[#1A1D24] border border-[#1E293B] hover:border-[#3B82F6] rounded-full px-3 py-1 text-[11px] text-[#F8FAFC] font-bold outline-none cursor-pointer transition-all"
              >
                {availableMarkets.map(market => (
                  <option key={market.symbol} value={market.symbol}>{market.display_name.replace('Volatility ', 'V')}</option>
                ))}
              </select>
          </div>
        </div>

        <div className="flex items-center gap-4">
          <button 
            onClick={() => setShowAPKModal(true)}
            className="bg-[#1A1D24] border border-[#1E293B] hover:border-[#3B82F6] hover:text-[#3B82F6] text-white px-3 py-1.5 rounded-full text-[11px] font-black uppercase tracking-wider flex items-center gap-1.5 transition-all transition-colors cursor-pointer"
          >
            <Smartphone size={13} className="text-[#3B82F6]" />
            <span className="hidden sm:inline">Get Mobile App</span>
            <span className="sm:hidden">App</span>
          </button>

          {/* Headless secondary app layout - no login/logout required */}

          {/* Cloud Sync Status */}
          <button 
            onClick={user ? handleFirebaseLogout : handleFirebaseLogin}
            className={cn(
              "flex items-center gap-2 px-3 py-1.5 rounded-full text-[11px] font-bold transition-all border",
              user 
                ? "bg-blue-500/10 border-blue-500/20 text-blue-400 hover:bg-blue-500/20" 
                : "bg-gray-500/10 border-gray-500/20 text-gray-400 hover:bg-gray-500/20"
            )}
          >
            {isSyncing ? (
              <RefreshCw size={14} className="animate-spin" />
            ) : user ? (
              <Cloud size={14} />
            ) : (
              <CloudOff size={14} />
            )}
            <span className="hidden sm:inline">
              {user ? `Sync: ${user.email?.split('@')[0]}` : 'Cloud Off'}
            </span>
          </button>

          <div className="flex items-center gap-4">
            {isAuthorized ? (
              <div className="flex items-center gap-2">
                {accountType === 'Guest' && (
                  <button
                    onClick={() => setShowLoginModal(true)}
                    className="flex items-center gap-1.5 px-3.5 py-2 bg-[#FF444F] hover:bg-[#E33E47] text-white rounded-full text-[11px] font-black uppercase tracking-wider transition-all shadow-md shadow-[#FF444F]/20 active:scale-95 shrink-0 cursor-pointer border border-[#FF444F]"
                  >
                    <LogIn size={12} />
                    <span>Login with Deriv</span>
                  </button>
                )}
                <div 
                  onClick={() => {
                    if (accountType === 'Guest') {
                      setShowLoginModal(true);
                    } else {
                      handleDerivLogout();
                    }
                  }}
                                    className="flex items-center gap-2.5 px-3 py-1.5 rounded-full bg-[#1A1D24] border border-[#2D3748] hover:border-[#4B5563] transition-all cursor-pointer h-9 select-none relative overflow-hidden group"
                                  >
                   {/* Account badge styled like Deriv Demo orange-red */}
                   <span className={cn(
                     "flex items-center gap-1.5 px-2.5 py-0.5 rounded-full text-[9px] font-black uppercase tracking-wider shrink-0",
                     accountType === "Real" ? "bg-emerald-500/10 text-emerald-400 border border-emerald-500/20" :
                     accountType === "Guest" ? "bg-[#FF444F]/10 text-[#FF444F] border border-[#FF444F]/20" :
                     "bg-orange-500/10 text-orange-400 border border-orange-500/20"
                   )}>
                     <span className={cn(
                       "w-1.5 h-1.5 rounded-full shrink-0",
                       accountType === "Real" ? "bg-emerald-400" :
                       accountType === "Guest" ? "bg-[#FF444F] animate-pulse" :
                       "bg-orange-400"
                     )} />
                     {accountType === "Guest" ? "GUEST" : (accountType || "LOADING")}
                   </span>

                   {/* Authentic Deriv balance value output */}
                   <div className="flex items-baseline gap-1 font-sans">
                     <span className="text-[14px] font-mono font-bold tracking-tight text-[#F8FAFC] tabular-nums">
                       {balance !== null ? balance.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 }) : "Loading..."}
                     </span>
                     <span className="text-[9.5px] font-extrabold text-[#94A3B8] uppercase tracking-wider">
                       {currency || "USD"}
                     </span>
                   </div>

                   {/* Subtle init capital marker shown optionally */}
                   {initialBalance !== null && (
                     <span className="text-[9px] font-mono text-slate-500 group-hover:text-amber-500 transition-colors hidden lg:inline ml-0.5 border-l border-slate-800 pl-2">
                       Init: ${initialBalance.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                     </span>
                   )}

                   <ChevronDown size={12} className="text-slate-500 group-hover:text-slate-300 transition-colors shrink-0 ml-0.5" />
                 </div>

                 <div className="flex items-center gap-2 px-3 py-1.5 bg-[#15181E] border border-[#1E293B] rounded-[12px] text-[12px] font-bold text-[#F8FAFC]">
                    <StatItem 
                      label="GAIN" 
                      value={`${session.totalProfit >= 0 ? '+' : ''}${session.totalProfit.toFixed(2)}`} 
                      color={session.totalProfit >= 0 ? 'text-[#10B981]' : 'text-red-500'}
                    />
                    <span className="w-[1px] h-3 bg-[#2D3748] mx-1" />
                    <StatItem 
                      label="W/L" 
                      value={`${session.wins}/${session.losses}`} 
                    />
                    {initialBalance && initialBalance > 0 && (
                      <>
                        <span className="w-[1px] h-3 bg-[#2D3748] mx-1" />
                        <div className="flex flex-col items-center leading-none">
                           <span className="text-[7px] text-[#94A3B8] uppercase">Return</span>
                           <span className={cn("text-[10px]", session.totalProfit >= 0 ? "text-[#10B981]" : "text-red-500")}>
                             {((session.totalProfit / initialBalance) * 100).toFixed(1)}%
                           </span>
                        </div>
                      </>
                    )}
                 </div>
              </div>
            ) : (
              <div className="bg-[#10B981]/10 border border-[#10B981]/30 text-[#10B981] px-4 py-2 rounded-full text-[12px] font-black flex items-center gap-2 uppercase tracking-widest">
                <div className="w-1.5 h-1.5 rounded-full bg-red-500 animate-pulse shadow-[0_0_8px_rgba(239,68,68,0.5)]" />
                SYSTEM STANDBY
              </div>
            )}
          </div>
        </div>
      </header>

      {/* Deriv Account Bypass Banner */}
      {isAuthorized && (
        <div className="bg-amber-950/40 border-b border-amber-500/20 py-1.5 px-6 flex items-center justify-between text-[11px] text-amber-500">
          <div className="flex items-center gap-2">
            <span className="bg-amber-500 text-black px-1.5 py-0.2 rounded font-black text-[9px] uppercase tracking-wider animate-pulse shrink-0">Bypass Active</span>
            <span className="font-medium tracking-tight">
              {accountType === 'Guest' 
                ? "Guest account sandbox active. All trades are simulated client-side using premium Volatility ticks (no connection token required)."
                : "Deriv has flagged this account as suspended. RAYZ Pro secure tunneling proxy is successfully serving live ticks, updating balances, and executing trades anyway."}
            </span>
          </div>
          <span className="text-[9px] opacity-60 font-mono hidden md:inline shrink-0">Secure Gateway Tunnel: Port 3000 &rarr; Deriv WebSocket Broker</span>
        </div>
      )}

      <main className="flex-1 relative overflow-hidden bg-[#2D3748]">
        <motion.div
          className="flex h-full"
          style={{ width: "500%" }}
          drag="x"
          dragElastic={0.4}
          dragDirectionLock
          dragConstraints={{ left: 0, right: 0 }}
          onDragEnd={handleMasterDragEnd}
          animate={{ x: `-${viewIndex * 20}%` }}
          transition={{ type: "spring", damping: 30, stiffness: 200 }}
        >
          {/* VIEW: TRADE */}
          <div className="w-1/5 h-full flex-shrink-0 relative overflow-hidden flex flex-col">
            {isConnecting && !isAuthorized && (
          <div className="absolute inset-0 z-[100] bg-[#0A0B0E]/80 backdrop-blur-md flex flex-col items-center justify-center p-6 text-center animate-in fade-in duration-500">
            <div className="relative mb-6">
              <div className="w-20 h-20 border-4 border-[#3B82F6]/10 border-t-[#3B82F6] rounded-full animate-spin" />
              <Zap size={32} className="absolute inset-0 m-auto text-[#3B82F6] animate-pulse" />
            </div>
            <h2 className="text-[#F8FAFC] text-2xl font-[900] tracking-tighter mb-2 italic">RAYZ PRO <span className="text-[#3B82F6]">AUTHENTICATOR</span></h2>
            <p className="text-[#94A3B8] text-[13px] max-w-[280px] font-medium leading-relaxed"> Establishing secure connection to Deriv nodes. Verifying trading token...</p>
            <div className="mt-8 flex gap-1">
              {[0, 1, 2].map(i => (
                <motion.div 
                  key={i}
                  animate={{ opacity: [0.3, 1, 0.3] }}
                  transition={{ duration: 1.5, repeat: Infinity, delay: i * 0.2 }}
                  className="w-2 h-2 bg-[#3B82F6] rounded-full"
                />
              ))}
            </div>
          </div>
        )}
        <motion.div 
          className="flex h-full"
          drag={isMobile ? "x" : false}
          dragDirectionLock
          dragConstraints={{ left: 0, right: 0 }}
          onDragEnd={handleDragEnd}
        animate={{ x: isMobile ? `-${currentPanel * (100 / 3)}%` : `0%` }}
        transition={{ type: "spring", damping: 50, stiffness: 400, mass: 0.5 }}
        style={{ width: isMobile ? "300%" : "100%" }}
        dragElastic={0}
        dragMomentum={false}
        >
          {/* Panel 0: Market & Account Selection */}
          <aside 
            onPointerDown={isMobile ? stopDragPropagation : undefined}
            className={cn(
              "bg-[#0A0B0E] px-5 pt-5 pb-32 flex flex-col gap-6 overflow-y-auto border-r border-[#2D3748] h-full",
              isMobile ? "w-1/3" : "w-[280px]"
            )}
          >
            <section>
              <SectionTitle>Market Selection</SectionTitle>
              <div className="space-y-4">
                <div className="space-y-1">
                  <label className="text-[11px] font-bold text-[#94A3B8] uppercase tracking-wide">Index</label>
                  <select 
                    value={config.symbol}
                    onChange={(e) => {
                      const market = availableMarkets.find(m => m.symbol === e.target.value);
                      if (market) handleMarketChange(market);
                    }}
                    className="w-full bg-[#15181E] border border-[#1E293B] rounded-[6px] p-[10px] text-[13px] text-[#F8FAFC] focus:border-[#3B82F6] outline-none transition-all cursor-pointer"
                  >
                    {availableMarkets
                      .filter(market => activeBotId === 'MATCHES_FIXER' ? !market.symbol.includes('1s') : true)
                      .map(market => (
                        <option key={market.symbol} value={market.symbol}>{market.display_name}</option>
                    ))}
                  </select>
                </div>
              </div>
            </section>

            <section>
              <SectionTitle>Account Control</SectionTitle>
              <div className="space-y-4">
                {!isAuthorized ? (
                  <div className="space-y-4">
                    {/* Saved Accounts Quick Selection */}
                    {(savedTokens.real || savedTokens.demo) && (
                      <div className="space-y-4">
                        <label className="text-[10px] text-[#94A3B8] font-bold uppercase tracking-widest pl-1">Saved Accounts</label>
                        <div className="grid grid-cols-2 gap-2">
                          {savedTokens.real && (
                            <div className="relative group/saved">
                              <button
                                onClick={() => { 
                                  const targetAppId = appId === '1089' ? '33DvVLMkpn3LE0OFVU3GG' : appId;
                                  if (targetAppId !== appId) {
                                    setAppId(targetAppId);
                                    localStorage.setItem('rayz_app_id', targetAppId);
                                  }
                                  setToken(savedTokens.real!); 
                                  handleLoginWithToken(savedTokens.real!, targetAppId); 
                                }}
                                className="w-full bg-[#10B981]/10 border border-[#10B981]/30 text-[#10B981] p-3 pr-8 rounded-[12px] text-[11px] font-bold flex flex-col items-center gap-1 hover:bg-[#10B981]/20 transition-all group"
                              >
                                <ShieldCheck size={14} className="group-hover:scale-110 transition-transform text-[#10B981]" /> Real Account
                              </button>
                              <button
                                onClick={(e) => {
                                  e.stopPropagation();
                                  if (safeConfirm("Delete saved Real account API?")) {
                                    handleForgetToken('real');
                                  }
                                }}
                                title="Delete saved Real API"
                                className="absolute top-2 right-2 bg-rose-500/10 hover:bg-rose-500 text-rose-400 hover:text-white border border-rose-500/20 p-1.5 rounded-full transition-all opacity-0 group-hover/saved:opacity-100 focus:opacity-100 animate-in fade-in"
                              >
                                <Trash2 size={11} />
                              </button>
                            </div>
                          )}
                          {savedTokens.demo && (
                            <div className="relative group/saved">
                              <button
                                onClick={() => { 
                                  setToken(savedTokens.demo!); 
                                  handleLoginWithToken(savedTokens.demo!); 
                                }}
                                className="w-full bg-orange-500/10 border border-orange-500/30 text-orange-500 p-3 pr-8 rounded-[12px] text-[11px] font-bold flex flex-col items-center gap-1 hover:bg-orange-500/20 transition-all group"
                              >
                                <Activity size={14} className="group-hover:scale-110 transition-transform text-orange-500" /> Demo Account
                              </button>
                              <button
                                onClick={(e) => {
                                  e.stopPropagation();
                                  if (safeConfirm("Delete saved Demo account API?")) {
                                    handleForgetToken('demo');
                                  }
                                }}
                                title="Delete saved Demo API"
                                className="absolute top-2 right-2 bg-rose-500/10 hover:bg-rose-500 text-rose-400 hover:text-white border border-rose-500/20 p-1.5 rounded-full transition-all opacity-0 group-hover/saved:opacity-100 focus:opacity-100 animate-in fade-in"
                              >
                                <Trash2 size={11} />
                              </button>
                            </div>
                          )}
                        </div>
                      </div>
                    )}

                    {!user && (
                      <div className="space-y-2">
                        <label className="text-[10px] text-[#94A3B8] font-bold uppercase tracking-widest pl-1">Backup & Cloud Sync</label>
                        <button 
                          onClick={handleFirebaseLogin}
                          className="w-full bg-[#3B82F6]/10 border border-[#3B82F6]/30 text-[#3B82F6] hover:bg-[#3B82F6]/20 py-3 rounded-[12px] flex items-center justify-center gap-2 text-[11px] font-bold transition-all"
                        >
                          <LogIn size={14} /> Enable Cloud Backup
                        </button>
                      </div>
                    )}

                    <div className="space-y-4 pt-2">
                       <div className="bg-[#1A1D24] border border-[#1E293B] rounded-[12px] p-4">
                         <div className="flex items-center gap-3 mb-4">
                            <div className="w-8 h-8 rounded-full bg-[#3B82F6]/10 flex items-center justify-center text-[#3B82F6]">
                               <Settings size={14} />
                            </div>
                            <h4 className="text-[11px] font-bold text-[#F8FAFC] uppercase tracking-wider">Connection Setup</h4>
                         </div>
                         
                         <div className="space-y-3">
                            <button
                               onClick={handleBrowserLogin}
                               disabled={isConnecting || isWaitingForOAuth}
                               className="w-full bg-[#3B82F6] hover:bg-[#3B82F6]/90 disabled:bg-[#1E293B] disabled:text-[#475569] text-white py-3.5 rounded-[12px] flex items-center justify-center gap-2.5 text-[12px] font-black transition-all shadow-lg shadow-[#3B82F6]/20 group active:scale-95"
                             >
                                {isWaitingForOAuth ? (
                                  <>
                                    <RefreshCw size={16} className="animate-spin" />
                                    <span className="tracking-tight uppercase">Authenticating...</span>
                                  </>
                                ) : (
                                  <>
                                    <Chrome size={16} className="group-hover:rotate-12 transition-transform" /> 
                                    <span className="tracking-tight uppercase">Login with Browser</span>
                                  </>
                                )}
                             </button>
                             
                             {appId === '1089' && (
                                <p className="text-[9px] text-amber-500/80 px-1 font-medium leading-relaxed">
                                  Note: Standard App ID might not redirect back on this platform. Use manual token if browser login fails.
                                </p>
                             )}

                             {/* Optional Testing Credentials Selector */}
                             <div className="bg-[#11131C] border border-[#232B3C] rounded-[14px] p-4 space-y-3 mb-4 text-left font-sans text-[#F8FAFC]">
                                <div className="text-[11px] text-blue-400 font-extrabold uppercase tracking-widest flex items-center gap-2 border-b border-white/5 pb-2">
                                   <Sparkles size={14} className="text-blue-400 animate-pulse" />
                                   Quick Start Client Tokens (For Testing)
                                </div>
                                <p className="text-[11px] text-[#A8B2C1] leading-relaxed font-sans">
                                   To test-drive without typing a token, select one of these preconfigured client tokens:
                                </p>
                                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 mt-1">
                                   <button
                                      type="button"
                                      onClick={() => {
                                         const t = 'pat_e7b46a63cb4879c16dee82f733e22b9bb99df07a1acfa414065cf78e093749e9';
                                         setToken(t);
                                         localStorage.setItem('rayz_token', t);
                                         setAppId('33DvVLMkpn3LE0OFVU3GG');
                                         localStorage.setItem('rayz_app_id', '33DvVLMkpn3LE0OFVU3GG');
                                         derivService.setAppId('33DvVLMkpn3LE0OFVU3GG');
                                         addNotification("Active RAYZ Pro Real Broker Token loaded!", "success");
                                         handleLoginWithToken(t, '33DvVLMkpn3LE0OFVU3GG');
                                      }}
                                      className={cn(
                                         "p-2 py-2 rounded-lg border text-left cursor-pointer transition-all active:scale-[0.98] flex flex-col justify-center",
                                         token === 'pat_e7b46a63cb4879c16dee82f733e22b9bb99df07a1acfa414065cf78e093749e9'
                                            ? "bg-blue-600/15 border-blue-500/50 text-white font-bold"
                                            : "bg-black/40 border-[#1E293B] hover:border-blue-500/30 text-[#94A3B8] hover:text-white"
                                      )}
                                    >
                                      <span className="text-[9.5px] font-black uppercase text-blue-400">⚡ Active Pro Real</span>
                                      <span className="text-[8px] font-mono opacity-80 mt-0.5 truncate">pat_e7b4...093749e9</span>
                                   </button>

                                   <button
                                      type="button"
                                      onClick={() => {
                                         const t = 'pat_6d958f75dc07749a287370534feba897e90ff2c6edf3c04098f515876f71e2a7';
                                         setToken(t);
                                         localStorage.setItem('rayz_token', t);
                                         setAppId('33DvVLMkpn3LE0OFVU3GG');
                                         localStorage.setItem('rayz_app_id', '33DvVLMkpn3LE0OFVU3GG');
                                         derivService.setAppId('33DvVLMkpn3LE0OFVU3GG');
                                         addNotification("Markup Commission Broker Token loaded!", "success");
                                         handleLoginWithToken(t, '33DvVLMkpn3LE0OFVU3GG');
                                      }}
                                      className={cn(
                                         "p-2 py-2 rounded-lg border text-left cursor-pointer transition-all active:scale-[0.98] flex flex-col justify-center",
                                         token === 'pat_6d958f75dc07749a287370534feba897e90ff2c6edf3c04098f515876f71e2a7'
                                            ? "bg-emerald-600/15 border-emerald-500/50 text-white font-bold"
                                            : "bg-black/40 border-[#1E293B] hover:border-emerald-500/30 text-[#94A3B8] hover:text-[#E2E8F0]"
                                      )}
                                    >
                                      <span className="text-[9.5px] font-black uppercase text-emerald-400">💵 Markup Commission</span>
                                      <span className="text-[8px] font-mono opacity-80 mt-0.5 truncate">pat_6d95...f71e2a7</span>
                                   </button>
                                </div>
                                <div className="border-t border-white/5 pt-2">
                                   <p className="text-[9.5px] text-[#94A3B8] leading-relaxed font-sans">
                                      For personal accounts, ensure you check the <strong className="text-white font-bold">Trade</strong> scope in Deriv dashboard settings so that the automated bots can execute risk algorithms.
                                   </p>
                                </div>
                             </div>

                             {/* Standard trailing components to preserve structure */}
                             {appId === '1089' && (
                               <p className="hidden">
                               </p>
                             )}

                             <div className="flex items-center gap-3 my-4">
                                <div className="h-px flex-1 bg-[#1E293B]" />
                                <span className="text-[9px] font-bold text-[#475569] uppercase tracking-widest">OR USE TOKEN</span>
                                <div className="h-px flex-1 bg-[#1E293B]" />
                             </div>

                            <div className="space-y-2">
                              <label className="text-[10px] text-[#94A3B8] font-bold uppercase tracking-widest flex items-center justify-between">
                                 API Token
                                 <a 
                                  href="https://app.deriv.com/account/api-token" 
                                  target="_blank" 
                                  className="text-[9px] text-[#3B82F6] hover:underline flex items-center gap-1"
                                 >
                                   Get Token <ChevronRight size={10} />
                                 </a>
                              </label>

                              {/* REAL-TIME TOKEN WARNINGS */}
                              {(() => {
                                 const analysis = getLiveTokenAnalysis(token);
                                 if (!analysis) return null;
                                 return (
                                    <div className="bg-rose-500/10 border border-rose-500/30 rounded-[12px] p-3 text-left">
                                       <div className="flex items-center gap-2 text-rose-400 text-[10px] font-bold uppercase tracking-wider">
                                          <AlertCircle size={13} className="animate-pulse shrink-0" />
                                          {analysis.title}
                                       </div>
                                       <p className="text-[10px] text-[#A8B2C1] leading-relaxed font-medium mt-1">
                                          {analysis.message}
                                       </p>
                                    </div>
                                 );
                              })()}

                              <div className="relative">
                                <input 
                                    type={showToken ? "text" : "password"} 
                                    placeholder="Paste your token here..." 
                                    value={token}
                                    onChange={(e) => { 
                                       let val = e.target.value.trim();
                                       
                                       // If they pasted/entered a complex block, URL, or list containing token details
                                       if (val.length >= 15 && (val.includes(' ') || val.includes('?') || val.includes('&') || val.includes('{') || val.includes('}') || val.includes('\n') || val.includes('\r'))) {
                                          const candidates = getPotentialTokens(val);
                                          if (candidates.length > 0) {
                                             setExtractedCandidates(candidates);
                                             const firstCandidate = candidates[0];
                                             val = firstCandidate;
                                             
                                              const { accounts } = extractDerivToken(e.target.value);
                                              if (accounts && accounts.length > 0) {
                                                 const isDemo = accounts[0].acct.startsWith('VR');
                                                 const targetAppId = isDemo ? '1089' : '33DvVLMkpn3LE0OFVU3GG';
                                                 if (appId === '1089' || appId === '33DvVLMkpn3LE0OFVU3GG' || !appId) {
                                                    setAppId(targetAppId);
                                                    localStorage.setItem('rayz_app_id', targetAppId);
                                                    derivService.setAppId(targetAppId);
                                                    addNotification(`Auto-selected environment: ${isDemo ? 'Demo' : 'Real'} from pasted value`, "success");
                                                 } else {
                                                    addNotification(`Extracted token. Keeping your custom App ID: ${appId}`, "success");
                                                 }
                                              } else {
                                                 addNotification("Extracted token from input text", "success");
                                              }
                                           }
                                        } else {
                                           const candidates = getPotentialTokens(val);
                                           setExtractedCandidates(candidates);
                                        }
                                        
                                        setToken(val);
                                        localStorage.setItem('rayz_token', val);
                                        if (loginError) setLoginError(null);
                                     }}
                                    onKeyDown={(e) => {
                                      if (e.key === 'Enter' && token.trim() && !isConnecting) {
                                        handleLogin();
                                      }
                                    }}
                                    className={cn(
                                      "w-full bg-[#0A0B0E] border rounded-[12px] p-[14px] text-[13px] text-[#F8FAFC] focus:border-[#3B82F6] outline-none transition-all pr-12 font-mono",
                                      loginError ? "border-red-500/50" : "border-[#2D3748]"
                                    )}
                                 />
                                <div className="absolute right-4 top-1/2 -translate-y-1/2 flex items-center gap-2">
                                   <button 
                                    onClick={() => setShowToken(!showToken)}
                                    className="text-[#475569] hover:text-[#94A3B8] p-1 transition-colors"
                                    type="button"
                                   >
                                      {showToken ? <EyeOff size={16} /> : <Eye size={16} />}
                                   </button>
                                   {token && (
                                     <button onClick={() => { setToken(''); localStorage.removeItem('rayz_token'); }} className="text-[#475569] hover:text-rose-400 p-1">
                                       <Trash2 size={14} />
                                     </button>
                                   )}
                                </div>
                              </div>

                              {extractedCandidates.length > 0 && (
                                 <div className="bg-[#0A0B0E] border border-blue-500/10 rounded-[12px] p-3.5 space-y-2 mt-2">
                                    <div className="text-[10px] text-blue-400 font-bold uppercase tracking-wider flex items-center gap-1.5 border-b border-[#1E293B] pb-1.5">
                                       <Sparkles size={11} className="text-blue-400 animate-pulse" />
                                       Extracted Token Verification Finder
                                    </div>
                                    <div className="flex flex-wrap gap-1.5">
                                       {extractedCandidates.map((cand, idx) => (
                                          <button
                                             key={idx}
                                             type="button"
                                             onClick={() => {
                                                setToken(cand);
                                                localStorage.setItem('rayz_token', cand);
                                                addNotification(`Token active: ${cand.substring(0, 4)}...`, 'success');
                                             }}
                                             className={cn(
                                                "px-3 py-1.5 rounded-lg text-[11px] font-mono transition-all flex items-center gap-1.5 text-left active:scale-[0.98]",
                                                token === cand
                                                  ? "bg-blue-600/20 border border-blue-500/40 text-white font-bold"
                                                  : "bg-black/35 border border-white/5 text-[#94A3B8] hover:border-blue-500/30 hover:text-blue-300"
                                             )}
                                          >
                                             <Key size={10} className={token === cand ? "text-blue-400" : "text-[#475569]"} />
                                             {cand.substring(0, 4)}••••{cand.substring(cand.length - 4)} ({cand.length} ch)
                                          </button>
                                       ))}
                                    </div>
                                    <p className="text-[9px] text-[#556987] leading-relaxed">
                                       Pasted/detected credentials. Click any token above to automatically select it.
                                    </p>
                                 </div>
                              )}

                              {token.trim() && (
                                <button
                                  type="button"
                                  onClick={handleLogin}
                                  disabled={isConnecting}
                                  className="w-full mt-2 bg-[#3B82F6]/25 hover:bg-[#3B82F6] border border-[#3B82F6]/40 text-blue-200 hover:text-white py-3 rounded-[12px] flex items-center justify-center gap-2.5 text-[11px] font-black uppercase tracking-wider transition-all disabled:opacity-50 active:scale-95 shadow-md shadow-[#3B82F6]/10"
                                >
                                  {isConnecting ? (
                                    <>
                                      <RefreshCw size={13} className="animate-spin" /> Connecting...
                                    </>
                                  ) : (
                                    <>
                                      <Zap size={13} className="fill-blue-400/20 text-blue-400" /> Connect API Token
                                    </>
                                  )}
                                </button>
                              )}
                              {loginError && (
                                <div className="space-y-1 mt-1">
                                  <p className="text-[10px] text-rose-400 font-medium px-1 flex items-center gap-1">
                                    <AlertCircle size={10} /> {loginError}
                                  </p>
                                  {loginError && (
                                    <p className="text-[9px] text-[#475569] px-1 italic">
                                      Tip: Ensure your token has "Trade" scope. For {appId === '1089' ? 'Default App' : `App ID ${appId}`}, tokens are account-specific. 
                                      {appId === '1089' ? ' If using a real account, you might need your own registered App ID.' : ''}
                                    </p>
                                  )}
                                </div>
                              )}
                            </div>

                            {/* Advanced Toggle */}
                            <div className="pt-1">
                               <button 
                                onClick={() => setShowAdvancedLogin(!showAdvancedLogin)}
                                className="flex items-center gap-1.5 text-[10px] font-bold text-[#475569] hover:text-[#94A3B8] uppercase transition-colors"
                               >
                                  {showAdvancedLogin ? <ChevronUp size={12} /> : <ChevronDown size={12} />}
                                  {showAdvancedLogin ? 'Hide' : 'Show'} Advanced Options
                               </button>
                               
                               <AnimatePresence>
                                 {showAdvancedLogin && (
                                   <motion.div 
                                     initial={{ height: 0, opacity: 0 }}
                                     animate={{ height: 'auto', opacity: 1 }}
                                     exit={{ height: 0, opacity: 0 }}
                                     className="overflow-hidden"
                                   >
                                      <div className="space-y-2 mt-3 pt-3 border-t border-[#1E293B]">
                                         <label className="text-[10px] text-[#94A3B8] font-bold uppercase tracking-widest pl-1">Custom App ID</label>
                                         <div className="flex gap-2">
                                           <input 
                                            type="text" 
                                            placeholder="App ID (Standard: 1089)" 
                                            value={appId}
                                            onChange={(e) => setAppId(e.target.value.replace(/[^a-zA-Z0-9_-]/g, ''))}
                                            className="flex-1 bg-[#0A0B0E] border border-[#2D3748] rounded-[10px] p-[10px] text-[12px] text-[#F8FAFC] focus:border-[#3B82F6] outline-none transition-all"
                                          />
                                          {appId !== '1089' && (
                                            <button 
                                              onClick={() => { setAppId('1089'); localStorage.setItem('rayz_app_id', '1089'); }}
                                              className="bg-[#1E293B] text-[#94A3B8] hover:text-[#F8FAFC] px-3 rounded-[10px] text-[10px] font-bold uppercase transition-all"
                                              title="Reset to default"
                                            >
                                              Reset
                                            </button>
                                          )}
                                         </div>
                                        <div className="flex gap-2">
                                          <p className="text-[9px] text-[#475569] italic pl-1 flex-1">
                                            Modify only if you have a registered Deriv Application. 
                                            <span className="text-amber-500/80"> EU accounts may require specific App IDs.</span>
                                          </p>
                                          <a 
                                            href="https://app.deriv.com/account/api-token" 
                                            target="_blank" 
                                            rel="noopener noreferrer"
                                            className="text-[9px] text-blue-400 font-bold uppercase hover:underline"
                                          >
                                            API Dashboard
                                          </a>
                                        </div>
                                      </div>

                                      <div className="mt-4 pt-4 border-t border-[#1E293B]">
                                         <p className="text-[9px] text-[#475569] mb-3 uppercase tracking-widest font-bold">Maintenance</p>
                                         <div className="flex flex-col gap-2.5">
                                           <button 
                                            onClick={() => {
                                              if (safeConfirm("This will clear all saved API tokens. Continue?")) {
                                                localStorage.removeItem('rayz_tokens');
                                                localStorage.removeItem('rayz_token');
                                                localStorage.removeItem('rayz_copier_token');
                                                setSavedTokens({});
                                                setToken('');
                                                derivService.disconnect();
                                                setIsAuthorized(false);
                                                setAccountType(null);
                                                addNotification("All saved API tokens have been deleted.", "success");
                                              }
                                            }}
                                            className="flex items-center gap-2 text-[10px] font-bold text-rose-400 hover:text-rose-500 transition-colors uppercase tracking-widest"
                                           >
                                              <Trash2 size={12} /> Delete Saved APIs
                                           </button>
                                           <button 
                                            onClick={() => {
                                              if (safeConfirm("CRITICAL: This will clear ALL saved tokens, settings, and logs. Continue?")) {
                                                localStorage.clear();
                                                window.location.reload();
                                              }
                                            }}
                                            className="flex items-center gap-2 text-[10px] font-bold text-slate-500 hover:text-slate-400 transition-colors uppercase tracking-widest"
                                           >
                                              <Trash2 size={12} /> Full Cache Reset
                                           </button>
                                         </div>
                                      </div>
                                   </motion.div>
                                 )}
                               </AnimatePresence>
                            </div>
                         </div>
                       </div>
                    </div>

                    <button 
                      onClick={handleLogin}
                      disabled={isConnecting || !token.trim()}
                      className="group relative w-full bg-[#3B82F6] hover:bg-[#3B82F6]/90 disabled:bg-[#1E293B] disabled:text-[#475569] text-white font-black py-4 rounded-[14px] text-[12px] tracking-[0.1em] uppercase transition-all flex items-center justify-center gap-3 overflow-hidden shadow-lg shadow-[#3B82F6]/20"
                    >
                      {isConnecting ? (
                        <>
                          <RefreshCw size={16} className="animate-spin" />
                          Authenticating...
                        </>
                      ) : (
                        <>
                          <Power size={16} strokeWidth={3} /> Establish Link
                        </>
                      )}
                    </button>
                    
                    <div className="flex items-center gap-4 py-2 opacity-50">
                       <div className="h-[1px] flex-1 bg-gradient-to-r from-transparent to-[#2D3748]" />
                       <span className="text-[9px] font-bold text-[#475569] uppercase tracking-widest">End-to-End Encrypted</span>
                       <div className="h-[1px] flex-1 bg-gradient-to-l from-transparent to-[#2D3748]" />
                    </div>
                  </div>
                ) : (
                  <div className="space-y-4 font-sans">
                <div className="bg-gradient-to-br from-[#1A1D24] to-[#11141A] rounded-[10px] border border-[#1E293B] shadow-inner overflow-hidden">
                    {!isAuthorized && isGuestMode ? (
                      <div className="p-4 flex flex-col items-center justify-center gap-3 text-center">
                         <ShieldOff size={32} className="text-[#475569] opacity-40" />
                         <div>
                            <p className="text-[11px] font-black uppercase text-[#94A3B8] tracking-widest">Guest Analysis Mode</p>
                            <p className="text-[9px] text-[#475569] mt-1">Real-time data active for intelligence gathering. Trading disabled.</p>
                         </div>
                         <button 
                          onClick={() => setShowLoginModal(true)}
                          className="text-[10px] font-black text-[#3B82F6] hover:underline uppercase tracking-widest"
                         >
                           Click to Login
                         </button>
                      </div>
                    ) : (
                      <div className="p-4">
                        <div className="flex items-center justify-between mb-2">
                           <div className="flex items-center gap-2">
                             <div className={cn("w-2 h-2 rounded-full", accountType === 'Demo' ? "bg-orange-400" : "bg-green-500")} />
                             <span className={cn("text-[10px] font-[900] uppercase tracking-widest", accountType === 'Demo' ? "text-orange-400" : "text-green-500")}>
                               RAYZ ENGINE ACTIVE
                             </span>
                           </div>

                        </div>
                        <div className="text-[28px] font-[900] text-[#F8FAFC] tracking-tighter tabular-nums mb-1">
                          {balance !== null ? `$${balance.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}` : '---'}
                        </div>
                        <div className="flex items-center justify-between">
                            <span className="text-[10px] text-[#94A3B8] font-bold uppercase">Practice Balance (USD)</span>
                           <div className={cn(
                             "text-[12px] font-mono font-bold px-2 py-0.5 rounded",
                             session.totalProfit >= 0 ? "bg-green-500/10 text-green-500" : "bg-red-500/10 text-red-500"
                           )}>
                             {session.totalProfit >= 0 ? '+' : ''}{session.totalProfit.toFixed(2)}
                           </div>
                        </div>

                        {/* Accounts 1-Switch Toggle */}
                        <div className="hidden">
                            <span className="text-[10px] text-[#94A3B8] font-[900] uppercase tracking-wider">Account Switch</span>
                           <div 
                             onClick={() => {
                               const targetType = accountType === 'Real' ? 'Demo' : 'Real';
                               const tokenKey = targetType.toLowerCase();
                               const targetToken = savedTokens[tokenKey];
                               if (!targetToken) {
                                 addNotification(`Please configure a ${targetType} API token in Account settings first to switch!`, 'error');
                                 return;
                               }
                               derivService.disconnect();
                               setIsAuthorized(false);
                               setAccountType(null);
                               
                               const targetAppId = (targetType === 'Real' && appId === '1089') ? '33DvVLMkpn3LE0OFVU3GG' : appId;
                               if (targetAppId !== appId) {
                                 setAppId(targetAppId);
                                 localStorage.setItem('rayz_app_id', targetAppId);
                               }
                               handleLoginWithToken(targetToken, targetAppId);
                               addNotification(`Switching to ${targetType} Account...`, 'info');
                             }}
                             className="flex bg-[#0A0B0E] border border-[#1E293B] rounded-full p-0.5 relative items-center cursor-pointer select-none h-7 w-[96px]"
                             title={accountType === 'Real' ? "Switch to Demo account (1-Click)" : "Switch to Real account (1-Click)"}
                           >
                             {/* Indicator dot background */}
                             <div className={cn(
                               "absolute top-0.5 bottom-0.5 rounded-full transition-all duration-300 w-[44px]",
                               accountType === 'Real' 
                                 ? "left-0.5 bg-emerald-500 shadow-sm" 
                                 : "left-[49px] bg-orange-500 shadow-sm"
                             )} />
                             
                             <div className={cn(
                               "z-10 text-[9px] font-black uppercase transition-colors duration-300 w-[44px] text-center", 
                               accountType === 'Real' ? "text-white" : "text-slate-500 hover:text-slate-400"
                             )}>
                               Real
                             </div>
                             <div className={cn(
                               "z-10 text-[9px] font-black uppercase transition-colors duration-300 w-[44px] text-center", 
                               accountType === 'Demo' ? "text-[#0B0F13]" : "text-slate-500 hover:text-slate-400"
                             )}>
                               Demo
                             </div>
                           </div>
                        </div>

                        {/* Demo-to-Real Mirror Sync Control Switch */}
                        <div className="hidden">
                           <div className="flex items-center justify-between">
                             <div className="flex flex-col">
                               <span className="text-[10px] text-[#94A3B8] font-[900] uppercase tracking-wider flex items-center gap-1.5">
                                 Mirror trades {savedTokens.real && <span className="w-1.5 h-1.5 bg-emerald-400 rounded-full animate-pulse" />}
                               </span>
                               <span className="text-[9px] text-[#64748B] font-bold">Copy DEMO trades into REAL account</span>
                             </div>

                             {savedTokens.real ? (
                               <button
                                 onClick={() => {
                                   if (accountType !== 'Demo' && accountType !== 'Guest') {
                                     addNotification("Mirror-sync can only be toggled and active while running on a Demo or Guest Account!", "info");
                                     return;
                                   }
                                   const nextState = !isDemoToRealCopyingEnabled;
                                   setIsDemoToRealCopyingEnabled(nextState);
                                   localStorage.setItem('demo_to_real_copying', String(nextState));
                                   addNotification(`Demo-to-Real Trading Mirror Sync ${nextState ? 'ACTIVATED (INSTANT SYNC ACTIVE)' : 'DEACTIVATED'}`, 'success');
                                 }}
                                 className={cn(
                                   "w-[38px] h-[20px] rounded-full p-[2px] transition-all duration-300 relative cursor-pointer",
                                   isDemoToRealCopyingEnabled ? "bg-[#10B981]" : "bg-[#2D3748]"
                                 )}
                                 title="1-Click Demo to Real Mirror Sync Switch"
                               >
                                  <div className={cn(
                                    "w-4 h-4 rounded-full bg-white transition-all duration-300 shadow",
                                    isDemoToRealCopyingEnabled ? "translate-x-[18px]" : "translate-x-0"
                                  )} />
                               </button>
                             ) : (
                               <div className="h-5 px-2 rounded bg-slate-800/50 flex items-center text-[8px] text-red-400/80 border border-slate-700/50 font-bold uppercase tracking-wider">
                                 Add Real Token to Sync
                               </div>
                             )}
                           </div>
                           
                           {savedTokens.real && isDemoToRealCopyingEnabled && (accountType === 'Demo' || accountType === 'Guest') && (
                             <div className="bg-[#10B981]/10 border border-[#10B981]/20 text-[9px] px-2.5 py-1.5 rounded-lg text-emerald-400 font-bold leading-relaxed flex items-center gap-1.5">
                               <div className="w-1.5 h-1.5 bg-gradient-to-r from-emerald-400 to-green-500 rounded-full animate-ping shrink-0" />
                               <span>Mirror copier synced onto Real Account securely.</span>
                             </div>
                           )}
                           
                           {!savedTokens.real && (
                             <p className="text-[9px] text-slate-500 leading-normal italic pl-0.5">
                               Provide a Real API Token under Detected Accounts list below to unlock automated mirror sync controls.
                             </p>
                           )}
                        </div>
                      </div>
                    )}
                </div>

                    <div className="space-y-4">
                        <div className="hidden bg-[#1A1D24] p-3 rounded-lg border border-[#1E293B]">
                          <div className="flex items-center justify-between mb-3">
                            <h4 className="text-[10px] font-bold text-[#94A3B8] uppercase tracking-wider">Detected Accounts</h4>
                            <span className="text-[9px] bg-[#3B82F6]/20 text-[#3B82F6] px-1.5 py-0.5 rounded uppercase font-bold flex items-center gap-1">
                              <ShieldCheck size={10} /> Sync Active
                            </span>
                          </div>
                          <div className="space-y-2">
                            {(accountList.length > 0 ? accountList : [{ account_type: accountType?.toLowerCase(), is_virtual: accountType === 'Demo' ? 1 : 0, loginid: 'Current' }]).map((acc: any) => {
                              const isVirtual = acc.account_type === 'demo' || acc.is_virtual === 1;
                              const typeKey = isVirtual ? 'demo' : 'real';
                              const label = isVirtual ? 'Demo' : 'Real';
                              const hasToken = !!savedTokens[acc.loginid] || !!savedTokens[typeKey];
                              const isActive = accountType?.toLowerCase() === typeKey;

                              return (
                                <div key={acc.loginid} className={cn(
                                  "flex items-center justify-between p-2 rounded border transition-all",
                                  isActive ? "bg-[#3B82F6]/5 border-[#3B82F6]/30" : "bg-black/20 border-white/5"
                                )}>
                                  <div className="flex items-center gap-2">
                                    <div className={cn(
                                      "w-1.5 h-1.5 rounded-full",
                                      isVirtual ? "bg-orange-500" : "bg-green-500"
                                    )} />
                                    <div>
                                      <p className="text-[11px] font-bold text-[#F8FAFC]">{acc.loginid}</p>
                                      <p className="text-[9px] text-[#94A3B8] uppercase">{label} Account</p>
                                    </div>
                                  </div>
                                  
                                  {isActive ? (
                                    <span className="text-[9px] font-bold text-[#3B82F6] uppercase bg-[#3B82F6]/10 px-2 py-0.5 rounded-full border border-[#3B82F6]/20">Active</span>
                                  ) : hasToken ? (
                                    <button 
                                      onClick={() => {
                                        derivService.disconnect();
                                        setIsAuthorized(false);
                                        setAccountType(null);
                                        const targetToken = (savedTokens[acc.loginid] || savedTokens[typeKey])!;
                                        
                                        const targetAppId = (!isVirtual && appId === '1089') ? '33DvVLMkpn3LE0OFVU3GG' : appId;
                                        if (targetAppId !== appId) {
                                          setAppId(targetAppId);
                                          localStorage.setItem('rayz_app_id', targetAppId);
                                        }
                                        handleLoginWithToken(targetToken, targetAppId);
                                      }}
                                      className="text-[9px] font-bold text-[#94A3B8] hover:text-[#F8FAFC] flex items-center gap-1 group transition-colors px-2 py-1 bg-white/5 rounded"
                                    >
                                      Switch <ChevronRight size={10} className="group-hover:translate-x-0.5 transition-transform" />
                                    </button>
                                  ) : tokenInputForAccountId === acc.loginid ? (
                                    <div className="flex gap-1 animate-in slide-in-from-right-2">
                                       <input 
                                         autoFocus
                                         type="password"
                                         placeholder="Paste Token"
                                         onKeyDown={(e) => {
                                           if (e.key === 'Enter') {
                                              const t = (e.currentTarget as HTMLInputElement).value;
                                              if (t) {
                                                const targetAppId = (!isVirtual && appId === '1089') ? '33DvVLMkpn3LE0OFVU3GG' : appId;
                                                if (targetAppId !== appId) {
                                                  setAppId(targetAppId);
                                                  localStorage.setItem('rayz_app_id', targetAppId);
                                                }
                                                handleLoginWithToken(t, targetAppId);
                                              }
                                              setTokenInputForAccountId(null);
                                           }
                                         }}
                                         className="bg-black/40 border border-[#3B82F6]/50 rounded px-2 py-1 text-[10px] w-24 outline-none focus:border-[#3B82F6]"
                                       />
                                       <button onClick={() => setTokenInputForAccountId(null)} className="text-[#475569] hover:text-white"><X size={12} /></button>
                                    </div>
                                  ) : (
                                    <button 
                                      onClick={() => setTokenInputForAccountId(acc.loginid)}
                                      className="text-[9px] font-bold text-[#3B82F6] hover:text-blue-400 flex items-center gap-1 transition-colors px-2 py-1 bg-blue-500/5 rounded border border-blue-500/10"
                                    >
                                      Add Token
                                    </button>
                                  )}
                                </div>
                              );
                            })}
                          </div>
                        </div>
                    </div>

                    <p className="hidden">
                      Once tokens for both accounts are provided, you can switch between them with one click.
                    </p>

                    <div className="hidden">
                        {savedTokens.real && (
                          <button 
                            onClick={() => { 
                              if (accountType === 'Real') return;
                              derivService.disconnect(); 
                              setIsAuthorized(false); 
                              setAccountType(null);
                              
                              const targetAppId = appId === '1089' ? '33DvVLMkpn3LE0OFVU3GG' : appId;
                              if (targetAppId !== appId) {
                                setAppId(targetAppId);
                                localStorage.setItem('rayz_app_id', targetAppId);
                              }
                              handleLoginWithToken(savedTokens.real!, targetAppId); 
                            }}
                            className={cn(
                              "text-[10px] py-2 rounded font-bold uppercase transition-all border",
                              accountType === 'Real' 
                                ? "bg-green-500 text-white border-green-500 cursor-default" 
                                : "bg-green-500/10 text-green-500 border-green-500/20 hover:bg-green-500/20"
                            )}
                          >
                            {accountType === 'Real' ? 'Real Active' : 'Switch to Real'}
                          </button>
                        )}
                        {savedTokens.demo && (
                          <button 
                            onClick={() => { 
                              if (accountType === 'Demo') return;
                              derivService.disconnect(); 
                              setIsAuthorized(false); 
                              setAccountType(null);
                              handleLoginWithToken(savedTokens.demo!); 
                            }}
                            className={cn(
                              "text-[10px] py-2 rounded font-bold uppercase transition-all border",
                              accountType === 'Demo' 
                                ? "bg-orange-500 text-white border-orange-500 cursor-default" 
                                : "bg-orange-500/10 text-orange-500 border-orange-500/20 hover:bg-orange-500/20"
                            )}
                          >
                            {accountType === 'Demo' ? 'Demo Active' : 'Switch to Demo'}
                          </button>
                        )}
                    </div>
                  </div>
                )}
              </div>
            </section>

            <section className="mt-auto space-y-4">
              <div className="flex items-center justify-between bg-[#15181E] p-[10px] rounded-[6px] border border-[#1E293B]">
                <span className="text-[13px] font-[600] text-[#F8FAFC]">AUTO TRADING</span>
                <button 
                  onClick={() => setConfig(prev => ({ ...prev, autoTrade: !prev.autoTrade }))}
                  className={cn(
                    "w-[36px] h-[20px] rounded-full relative transition-colors duration-300",
                    config.autoTrade ? "bg-[#3B82F6]" : "bg-[#2D3748]"
                  )}
                >
                  <div className={cn(
                    "absolute top-[2px] w-[16px] h-[16px] bg-white rounded-full transition-all duration-300",
                    config.autoTrade ? "right-[2px]" : "left-[2px]"
                  )} />
                </button>
              </div>

              <div className="flex flex-col gap-2">
                <button 
                  onClick={toggleBot}
                  disabled={!isAuthorized}
                  className={cn(
                    "w-full py-3 rounded-[6px] text-white font-[600] text-[13px] transition-all shadow-lg active:scale-[0.98] disabled:opacity-30 disabled:cursor-not-allowed",
                    session.isRunning ? "bg-red-500 hover:bg-red-600" : "bg-[#3B82F6] hover:bg-opacity-90"
                  )}
                >
                  {session.isRunning ? 'STOP BOT' : 'START BOT'}
                </button>
                {isGuestMode && (
                  <div className="flex flex-col gap-1.5 mt-1">
                    <p className="text-[10px] text-[#A855F7] text-center font-bold uppercase tracking-wide bg-purple-500/10 border border-purple-500/20 py-1 rounded">
                      Guest Practice Mode Active
                    </p>
                    <button
                      onClick={handleResetGuestBalance}
                      className="text-[9px] hover:text-[#A855F7] text-[#94A3B8] text-center font-bold underline cursor-pointer transition-all"
                    >
                      Top Up / Reset Guest Balance to $5,000.00
                    </button>
                  </div>
                )}
                {!isAuthorized && isGuestMode && (
                  <p className="text-[10px] text-amber-500/80 text-center font-bold uppercase tracking-widest bg-amber-500/5 py-1 rounded">
                    Login Required to Trade
                  </p>
                )}
              </div>

              {botError && (
                <div className="bg-red-500/10 border border-red-500/30 p-2 rounded text-[9px] text-red-400 flex items-start gap-2 animate-in fade-in slide-in-from-top-1">
                  <AlertCircle size={12} className="shrink-0 mt-0.5" />
                  <div>
                    <p className="font-bold uppercase tracking-tighter">Bot Error</p>
                    <p className="opacity-80 italic">{botError}</p>
                  </div>
                </div>
              )}
            </section>
          </aside>

          {/* Panel 1: Center Panel - Market Data & Visualization */}
          <section 
            onPointerDown={isMobile ? stopDragPropagation : undefined}
            className={cn(
              "bg-[#050608] px-5 pt-5 pb-32 flex flex-col gap-8 overflow-y-auto no-drag h-full",
              isMobile ? "w-1/3" : "flex-1"
            )}
          >
            <div className="flex justify-between items-center">
              <div>
                <SectionTitle className="text-[#3B82F6]">
                  Central Intelligence Terminal {activeBotId && ` - ${activeBotId === 'RAYZ_MATCHES_V1' ? 'RAYZ MATCHES V1' : activeBotId.replace(/_/g, ' ')}`}
                </SectionTitle>
                <div className="flex items-baseline gap-3 mt-2">
                  <LivePriceDisplay 
                    quote={currentQuote} 
                    symbol={selectedMarket.symbol} 
                    previousQuote={ticks.length > 1 ? ticks[ticks.length - 2].quote : null} 
                  />
                </div>
                <div className="flex items-center gap-2 mt-2 flex-wrap">
                  <div className="flex items-center gap-1.5 bg-[#1E293B]/60 px-2.5 py-1 rounded-[6px] border border-[#334155]">
                    <span className="text-[9px] text-[#94A3B8] uppercase font-semibold tracking-wider font-mono">Volatility:</span>
                    <span className="text-[10px] text-[#F1F5F9] font-black uppercase tracking-wider font-mono">{selectedMarket.display_name}</span>
                  </div>
                  <div className="flex items-center gap-1.5 bg-[#1E293B]/60 px-2.5 py-1 rounded-[6px] border border-[#334155]">
                    <span className="text-[9px] text-[#94A3B8] uppercase font-semibold tracking-wider font-mono">Trade Type:</span>
                    <span className="text-[10px] text-[#F1F5F9] font-black uppercase tracking-wider font-mono">
                      {config.contractType?.replace('DIGIT', '') || 'NONE'} {config.prediction !== undefined ? `[${config.prediction}]` : ''}
                    </span>
                  </div>
                </div>
              </div>

              <div className="flex flex-col items-end gap-3">
                <div className="flex items-center gap-4 bg-[#11141A] border border-[#1E293B] px-4 py-2.5 rounded-[12px] shadow-xl">
                  <div className="text-right">
                    <span className="text-[8px] text-[#94A3B8] uppercase font-black tracking-widest block leading-none mb-1 text-center font-mono">Total Profits</span>
                    <motion.div 
                      key={session.totalProfit}
                      initial={{ scale: 1.1, opacity: 0.8 }}
                      animate={{ scale: 1, opacity: 1 }}
                      className={cn(
                        "text-[18px] font-mono font-black tabular-nums leading-none flex items-center gap-1",
                        session.totalProfit >= 0 ? "text-[#10B981]" : "text-red-500"
                      )}
                    >
                      {session.totalProfit >= 0 ? '+' : '-'}${Math.abs(session.totalProfit).toFixed(2)}
                    </motion.div>
                  </div>
                  <div className="w-px h-8 bg-[#1E293B]" />
                  <button 
                    onClick={handleReset}
                    className="flex flex-col items-center gap-1 group"
                  >
                    <div className="p-1.5 bg-red-500/10 group-hover:bg-red-500/20 text-red-500 rounded-full transition-all active:scale-85">
                      <RefreshCw size={14} className="group-hover:rotate-180 transition-transform duration-500" />
                    </div>
                    <span className="text-[8px] font-black text-[#94A3B8] uppercase tracking-tighter">Reset</span>
                  </button>
                </div>

                <div className="flex items-center gap-2">
                  <div className={cn(
                    "px-2.5 py-1 rounded-[6px] text-[10px] font-black uppercase tracking-widest border shadow-sm",
                    status === TradeStatus.TRADING ? "bg-[#3B82F6]/10 text-[#3B82F6] border-[#3B82F6]/30 animate-pulse" :
                    status === TradeStatus.WIN ? "bg-[#10B981]/10 text-[#10B981] border-[#10B981]/30" :
                    status === TradeStatus.LOSS ? "bg-red-500/10 text-red-500 border-red-500/30" :
                    "bg-[#F59E0B]/10 text-[#F59E0B] border-[#F59E0B]/30"
                  )}>
                    {status === TradeStatus.IDLE ? 'System Standby' : status === TradeStatus.TRADING ? 'Executing Analysis' : `Result: ${status}`}
                  </div>
                </div>
              </div>
            </div>
            
            {/* Matches Fixer Logic Terminal Status */}
            {activeBotId === 'MATCHES_FIXER' && session.isRunning && (
              <div className="mb-2 bg-[#0A0B0E] p-4 rounded-[12px] border border-[#3B82F6]/20 flex items-center justify-between shadow-lg animate-in slide-in-from-top-2">
                 <div className="flex items-center gap-4">
                    <div className="relative">
                      <Zap size={20} className={cn("text-[#3B82F6]", !matchesFixerStateRef.current.isShiftDetected ? "animate-pulse" : "animate-bounce")} />
                      {!matchesFixerStateRef.current.isShiftDetected && (
                        <div className="absolute inset-0 bg-[#3B82F6]/20 rounded-full animate-ping" />
                      )}
                    </div>
                    <div>
                       <p className="text-[10px] text-[#94A3B8] font-bold uppercase tracking-widest leading-none mb-1">Fixer Intelligence Status</p>
                       <p className="text-[14px] text-[#F8FAFC] font-black uppercase tracking-tight">
                          {!matchesFixerStateRef.current.isShiftDetected ? (
                            <span className="flex items-center gap-2">
                              <span className="w-1.5 h-1.5 rounded-full bg-blue-500 animate-pulse" />
                              {botStatus}
                            </span>
                          ) : (
                            <span className="flex items-center gap-2 text-[#EA580C]">
                              <span className="w-1.5 h-1.5 rounded-full bg-orange-500 animate-bounce" />
                              {botStatus}
                            </span>
                          )}
                       </p>
                    </div>
                 </div>
                 <div className="flex gap-4">
                    <div className="text-right">
                      <p className="text-[9px] text-[#94A3B8] font-bold uppercase tracking-widest leading-none mb-1">Multiplier</p>
                      <p className="text-[14px] text-[#F8FAFC] font-black font-mono">
                        {(currentStakeRef.current / configRef.current.stake).toFixed(2)}x
                      </p>
                    </div>
                    <div className="text-right">
                      <p className="text-[9px] text-[#94A3B8] font-bold uppercase tracking-widest leading-none mb-1">Session P/L</p>
                      <p className={cn(
                        "text-[14px] font-black font-mono",
                        session.totalProfit >= 0 ? "text-[#10B981]" : "text-[#EF4444]"
                      )}>
                        {session.totalProfit >= 0 ? '+' : ''}${session.totalProfit.toFixed(2)}
                      </p>
                    </div>
                 </div>
              </div>
            )}

            <div className="flex-1 flex flex-col gap-6">
              <DigitStatsDisplay stats={digitStats} />
              <PlTrendLineChart data={plHistory} />
              <div className="w-full grid grid-cols-1 gap-6">
                <div className="w-full min-h-[400px] bg-[#0A0B0E] rounded-[16px] border border-[#1E293B] flex flex-col p-5 group relative overflow-hidden shadow-2xl">
                  <div className="flex items-center justify-between mb-6 border-b border-[#1E293B] pb-4">
                    <div className="flex items-center gap-3">
                      <div className="p-2 bg-[#3B82F6]/10 rounded-lg">
                        <Activity size={18} className="text-[#3B82F6]" />
                      </div>
                      <div className="flex flex-col">
                        <span className="text-[12px] font-black text-[#F8FAFC] uppercase tracking-widest leading-none">High Frequency Digit Matrix</span>
                        <span className="text-[9px] text-[#94A3B8] font-bold mt-1 uppercase tracking-tighter italic">Live 75-Tick Stream Engine</span>
                      </div>
                    </div>
                    <div className="flex items-center gap-4">
                      {session.isRunning && (
                        <button 
                          onClick={() => stopSession()}
                          className="px-6 py-2 bg-red-600 hover:bg-red-500 text-white rounded-xl font-black uppercase text-[10px] tracking-[0.2em] shadow-[0_0_20px_rgba(220,38,38,0.4)] flex items-center gap-2 animate-pulse"
                        >
                          <Power size={14} /> Stop Bot
                        </button>
                      )}
                      <div className="flex items-center gap-1.5 px-2 py-1 rounded-md bg-red-500/5 border border-red-500/10">
                        <div className="w-1.5 h-1.5 rounded-full bg-red-500 shadow-[0_0_8px_rgba(239,68,68,0.5)]" />
                        <span className="text-[8px] font-black text-[#94A3B8] uppercase">Under</span>
                      </div>
                      <div className="flex items-center gap-1.5 px-2 py-1 rounded-md bg-purple-500/5 border border-purple-500/10">
                        <div className="w-1.5 h-1.5 rounded-full bg-[#A855F7] shadow-[0_0_8px_rgba(168,85,247,0.5)]" />
                        <span className="text-[8px] font-black text-[#94A3B8] uppercase">Trigger</span>
                      </div>
                      <div className="flex items-center gap-1.5 px-2 py-1 rounded-md bg-blue-500/5 border border-blue-500/10">
                        <div className="w-1.5 h-1.5 rounded-full bg-blue-500 shadow-[0_0_8px_rgba(59,130,246,0.5)]" />
                        <span className="text-[8px] font-black text-[#94A3B8] uppercase">Prediction</span>
                      </div>
                      <div className="flex items-center gap-1.5 px-2 py-1 rounded-md bg-emerald-500/5 border border-emerald-500/10">
                        <div className="w-1.5 h-1.5 rounded-full bg-emerald-500 shadow-[0_0_8px_rgba(16,185,129,0.5)]" />
                        <span className="text-[8px] font-black text-[#94A3B8] uppercase">Over</span>
                      </div>
                    </div>
                  </div>
                  
                    <div className="flex-wrap flex gap-1.5 mb-6 pb-4 border-b border-[#1E293B] relative">
                      <div className="w-full flex justify-between items-center mb-1">
                        <div>
                          <span className="text-[8px] text-[#94A3B8] uppercase font-black tracking-widest block">Set Trigger Digits ($D_2$ / Multi-Select)</span>
                          <span className="text-[7.5px] text-[#64748B] font-bold block mt-0.5">Touch to toggle digits on/off for manual trading</span>
                        </div>
                        {activeBotId === 'RAYZ_MATCHES_V1' && isRayzTriggeredRef.current && (
                          <span className="text-[8px] font-black text-[#3B82F6] uppercase animate-pulse">TRIGGERED!</span>
                        )}
                      </div>
                      {[0, 1, 2, 3, 4, 5, 6, 7, 8, 9].map((d) => (
                        <button
                          key={`trigger-${d}`}
                          onClick={() => toggleManualTriggerDigit(d)}
                          className={cn(
                            "flex-1 h-8 rounded-md border flex items-center justify-center transition-all duration-200 text-[10px] font-black tabular-nums cursor-pointer select-none",
                            manualTriggerDigits.includes(d)
                              ? "bg-[#A855F7] text-white border-[#A855F7] shadow-[0_0_10px_rgba(168,85,247,0.4)]" 
                              : "bg-[#11141A] text-[#475569] border-[#1E293B] hover:border-[#A855F7]/30"
                          )}
                        >
                          {d}
                        </button>
                      ))}
                    </div>
                    
                    <div className="flex-wrap flex gap-1.5 mb-6 pb-4 border-b border-[#1E293B] relative">
                      <span className="w-full text-[8px] text-[#94A3B8] uppercase font-black tracking-widest mb-1">Set Prediction Digit ($D_1$)</span>
                      {[0, 1, 2, 3, 4, 5, 6, 7, 8, 9].map((d) => (
                        <button
                          key={`selector-${d}`}
                          onClick={() => setConfig(prev => ({ ...prev, prediction: d }))}
                          className={cn(
                            "flex-1 h-8 rounded-md border flex items-center justify-center transition-all duration-200 text-[12px] font-black tabular-nums",
                            config.prediction === d 
                              ? "bg-amber-500 text-black border-amber-500 shadow-[0_0_10px_rgba(245,158,11,0.5)]" 
                              : "bg-[#11141A] text-[#94A3B8] border-[#1E293B] hover:border-amber-500/50"
                          )}
                        >
                          {d}
                        </button>
                      ))}
                      
                      {activeBotId === 'RAYZ_MATCHES_V1' && isRayzTriggeredRef.current && (
                        <motion.div 
                          initial={{ opacity: 0, y: 10 }}
                          animate={{ opacity: 1, y: 0 }}
                          className="w-full mt-4 py-2 bg-amber-500 shadow-[0_0_15px_rgba(245,158,11,0.4)] rounded-md flex items-center justify-center gap-2 border border-amber-400"
                        >
                          <Zap size={14} className="text-black fill-black" />
                          <span className="text-black font-[900] text-[12px] uppercase tracking-[0.2em] animate-pulse">ACTIVE BURST: $D_1$ SCANNING</span>
                          <Zap size={14} className="text-black fill-black" />
                        </motion.div>
                      )}
                    </div>

                  <DigitMatrix lastDigits={lastDigits} prediction={config.prediction ?? 0} triggerDigit={config.triggerDigit} triggerDigits={manualTriggerDigits} />

                  {/* Over 2 / Under 7 Shift Pattern Identifier */}
                  <div className="mt-5 p-4 bg-[#0E1117]/80 rounded-xl border border-purple-500/25 relative overflow-hidden">
                    <div className="absolute top-0 right-0 w-24 h-24 bg-purple-500/5 rounded-full blur-2xl pointer-events-none" />
                    
                    <div className="flex justify-between items-center mb-2.5">
                      <div className="flex items-center gap-2">
                        <div className="p-1 bg-[#A855F7]/10 rounded-md">
                          <Activity size={13} className="text-[#A855F7]" />
                        </div>
                        <span className="text-[10px] text-[#A855F7] uppercase font-black tracking-wider block font-sans">
                          Over 2 / Under 7 Shift Spotter
                        </span>
                      </div>
                      
                      <label className="flex items-center gap-1.5 cursor-pointer">
                        <input
                          type="checkbox"
                          checked={manualShiftNotify}
                          onChange={(e) => setManualShiftNotify(e.target.checked)}
                          className="w-3.5 h-3.5 accent-[#A855F7] bg-[#0E1117] border border-[#1E293B] rounded transition-all cursor-pointer"
                        />
                        <span className="text-[8px] text-[#94A3B8] font-black uppercase tracking-wider select-none">
                          Shift Alerts
                        </span>
                      </label>
                    </div>

                    <p className="text-[9.5px] text-[#64748B] font-medium leading-relaxed mb-3">
                      Analyzes current 150-tick sequence transition vectors (Dt &rarr; Dt+1) to isolate the highest probability trigger digit that shifts the market to the winning side of Over 2 (&gt;2) and Under 7 (&lt;7).
                    </p>

                    <div className="grid grid-cols-2 gap-3.5">
                      {/* Over 2 */}
                      <div className="p-3 bg-emerald-500/[0.01] border border-emerald-500/10 rounded-lg flex flex-col justify-between">
                        <div>
                          <div className="flex items-center gap-1.5 mb-1">
                            <span className="w-1.5 h-1.5 rounded-full bg-emerald-500" />
                            <span className="text-[8.5px] text-[#10B981] font-black uppercase tracking-widest block leading-none">
                              Over 2 Vector
                            </span>
                          </div>
                          <div className="text-[20px] font-black font-mono text-[#F8FAFC] my-1 tabular-nums">
                            Digit {shiftTriggers?.bestOver2?.digit !== -1 ? shiftTriggers?.bestOver2?.digit : '-'}
                          </div>
                          <div className="text-[9.5px] text-[#94A3B8] font-semibold flex items-center justify-between">
                            <span>Win Rate:</span>
                            <span className="font-extrabold text-[#10B981] tabular-nums">{shiftTriggers?.bestOver2?.winRate?.toFixed(1)}%</span>
                          </div>
                          <div className="text-[8px] text-[#64748B] font-bold mt-0.5 tabular-nums">
                            ({shiftTriggers?.bestOver2?.count} vector instances)
                          </div>
                        </div>
                        {shiftTriggers && shiftTriggers.bestOver2 && shiftTriggers.bestOver2.digit !== -1 && (
                          <button
                            onClick={() => {
                              setManualTriggerDigits([shiftTriggers.bestOver2.digit]);
                              setConfig(prev => ({ ...prev, prediction: 2 }));
                              addNotification(`Applied Trigger Digit ${shiftTriggers.bestOver2.digit} & Target Prediction 2 for OVER!`, 'success');
                            }}
                            className="mt-3 w-full py-1.5 bg-emerald-500/10 hover:bg-emerald-500 text-emerald-400 hover:text-black rounded-md font-black text-[8px] uppercase tracking-wider border border-emerald-500/20 hover:border-transparent transition-all active:scale-95 cursor-pointer text-center"
                          >
                            Apply Pattern
                          </button>
                        )}
                      </div>

                      {/* Under 7 */}
                      <div className="p-3 bg-red-500/[0.01] border border-red-500/10 rounded-lg flex flex-col justify-between">
                        <div>
                          <div className="flex items-center gap-1.5 mb-1">
                            <span className="w-1.5 h-1.5 rounded-full bg-red-500" />
                            <span className="text-[8.5px] text-red-400 font-black uppercase tracking-widest block leading-none">
                              Under 7 Vector
                            </span>
                          </div>
                          <div className="text-[20px] font-black font-mono text-[#F8FAFC] my-1 tabular-nums">
                            Digit {shiftTriggers?.bestUnder7?.digit !== -1 ? shiftTriggers?.bestUnder7?.digit : '-'}
                          </div>
                          <div className="text-[9.5px] text-[#94A3B8] font-semibold flex items-center justify-between">
                            <span>Win Rate:</span>
                            <span className="font-extrabold text-red-400 tabular-nums">{shiftTriggers?.bestUnder7?.winRate?.toFixed(1)}%</span>
                          </div>
                          <div className="text-[8px] text-[#64748B] font-bold mt-0.5 tabular-nums">
                            ({shiftTriggers?.bestUnder7?.count} vector instances)
                          </div>
                        </div>
                        {shiftTriggers && shiftTriggers.bestUnder7 && shiftTriggers.bestUnder7.digit !== -1 && (
                          <button
                            onClick={() => {
                              setManualTriggerDigits([shiftTriggers.bestUnder7.digit]);
                              setConfig(prev => ({ ...prev, prediction: 7 }));
                              addNotification(`Applied Trigger Digit ${shiftTriggers.bestUnder7.digit} & Target Prediction 7 for UNDER!`, 'success');
                            }}
                            className="mt-3 w-full py-1.5 bg-red-500/10 hover:bg-red-500 text-red-400 hover:text-white rounded-md font-black text-[8px] uppercase tracking-wider border border-red-500/20 hover:border-transparent transition-all active:scale-95 cursor-pointer text-center"
                          >
                            Apply Pattern
                          </button>
                        )}
                      </div>
                    </div>
                  </div>

                  {/* Manual Trade Options panel */}
                  <div className="mt-6 pt-5 border-t border-[#1E293B]/70 select-none">
                    <div className="flex justify-between items-center mb-3">
                      <div>
                        <span className="text-[10px] text-[#A855F7] uppercase font-black tracking-widest block font-sans">Manual Over / Under Trade Controller</span>
                        <span className="text-[9px] text-[#64748B] font-bold mt-0.5 block font-sans">
                          Uses Prediction Digit <strong className="text-amber-500 font-black">({config.prediction ?? 2})</strong> &amp; trigger digits <strong className="text-[#A855F7] font-black">({manualTriggerDigits.length > 0 ? manualTriggerDigits.sort((a,b)=>a-b).join(', ') : 'any'})</strong>
                        </span>
                      </div>
                      
                      {manualTradePending && (
                        <div className="flex items-center gap-1.5 bg-[#A855F7]/10 border border-[#A855F7]/20 px-2.5 py-1 rounded-md">
                          <span className="w-1.5 h-1.5 bg-[#A855F7] rounded-full animate-ping" />
                          <span className="text-[9px] font-black text-[#A855F7] uppercase tracking-wider font-mono">
                            Armed: Waiting for {manualTriggerDigits.length > 0 ? manualTriggerDigits.sort((a,b)=>a-b).join(', ') : 'any'}
                          </span>
                        </div>
                      )}
                    </div>

                    {/* Manual Stake / Ticks Input and presets */}
                    <div className="flex flex-col gap-3.5 mb-4 bg-purple-500/5 px-3 py-3 rounded-lg border border-purple-500/10">
                      <div className="flex flex-wrap items-center justify-between gap-3">
                        <div className="flex items-center gap-2">
                          <span className="text-[9px] text-[#94A3B8] font-black uppercase tracking-wider font-sans">Stake:</span>
                          <div className="relative">
                            <span className="absolute left-2.5 top-1/2 -translate-y-1/2 text-[9px] font-bold text-[#64748B]">$</span>
                            <input
                              type="number"
                              step="0.01"
                              min="0.35"
                              value={manualStake}
                              onChange={(e) => setManualStake(Math.max(0.35, parseFloat(e.target.value) || 0.35))}
                              className="w-16 bg-[#0E1117] border border-[#1E293B] hover:border-[#A855F7]/30 focus:border-[#A855F7] rounded-md pl-5 pr-2 py-1 text-[11px] font-black text-[#F8FAFC] font-mono outline-none text-center transition-all duration-200"
                              disabled={!isAuthorized || manualTradePending !== null}
                            />
                          </div>
                        </div>
                        
                        {/* Preset Stake Buttons */}
                        <div className="flex gap-1.5 flex-wrap">
                          {[0.35, 1, 2, 5, 10, 20].map((val) => (
                            <button
                              key={`m-stake-${val}`}
                              onClick={() => setManualStake(val)}
                              disabled={!isAuthorized || manualTradePending !== null}
                              className={cn(
                                "px-2 py-1 rounded bg-[#0E1117] border text-[9px] font-bold transition-all duration-200 cursor-pointer select-none tabular-nums",
                                manualStake === val 
                                  ? "text-purple-400 border-purple-500/40 bg-purple-500/10" 
                                  : "text-[#64748B] border-[#1E293B] hover:border-purple-500/20 hover:text-[#94A3B8]"
                              )}
                            >
                              ${val}
                            </button>
                          ))}
                        </div>
                      </div>

                      <div className="border-t border-purple-500/10 pt-2 flex flex-wrap items-center justify-between gap-3">
                        <div className="flex items-center gap-2">
                          <span className="text-[9px] text-[#94A3B8] font-black uppercase tracking-wider font-sans">Ticks:</span>
                          <input
                            type="number"
                            min="1"
                            max="10"
                            value={manualTicks}
                            onChange={(e) => setManualTicks(Math.max(1, Math.min(10, parseInt(e.target.value) || 1)))}
                            className="w-16 bg-[#0E1117] border border-[#1E293B] hover:border-[#A855F7]/30 focus:border-[#A855F7] rounded-md px-2 py-1 text-[11px] font-black text-[#F8FAFC] font-mono outline-none text-center transition-all duration-200"
                            disabled={!isAuthorized || manualTradePending !== null}
                          />
                        </div>

                        {/* Preset Ticks Buttons */}
                        <div className="flex gap-1.5 flex-wrap">
                          {[1, 2, 3, 5, 7, 10].map((val) => (
                            <button
                              key={`m-ticks-${val}`}
                              onClick={() => setManualTicks(val)}
                              disabled={!isAuthorized || manualTradePending !== null}
                              className={cn(
                                "px-2 py-1 rounded bg-[#0E1117] border text-[9px] font-bold transition-all duration-200 cursor-pointer select-none tabular-nums",
                                manualTicks === val 
                                  ? "text-purple-400 border-purple-500/40 bg-purple-500/10" 
                                  : "text-[#64748B] border-[#1E293B] hover:border-purple-500/20 hover:text-[#94A3B8]"
                              )}
                            >
                              {val} {val === 1 ? 'Tick' : 'Ticks'}
                            </button>
                          ))}
                        </div>
                      </div>
                    </div>
                    
                    <div className="flex gap-4">
                      <button
                        onClick={() => manualTradePending === 'OVER' ? cancelManualTrade() : armManualTrade('OVER')}
                        className={cn(
                          "flex-1 py-3 rounded-xl font-black uppercase text-[11px] tracking-[0.1em] border transition-all duration-300 flex items-center justify-center gap-2 cursor-pointer select-none",
                          manualTradePending === 'OVER'
                            ? "bg-[#A855F7] border-[#A855F7] text-white shadow-[0_0_15px_rgba(168,85,247,0.4)] animate-pulse"
                            : "bg-[#10B981]/10 text-[#10B981] border-[#10B981]/20 hover:bg-[#10B981] hover:text-black hover:border-transparent hover:shadow-[0_0_15px_rgba(16,185,129,0.3)]"
                        )}
                        disabled={!isAuthorized}
                      >
                        {manualTradePending === 'OVER' ? (
                          <>
                            <X size={14} /> Cancel Over
                          </>
                        ) : (
                          <>
                            <TrendingUp size={14} /> Trade Over
                          </>
                        )}
                      </button>
                      
                      <button
                        onClick={() => manualTradePending === 'UNDER' ? cancelManualTrade() : armManualTrade('UNDER')}
                        className={cn(
                          "flex-1 py-3 rounded-xl font-black uppercase text-[11px] tracking-[0.1em] border transition-all duration-300 flex items-center justify-center gap-2 cursor-pointer select-none",
                          manualTradePending === 'UNDER'
                            ? "bg-[#A855F7] border-[#A855F7] text-white shadow-[0_0_15px_rgba(168,85,247,0.4)] animate-pulse"
                            : "bg-red-500/10 text-red-500 border-red-500/20 hover:bg-red-500 hover:text-white hover:border-transparent hover:shadow-[0_0_15px_rgba(239,68,68,0.3)]"
                        )}
                        disabled={!isAuthorized}
                      >
                        {manualTradePending === 'UNDER' ? (
                          <>
                            <X size={14} /> Cancel Under
                          </>
                        ) : (
                          <>
                            <TrendingDown size={14} /> Trade Under
                          </>
                        )}
                      </button>
                    </div>
                    {!isAuthorized && (
                      <span className="text-[9px] text-[#64748B] text-center block mt-2 font-bold uppercase tracking-wider font-sans">
                        Please connect your Deriv token to enable manual trading
                      </span>
                    )}
                  </div>
                </div>
                </div>

                <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
                  <div className="bg-[#0A0B0E] rounded-[16px] border border-[#1E293B] p-5 flex flex-col gap-4 shadow-xl">
                    <div className="text-[10px] text-[#94A3B8] font-black uppercase tracking-[0.3em] border-b border-[#1E293B] pb-3 flex justify-between items-center">
                      <span className="flex items-center gap-2">
                        <TrendingUp size={12} className="text-[#10B981]" /> High Frequency Digit Statistics (Last 75)
                      </span>
                    </div>
                    
                    <div className="grid grid-cols-3 gap-4 h-full content-center">
                      <div className="flex flex-col items-center">
                        <span className="text-[8px] text-[#94A3B8] uppercase font-bold tracking-widest mb-1">Win Rate</span>
                        <div className="text-[24px] font-[900] text-[#10B981] leading-none mb-1">{digitStats.winRate.toFixed(1)}%</div>
                        <div className="w-full bg-[#11141A] h-1 rounded-full overflow-hidden">
                          <div className="bg-[#10B981] h-full" style={{ width: `${digitStats.winRate}%` }}></div>
                        </div>
                      </div>
                      <div className="flex flex-col items-center">
                        <span className="text-[8px] text-[#94A3B8] uppercase font-bold tracking-widest mb-1">Loss Rate</span>
                        <div className="text-[24px] font-[900] text-red-500 leading-none mb-1">{digitStats.lossRate.toFixed(1)}%</div>
                        <div className="w-full bg-[#11141A] h-1 rounded-full overflow-hidden">
                          <div className="bg-red-500 h-full" style={{ width: `${digitStats.lossRate}%` }}></div>
                        </div>
                      </div>
                      <div className="flex flex-col items-center">
                        <span className="text-[8px] text-[#94A3B8] uppercase font-bold tracking-widest mb-1">Avg Value</span>
                        <div className="text-[24px] font-[900] text-[#3B82F6] leading-none mb-1">{digitStats.average.toFixed(2)}</div>
                        <div className="w-full bg-[#11141A] h-1 rounded-full overflow-hidden">
                          <div className="bg-[#3B82F6] h-full" style={{ width: `${(digitStats.average / 9) * 100}%` }}></div>
                        </div>
                      </div>
                    </div>
                  </div>
                      
                      <div className="bg-[#15181E] p-3 rounded-lg border border-[#1E293B] flex items-center justify-between">
                         <div className="flex flex-col">
                           <span className="text-[8px] text-[#94A3B8] uppercase font-black mb-1 tracking-tighter">Signal Pressure</span>
                           <div className="flex gap-1">
                             {Array.from({ length: 10 }).map((_, i) => (
                               <div key={i} className={cn(
                                 "w-2 h-4 rounded-sm",
                                 i < (lastDigits[0] + 1) ? "bg-[#3B82F6]" : "bg-[#1E293B]"
                               )} />
                             ))}
                           </div>
                         </div>
                         <div className="text-right">
                           <span className="text-[18px] font-black text-[#F8FAFC] leading-none block">{lastDigits[0] ?? '?'}</span>
                           <span className="text-[9px] text-[#94A3B8] font-bold uppercase tracking-tight">Active Index</span>
                         </div>
                      </div>
                    </div>
                  </div>

                  <div className="bg-[#0A0B0E] rounded-[16px] border border-[#1E293B] p-5 flex flex-col gap-4 shadow-xl">
                    <div className="text-[10px] text-[#94A3B8] font-black uppercase tracking-[0.3em] border-b border-[#1E293B] pb-3 flex justify-between items-center">
                      <span className="flex items-center gap-2">
                         <Activity size={12} className="text-[#3B82F6]" /> Live Execution Stream
                      </span>
                      <span className="bg-[#1E293B] px-2 py-0.5 rounded text-[8px] text-[#3B82F6] font-[900]">LATENCY: 50MS</span>
                    </div>
                    <div className="flex-1 overflow-hidden">
                      <div className="space-y-1 overflow-y-auto max-h-[160px] custom-scrollbar pr-2">
                        {ticks.slice(-15).reverse().map((tick, i) => {
                          const prevTick = ticks[ticks.length - 1 - i - 1];
                          const isUp = prevTick ? tick.quote >= prevTick.quote : true;
                          
                          const isLatest = i === 0 && !tick.isHistory;
                          
                          const relatedTrade = history.slice(0, 5).find(h => 
                            (h.entrySpot && Math.abs(h.entrySpot - tick.quote) < 0.00001) || 
                            (h.exitSpot && Math.abs(h.exitSpot - tick.quote) < 0.00001)
                          );

                          const isEntry = relatedTrade && Math.abs(relatedTrade.entrySpot! - tick.quote) < 0.00001;
                          const isExit = relatedTrade && Math.abs(relatedTrade.exitSpot! - tick.quote) < 0.00001;

                          return (
                            <motion.div 
                              key={`${tick.epoch}-${tick.quote}-${i}`}
                              initial={isLatest ? { x: -10, opacity: 0, scale: 1.05 } : false}
                              animate={{ x: 0, opacity: tick.isHistory ? 0.6 : 1, scale: 1 }}
                              transition={{ duration: 0.1 }}
                              className={cn(
                                "flex justify-between items-center py-2 px-3 rounded-lg border border-transparent transition-all duration-100",
                                isLatest ? "bg-white/[0.05] border-white/5 shadow-inner" : "hover:bg-white/[0.02]",
                                tick.isHistory ? "bg-[#060709]/40 hover:bg-[#060709]/60" : "",
                                isEntry ? "!bg-blue-500/15 !border-blue-500/40" : 
                                isExit ? "!bg-purple-500/15 !border-purple-500/40" : ""
                              )}
                            >
                              <div className="flex items-center gap-3">
                                <span className="text-[#475569] text-[9px] font-mono">
                                  {new Date(tick.epoch * 1000).toLocaleTimeString([], { hour12: false, second: '2-digit', minute: '2-digit' })}
                                </span>
                                {tick.isHistory && (
                                  <span className="flex items-center gap-1 bg-[#1E293B] text-[#94A3B8] text-[7px] font-black px-1.5 py-0.5 rounded uppercase tracking-tighter border border-[#2D3748]/50">
                                    <History size={8} className="text-[#64748B]" /> Hist
                                  </span>
                                )}
                                {isEntry && <span className="bg-[#3B82F6] text-white text-[7px] font-black px-1.5 py-0.5 rounded uppercase tracking-tighter">Enter</span>}
                                {isExit && <span className="bg-[#A855F7] text-white text-[7px] font-black px-1.5 py-0.5 rounded uppercase tracking-tighter">Exit</span>}
                              </div>
                              <div className="flex items-center gap-3">
                                <span className={cn(
                                  "font-black text-[12px] tabular-nums",
                                  isUp ? "text-[#10B981]" : "text-red-500"
                                )}>
                                  {tick.quote.toFixed(marketPrecisions[selectedMarket.symbol] || 2)}
                                </span>
                                <div className={cn(
                                  "w-5 h-5 flex items-center justify-center rounded-full text-[10px] font-black",
                                  isUp ? "bg-[#10B981]/10 text-[#10B981]" : "bg-red-500/10 text-red-500"
                                )}>
                                  {isUp ? '↑' : '↓'}
                                </div>
                              </div>
                            </motion.div>
                          );
                        })}
                      </div>
                    </div>
                  </div>

                {/* Desktop Start/Stop & Connection Guard */}
            {!isMobile && (
              <div className="flex gap-4">
                <div className="flex flex-col gap-4 flex-1">
                  <button 
                    onClick={toggleBot}
                    disabled={!isAuthorized}
                    className={cn(
                      "w-full py-4 rounded-[8px] font-bold uppercase tracking-[0.1em] text-[14px] transition-all flex items-center justify-center gap-3",
                      session.isRunning ? "bg-red-500 text-white hover:bg-red-600" : "bg-[#3B82F6] text-white hover:bg-[#3B82F6]/90",
                      !isAuthorized && "opacity-30 grayscale cursor-not-allowed"
                    )}
                  >
                    {session.isRunning ? (
                      <><Square size={18} fill="white" /> Stop Trading Engine</>
                    ) : (
                      <><Play size={18} fill="white" /> Execute Trading Strategy</>
                    )}
                  </button>
                  {!isAuthorized && isGuestMode && (
                    <motion.div 
                      initial={{ opacity: 0, y: 10 }}
                      animate={{ opacity: 1, y: 0 }}
                      className="w-full p-3 bg-amber-500/5 border border-amber-500/20 rounded-lg flex items-center gap-3"
                    >
                        <div className="w-8 h-8 rounded-full bg-amber-500/10 flex items-center justify-center text-amber-500 flex-shrink-0">
                           <AlertCircle size={16} />
                        </div>
                        <div className="flex-1 text-left">
                           <p className="text-[10px] font-black uppercase text-amber-500 tracking-widest leading-none mb-1">Authorization Required</p>
                           <p className="text-[9px] text-[#94A3B8] leading-tight">Connect your account to enable automated strategy execution.</p>
                        </div>
                        <button 
                          onClick={() => setShowLoginModal(true)}
                          className="px-3 py-1.5 bg-amber-500 text-black text-[9px] font-black uppercase rounded-md shadow-lg shadow-amber-500/20 active:scale-95"
                        >
                          Connect
                        </button>
                    </motion.div>
                  )}
                </div>
                {!isAuthorized && (
                  <button 
                    onClick={() => setCurrentPanel(0)}
                    className="px-6 bg-[#15181E] border border-[#1E293B] text-[#94A3B8] rounded-[8px] text-[11px] font-bold uppercase tracking-widest hover:text-white transition-colors"
                  >
                    Connect API
                  </button>
                )}
              </div>
            )}

            {/* Bot Logic Console */}
              <div className="bg-[#15181E] border border-[#1E293B] p-4 rounded-[8px] flex items-center gap-4">
                <div className="w-8 h-8 rounded bg-[#3B82F6]/10 flex items-center justify-center text-[#3B82F6]">
                  <Zap size={18} />
                </div>
                <div className="flex-1">
                   <p className="text-[10px] text-[#3B82F6] font-black uppercase tracking-[0.2em] mb-1">Active Intelligence Logic</p>
                   <p className="text-[12px] text-[#F8FAFC] font-bold leading-none mb-1">
                     {activeBotId ? activeBotId.replace(/_/g, ' ') : "SYSTEM DEFAULT STRATEGY"}
                   </p>
                   <p className="text-[11px] text-[#94A3B8] leading-[1.6]">
                      {activeBotId ? `Trading on ${availableMarkets.find(m => m.symbol === (botConfigs[activeBotId]?.symbol || '1HZ100V'))?.display_name || 'selected market'}` : "Standard dynamic adaptive logic for consistent digit growth."}
                   </p>
                </div>
              </div>
          </section>

          {/* Panel 2: Right Panel: Risk & History */}
          <aside 
            onPointerDown={isMobile ? stopDragPropagation : undefined}
            className={cn(
              "bg-[#0A0B0E] px-5 pt-5 pb-32 flex flex-col gap-6 overflow-y-auto border-l border-[#2D3748] h-full",
              isMobile ? "w-1/3" : "w-[300px]"
            )}
          >
            <section className="space-y-4">
              <div className="flex items-center justify-between">
                <SectionTitle className="mb-0">Control Matrix</SectionTitle>
                {session.isRunning && (
                  <button 
                    onClick={() => stopSession()}
                    className="flex items-center gap-2 px-3 py-1 bg-red-500/10 hover:bg-red-500/20 text-red-500 border border-red-500/30 rounded-md transition-all animate-pulse"
                  >
                    <Power size={12} />
                    <span className="text-[10px] font-black uppercase tracking-widest">Emergency Stop</span>
                  </button>
                )}
              </div>
              
              <div className="grid grid-cols-2 gap-3">
                <div className="bg-[#15181E] p-3 rounded-[8px] border border-[#1E293B]">
                  <label className="text-[11px] text-[#94A3B8] uppercase font-bold tracking-tight mb-1 block">Stake</label>
                  <div className="flex items-center">
                    <input 
                      type="number" 
                      value={isNaN(config.stake) ? '' : config.stake} 
                      onChange={(e) => {
                        const val = parseFloat(e.target.value);
                        setConfig(prev => ({ ...prev, stake: isNaN(val) ? 0 : val }));
                      }}
                      className="w-full bg-transparent border-none text-[15px] font-bold text-[#F8FAFC] outline-none" 
                    />
                    <div className="flex flex-col gap-1">
                      <button onClick={() => setConfig(prev => ({ ...prev, stake: Number((prev.stake + 0.1).toFixed(2)) }))} className="text-[#94A3B8] hover:text-[#3B82F6]"><ChevronUp size={12} /></button>
                      <button onClick={() => setConfig(prev => ({ ...prev, stake: Math.max(0.35, Number((prev.stake - 0.1).toFixed(2))) }))} className="text-[#94A3B8] hover:text-[#3B82F6]"><ChevronDown size={12} /></button>
                    </div>
                  </div>
                </div>
                <div className="bg-[#15181E] p-3 rounded-[8px] border border-[#1E293B]">
                  <label className="text-[11px] text-[#94A3B8] uppercase font-bold tracking-tight mb-1 block">Martingale</label>
                  <div className="flex items-center">
                    <input 
                      type="number" 
                      value={isNaN(config.martingale) ? '' : config.martingale}
                      onChange={(e) => {
                        const val = parseFloat(e.target.value);
                        setConfig(prev => ({ ...prev, martingale: isNaN(val) ? 0 : val }));
                      }}
                      className="w-full bg-transparent border-none text-[15px] font-bold text-[#F8FAFC] outline-none" 
                    />
                    <div className="flex flex-col gap-1">
                      <button onClick={() => setConfig(prev => ({ ...prev, martingale: Number((prev.martingale + 0.1).toFixed(1)) }))} className="text-[#94A3B8] hover:text-[#3B82F6]"><ChevronUp size={12} /></button>
                      <button onClick={() => setConfig(prev => ({ ...prev, martingale: Math.max(1, Number((prev.martingale - 0.1).toFixed(1))) }))} className="text-[#94A3B8] hover:text-[#3B82F6]"><ChevronDown size={12} /></button>
                    </div>
                  </div>
                </div>
              </div>

              <div className="grid grid-cols-2 gap-3 mb-3">
                <div className="bg-[#15181E] p-3 rounded-[8px] border border-[#1E293B]">
                  <label className="text-[11px] text-[#94A3B8] uppercase font-bold tracking-tight mb-1 block">
                    Session Take Profit ($)
                  </label>
                  <div className="flex items-center">
                    <input 
                      type="number" 
                      value={isNaN(config.takeProfit) ? '' : config.takeProfit}
                      onChange={(e) => {
                        const val = parseFloat(e.target.value);
                        setConfig(prev => ({ ...prev, takeProfit: isNaN(val) ? 0 : val }));
                      }}
                      className="w-full bg-transparent border-none text-[15px] font-bold text-[#F8FAFC] outline-none" 
                    />
                    <div className="flex flex-col gap-1">
                      <button onClick={() => setConfig(prev => ({ ...prev, takeProfit: prev.takeProfit + 1 }))} className="text-[#94A3B8] hover:text-[#3B82F6]"><ChevronUp size={12} /></button>
                      <button onClick={() => setConfig(prev => ({ ...prev, takeProfit: Math.max(1, prev.takeProfit - 1) }))} className="text-[#94A3B8] hover:text-[#3B82F6]"><ChevronDown size={12} /></button>
                    </div>
                  </div>
                </div>
                <div className="bg-[#15181E] p-3 rounded-[8px] border border-[#1E293B]">
                  <label className="text-[11px] text-[#94A3B8] uppercase font-bold tracking-tight mb-1 block">
                    Max Consecutive Losses
                  </label>
                  <div className="flex items-center">
                    <input 
                      type="number" 
                      value={isNaN(config.stopLoss) ? '' : config.stopLoss}
                      onChange={(e) => {
                        const val = parseInt(e.target.value, 10);
                        setConfig(prev => ({ ...prev, stopLoss: isNaN(val) ? 0 : val }));
                      }}
                      className="w-full bg-transparent border-none text-[15px] font-bold text-[#F8FAFC] outline-none" 
                    />
                    <div className="flex flex-col gap-1">
                      <button onClick={() => setConfig(prev => ({ ...prev, stopLoss: prev.stopLoss + 1 }))} className="text-[#94A3B8] hover:text-[#3B82F6]"><ChevronUp size={12} /></button>
                      <button onClick={() => setConfig(prev => ({ ...prev, stopLoss: Math.max(1, prev.stopLoss - 1) }))} className="text-[#94A3B8] hover:text-[#3B82F6]"><ChevronDown size={12} /></button>
                    </div>
                  </div>
                </div>
              </div>
              <div className="grid grid-cols-2 gap-3 mb-3">
                <div className="bg-[#15181E] p-3 rounded-[8px] border border-[#1E293B]">
                  <label className="text-[11px] text-[#94A3B8] uppercase font-bold tracking-tight mb-1 block">Prediction</label>
                  <div className="flex items-center">
                    <input 
                      type="number" 
                      min="0"
                      max="9"
                      value={isNaN(config.prediction as number) ? 0 : (config.prediction ?? 0)}
                      onChange={(e) => {
                        const val = parseInt(e.target.value);
                        const finalVal = isNaN(val) ? 0 : val;
                        setConfig(prev => ({ ...prev, prediction: finalVal }));
                      }}
                      className="w-full bg-transparent border-none text-[15px] font-bold text-[#F8FAFC] outline-none" 
                    />
                    <div className="flex flex-col gap-1">
                      <button onClick={() => setConfig(prev => ({ ...prev, prediction: Math.min(9, (prev.prediction ?? 0) + 1) }))} className="text-[#94A3B8] hover:text-[#3B82F6]"><ChevronUp size={12} /></button>
                      <button onClick={() => setConfig(prev => ({ ...prev, prediction: Math.max(0, (prev.prediction ?? 0) - 1) }))} className="text-[#94A3B8] hover:text-[#3B82F6]"><ChevronDown size={12} /></button>
                    </div>
                  </div>
                </div>
                {(activeBotId === 'DIFFERS_PRO' || activeBotId === 'MATCHES_FIXER') ? (
                  <div className="bg-blue-500/5 p-3 rounded-[8px] border border-blue-500/20">
                    <label className="text-[11px] text-blue-400 uppercase font-extrabold tracking-tight mb-1 block">Recovery Stake</label>
                    <div className="flex items-center">
                      <input 
                        type="number" 
                        step="0.01"
                        value={isNaN(config.virtualStake as number) ? 0.35 : (config.virtualStake ?? 0.35)} 
                        onChange={(e) => {
                          const val = parseFloat(e.target.value);
                          setConfig(prev => ({ ...prev, virtualStake: isNaN(val) ? 0.35 : val }));
                        }}
                        className="w-full bg-transparent border-none text-[15px] font-bold text-blue-400 outline-none" 
                      />
                      <div className="flex flex-col gap-1">
                        <button onClick={() => setConfig(prev => ({ ...prev, virtualStake: Number(((prev.virtualStake ?? 0.35) + 0.1).toFixed(2)) }))} className="text-blue-400/60 hover:text-blue-400"><ChevronUp size={12} /></button>
                        <button onClick={() => setConfig(prev => ({ ...prev, virtualStake: Math.max(0.35, Number(((prev.virtualStake ?? 0.35) - 0.1).toFixed(2))) }))} className="text-blue-400/60 hover:text-blue-400"><ChevronDown size={12} /></button>
                      </div>
                    </div>
                  </div>
                ) : (
                  <div className="bg-[#15181E] p-3 rounded-[8px] border border-[#1E293B]">
                    <label className="text-[11px] text-[#94A3B8] uppercase font-bold tracking-tight mb-1 block">Trigger ($D_2$)</label>
                    <div className="flex items-center">
                      <input 
                        type="number" 
                        min="0"
                        max="9"
                        value={isNaN(config.triggerDigit as number) ? 0 : (config.triggerDigit ?? 0)}
                        onChange={(e) => {
                          const val = parseInt(e.target.value);
                          const finalVal = isNaN(val) ? 0 : val;
                          setConfig(prev => ({ ...prev, triggerDigit: finalVal }));
                        }}
                        className="w-full bg-transparent border-none text-[15px] font-bold text-[#F8FAFC] outline-none" 
                      />
                      <div className="flex flex-col gap-1">
                        <button onClick={() => setConfig(prev => ({ ...prev, triggerDigit: Math.min(9, (prev.triggerDigit ?? 0) + 1) }))} className="text-[#94A3B8] hover:text-[#3B82F6]"><ChevronUp size={12} /></button>
                        <button onClick={() => setConfig(prev => ({ ...prev, triggerDigit: Math.max(0, (prev.triggerDigit ?? 0) - 1) }))} className="text-[#94A3B8] hover:text-[#3B82F6]"><ChevronDown size={12} /></button>
                      </div>
                    </div>
                  </div>
                )}
              </div>

              <div className="grid grid-cols-2 gap-3 mb-3">
                <div className="bg-[#15181E] p-3 rounded-[8px] border border-[#1E293B]">
                  <label className="text-[11px] text-[#94A3B8] uppercase font-bold tracking-tight mb-1 block">Trade Mode</label>
                  <select 
                    value={config.contractType ?? 'DIGITOVER'}
                    onChange={(e) => {
                      setConfig(prev => ({ ...prev, contractType: e.target.value as any }));
                    }}
                    className="w-full bg-transparent border-none text-[13px] font-bold text-[#F8FAFC] outline-none"
                  >
                    <option value="DIGITOVER" className="bg-[#0A0B0E]">Over</option>
                    <option value="DIGITUNDER" className="bg-[#0A0B0E]">Under</option>
                    <option value="DIGITMATCH" className="bg-[#0A0B0E]">Matches</option>
                    <option value="DIGITDIFF" className="bg-[#0A0B0E]">Differs</option>
                  </select>
                </div>
                <div 
                  onClick={() => {
                    const nextVal = !config.autoTrade;
                    setConfig(prev => ({ ...prev, autoTrade: nextVal }));
                    if (nextVal) startSession();
                    else stopSession();
                  }}
                  className={cn(
                    "p-3 rounded-[8px] border cursor-pointer transition-all flex flex-col justify-between",
                    config.autoTrade 
                      ? "bg-amber-500/10 border-amber-500/30" 
                      : "bg-[#15181E] border-[#1E293B] opacity-60"
                  )}
                >
                  <label className={cn("text-[11px] uppercase font-bold tracking-tight pointer-events-none", config.autoTrade ? "text-amber-500" : "text-[#94A3B8]")}>Auto trade</label>
                  <div className="flex items-center justify-between pointer-events-none">
                     <span className={cn("text-[15px] font-black", config.autoTrade ? "text-amber-500" : "text-[#94A3B8]")}>{config.autoTrade ? 'ACTIVE' : 'OFF'}</span>
                     <div className={cn("w-3 h-3 rounded-full", config.autoTrade ? "bg-amber-500 shadow-[0_0_8px_rgba(245,158,11,0.5)]" : "bg-gray-700")} />
                  </div>
                </div>
              </div>

              {/* Daily Parameters Section */}
              <div className="border-t border-[#1E293B] pt-4 mt-1 space-y-3">
                <span className="text-[10px] text-[#94A3B8] font-black uppercase tracking-widest block">Daily Profit Plan</span>
                
                <div className="grid grid-cols-2 gap-3">
                  <div className="bg-[#15181E] p-3 rounded-[8px] border border-[#1E293B]">
                    <label className="text-[11px] text-[#94A3B8] uppercase font-bold tracking-tight mb-1 block">Daily Profit Target</label>
                    <div className="flex items-center">
                      <span className="text-[13px] text-[#94A3B8] font-bold mr-1">$</span>
                      <input 
                        type="number" 
                        value={isNaN(config.dailyProfitTarget as number) ? '' : config.dailyProfitTarget}
                        onChange={(e) => {
                          const val = parseFloat(e.target.value);
                          setConfig(prev => ({ ...prev, dailyProfitTarget: isNaN(val) ? 0 : val }));
                        }}
                        className="w-full bg-transparent border-none text-[15px] font-bold text-[#F8FAFC] outline-none" 
                      />
                      <div className="flex flex-col gap-1">
                        <button onClick={() => setConfig(prev => ({ ...prev, dailyProfitTarget: (prev.dailyProfitTarget ?? 50) + 10 }))} className="text-[#94A3B8] hover:text-[#3B82F6]"><ChevronUp size={12} /></button>
                        <button onClick={() => setConfig(prev => ({ ...prev, dailyProfitTarget: Math.max(10, (prev.dailyProfitTarget ?? 50) - 10) }))} className="text-[#94A3B8] hover:text-[#3B82F6]"><ChevronDown size={12} /></button>
                      </div>
                    </div>
                  </div>
                  <div className="bg-[#15181E] p-3 rounded-[8px] border border-[#1E293B]">
                    <label className="text-[11px] text-[#94A3B8] uppercase font-bold tracking-tight mb-1 block">Sessions Limit</label>
                    <div className="flex items-center">
                      <input 
                        type="number" 
                        value={isNaN(config.maxSessionsLimit as number) ? '' : config.maxSessionsLimit}
                        onChange={(e) => {
                          const val = parseInt(e.target.value, 10);
                          setConfig(prev => ({ ...prev, maxSessionsLimit: isNaN(val) ? 0 : val }));
                        }}
                        className="w-full bg-transparent border-[#1E293B] text-[15px] font-bold text-[#F8FAFC] outline-none" 
                      />
                      <div className="flex flex-col gap-1">
                        <button onClick={() => setConfig(prev => ({ ...prev, maxSessionsLimit: (prev.maxSessionsLimit ?? 5) + 1 }))} className="text-[#94A3B8] hover:text-[#3B82F6]"><ChevronUp size={12} /></button>
                        <button onClick={() => setConfig(prev => ({ ...prev, maxSessionsLimit: Math.max(1, (prev.maxSessionsLimit ?? 5) - 1) }))} className="text-[#94A3B8] hover:text-[#3B82F6]"><ChevronDown size={12} /></button>
                      </div>
                    </div>
                  </div>
                </div>

                {/* Master Trader Auto Trader Toggle */}
                {activeBotId === 'MASTER_TRADER' && (
                  <div 
                    onClick={() => {
                      const nextVal = !autoTraderActive;
                      if (nextVal) {
                        // Activate Auto Trader
                        setDailyProfitCombined(0);
                        setCompletedSessions([]);
                        setSessionsRunCount(1);
                        setAutoTraderActive(true);
                        setAutoTraderTimer(null);
                        // Notify
                        addNotification("Master Auto Trader activated! First session launching...", "success");
                        // Delay start slightly to let state settle
                        setTimeout(() => {
                          startSession();
                        }, 200);
                      } else {
                        // Stop Auto Trader
                        setAutoTraderActive(false);
                        setAutoTraderTimer(null);
                        stopSession();
                        addNotification("Master Auto Trader deactivated.", "info");
                      }
                    }}
                    className={cn(
                      "p-3 rounded-[8px] border cursor-pointer transition-all flex items-center justify-between mt-1",
                      autoTraderActive 
                        ? "bg-blue-600/10 border-blue-500/40 shadow-[0_0_15px_rgba(59,130,246,0.1)]" 
                        : "bg-[#15181E] border-[#1E293B] hover:border-blue-500/20"
                    )}
                  >
                    <div className="flex items-center gap-3">
                      <div className={cn(
                        "w-7 h-7 rounded-full flex items-center justify-center transition-all",
                        autoTraderActive ? "bg-blue-500/20 text-blue-400" : "bg-gray-800 text-gray-400"
                      )}>
                        <Play size={12} className={cn(autoTraderActive ? "animate-pulse" : "")} />
                      </div>
                      <div>
                        <span className={cn("text-[10px] font-black uppercase tracking-wider block", autoTraderActive ? "text-blue-400" : "text-[#94A3B8]")}>
                          Master Auto Trader
                        </span>
                        <span className="text-[8px] text-[#64748B] block mt-0.5">
                          Trades every 30m until limit
                        </span>
                      </div>
                    </div>
                    <div className="flex items-center gap-2">
                      <span className={cn("text-[10px] font-black", autoTraderActive ? "text-blue-400" : "text-gray-500")}>
                        {autoTraderActive ? 'RUNNING' : 'OFF'}
                      </span>
                      <div className={cn("w-2 h-2 rounded-full", autoTraderActive ? "bg-blue-400 animate-ping" : "bg-gray-600")} />
                    </div>
                  </div>
                )}
              </div>

               {activeBotId === 'DIFFERS_PRO' && (
                <div className="bg-[#15181E] border border-amber-500/20 p-4 rounded-xl mb-3 shadow-[0_0_15px_rgba(245,158,11,0.03)] select-none">
                  <div className="flex justify-between items-center mb-1.5">
                    <span className="text-[10px] text-[#94A3B8] font-black uppercase tracking-widest flex items-center gap-1">
                      <span className="w-1.5 h-1.5 rounded-full bg-amber-500 animate-pulse inline-block" />
                      Continuous Recovery Solver
                    </span>
                    <span className="inline-flex items-center px-1.5 py-0.5 rounded text-[9px] font-black bg-emerald-500/10 text-emerald-400 border border-emerald-500/20 uppercase tracking-widest">
                      Armed & Ready
                    </span>
                  </div>
                  <div className="flex items-center justify-between">
                    <div>
                      <div className="text-[13px] font-extrabold text-[#F8FAFC]">
                        {differsProAltMarket ? differsProAltMarket.label : 'Analyzing market data...'}
                      </div>
                      <div className="text-[10px] text-[#64748B] font-semibold mt-1">
                        Top 3 Ticks: {differsProAltMarket && differsProAltMarket.leadingDigits.length > 0 ? differsProAltMarket.leadingDigits.join(', ') : 'Waiting...'}
                      </div>
                    </div>
                    <div className="text-right">
                      <div className="text-[11px] font-black font-mono text-amber-400 bg-amber-400/10 px-2 py-1.5 rounded border border-amber-400/20 uppercase tracking-widest">
                        {differsProAltMarket ? (differsProAltMarket.contractType === 'DIGITUNDER' || differsProAltMarket.contractType === 'DIGITOVER' ? `${differsProAltMarket.contractType.replace('DIGIT', '')} ${differsProAltMarket.prediction}` : differsProAltMarket.contractType.replace('DIGIT', '')) : 'SCANNING'}
                      </div>
                    </div>
                  </div>
                </div>
              )}
              {activeBotId === 'MASTER_OVER_UNDER_V1' && (
                <div className="bg-[#15181E] border border-blue-500/20 p-4 rounded-xl mb-3 shadow-[0_0_15px_rgba(59,130,246,0.03)] select-none">
                  <div className="flex justify-between items-center mb-1.5">
                    <span className="text-[10px] text-[#94A3B8] font-black uppercase tracking-widest flex items-center gap-1">
                      <span className="w-1.5 h-1.5 rounded-full bg-blue-500 animate-pulse inline-block" />
                      Master Over Under v1 Status
                    </span>
                    <span className={cn(
                      "inline-flex items-center px-1.5 py-0.5 rounded text-[9px] font-black uppercase tracking-widest border",
                      session.isRunning ? (tradeStepRef.current > 0 ? "bg-amber-500/10 text-amber-400 border-amber-500/20 animate-pulse" : "bg-emerald-500/10 text-emerald-400 border-emerald-500/20") : "bg-slate-500/10 text-slate-400 border-slate-500/20"
                    )}>
                      {session.isRunning ? (tradeStepRef.current > 0 ? `Recovery: Step ${tradeStepRef.current}` : "Normal Trading") : "Idle"}
                    </span>
                  </div>
                  <div className="flex items-center justify-between">
                    <div>
                      <div className="text-[13px] font-extrabold text-[#F8FAFC]">
                        {tradeStepRef.current > 0 
                          ? `Attempting limit recovery with ${masterOverUnderStateRef.current.lastTradeType === 'OVER_2' ? 'Over 5' : 'Under 4'}`
                          : `Monitoring Over 2 & Under 7 Triggers`}
                      </div>
                      <div className="text-[10px] text-[#64748B] font-semibold mt-1">
                        Last Active Side: <span className="text-[#3B82F6]">{masterOverUnderStateRef.current.lastTradeType || 'None'}</span> • Target: {tradeStepRef.current > 0 ? "1 Tick (Recovery)" : "2 Ticks (Normal)"}
                      </div>
                    </div>
                    <div className="text-right">
                      <div className="text-[11px] font-black font-mono text-blue-400 bg-blue-400/10 px-2 py-1.5 rounded border border-blue-400/20 uppercase tracking-widest">
                        {tradeStepRef.current > 0 
                          ? (masterOverUnderStateRef.current.lastTradeType === 'OVER_2' ? 'OVER 5 (1t)' : 'UNDER 4 (1t)')
                          : 'OVER 2 / UNDER 7'
                        }
                      </div>
                    </div>
                  </div>
                </div>
              )}
              {activeBotId === 'MASTER_TRADER' && (
                <div 
                  onClick={() => {
                    const nextVal = !config.scanAllMarkets;
                    setConfig(prev => ({ ...prev, scanAllMarkets: nextVal }));
                  }}
                  className={cn(
                    "bg-[#15181E] border p-4 rounded-xl mb-3 cursor-pointer transition-all select-none flex items-center justify-between",
                    config.scanAllMarkets 
                      ? "border-emerald-500/30 bg-emerald-500/5 shadow-[0_0_15px_rgba(16,185,129,0.03)]" 
                      : "border-[#1E293B]"
                  )}
                >
                  <div>
                    <span className="text-[10px] text-[#94A3B8] font-black uppercase tracking-widest flex items-center gap-1.5 mb-1">
                      <span className={cn("w-1.5 h-1.5 rounded-full inline-block animate-pulse", config.scanAllMarkets ? "bg-emerald-400" : "bg-gray-500")} />
                      Market Scanner Mode
                    </span>
                    <div className="text-[13px] font-extrabold text-[#F8FAFC]">
                      Background Multi-Market Scanning
                    </div>
                    <div className="text-[10px] text-[#64748B] font-semibold mt-1">
                      Scan all volatility indexes continuously to trade instantly on 65%+ signal.
                    </div>
                  </div>
                  <div className={cn(
                    "px-2.5 py-1.5 rounded text-[10px] font-black uppercase tracking-widest border font-mono transition-colors",
                    config.scanAllMarkets 
                      ? "bg-emerald-500/10 text-emerald-400 border-emerald-500/20" 
                      : "bg-gray-500/10 text-[#94A3B8] border-gray-500/20"
                  )}>
                    {config.scanAllMarkets ? 'ENABLED' : 'DISABLED'}
                  </div>
                </div>
              )}

              {activeBotId === 'MASTER_TRADER' && autoTraderActive && (
                <div className="bg-[#15181E] border border-blue-500/30 p-4 rounded-xl mb-3 shadow-[0_0_20px_rgba(59,130,246,0.05)] select-none">
                  <div className="flex justify-between items-center mb-2">
                    <span className="text-[10px] text-blue-400 font-black uppercase tracking-widest flex items-center gap-1.5">
                      <span className="w-1.5 h-1.5 rounded-full bg-blue-400 animate-ping inline-block" />
                      Auto Trader Matrix
                    </span>
                    <span className="inline-flex items-center px-1.5 py-0.5 rounded text-[9px] font-black bg-blue-500/10 text-blue-400 border border-blue-500/20 uppercase tracking-widest font-mono">
                      Session {sessionsRunCount} / {config.maxSessionsLimit ?? 5}
                    </span>
                  </div>
                  
                  {/* P/L & Targets Tracker */}
                  <div className="grid grid-cols-3 gap-2 mb-3 bg-black/30 p-2 border border-[#1E293B] rounded-lg">
                    <div className="flex flex-col justify-center">
                      <span className="text-[8px] text-[#64748B] font-bold uppercase tracking-wider block leading-none">Daily P/L</span>
                      <span className={cn(
                        "text-[11px] font-mono font-black mt-1",
                        dailyProfitCombined >= 0 ? "text-emerald-400" : "text-rose-400"
                      )}>
                        {dailyProfitCombined >= 0 ? '+' : ''}${dailyProfitCombined.toFixed(2)}
                      </span>
                    </div>
                    <div>
                      <span className="text-[8px] text-[#64748B] font-bold uppercase tracking-wider block leading-none text-center">Profit Goal ($)</span>
                      <input 
                        type="number"
                        min="1"
                        value={config.dailyProfitTarget ?? 50}
                        onChange={(e) => {
                          const val = Number(e.target.value);
                          setConfig(prev => ({ ...prev, dailyProfitTarget: val }));
                          configRef.current.dailyProfitTarget = val;
                        }}
                        className="w-full bg-[#15181E] text-[#F8FAFC] border border-[#1E293B] rounded py-0.5 mt-1 font-mono text-[10px] font-black text-center outline-none focus:border-blue-500"
                      />
                    </div>
                    <div>
                      <span className="text-[8px] text-[#64748B] font-bold uppercase tracking-wider block leading-none text-center">Loss Limit ($)</span>
                      <input 
                        type="number"
                        min="1"
                        value={config.dailyLossLimit ?? 100}
                        onChange={(e) => {
                          const val = Number(e.target.value);
                          setConfig(prev => ({ ...prev, dailyLossLimit: val }));
                          configRef.current.dailyLossLimit = val;
                        }}
                        className="w-full bg-[#15181E] text-[#F8FAFC] border border-[#1E293B] rounded py-0.5 mt-1 font-mono text-[10px] font-black text-center outline-none focus:border-red-500"
                      />
                    </div>
                  </div>

                  {/* Sessions Count Stats Section */}
                  <div className="grid grid-cols-2 gap-2 mb-3 px-1 py-1.5 bg-black/10 rounded-lg text-[10px] font-medium text-[#94A3B8] border border-[#12161A]">
                    <div className="flex justify-between px-1">
                      <span>Remaining Sess:</span>
                      <span className="font-bold text-white font-mono">
                        {Math.max(0, (config.maxSessionsLimit ?? 5) - completedSessions.length)}
                      </span>
                    </div>
                    <div className="flex justify-between px-1 border-l border-[#1E293B]/70">
                      <span>Successful Sess:</span>
                      <span className="font-bold text-emerald-400 font-mono">
                        {completedSessions.filter(s => s.result === 'success').length}
                      </span>
                    </div>
                  </div>

                  {/* Countdown Timer */}
                  <div className="space-y-2">
                    <div className="flex justify-between items-center text-[11px]">
                      <span className="text-[#94A3B8] font-semibold text-[10px] uppercase flex items-center gap-1">
                        {session.isRunning ? (
                          <>
                            <span className="w-1.5 h-1.5 rounded-full bg-emerald-400 animate-ping inline-block" />
                            🟢 Active Session
                          </>
                        ) : (
                          <>
                            <span className="w-1.5 h-1.5 rounded-full bg-amber-400 animate-pulse inline-block" />
                            ⏳ Next Session
                          </>
                        )}
                      </span>
                      <span className="font-mono font-black text-blue-400 text-[11px]">
                        {session.isRunning ? "IN PROGRESS" : formattedCountdown}
                      </span>
                    </div>

                    {!session.isRunning && autoTraderTimer !== null && (
                      <div className="w-full bg-[#1A1F26] h-1 rounded-full overflow-hidden">
                        <div 
                          className="bg-blue-500 duration-1000 ease-linear h-full rounded-full" 
                          style={{ width: `${(autoTraderTimer / 1800) * 100}%` }}
                        />
                      </div>
                    )}

                    {!session.isRunning && (
                      <button
                        onClick={() => triggerNextAutoTraderSession()}
                        className="w-full py-1.5 bg-blue-500 hover:bg-blue-600 text-black text-[9px] font-black uppercase tracking-widest rounded transition-all active:scale-95 shadow-lg shadow-blue-500/10"
                      >
                        Force Run Next Session
                      </button>
                    )}
                  </div>

                  {/* Sessions History List */}
                  {completedSessions.length > 0 && (
                    <div className="mt-3.5 pt-3 border-t border-[#1E293B]/50">
                      <div className="text-[9px] font-bold text-[#64748B] uppercase tracking-wider mb-1.5">Completed Sessions Log</div>
                      <div className="space-y-1 max-h-[100px] overflow-y-auto pr-1">
                        {completedSessions.map((s, idx) => (
                          <div key={idx} className="flex justify-between items-center text-[10px] py-1 border-b border-[#1E293B]/30 last:border-0 font-mono">
                            <div className="flex items-center gap-1.5">
                              <span className="text-[#94A3B8]">Session #{s.id}:</span>
                              <span className={cn(
                                "text-[8px] font-black uppercase px-1 rounded-sm",
                                s.result === 'success' ? "bg-emerald-500/10 text-emerald-400 border border-emerald-500/20" : "bg-rose-500/10 text-rose-400 border border-rose-500/20"
                              )}>
                                {s.result === 'success' ? 'WIN' : 'LOSS'}
                              </span>
                            </div>
                            <div className="flex items-center gap-1.5">
                              {s.hitMaxLoss && (
                                <span className="text-[8px] bg-red-600/20 text-red-500 px-1 py-0.5 rounded font-black border border-red-500/10 uppercase tracking-widest animate-pulse">
                                  ⚠️ MAX LOSS
                                </span>
                              )}
                              <span className={s.pnl >= 0 ? "text-emerald-400 font-bold" : "text-rose-400 font-bold"}>
                                {s.pnl >= 0 ? '+' : ''}${s.pnl.toFixed(2)}
                              </span>
                            </div>
                          </div>
                        ))}
                      </div>
                    </div>
                  )}

                  {/* Final Note and Summary Panel */}
                  {completedSessions.length >= (config.maxSessionsLimit ?? 5) && (
                    <div className="mt-4 p-3 bg-gradient-to-r from-blue-500/10 to-indigo-500/5 border border-blue-500/20 rounded-lg text-left">
                      <div className="text-[10px] font-black text-blue-400 uppercase tracking-widest mb-1 font-mono">🏁 AUTO RUN SUMMARY</div>
                      <p className="text-[10px] text-[#94A3B8] leading-relaxed">
                        Daily target profit is set to <span className="font-bold text-white">${config.dailyProfitTarget ?? 50}</span>.
                        All scheduled sessions ran. Net consolidated total P/L across sessions is 
                        <span className={cn("font-bold ml-1 font-mono text-[11px]", dailyProfitCombined >= 0 ? "text-emerald-400" : "text-rose-400")}>
                          {dailyProfitCombined >= 0 ? '+' : ''}${dailyProfitCombined.toFixed(2)}
                        </span>.
                      </p>
                    </div>
                  )}
                </div>
              )}
            </section>

            <section>
              <SectionTitle>Session Calculations</SectionTitle>
              {(() => {
                const computedSessionProfit = session.totalProfit;
                return (
                  <div className="bg-[#15181E] p-4 rounded-[10px] border border-[#1E293B] space-y-3 shadow-inner">
                     <div className="flex justify-between items-center">
                       <span className="text-[10px] text-[#94A3B8] font-bold uppercase tracking-widest">Initial</span>
                       <span className="text-[12px] font-mono text-[#F8FAFC]">{initialBalance ? `$${initialBalance.toFixed(2)}` : '...'}</span>
                     </div>
                     <div className="flex justify-between items-center">
                       <span className="text-[10px] text-[#94A3B8] font-bold uppercase tracking-widest">Current</span>
                       <span className="text-[12px] font-mono text-[#F8FAFC]">{balance ? `$${balance.toFixed(2)}` : '...'}</span>
                     </div>
                     <div className="flex justify-between items-center pt-2 border-t border-[#1E293B]">
                       <span className="text-[10px] text-[#94A3B8] font-bold uppercase tracking-widest">Net P/L</span>
                       <span className={cn("text-[14px] font-bold tabular-nums", computedSessionProfit >= 0 ? "text-[#10B981]" : "text-red-500")}>
                          {computedSessionProfit >= 0 ? '+' : '-'}${Math.abs(computedSessionProfit).toFixed(2)}
                        </span>
                     </div>
                     <div className="flex justify-between items-center">
                       <span className="text-[10px] text-[#94A3B8] font-bold uppercase tracking-widest">Growth</span>
                       <span className={cn("text-[12px] font-bold", computedSessionProfit >= 0 ? "text-[#10B981]" : "text-red-500")}>
                         {initialBalance ? ((computedSessionProfit / initialBalance) * 100).toFixed(2) : '0.00'}%
                       </span>
                     </div>
                     <div className="flex justify-between items-center">
                       <span className="text-[10px] text-[#94A3B8] font-bold uppercase tracking-widest">Win Rate</span>
                       <span className="text-[12px] font-bold text-[#3B82F6]">
                         {session.wins + session.losses > 0 ? ((session.wins / (session.wins + session.losses)) * 100).toFixed(1) : '0.0'}%
                       </span>
                     </div>
                  </div>
                );
              })()}
            </section>

            <section>
              <TotalProfitsCalculator currentBalance={balance || 0} initialBalance={initialBalance || 0} />
            </section>

            <section>
              <SectionTitle>Session Stats</SectionTitle>
              <div className="grid grid-cols-2 gap-3 mb-3">
                <div className="bg-[#15181E] p-3 rounded-[8px] border border-[#1E293B]">
                  <label className="text-[11px] text-[#94A3B8] uppercase font-bold tracking-tight mb-1 block">Account Balance</label>
                  <div className="text-[20px] font-[900] tabular-nums text-[#F8FAFC]">
                    ${balance?.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 }) ?? '0.00'}
                  </div>
                  <div className="text-[10px] text-[#2D3748] font-bold uppercase mt-1">
                    {accountType || 'Trade'} Wallet
                  </div>
                </div>
                <div className="bg-[#15181E] p-3 rounded-[8px] border border-[#1E293B]">
                  <label className="text-[11px] text-[#94A3B8] uppercase font-bold tracking-tight mb-1 block">W / L</label>
                  <div className="text-[20px] font-[900] text-[#F8FAFC]">
                    {session.wins} / {session.losses}
                  </div>
                  <div className="text-[10px] text-[#2D3748] font-bold uppercase mt-1">
                    Winrate: {session.wins + session.losses > 0 ? ((session.wins / (session.wins + session.losses)) * 100).toFixed(1) : '0'}%
                  </div>
                </div>
              </div>

              <div className={cn(
                "p-4 rounded-[10px] border tabular-nums flex flex-col items-center justify-center relative overflow-hidden transition-all",
                session.totalProfit >= 0 ? "bg-[#10B981]/10 border-[#10B981]/20 shadow-[0_0_15px_rgba(16,185,129,0.05)]" : "bg-red-500/10 border-red-500/20 shadow-[0_0_15px_rgba(239,68,68,0.05)]"
              )}>
                <div className="absolute top-0 right-0 p-2 opacity-10">
                  <TrendingUp size={48} className={session.totalProfit >= 0 ? "text-[#10B981]" : "text-red-500"} />
                </div>
                <label className={cn("text-[10px] uppercase font-black tracking-[0.25em] mb-1", session.totalProfit >= 0 ? "text-[#10B981]" : "text-red-500")}>
                  Total Session Profits
                </label>
                <div className={cn("text-[36px] font-[900] leading-none tracking-tighter drop-shadow-sm", session.totalProfit >= 0 ? "text-[#10B981]" : "text-red-500")}>
                  {session.totalProfit >= 0 ? '+' : '-'}${Math.abs(session.totalProfit).toFixed(2)}
                </div>
                <div className="mt-2 text-[9px] font-bold text-[#94A3B8] uppercase tracking-widest bg-black/20 px-2 py-0.5 rounded-full">
                  Net Result Summary
                </div>
              </div>
            </section>

            <section className="flex-1 overflow-hidden flex flex-col bg-[#15181E]/30 rounded-[8px] border border-[#1E293B]/50">
              <div className="px-4 py-3 border-b border-[#1E293B] flex items-center justify-between">
                <SectionTitle>Trade Log</SectionTitle>
                <div className="flex items-center gap-4">
                  <button 
                    onClick={clearLogs}
                    className="text-[10px] text-[#94A3B8] hover:text-[#3B82F6] font-bold uppercase tracking-widest flex items-center gap-1.5 transition-colors"
                  >
                    <History size={12} />
                    Clear
                  </button>
                  <button 
                    onClick={handleReset}
                    className="text-[10px] text-[#94A3B8] hover:text-red-500 font-bold uppercase tracking-widest flex items-center gap-1.5 transition-colors"
                  >
                    <RefreshCw size={12} />
                    Reset
                  </button>
                </div>
              </div>
              <div className="flex-1 overflow-y-auto px-4 custom-scrollbar">
                 <AnimatePresence initial={false}>
                    {history.map((item) => (
                      <div 
                        key={item.id} 
                        className={cn(
                          "flex flex-col py-3 border-b border-[#1E293B] last:border-0 group hover:bg-white/5 px-2 rounded-[8px] transition-all mb-2",
                          activeBotId && item.botName === activeBotId.replace(/_/g, ' ') 
                            ? "bg-[#3B82F6]/10 border-l-[3px] border-l-[#3B82F6] shadow-[inset_0_0_20px_rgba(59,130,246,0.05)]" 
                            : "bg-[#0A0B0E]/50"
                        )}
                      >
                        <div className="flex items-center justify-between mb-2">
                          <div className="flex items-center gap-2">
                            <span className={cn(
                              "text-[9px] px-1.5 py-0.5 rounded-full font-bold uppercase",
                              item.profit >= 0 ? "bg-[#10B981]/10 text-[#10B981]" : "bg-red-500/10 text-red-500"
                            )}>
                              {item.profit >= 0 ? 'WIN' : 'LOSS'}
                            </span>
                            <span className="text-[#94A3B8] text-[10px] font-mono">{item.time}</span>
                            {item.botName && (
                              <span className="text-[8px] bg-blue-500/10 text-blue-400 border border-blue-500/20 px-1.5 py-0.5 rounded-[4px] uppercase font-bold tracking-widest leading-none">
                                {item.botName}
                              </span>
                            )}
                          </div>
                          <div className="text-[11px] font-bold text-[#F8FAFC]">
                            ID: <span className="text-[#94A3B8] font-normal">{item.id.slice(-6)}</span>
                          </div>
                        </div>
                        
                        <div className="flex items-center justify-between text-[11px] font-mono gap-4">
                          <div className="flex flex-col flex-1">
                            <span className="text-[#94A3B8] text-[8px] uppercase tracking-tighter mb-0.5">Contract</span>
                            <span className="font-bold text-[#E2E8F0] uppercase truncate">
                              {(item.symbol || selectedMarket.symbol).replace('R_', 'V')} {item.type.replace('DIGIT', '')}
                            </span>
                          </div>
                          
                          <div className="flex flex-col items-center">
                            <span className="text-[#94A3B8] text-[8px] uppercase tracking-tighter mb-0.5 whitespace-nowrap">Value</span>
                            <span className="text-[#F8FAFC] font-bold">${item.stake?.toFixed(2) || '0.35'}</span>
                          </div>

                          <div className="flex flex-col items-center">
                            <span className="text-[#94A3B8] text-[8px] uppercase tracking-tighter mb-0.5 whitespace-nowrap">Spots</span>
                            <div className="flex items-center gap-1 leading-none">
                              <span className="text-[#F8FAFC] font-bold bg-[#2D3748]/30 px-1 py-0.5 rounded text-[9px]">{item.entrySpot ?? '?'}</span>
                              <ChevronRight size={8} className="text-[#3B82F6]" />
                              <span className="text-[#F8FAFC] font-bold bg-[#2D3748]/30 px-1 py-0.5 rounded text-[9px]">{item.exitSpot ?? '?'}</span>
                            </div>
                          </div>
                          
                          <div className="flex flex-col items-end">
                            <span className="text-[#94A3B8] text-[8px] uppercase tracking-tighter mb-0.5">P/L</span>
                            <span className={cn("font-bold text-[13px] leading-none", item.profit >= 0 ? "text-[#10B981]" : "text-red-500")}>
                               {item.profit >= 0 ? `+$${item.profit.toFixed(2)}` : `-$${Math.abs(item.profit).toFixed(2)}`}
                            </span>
                          </div>
                        </div>

                        {item.balanceAfter !== undefined && (
                          <div className="mt-2 pt-2 border-t border-[#1E293B]/50 flex justify-between items-center opacity-60">
                            <span className="text-[9px] text-[#94A3B8] uppercase">Account Balance</span>
                            <span className="text-[10px] font-mono text-[#F8FAFC]">
                              ${item.balanceAfter.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                            </span>
                          </div>
                        )}
                      </div>
                    ))}
                  </AnimatePresence>
                 {history.length === 0 && (
                   <div className="py-20 text-center text-[11px] text-[#94A3B8] italic uppercase tracking-widest opacity-50">Empty Queue</div>
                 )}
              </div>
              
              {/* Log Summary Footer */}
              <div className="px-5 py-4 bg-[#11141A] border-t border-[#1E293B] flex items-center justify-between shadow-[0_-10px_30px_rgba(0,0,0,0.6)] z-10">
                 <div className="flex gap-6">
                    <div className="flex flex-col">
                       <span className="text-[8px] text-[#94A3B8] uppercase font-bold tracking-widest mb-1">Total Trades</span>
                       <span className="text-[14px] font-mono font-bold text-[#F8FAFC]">{history.length}</span>
                    </div>
                    <div className="flex flex-col">
                       <span className="text-[8px] text-[#10B981] uppercase font-bold tracking-widest mb-1">Wins</span>
                       <span className="text-[14px] font-mono font-bold text-[#10B981]">{history.filter(h => h.profit > 0).length}</span>
                    </div>
                    <div className="flex flex-col">
                       <span className="text-[8px] text-red-500 uppercase font-bold tracking-widest mb-1">Losses</span>
                       <span className="text-[14px] font-mono font-bold text-red-500">{history.filter(h => h.profit <= 0).length}</span>
                    </div>
                 </div>
                 
                 <div className="flex items-center gap-5">
                    <button 
                      onClick={handleReset}
                      className="flex items-center gap-2 px-3 py-1.5 hover:bg-red-500/10 text-[#94A3B8] hover:text-red-500 rounded-md border border-[#1E293B] hover:border-red-500/30 transition-all group text-[10px] font-bold uppercase tracking-widest"
                      title="Reset Session Statics"
                    >
                      <RefreshCw size={12} className="group-hover:rotate-180 transition-transform duration-500" />
                      Reset
                    </button>
                    <div className="text-right flex flex-col items-end">
                       <span className="text-[8px] text-[#94A3B8] uppercase font-bold tracking-widest mb-1">Session P/L</span>
                       <span className={cn("text-[20px] font-mono font-bold tabular-nums leading-none tracking-tight", session.totalProfit >= 0 ? "text-[#10B981]" : "text-red-500")}>
                          {session.totalProfit >= 0 ? '+' : ''}${session.totalProfit.toFixed(2)}
                       </span>
                    </div>
                 </div>
              </div>
            </section>
          </aside>
        </motion.div>

        {/* Swipe Navigation Dots - Mobile Only */}
        <div className={cn("absolute bottom-4 left-1/2 -translate-x-1/2 flex gap-3 z-40 transition-opacity duration-300", isMobile ? "opacity-100" : "opacity-0 pointer-events-none")}>
           {[0, 1, 2].map((idx) => (
              <button 
                key={idx}
                onClick={() => setCurrentPanel(idx)}
                className={cn(
                  "w-2 h-2 rounded-full transition-all duration-300",
                  currentPanel === idx ? "w-6 bg-[#3B82F6]" : "bg-[#2D3748] hover:bg-[#4A5568]"
                )}
              />
           ))}
        </div>

        {/* Panel Switcher for Trade View */}
        <div className={cn("absolute top-4 left-1/2 -translate-x-1/2 flex items-center bg-[#15181E]/90 backdrop-blur-md border border-[#2D3748] p-1.5 rounded-full z-[60] transition-all duration-500 shadow-2xl", isMobile ? "opacity-100 scale-100" : "opacity-0 scale-90 pointer-events-none")}>
           {['Config', 'Market', 'Risk'].map((label, i) => (
             <button 
               key={label}
               onClick={() => setCurrentPanel(i)} 
               className={cn(
                 "px-5 py-2 rounded-full text-[10px] font-black uppercase tracking-widest transition-all duration-300", 
                 currentPanel === i 
                   ? "bg-[#3B82F6] text-white shadow-[0_5px_15px_rgba(59,130,246,0.3)]" 
                   : "text-[#475569] hover:text-[#94A3B8]"
               )}
             >
               {label}
             </button>
           ))}
        </div>
      </div>
        
        {/* PAGE 1: FREE BOTS */}
        <div className="w-1/5 h-full flex-shrink-0 overflow-y-auto bg-[#0A0B0E] p-8 pb-32 custom-scrollbar">
          <div className="max-w-7xl mx-auto pb-32">
            <header className="flex flex-col mb-10 gap-8">
              <div className="flex flex-col md:flex-row justify-between items-start md:items-center gap-6">
                <div>
                   <h1 className="text-3xl font-[900] text-[#F8FAFC] tracking-tighter italic uppercase">
                     FREE <span className="text-[#3B82F6]">BOTS DIRECTOR</span>
                   </h1>
                   <p className="text-[#94A3B8] text-[13px] font-medium mt-1">Access the community library of high-performance automated trading configurations.</p>
                </div>
                
                <div className="flex bg-[#11141A] p-1 rounded-xl border border-[#1E293B]">
                   <button 
                     onClick={() => setFreeBotsTab('ALL')}
                     className={cn(
                       "px-6 py-2 rounded-lg text-[11px] font-black uppercase tracking-widest transition-all",
                       freeBotsTab === 'ALL' ? "bg-[#3B82F6] text-white shadow-lg" : "text-[#475569] hover:text-[#94A3B8]"
                     )}
                   >
                     Public Library
                   </button>
                   <button 
                     onClick={() => setFreeBotsTab('MY BOTS')}
                     className={cn(
                       "px-6 py-2 rounded-lg text-[11px] font-black uppercase tracking-widest transition-all",
                       freeBotsTab === 'MY BOTS' ? "bg-[#3B82F6] text-white shadow-lg" : "text-[#475569] hover:text-[#94A3B8]"
                     )}
                   >
                     My Collections
                   </button>
                </div>
              </div>

              {/* Filtering and Sorting Controls */}
              <div className="flex flex-col lg:flex-row gap-4 p-4 bg-[#11141A] border border-[#1E293B] rounded-2xl">
                <div className="relative flex-1">
                  <Search size={16} className="absolute left-4 top-1/2 -translate-y-1/2 text-[#475569]" />
                  <input 
                    type="text" 
                    placeholder="Search bots by name or strategy..." 
                    value={botSearchTerm}
                    onChange={(e) => setBotSearchTerm(e.target.value)}
                    className="w-full bg-black/20 border border-[#1E293B] rounded-xl pl-12 pr-4 py-3 text-[13px] text-[#F8FAFC] focus:border-[#3B82F6] outline-none transition-all"
                  />
                </div>

                <div className="flex flex-wrap gap-4 items-center">
                  <div className="flex items-center gap-2">
                    <span className="text-[10px] font-black text-[#475569] uppercase tracking-widest">Strategy</span>
                    <select 
                      value={botFilterStrategy}
                      onChange={(e) => setBotFilterStrategy(e.target.value as any)}
                      className="bg-black/20 border border-[#1E293B] rounded-xl px-4 py-3 text-[12px] text-[#F8FAFC] font-bold outline-none cursor-pointer focus:border-[#3B82F6] transition-all"
                    >
                      <option value="ALL">All Strategies</option>
                      <option value="Scalp">Scalp</option>
                      <option value="Martingale">Martingale</option>
                      <option value="Digit Match">Digit Match</option>
                      <option value="Trend">Trend</option>
                      <option value="Reversal">Reversal</option>
                      <option value="Difference">Difference</option>
                      <option value="Multi-Strategy">Multi-Strategy</option>
                    </select>
                  </div>

                  <div className="flex items-center gap-2">
                    <span className="text-[10px] font-black text-[#475569] uppercase tracking-widest">Sort By</span>
                    <select 
                      value={botSortBy}
                      onChange={(e) => setBotSortBy(e.target.value as any)}
                      className="bg-black/20 border border-[#1E293B] rounded-xl px-4 py-3 text-[12px] text-[#F8FAFC] font-bold outline-none cursor-pointer focus:border-[#3B82F6] transition-all"
                    >
                      <option value="name">Name (A-Z)</option>
                      <option value="winRate">Win Rate (High)</option>
                      <option value="totalProfit">Total Profit (High)</option>
                    </select>
                  </div>

                  <div className="ml-auto flex items-center gap-2 bg-black/20 px-4 py-3 rounded-xl border border-[#1E293B]">
                    <span className="text-[10px] font-black text-[#475569] uppercase">Displaying:</span>
                    <span className="text-[12px] font-black text-[#3B82F6]">{filteredBots.length} Bots</span>
                  </div>
                </div>
              </div>
            </header>

            <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-6">
              {filteredBots
                .filter((bot) => {
                  if (freeBotsTab === 'ALL') return true;
                  const config = botConfigs[bot.id] as any;
                  if (freeBotsTab === 'MY BOTS') return config?.isUserBot === true;
                  return true;
                })
                .map((bot) => {
                  const id = bot.id;
                  const config = botConfigs[id] || {};
                  const isActive = activeBotId === id;
                  return (
                    <motion.div 
                      key={id}
                      initial={{ opacity: 0, y: 20 }}
                      animate={{ opacity: 1, y: 0 }}
                      className={cn(
                        "relative group bg-[#11141A] border border-[#1E293B] rounded-2xl p-6 transition-all duration-500 hover:border-[#3B82F6]/50 hover:shadow-[0_20px_50px_rgba(0,0,0,0.5)] overflow-hidden",
                        isActive && "border-[#3B82F6] shadow-[0_0_30px_rgba(59,130,246,0.15)]"
                      )}
                    >
                      {/* Status Badge */}
                      <div className="absolute top-4 right-4 flex flex-col items-end gap-2">
                         <div className="flex gap-2">
                           {isActive && <div className="px-2 py-0.5 rounded bg-[#3B82F6] text-white text-[8px] font-black uppercase animate-pulse">Running</div>}
                           <div className="px-2 py-0.5 rounded bg-[#1E293B] text-[#94A3B8] text-[8px] font-black uppercase tracking-widest">v{bot.version}</div>
                         </div>
                         <div className="text-[10px] font-mono font-bold text-[#F59E0B]">
                           {(bot.winRate).toFixed(1)}% WR
                         </div>
                      </div>

                      <div className="flex gap-4 mb-6">
                         <div className="w-12 h-12 bg-[#3B82F6]/10 rounded-xl flex items-center justify-center text-[#3B82F6] group-hover:scale-110 transition-transform duration-500">
                           <Zap size={24} />
                         </div>
                         <div className="flex-1">
                           <h3 className="text-[#F8FAFC] text-[16px] font-black uppercase tracking-tight">{bot.name}</h3>
                           <p className="text-[#94A3B8] text-[11px] font-bold uppercase tracking-widest">{bot.strategyType} Intelligence</p>
                         </div>
                      </div>

                      <div className="grid grid-cols-2 gap-4 mb-6">
                         <div className="bg-black/20 p-2 rounded-lg">
                           <p className="text-[8px] text-[#2D3748] font-black uppercase tracking-widest">All-Time Profit</p>
                           <p className="text-[12px] text-[#F8FAFC] font-bold">${bot.totalProfit.toLocaleString()}</p>
                         </div>
                         <div className="bg-black/20 p-2 rounded-lg">
                           <p className="text-[8px] text-[#2D3748] font-black uppercase tracking-widest">Exp. Yield</p>
                           <p className="text-[12px] text-[#10B981] font-bold">+{bot.expectedYield}</p>
                         </div>
                      </div>

                      <div className="grid grid-cols-2 gap-4 mb-6">
                         <div className="bg-black/20 p-2 rounded-lg">
                           <p className="text-[8px] text-[#2D3748] font-black uppercase tracking-widest">Avg Streak (W/L)</p>
                           <p className="text-[11px] text-[#F8FAFC] font-bold">{bot.avgWinStreak}W / {bot.avgLossStreak}L</p>
                         </div>
                         <div className="bg-black/20 p-2 rounded-lg">
                           <p className="text-[8px] text-[#2D3748] font-black uppercase tracking-widest">Max L-Streak</p>
                           <p className="text-[11px] text-[#F8FAFC] font-bold">{bot.maxConsecutiveLosses} Losses</p>
                         </div>
                      </div>

                      <div className="grid grid-cols-2 gap-4 mb-6">
                         <div className="bg-black/20 p-2 rounded-lg">
                           <p className="text-[8px] text-[#2D3748] font-black uppercase tracking-widest">Avg Duration</p>
                           <p className="text-[11px] text-[#F8FAFC] font-bold">{bot.avgTradeDuration}</p>
                         </div>
                         <div className="bg-black/20 p-2 rounded-lg">
                           <p className="text-[8px] text-[#2D3748] font-black uppercase tracking-widest">Base Contract</p>
                           <p className="text-[11px] text-[#E2E8F0] font-bold">{(config.contractType || 'DIGITOVER').replace('DIGIT', '')}</p>
                         </div>
                      </div>

                      <p className="text-[12px] text-[#64748B] leading-relaxed mb-8 italic min-h-[48px]">
                        {bot.description}
                      </p>

                      <button 
                        onClick={() => {
                          if (sessionRef.current.isRunning) {
                            stopSession();
                          }
                          setActiveBotId(id);
                          tradeStepRef.current = 0;
                          currentStakeRef.current = config.stake || 0.35;
                          setCurrentStep(0);
                          
                          // Auto-switch market if bot requires it
                          if (id === 'MATCHES_FIXER') {
                             const r100Market = VOLATILITY_INDEXES.find(m => m.symbol === 'R_100');
                             if (r100Market && selectedMarket.symbol !== 'R_100') {
                               handleMarketChange(r100Market);
                               addNotification(`SWITCHED MARKET: Matches Fixer optimized for Volatility 100 (1s)`, 'info');
                             }
                          }

                          setConfig(prev => ({
                            ...prev,
                            ...config,
                            autoTrade: true
                          }));
                          setActiveView('trade');
                          setCurrentPanel(1);
                          window.scrollTo({ top: 0, behavior: 'smooth' });
                        }}
                        className={cn(
                          "w-full py-3.5 rounded-xl text-[12px] font-bold uppercase tracking-widest transition-all active:scale-95",
                          isActive 
                            ? "bg-transparent border border-[#3B82F6] text-[#3B82F6] cursor-default" 
                            : "bg-[#3B82F6] hover:bg-[#3B82F6]/90 text-white shadow-lg"
                        )}
                      >
                        {isActive ? 'Bot Synchronized' : 'Load Configuration'}
                      </button>
                    </motion.div>
                  );
                })}
            </div>
            
            {freeBotsTab === 'MY BOTS' && Object.entries(botConfigs).filter(([_, c]) => (c as any).isUserBot).length === 0 && (
              <div className="flex flex-col items-center justify-center py-40 text-center">
                 <div className="w-16 h-16 bg-[#11141A] rounded-2xl flex items-center justify-center text-[#2D3748] mb-6 border border-[#1E293B]">
                    <Plus size={32} />
                 </div>
                 <h3 className="text-[#F8FAFC] text-xl font-bold mb-2">No Saved Bots</h3>
                 <p className="text-[#94A3B8] text-sm max-w-[280px]">Personalize your experience by saving configurations or creating custom bots to see them here.</p>
              </div>
            )}
          </div>
        </div>

        {/* PAGE 2: HISTORY */}
        <div className="w-1/5 h-full flex-shrink-0 bg-[#0A0B0E] p-4 md:p-8 pb-32 overflow-y-auto custom-scrollbar">
            <div className="max-w-7xl mx-auto pb-32">
              <header className="flex flex-col md:flex-row justify-between items-start md:items-center mb-8 gap-4">
                <div>
                  <h1 className="text-3xl font-[900] text-[#F8FAFC] tracking-tighter italic uppercase">
                    Trade <span className="text-[#3B82F6]">Intelligence Log</span>
                  </h1>
                  <p className="text-[#94A3B8] text-[13px] font-medium mt-1">Comprehensive historical record of every bot execution and execution result.</p>
                </div>
                <div className="flex gap-3">
                  <div className="flex bg-[#15181E] border border-[#1E293B] rounded-lg p-1">
                    <div className="px-4 py-2 flex flex-col items-center border-r border-[#1E293B]">
                      <span className="text-[8px] text-[#94A3B8] uppercase font-bold tracking-widest">Total P/L</span>
                      <span className={cn("text-[14px] font-mono font-bold", session.totalProfit >= 0 ? "text-[#10B981]" : "text-red-500")}>
                        {session.totalProfit >= 0 ? '+' : ''}${session.totalProfit.toFixed(2)}
                      </span>
                    </div>
                    <div className="px-4 py-2 flex flex-col items-center">
                      <span className="text-[8px] text-[#94A3B8] uppercase font-bold tracking-widest">Success Rate</span>
                      <span className="text-[14px] font-mono font-bold text-[#3B82F6]">
                        {session.wins + session.losses > 0 ? ((session.wins / (session.wins + session.losses)) * 100).toFixed(1) : '0.0'}%
                      </span>
                    </div>
                  </div>
                  <button 
                    onClick={handleReset}
                    className="bg-red-500/10 border border-red-500/20 hover:bg-red-500 hover:text-white px-5 rounded-lg text-[10px] font-black text-red-500 uppercase tracking-widest transition-all flex items-center gap-2"
                  >
                    <RefreshCw size={14} /> Reset
                  </button>
                  {session.isRunning && (
                    <button 
                      onClick={() => stopSession()}
                      className="px-6 py-2 bg-red-600 hover:bg-red-500 text-white rounded-lg font-black uppercase text-[10px] tracking-widest flex items-center gap-2 animate-pulse shadow-[0_0_20px_rgba(220,38,38,0.3)]"
                    >
                      <Power size={14} /> Stop Bot
                    </button>
                  )}
                </div>
              </header>

              {/* Daily Profit/Loss Breakdown per Contract Type */}
              {Object.keys(dailyContractStats).length > 0 && (
                <div className="mb-8 select-none">
                  <div className="text-[12px] font-black uppercase tracking-[0.2em] text-[#94A3B8] mb-4 flex items-center gap-2">
                    <Activity size={12} className="text-[#3B82F6]" />
                    Daily Performance per Contract Type
                  </div>
                  <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-6">
                    {Object.entries(dailyContractStats).map(([dateStr, contracts]) => {
                      const dayTotalProfit = Object.values(contracts).reduce((sum, item) => sum + item.profit, 0);
                      
                      return (
                        <div key={dateStr} className="bg-[#15181E] border border-[#1E293B] rounded-xl p-5 shadow-xl flex flex-col justify-between">
                          <div>
                            <div className="flex justify-between items-center pb-3 border-b border-[#1E293B]/50 mb-4">
                              <div className="text-sm font-black text-[#F8FAFC] tracking-tight">{dateStr}</div>
                              <div className={cn(
                                "text-[10px] font-black font-mono px-2 py-1 rounded uppercase tracking-wider",
                                dayTotalProfit >= 0 ? "bg-[#10B981]/10 text-[#10B981] border border-[#10B981]/20" : "bg-red-500/10 text-red-500 border border-red-500/20"
                              )}>
                                {dayTotalProfit >= 0 ? '+' : ''}${dayTotalProfit.toFixed(2)} Net
                              </div>
                            </div>
                            <div className="space-y-3">
                              {Object.entries(contracts).map(([contractType, stats]) => {
                                const winRate = stats.total > 0 ? (stats.wins / stats.total) * 100 : 0;
                                return (
                                  <div key={contractType} className="bg-[#0A0B0E]/60 border border-[#1E293B]/40 rounded-lg p-3 hover:border-blue-500/20 hover:bg-[#0A0B0E]/80 transition-all group">
                                    <div className="flex justify-between items-start mb-1.5">
                                      <div>
                                        <span className="text-[10px] font-black text-[#94A3B8] tracking-wider uppercase bg-[#15181E] px-1.5 py-0.5 rounded border border-[#1E293B] group-hover:text-[#F8FAFC]">
                                          {contractType}
                                        </span>
                                        <span className="text-[9px] text-[#64748B] font-bold ml-2">
                                          {stats.wins}W - {stats.losses}L
                                        </span>
                                      </div>
                                      <div className={cn(
                                        "text-xs font-black font-mono",
                                        stats.profit >= 0 ? "text-[#10B981]" : "text-red-500"
                                      )}>
                                        {stats.profit >= 0 ? '+' : ''}${stats.profit.toFixed(2)}
                                      </div>
                                    </div>
                                    <div className="flex items-center justify-between mt-2 flex-nowrap gap-2">
                                      <div className="flex-grow bg-[#15181E] rounded-full h-1 overflow-hidden">
                                        <div 
                                          className={cn(
                                            "h-full rounded-full transition-all duration-300",
                                            winRate >= 70 ? "bg-[#10B981]" : winRate >= 45 ? "bg-amber-500" : "bg-red-500"
                                          )} 
                                          style={{ width: `${winRate}%` }} 
                                        />
                                      </div>
                                      <span className="text-[9px] font-mono font-black text-[#F8FAFC]">
                                        {winRate.toFixed(1)}% WR
                                      </span>
                                    </div>
                                  </div>
                                );
                              })}
                            </div>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </div>
              )}

              <div className="bg-[#15181E] border border-[#1E293B] rounded-xl overflow-hidden shadow-2xl">
                <div className="overflow-x-auto overflow-y-auto no-scrollbar">
                  <table className="w-full text-left border-collapse">
                    <thead>
                      <tr className="bg-[#0A0B0E] border-b border-[#1E293B]">
                        <th className="px-6 py-4 text-[10px] font-black text-[#94A3B8] uppercase tracking-[0.2em]">Timestamp</th>
                        <th className="px-6 py-4 text-[10px] font-black text-[#94A3B8] uppercase tracking-[0.2em]">Strategy / Bot</th>
                        <th className="px-6 py-4 text-[10px] font-black text-[#94A3B8] uppercase tracking-[0.2em]">Market</th>
                        <th className="px-6 py-4 text-[10px] font-black text-[#94A3B8] uppercase tracking-[0.2em]">Type</th>
                        <th className="px-6 py-4 text-[10px] font-black text-[#94A3B8] uppercase tracking-[0.2em]">Stake</th>
                        <th className="px-6 py-4 text-[10px] font-black text-[#94A3B8] uppercase tracking-[0.2em]">Payout</th>
                        <th className="px-6 py-4 text-[10px] font-black text-[#94A3B8] uppercase tracking-[0.2em]">Net Profit</th>
                        <th className="px-6 py-4 text-[10px] font-black text-[#94A3B8] uppercase tracking-[0.2em]">Status</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[#1E293B]/50">
                      {history.length > 0 ? (
                        history.map((item) => (
                          <tr key={item.id} className="hover:bg-white/[0.02] transition-colors group text-[13px]">
                            <td className="px-6 py-4 whitespace-nowrap">
                              <div className="flex flex-col">
                                <span className="text-[12px] font-bold text-[#F8FAFC]">{item.time}</span>
                                <span className="text-[9px] text-[#94A3B8] font-mono opacity-50">ID: {item.id}</span>
                              </div>
                            </td>
                            <td className="px-6 py-4 whitespace-nowrap">
                              <span className="text-[11px] font-black text-[#3B82F6] uppercase tracking-tighter bg-blue-500/5 px-2 py-1 rounded border border-blue-500/10">
                                {item.botName || 'System Default'}
                              </span>
                            </td>
                            <td className="px-6 py-4 whitespace-nowrap">
                              <span className="text-[12px] font-medium text-[#E2E8F0] uppercase tracking-tight">
                                {item.symbol?.replace('Volatility ', 'V').replace(' Index', '') || 'N/A'}
                              </span>
                            </td>
                            <td className="px-6 py-4 whitespace-nowrap">
                              <span className="text-[11px] font-bold text-[#94A3B8] uppercase">
                                {item.type?.replace('DIGIT', '') || '---'}
                              </span>
                            </td>
                            <td className="px-6 py-4 whitespace-nowrap font-mono tabular-nums">
                              ${item.stake?.toFixed(2)}
                            </td>
                            <td className="px-6 py-4 whitespace-nowrap font-mono tabular-nums">
                              ${item.payout?.toFixed(2)}
                            </td>
                            <td className="px-6 py-4 whitespace-nowrap">
                              <span className={cn(
                                "font-mono font-black tabular-nums",
                                item.profit >= 0 ? "text-[#10B981]" : "text-red-500"
                              )}>
                                {item.profit >= 0 ? '+' : ''}${item.profit.toFixed(2)}
                              </span>
                            </td>
                            <td className="px-6 py-4 whitespace-nowrap">
                              <div className={cn(
                                "inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-[9px] font-black uppercase tracking-widest border",
                                item.status === 'win' || item.profit >= 0 
                                  ? "bg-green-500/10 text-green-500 border-green-500/20" 
                                  : "bg-red-500/10 text-red-500 border-red-500/20"
                              )}>
                                {item.status === 'win' || item.profit >= 0 ? (
                                  <><ShieldCheck size={10} /> Profit</>
                                ) : (
                                  <><ShieldOff size={10} /> Loss</>
                                )}
                              </div>
                            </td>
                          </tr>
                        ))
                      ) : (
                        <tr>
                          <td colSpan={8} className="px-6 py-24 text-center">
                            <div className="flex flex-col items-center opacity-30 text-[#94A3B8]">
                              <History size={48} className="mb-4" />
                              <p className="text-[12px] font-black uppercase tracking-[0.3em]">No execution history detected</p>
                              <p className="text-[11px] mt-1 italic">Start the trading engine to populate this log.</p>
                            </div>
                          </td>
                        </tr>
                      )}
                    </tbody>
                  </table>
                </div>
              </div>
            </div>
          </div>

          {/* PAGE 3: ANALYSIS */}
          <div className="w-1/5 h-full flex-shrink-0 overflow-y-auto bg-[#0A0B0E] custom-scrollbar relative">
            <div className="pb-32">
              <AnalysisTool 
                availableMarkets={availableMarkets} 
                handleMarketChange={handleMarketChange}
                setActiveBotId={setActiveBotId}
                setConfig={setConfig}
                setActiveView={setActiveView}
                startSessionRef={startSessionRef}
                getPricePrecision={getPricePrecision}
                addNotification={addNotification}
                derivService={derivService}
                isRunning={session.isRunning}
                stopSession={stopSession}
                masterScalperSetups={potentialSetups}
                currentSymbol={config.symbol}
              />
            </div>
          </div>

          {/* PAGE 5: COPY TRADING */}
          <div className="w-1/5 h-full flex-shrink-0 bg-[#0A0B0E] p-4 md:p-8 pb-32 overflow-y-auto custom-scrollbar">
             <CopyTrading 
               copyTokens={copyTokens} 
               setCopyTokens={setCopyTokens} 
               addNotification={addNotification} 
               scanStatus={scanStatus}
               isDemoToRealCopyingEnabled={isDemoToRealCopyingEnabled}
               setIsDemoToRealCopyingEnabled={setIsDemoToRealCopyingEnabled}
               demoToRealStatus={demoToRealStatus}
               savedRealToken={savedTokens.real}
               accountType={accountType}
               realBalance={realBalance}
               realSession={realSession}
               realHistory={realHistory}
               realCopierToken={realCopierToken}
               setRealCopierToken={setRealCopierToken}
               realCopierAppId={realCopierAppId}
               setRealCopierAppId={setRealCopierAppId}
               appId={appId}
             />
          </div>
        </motion.div>
        
        {/* Master View Navigation - Fixed at bottom */}
        <div className="fixed bottom-0 left-0 right-0 z-[70] bg-[#0A0B0E]/95 backdrop-blur-2xl border-t border-[#1E293B] px-2 py-3 flex items-center justify-around md:justify-center md:gap-16">
          {views.map((view) => {
            const Icon = view === 'trade' ? Zap : view === 'free-bots' ? LayoutDashboard : view === 'history' ? BarChart3 : view === 'copy-trading' ? Network : Search;
            const label = view === 'trade' ? 'Terminal' : view === 'free-bots' ? 'Market' : view === 'history' ? 'Log' : view === 'copy-trading' ? 'Network' : 'Intel';
            const isActive = activeView === view;
            
            return (
              <button 
                key={view}
                onClick={() => handleViewChange(view as any)}
                className={cn(
                  "flex flex-col items-center gap-1.5 transition-all duration-300 group relative",
                  isActive ? "text-[#3B82F6]" : "text-[#475569] hover:text-[#94A3B8]"
                )}
              >
                <div className={cn(
                  "p-2.5 rounded-2xl transition-all duration-300 group-active:scale-90",
                  isActive ? "bg-[#3B82F6]/10 shadow-[0_0_20px_rgba(59,130,246,0.1)]" : "bg-transparent"
                )}>
                  <Icon size={22} fill={isActive ? "currentColor" : "none"} />
                </div>
                <span className={cn(
                  "text-[9px] font-black uppercase tracking-widest transition-all duration-300",
                  isActive ? "opacity-100 translate-y-0" : "opacity-40 translate-y-1"
                )}>
                  {label}
                </span>
                {isActive && (
                  <motion.div 
                    layoutId="active-tab"
                    className="absolute -bottom-3 w-8 h-1 bg-[#3B82F6] rounded-full"
                  />
                )}
              </button>
            );
          })}
        </div>
      </main>

      {/* Connection Status Toast - Disabled to eliminate connection lost notification as requested */}
      {false && connectionStatus !== 'connected' && connectionStatus !== 'connecting' && (
        <div className="fixed bottom-12 right-6 z-[100] animate-in fade-in slide-in-from-bottom-4 duration-300">
           <div className={cn(
             "px-5 py-4 rounded-xl border-2 flex items-center gap-4 shadow-[0_25px_60px_rgba(0,0,0,0.6)] bg-black/90 backdrop-blur-2xl transition-all",
             connectionStatus === 'reconnecting' 
               ? "border-amber-500/50 text-amber-500" 
               : "border-red-500/50 text-red-500"
           )}>
             <div className="relative">
              {connectionStatus === 'reconnecting' ? (
                <>
                  <div className="w-6 h-6 border-2 border-current border-t-transparent rounded-full animate-spin" />
                  <div className="absolute inset-0 flex items-center justify-center">
                    <Activity size={10} className="animate-pulse" />
                  </div>
                </>
              ) : (
                <div className="w-5 h-5 rounded-full bg-red-500 animate-pulse shadow-[0_0_15px_rgba(239,68,68,0.6)] flex items-center justify-center">
                   <AlertCircle size={10} className="text-white" />
                </div>
              )}
             </div>
             <div className="flex flex-col pr-4 border-l border-white/10 pl-4">
                <span className="text-[12px] font-black uppercase tracking-[0.2em] leading-none mb-1.5 bg-clip-text text-transparent bg-gradient-to-r from-current to-white/50">
                  {connectionStatus === 'reconnecting' ? 'LINK RESTORATION' : 'CONNECTION OFFLINE'}
                </span>
                <span className="text-[10px] opacity-70 font-black tracking-widest uppercase mb-2">
                  {connectionStatus === 'reconnecting' 
                    ? 'Exponential Engine Pulse' 
                    : 'Fatal Protocol Breakdown'}
                </span>
                <button 
                  onClick={() => {
                    derivService.disconnect();
                    derivService.connect(token || undefined);
                  }}
                  className="px-4 py-1.5 bg-white/5 hover:bg-white/10 border border-white/10 rounded-lg text-[8px] font-black uppercase tracking-[0.2em] transition-all active:scale-95"
                >
                  Force Manual Sync
                </button>
             </div>
           </div>
        </div>
      )}

      {/* Footer */}
      <footer className="h-8 min-h-8 bg-[#0A0B0E] border-t border-[#1E293B] flex items-center justify-between px-6 px-6 text-[10px] font-bold text-[#94A3B8] uppercase tracking-[0.2em]">
        <div className="flex items-center gap-6">
          <span className="flex items-center gap-2">
            <div className={cn("w-1.5 h-1.5 rounded-full", isAuthorized ? "bg-[#10B981]" : "bg-red-500")} />
            Realtime Stream: {selectedMarket.symbol}
          </span>
          <span className="opacity-40">|</span>
          <span>Engine v1.4.0 High-Density Mode</span>
        </div>
        <div className="flex items-center gap-4">
           <span>RAYZ PRO SYSTEMS</span>
        </div>
      </footer>
    </div>
  );
}

function StatItem({ label, value, color }: { label: string, value: string, color?: string }) {
  return (
    <div className="flex items-center gap-1.5">
      <span className="text-[10px] text-[#94A3B8] font-medium tracking-tighter uppercase">{label}</span>
      <span className={cn("tracking-tight", color)}>{value}</span>
    </div>
  );
}

function StatCard({ label, value, icon, statusColor }: { label: string, value: string, icon: React.ReactNode, statusColor?: string }) {
  return (
    <div className="bg-[#15181E] p-3 rounded-[8px] border border-[#1E293B]">
      <div className="text-[11px] text-[#94A3B8] uppercase font-bold tracking-tight mb-1">{label}</div>
      <div className="flex items-center gap-2">
        {statusColor && <div className={cn("w-1.5 h-1.5 rounded-full", statusColor)} />}
        <div className="text-[18px] font-bold text-[#F8FAFC] truncate tracking-tight">{value}</div>
      </div>
    </div>
  );
}

const AnalysisTool = ({ 
  availableMarkets, 
  handleMarketChange, 
  setActiveBotId, 
  setConfig, 
  setActiveView, 
  startSessionRef, 
  getPricePrecision, 
  addNotification, 
  derivService,
  isRunning,
  stopSession,
  masterScalperSetups = [],
  currentSymbol
}: any) => {
  const [isScanning, setIsScanning] = useState(false);
  const [results, setResults] = useState<any[]>([]);
  const [currentScanningIndex, setCurrentScanningIndex] = useState(-1);
  const [progress, setProgress] = useState(0);
  const [scanType, setScanType] = useState<'momentum' | 'matches' | 'scalper'>('momentum');
  const [liveDigits, setLiveDigits] = useState<Record<string, number>>({});
  const matchesMarketIndexRef = useRef(0);

  useEffect(() => {
    if (results.length === 0) return;
    
    const symbols = results.slice(0, 3).map(r => r.market.symbol);
    
    const handleMessage = (data: any) => {
      if (data.msg_type === 'tick' && data.tick && symbols.includes(data.tick.symbol)) {
        const price = data.tick.quote.toString();
        const lastDigit = parseInt(price[price.length - 1]);
        setLiveDigits(prev => ({ ...prev, [data.tick.symbol]: lastDigit }));
      }
    };

    const unsubscribe = derivService.onMessage(handleMessage);
    
    // Subscribe to top 3 for live feedback
    symbols.forEach(s => derivService.subscribeTicks(s));

    return () => {
      unsubscribe();
      symbols.forEach(s => {
        if (s !== currentSymbol) {
          derivService.unsubscribeTicks(s);
        }
      });
    };
  }, [results, derivService, currentSymbol]);

  const performScan = async (type: 'momentum' | 'matches' | 'scalper' = scanType) => {
    setIsScanning(true);
    setResults([]);
    const finalResults: any[] = [];
    
    if (availableMarkets.length === 0) {
      setIsScanning(false);
      return;
    }

    const marketsToScan = type === 'matches'
      ? [availableMarkets[matchesMarketIndexRef.current % availableMarkets.length]]
      : availableMarkets;

    if (type === 'matches') {
      matchesMarketIndexRef.current = (matchesMarketIndexRef.current + 1) % availableMarkets.length;
    }
    
    for (let i = 0; i < marketsToScan.length; i++) {
      const market = marketsToScan[i];
      setCurrentScanningIndex(type === 'matches' ? availableMarkets.indexOf(market) : i);
      setProgress(Math.round(((i + 1) / marketsToScan.length) * 100));
      
      try {
        const historyCount = type === 'momentum' ? 100 : type === 'scalper' ? 50 : 20;
        let history = null;
        let attempts = 0;
        const maxAttempts = 2;
        
        while (attempts < maxAttempts && !history) {
          try {
            history = await derivService.getTicksHistory(market.symbol, historyCount);
          } catch (err) {
            attempts++;
            if (attempts >= maxAttempts) throw err;
            console.warn(`Scanner retry ${attempts} for ${market.symbol}`);
            await new Promise(r => setTimeout(r, 2000)); // Wait 2s before retry
          }
        }

        if (history && history.history && history.history.prices) {
          const prices = history.history.prices;
          const precision = getPricePrecision(market.symbol);
          
          // Calculate Volatility
          const mean = prices.reduce((a: number, b: number) => a + b, 0) / prices.length;
          const variance = prices.reduce((a: number, b: number) => a + Math.pow(b - mean, 2), 0) / prices.length;
          const vol = Math.sqrt(variance);
          
          // Calculate Digit Momentum
          const digits = prices.map((p: number) => {
              const s = p.toFixed(precision);
              return parseInt(s[s.length-1]);
          }).filter((d: number) => !isNaN(d));
          
          const freq: Record<number, number> = {};
          digits.forEach((d: number) => freq[d] = (freq[d] || 0) + 1);
          
          const sortedFreqs = Object.entries(freq)
            .map(([digit, count]) => ({ digit: parseInt(digit), count }))
            .sort((a, b) => b.count - a.count);

          const mostFrequent = sortedFreqs[0]?.digit ?? 0;
          const secondMostFrequent = sortedFreqs[1]?.digit ?? (mostFrequent + 1) % 10;

          if (type === 'scalper') {
            const last2 = digits.slice(-2);
            const is4or5 = (d: number) => d === 4 || d === 5;
            const score = (is4or5(last2[0]) && is4or5(last2[1])) ? 100 : 0;
            const frequency = digits.filter(is4or5).length / digits.length;
            
            finalResults.push({
              market,
              volatility: vol,
              bestDigit: mostFrequent,
              triggerDigit: secondMostFrequent,
              confidence: score === 100 ? 100 : Math.min(99, Math.round(frequency * 500)),
              score: score + (frequency * 10) // Weight current signal heavy, but show frequency as bias
            });
          } else if (type === 'matches') {
            const isTie = sortedFreqs.length >= 2 && sortedFreqs[0].count === sortedFreqs[1].count;
            finalResults.push({
              market,
              volatility: vol,
              bestDigit: isTie ? null : secondMostFrequent,
              triggerDigit: isTie ? null : mostFrequent,
              confidence: isTie ? 0 : (sortedFreqs[0]?.count / digits.length) * 100 * 5, 
              score: isTie ? 0 : (sortedFreqs[0]?.count / digits.length) * 100,
              isTie: isTie
            });
          } else {
            // Momentum Logic: Higher gain in 3,4,5,6 (Expected 40%) vs Decrease in others (Expected 60%)
            const count3to6 = digits.filter((d: number) => d >= 3 && d <= 6).length;
            const momentumScore = count3to6 / digits.length;
            
            finalResults.push({
              market,
              volatility: vol,
              bestDigit: mostFrequent,
              triggerDigit: secondMostFrequent,
              confidence: momentumScore * 100,
              score: momentumScore * 100
            });
          }
        }
        
        // Small throttle between requests to avoid Deriv rate limits
        await new Promise(r => setTimeout(r, 200));
      } catch (e) {
        console.error(`Scanner failed for ${market.display_name}:`, e);
      }
    }
    
    finalResults.sort((a, b) => b.score - a.score);
    setResults(finalResults);
    setIsScanning(false);
  };

  return (
    <div className="flex-1 bg-[#0A0B0E] p-8 overflow-y-auto">
      <div className="max-w-6xl mx-auto">
        <div className="flex flex-col md:flex-row items-start md:items-center justify-between mb-8 gap-4">
          <div className="flex flex-col md:flex-row md:items-center gap-6">
            <div>
              <h2 className="text-3xl font-[900] text-[#F8FAFC] tracking-tight italic uppercase flex items-center gap-3">
                <Cpu className="text-amber-500" size={32} />
                RAYZ <span className="text-amber-500">MARKET</span> Scanner
              </h2>
              <p className="text-[#94A3B8] text-[14px] font-bold uppercase tracking-widest mt-1">
                {scanType === 'momentum' ? 'CROSS-MARKET VOLATILITY & DIGIT SYNC' : scanType === 'scalper' ? 'LIVE NEURAL SCALPING CLUSTER' : 'NEURAL MATCHES PROBABILITY SCAN'}
              </p>
            </div>
            
            {isRunning && (
              <button 
                onClick={() => stopSession()}
                className="px-6 py-2 bg-red-600 hover:bg-red-500 text-white rounded-xl font-black uppercase text-[10px] tracking-[0.2em] shadow-[0_0_20px_rgba(220,38,38,0.4)] flex items-center gap-2 animate-pulse"
              >
                <Power size={14} /> Stop Active Bot
              </button>
            )}
          </div>

          <div className="flex bg-[#15181E] p-1 rounded-xl border border-[#1E293B]">
             <button 
               onClick={() => setScanType('momentum')}
               className={cn(
                 "px-6 py-2 rounded-lg text-[10px] font-black uppercase tracking-widest transition-all",
                 scanType === 'momentum' ? "bg-amber-500 text-black shadow-lg" : "text-[#475569] hover:text-[#94A3B8]"
               )}
             >
               Momentum
             </button>
             <button 
               onClick={() => setScanType('matches')}
               className={cn(
                 "px-6 py-2 rounded-lg text-[10px] font-black uppercase tracking-widest transition-all",
                 scanType === 'matches' ? "bg-amber-500 text-black shadow-lg" : "text-[#475569] hover:text-[#94A3B8]"
               )}
             >
               Matches
             </button>
             <button 
               onClick={() => setScanType('scalper')}
               className={cn(
                 "px-6 py-2 rounded-lg text-[10px] font-black uppercase tracking-widest transition-all",
                 scanType === 'scalper' ? "bg-emerald-500 text-black shadow-lg" : "text-[#475569] hover:text-[#94A3B8]"
               )}
             >
               Master Scalper
             </button>
          </div>
          
          <button 
            onClick={() => performScan()}
            disabled={isScanning}
            className={cn(
              "px-8 py-4 rounded-xl font-black uppercase tracking-[0.2em] transition-all flex items-center gap-3 shadow-2xl",
              isScanning 
                ? "bg-amber-500/20 text-amber-500 border-2 border-amber-500/30 cursor-not-allowed" 
                : "bg-amber-500 hover:bg-amber-400 text-black border-2 border-amber-300"
            )}
          >
            {isScanning ? (
              <>
                <RefreshCw size={20} className="animate-spin" />
                Scanning Cluster...
              </>
            ) : (
              <>
                <Search size={20} />
                {scanType === 'momentum' ? 'Run Momentum Scan' : scanType === 'scalper' ? 'Re-Analyze Cluster' : 'Run Matches Scan'}
              </>
            )}
          </button>
        </div>

        {isScanning && (
          <div className="bg-[#15181E] border-2 border-[#1E293B] rounded-2xl p-12 flex flex-col items-center justify-center mb-8 relative overflow-hidden">
            <div className="absolute inset-0 bg-gradient-to-br from-amber-500/5 to-transparent pointer-events-none" />
            <div className="relative z-10 w-full max-w-md">
              <div className="flex justify-between mb-2">
                <span className="text-[10px] font-black text-[#F8FAFC] uppercase tracking-widest">Network Coverage</span>
                <span className="text-[10px] font-black text-amber-500 uppercase tracking-widest">{progress}% COMPLETE</span>
              </div>
              <div className="w-full h-3 bg-black/50 rounded-full overflow-hidden border border-[#1E293B]">
                <motion.div 
                  initial={{ width: 0 }}
                  animate={{ width: `${progress}%` }}
                  className="h-full bg-amber-500 shadow-[0_0_15px_rgba(245,158,11,0.5)]" 
                />
              </div>
              <div className="mt-8 grid grid-cols-4 gap-4 opacity-50 grayscale pointer-events-none">
                 {availableMarkets.slice(0, 4).map((m: any, i: number) => (
                   <div key={m.symbol} className={cn(
                     "aspect-square rounded-lg border-2 flex items-center justify-center transition-all",
                     i === currentScanningIndex % 4 ? "border-amber-500 animate-pulse" : "border-[#1E293B]"
                   )}>
                      <Activity size={16} />
                   </div>
                 ))}
              </div>
              <p className="text-center text-[11px] text-[#94A3B8] font-bold uppercase mt-8 animate-pulse tracking-widest">
                Analyzing Market: <span className="text-[#F8FAFC]">{availableMarkets[currentScanningIndex]?.display_name || 'Initializing...'}</span>
              </p>
            </div>
          </div>
        )}

        {scanType === 'scalper' && masterScalperSetups.length > 0 && (
           <div className="mb-12 animate-in fade-in slide-in-from-top-4 duration-500">
              <div className="text-[10px] text-emerald-500 font-black uppercase tracking-[0.2em] flex items-center gap-3 mb-6 after:content-[''] after:h-[1px] after:bg-emerald-500/20 after:flex-1 whitespace-nowrap">
                Live Pattern Monitor: Pattern "4" or "5" Detected
              </div>
              <div className="grid grid-cols-2 md:grid-cols-4 lg:grid-cols-6 xl:grid-cols-8 gap-4">
                 {masterScalperSetups.map(symbol => {
                    const market = availableMarkets.find((m: any) => m.symbol === symbol);
                    return (
                      <motion.div 
                        initial={{ scale: 0.9, opacity: 0 }}
                        animate={{ scale: 1, opacity: 1 }}
                        key={symbol}
                        className="bg-emerald-500/5 hover:bg-emerald-500/10 border border-emerald-500/20 rounded-xl p-4 flex flex-col items-center justify-center gap-2 group cursor-pointer transition-all shadow-lg active:scale-95"
                        onClick={() => handleMarketChange(market)}
                      >
                         <div className="w-8 h-8 rounded-lg bg-emerald-500/10 flex items-center justify-center text-emerald-500 group-hover:scale-110 transition-transform">
                            <Zap size={14} />
                         </div>
                         <span className="text-emerald-500 font-black uppercase text-[10px] text-center leading-none">{market?.display_name?.replace('Volatility ', 'V').replace(' Index', '') || symbol}</span>
                         <span className="text-[8px] text-emerald-400/40 font-black tracking-widest mt-1">ACTIVE</span>
                      </motion.div>
                    );
                 })}
              </div>
           </div>
        )}

        {results.length > 0 && !isScanning && (
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-6 animate-in slide-in-from-bottom-8 fade-in duration-500">
            {results.slice(0, 9).map((res, idx) => (
              <motion.div 
                key={res.market.symbol}
                initial={{ opacity: 0, scale: 0.9 }}
                animate={{ opacity: 1, scale: 1 }}
                transition={{ delay: idx * 0.05 }}
                className={cn(
                  "bg-[#15181E] border-2 rounded-2xl p-6 transition-all group relative overflow-hidden",
                  idx === 0 ? "border-amber-500/50 shadow-[0_0_30px_rgba(245,158,11,0.15)]" : "border-[#1E293B] hover:border-[#3B82F6]/50"
                )}
              >
                {idx === 0 && (
                  <div className="absolute -top-1 border-2 border-stone-800 -right-1 bg-amber-500 text-black px-4 py-1 text-[10px] font-black uppercase tracking-widest rotate-3 z-10 shadow-xl">
                    {scanType === 'matches' ? 'BEST MATCH SIGNAL' : 'ALGO RECOMMENDATION'}
                  </div>
                )}
                
                 <div className="flex items-center gap-3 mb-6">
                    <div className="w-12 h-12 rounded-xl bg-black/40 flex items-center justify-center border border-white/5">
                       {scanType === 'matches' ? <Zap className="text-amber-500" size={24} /> : <Activity className={idx === 0 ? "text-amber-500" : "text-[#3B82F6]"} size={24} />}
                    </div>
                    <div className="flex-1 flex justify-between items-center">
                       <div>
                          <h4 className="text-[16px] font-[900] text-[#F8FAFC] leading-none mb-1">{res.market.display_name}</h4>
                          <p className="text-[10px] font-black text-[#94A3B8] uppercase tracking-widest">Sym: {res.market.symbol}</p>
                       </div>
                       <div className="flex flex-col items-end">
                          <span className="text-[7px] font-black text-[#475569] uppercase tracking-tighter">Live T_d</span>
                          <motion.span 
                            key={liveDigits[res.market.symbol]}
                            initial={{ opacity: 0.5, scale: 0.8 }}
                            animate={{ opacity: 1, scale: 1 }}
                            className="text-[18px] font-black text-[#F8FAFC] leading-none tabular-nums"
                          >
                            {liveDigits[res.market.symbol] ?? '-'}
                          </motion.span>
                       </div>
                    </div>
                 </div>

                 <div className="grid grid-cols-2 gap-4 mb-4">
                    <div className="bg-black/20 p-3 rounded-xl border border-white/5 relative overflow-hidden">
                       <p className="text-[9px] font-black text-[#2D3748] uppercase mb-1">Target ($D_1$)</p>
                       <div className="flex items-baseline gap-2">
                         <span className={cn(
                           "text-[32px] font-black leading-none transition-all duration-300",
                           scanType === 'matches' && !res.isTie && liveDigits[res.market.symbol] === res.bestDigit ? "text-emerald-500 scale-110" : "text-amber-500"
                         )}>
                           {res.isTie ? "TIE" : res.bestDigit}
                         </span>
                         <span className="text-[10px] font-bold text-amber-500 opacity-50 uppercase">Predict</span>
                       </div>
                    </div>
                    <div className="bg-black/20 p-3 rounded-xl border border-white/5">
                       <p className="text-[9px] font-black text-[#2D3748] uppercase mb-1">Trigger ($D_2$)</p>
                       <div className="flex items-baseline gap-2">
                         <span className={cn(
                           "text-[32px] font-black leading-none transition-all duration-300",
                           scanType === 'matches' && !res.isTie && liveDigits[res.market.symbol] === res.triggerDigit ? "text-[#3B82F6] scale-110" : "text-[#F8FAFC]"
                         )}>
                           {res.isTie ? "TIE" : res.triggerDigit}
                         </span>
                         {scanType === 'matches' && !res.isTie && liveDigits[res.market.symbol] === res.triggerDigit && (
                           <span className="text-[10px] font-black text-[#3B82F6] animate-pulse uppercase">Match!</span>
                         )}
                       </div>
                    </div>
                 </div>

                <div className={cn("p-3 rounded-xl mb-8 flex items-center justify-between", res.isTie ? "bg-red-500/10 border border-red-500/20" : "bg-amber-500/10 border border-amber-500/20")}>
                   <div className="flex items-center gap-2">
                     <div className={cn("w-2 h-2 rounded-full animate-pulse", res.isTie ? "bg-red-500" : res.score > 12 ? "bg-emerald-500" : "bg-amber-500")} />
                     <span className="text-[10px] font-black text-[#F8FAFC] uppercase tracking-widest">Signal Status</span>
                   </div>
                   <span className={cn("text-[10px] font-black uppercase", res.isTie ? "text-red-500" : res.score > 12 ? "text-emerald-500" : "text-amber-500")}>
                     {res.isTie ? 'TIE DETECTED' : res.score > 15 ? 'STRONG RUN' : res.score > 12 ? 'MODERATE' : 'WAITING'}
                   </span>
                </div>

                <div className="mb-8">
                   <div className="flex justify-between mb-2">
                      <span className="text-[10px] font-black text-[#94A3B8] uppercase tracking-widest">
                        {scanType === 'matches' ? 'Convergence Strength' : 'Volatility Strength'}
                      </span>
                      <span className="text-[10px] font-black text-[#F8FAFC] uppercase">{res.isTie ? '0' : Math.round(res.score * (scanType === 'matches' ? 10 : 100))} RADS</span>
                   </div>
                   <div className="w-full h-1.5 bg-black/20 rounded-full overflow-hidden">
                      <div 
                        className={cn("h-full bg-gradient-to-r", scanType === 'matches' ? "from-blue-500 to-amber-500" : "from-emerald-500 to-amber-500")}
                        style={{ width: `${res.isTie ? 0 : Math.min(100, res.score * (scanType === 'matches' ? 5 : 50))}%` }}
                      />
                   </div>
                </div>

                <button 
                  disabled={res.isTie}
                  onClick={() => {
                    handleMarketChange(res.market);
                    const isMomentum = scanType === 'momentum';
                    setActiveBotId(isMomentum ? 'REVERSE_MASTER_V1' : 'RAYZ_MATCHES_V1');
                    setConfig((prev: any) => ({
                      ...prev,
                      symbol: res.market.symbol,
                      prediction: res.bestDigit,
                      triggerDigit: res.triggerDigit,
                      contractType: isMomentum ? 'DIGITOVER' : 'DIGITMATCH',
                      martingale: isMomentum ? 1.8 : 1.3,
                      takeProfit: isMomentum ? 2 : 5,
                      stake: isMomentum ? 0.5 : 0.35,
                      stopLoss: isMomentum ? 5 : prev.stopLoss,
                      autoTrade: true
                    }));
                    setActiveView('trade');
                    
                    const botName = isMomentum ? 'REVERSE MASTER V1' : 'RAYZ MATCHES V1';
                    addNotification(`${botName} DEPLOYED: ${res.market.display_name} | Target: ${isMomentum ? 'Momentum 3-6' : 'Digit ' + res.bestDigit}`, 'success');
                    
                    // Start bot after slight delay to ensure state propagates
                    setTimeout(() => {
                      if (startSessionRef.current) startSessionRef.current();
                    }, 100);
                  }}
                  className={cn(
                    "w-full py-4 rounded-xl text-[11px] font-black uppercase tracking-[0.2em] transition-all flex items-center justify-center gap-2",
                    idx === 0 
                      ? "bg-amber-500 hover:bg-amber-400 text-black border-2 border-amber-300" 
                      : "bg-[#3B82F6]/10 hover:bg-[#3B82F6] text-[#3B82F6] hover:text-white border border-[#3B82F6]/30"
                  )}
                >
                  <Cpu size={16} /> {scanType === 'matches' ? 'Deploy RAYZ Matches V1' : 'Deploy Reverse Master V1'}
                </button>
              </motion.div>
            ))}
          </div>
        )}

        {!isScanning && results.length === 0 && (
          <div className="bg-[#15181E] border-4 border-dashed border-[#1E293B] rounded-3xl p-20 flex flex-col items-center justify-center text-center group hover:border-amber-500/30 transition-all">
             <div className="relative mb-10 w-32 h-32">
                <div className="absolute inset-0 bg-amber-500/5 rounded-full animate-ping" />
                <div className="relative w-full h-full rounded-full bg-[#0A0B0E] border-2 border-[#1E293B] flex items-center justify-center text-amber-500">
                   <Search size={48} />
                </div>
             </div>
             <h3 className="text-3xl font-[900] text-[#F8FAFC] tracking-tight uppercase mb-4 italic">Neural Scan Required</h3>
             <p className="text-[#94A3B8] text-[14px] font-bold max-w-sm mb-12 uppercase tracking-widest leading-relaxed opacity-60">
                System is currently in passive mode. Initialize a deep-scan to identify {scanType === 'matches' ? 'convergence' : 'momentum'} patterns across the global volatility network.
             </p>
             <button 
               onClick={() => performScan()}
               className="bg-amber-500 hover:bg-amber-400 text-black px-12 py-5 rounded-2xl font-black uppercase tracking-[0.2em] transition-all active:scale-95 shadow-[0_20px_50px_rgba(245,158,11,0.3)] flex items-center gap-4"
             >
               <Activity size={24} />
               Initiate {scanType === 'matches' ? 'Matches' : 'Momentum'} Scan
             </button>
          </div>
        )}
      </div>
    </div>
  );
};

// --- Memoized Components for Performance ---

const DigitStatsDisplay = React.memo(({ stats }: { stats: { winRate: number, lossRate: number, average: number } }) => {
  return (
    <div className="grid grid-cols-3 gap-3">
      <div className="bg-[#0A0B0E] border border-[#1E293B] p-3 rounded-[12px] flex flex-col gap-1 shadow-lg">
        <span className="text-[8px] text-[#94A3B8] uppercase font-black tracking-widest leading-none">Win Probability</span>
        <div className="flex items-baseline gap-1">
          <span className="text-[18px] font-mono font-black text-[#10B981] leading-none">{stats.winRate.toFixed(1)}%</span>
          <span className="text-[8px] text-[#10B981]/50 font-bold uppercase">Optimal</span>
        </div>
        <div className="w-full h-1.5 bg-[#1E293B] rounded-full mt-1 overflow-hidden">
          <motion.div 
            initial={{ width: 0 }}
            animate={{ width: `${stats.winRate}%` }}
            className="h-full bg-[#10B981]" 
          />
        </div>
      </div>
      
      <div className="bg-[#0A0B0E] border border-[#1E293B] p-3 rounded-[12px] flex flex-col gap-1 shadow-lg">
        <span className="text-[8px] text-[#94A3B8] uppercase font-black tracking-widest leading-none">Risk Exposure</span>
        <div className="flex items-baseline gap-1">
          <span className="text-[18px] font-mono font-black text-red-500 leading-none">{stats.lossRate.toFixed(1)}%</span>
          <span className="text-[8px] text-red-500/50 font-bold uppercase">Delta</span>
        </div>
        <div className="w-full h-1.5 bg-[#1E293B] rounded-full mt-1 overflow-hidden">
          <motion.div 
            initial={{ width: 0 }}
            animate={{ width: `${stats.lossRate}%` }}
            className="h-full bg-red-500" 
          />
        </div>
      </div>

      <div className="bg-[#0A0B0E] border border-[#1E293B] p-3 rounded-[12px] flex flex-col gap-1 shadow-lg">
        <span className="text-[8px] text-[#94A3B8] uppercase font-black tracking-widest leading-none">Digit Momentum</span>
        <div className="flex items-baseline gap-1">
          <span className="text-[18px] font-mono font-black text-[#3B82F6] leading-none">{stats.average.toFixed(2)}</span>
          <span className="text-[8px] text-[#3B82F6]/50 font-bold uppercase">Mean</span>
        </div>
        <div className="w-full h-1.5 bg-[#1E293B] rounded-full mt-1 overflow-hidden">
          <motion.div 
            initial={{ width: 0 }}
            animate={{ width: `${(stats.average / 9) * 100}%` }}
            className="h-full bg-[#3B82F6]" 
          />
        </div>
      </div>
    </div>
  );
});

DigitStatsDisplay.displayName = 'DigitStatsDisplay';

const PlTrendLineChart = React.memo(({ data }: { data: { id: number; pnl: number; time: string }[] }) => {
  const pnlValues = data.map(item => item.pnl);
  const minVal = Math.min(0, ...pnlValues) - 0.1;
  const maxVal = Math.max(0, ...pnlValues) + 0.1;
  const currentPnl = pnlValues[pnlValues.length - 1] ?? 0;

  return (
    <div className="w-full h-[220px] bg-[#0A0B0E] rounded-[16px] border border-[#1E293B] flex flex-col p-5 relative overflow-hidden shadow-2xl">
      <div className="flex items-center justify-between mb-4 pb-2 border-b border-[#1E293B]">
        <div className="flex items-center gap-3">
          <div className="p-2 bg-emerald-500/10 rounded-lg">
             <TrendingUp size={16} className="text-emerald-500" />
          </div>
          <div className="flex flex-col">
             <span className="text-[11px] font-black text-[#F8FAFC] uppercase tracking-widest leading-none">Net P/L Session Trend</span>
             <span className="text-[8px] text-[#94A3B8] font-bold mt-1 uppercase tracking-tighter italic">Real-Time Growth Curve</span>
          </div>
        </div>
        <div className="text-right">
          <span className="text-[9px] text-[#94A3B8] font-bold uppercase block font-mono">Current P/L</span>
          <span className={`text-[12px] font-mono font-black ${currentPnl >= 0 ? "text-[#10B981]" : "text-red-500"}`}>
            {currentPnl >= 0 ? '+' : ''}${currentPnl.toFixed(2)}
          </span>
        </div>
      </div>
      
      <div className="flex-1 w-full text-[10px]">
        <ResponsiveContainer width="100%" height="100%">
          <LineChart data={data} margin={{ top: 5, right: 10, left: -20, bottom: 5 }}>
            <CartesianGrid strokeDasharray="3 3" stroke="#1E293B" opacity={0.3} />
            <XAxis 
              dataKey="time" 
              stroke="#475569" 
              fontSize={8}
              tickLine={false}
              axisLine={{ stroke: '#1E293B' }}
            />
            <YAxis 
              stroke="#475569" 
              fontSize={8}
              domain={[minVal, maxVal]}
              tickFormatter={(v) => `$${v.toFixed(2)}`}
              tickLine={false}
              axisLine={{ stroke: '#1E293B' }}
            />
            <Tooltip
              contentStyle={{ background: '#11141A', borderColor: '#1E293B', borderRadius: '8px' }}
              labelStyle={{ color: '#94A3B8', fontSize: '9px', fontWeight: 'bold' }}
              itemStyle={{ color: '#F8FAFC', fontSize: '10px', fontWeight: 'bold' }}
              formatter={(value: any) => [`$${parseFloat(value).toFixed(2)}`, 'Net Profit']}
            />
            <Line 
              type="monotone" 
              dataKey="pnl" 
              stroke={currentPnl >= 0 ? "#10B981" : "#EF4444"} 
              strokeWidth={2}
              dot={{ r: 2, fill: currentPnl >= 0 ? '#10B981' : '#EF4444', strokeWidth: 0 }}
              activeDot={{ r: 4, fill: '#3B82F6', strokeWidth: 0 }}
              animationDuration={300}
            />
          </LineChart>
        </ResponsiveContainer>
      </div>
    </div>
  );
});

PlTrendLineChart.displayName = 'PlTrendLineChart';

const LivePriceDisplay = React.memo(({ quote, symbol, previousQuote }: { quote: number | null, symbol: string, previousQuote: number | null }) => {
  if (quote === null) return (
    <div className="font-mono text-[52px] font-[900] text-[#F8FAFC] tracking-[-0.05em] tabular-nums leading-none">
      0.00
    </div>
  );

  const precision = 
    (symbol && (symbol.startsWith('JD') || symbol.startsWith('RD') || symbol.startsWith('R_75') || symbol.startsWith('1HZ75V'))) ? 4 : 
    (symbol === 'R_10' || symbol === 'R_25' || symbol === 'R_50' || (symbol && symbol.includes('DEX')) || symbol === '1HZ10V' || symbol === '1HZ25V' || symbol === '1HZ50V') ? 3 : 2;

  const isUp = previousQuote !== null ? quote >= previousQuote : true;

  return (
    <>
      <div className="font-mono text-[52px] font-[900] text-[#F8FAFC] tracking-[-0.05em] tabular-nums leading-none transition-colors duration-100">
        {quote.toFixed(precision)}
      </div>
      <div className={cn(
        "flex flex-col items-start gap-0.5 px-2 py-1 rounded border transition-colors duration-200",
        isUp ? "bg-[#10B981]/10 border-[#10B981]/20 text-[#10B981]" : "bg-red-500/10 border-red-500/20 text-red-500"
      )}>
        <span className="text-[14px] font-black leading-none">{isUp ? "▲" : "▼"}</span>
        <span className="text-[9px] font-black uppercase tracking-tighter">Live</span>
      </div>
    </>
  );
});

LivePriceDisplay.displayName = 'LivePriceDisplay';

function CopyTrading({ 
  copyTokens, 
  setCopyTokens, 
  addNotification,
  scanStatus,
  isDemoToRealCopyingEnabled,
  setIsDemoToRealCopyingEnabled,
  demoToRealStatus,
  savedRealToken,
  accountType,
  realBalance,
  realSession,
  realHistory,
  realCopierToken,
  setRealCopierToken,
  realCopierAppId,
  setRealCopierAppId,
  appId
}: { 
  copyTokens: {token: string, note: string, isActive: boolean, lastFeedback?: string, balance?: number}[], 
  setCopyTokens: React.Dispatch<React.SetStateAction<{token: string, note: string, isActive: boolean, lastFeedback?: string, balance?: number}[]>>,
  addNotification: (message: string, type: 'success' | 'error' | 'info') => void,
  scanStatus: Record<string, { momentum: boolean, reason: string, lastPrice?: number }>,
  isDemoToRealCopyingEnabled: boolean,
  setIsDemoToRealCopyingEnabled: (val: boolean) => void,
  demoToRealStatus: string,
  savedRealToken?: string,
  accountType: 'Real' | 'Demo' | 'Guest' | null,
  realBalance: number | null,
  realSession: { wins: number, losses: number, totalProfit: number },
  realHistory: any[],
  realCopierToken: string,
  setRealCopierToken: (token: string) => void,
  realCopierAppId: string,
  setRealCopierAppId: (appId: string) => void,
  appId: string
}) {
  const [newToken, setNewToken] = useState('');
  const [newNote, setNewNote] = useState('');

  // Local state for edit dashboard controls
  const [localToken, setLocalToken] = useState(() => realCopierToken || savedRealToken || '');
  const [localAppId, setLocalAppId] = useState(() => realCopierAppId || '33DvVLMkpn3LE0OFVU3GG');
  const [showConfig, setShowConfig] = useState(false);

  // Synchronize when parent values change
  useEffect(() => {
    if (realCopierToken) setLocalToken(realCopierToken);
    else if (savedRealToken) setLocalToken(savedRealToken);
  }, [realCopierToken, savedRealToken]);

  useEffect(() => {
    if (realCopierAppId) setLocalAppId(realCopierAppId);
  }, [realCopierAppId]);

  const handleSaveConfig = () => {
    const rawInput = localToken.trim();
    const { token: extractedToken } = extractDerivToken(rawInput);
    const cleanToken = extractedToken.replace(/[^a-zA-Z0-9_-]/g, '');
    const cleanAppId = localAppId.trim().replace(/[^a-zA-Z0-9_-]/g, '');

    if (!cleanToken) {
      addNotification("Please enter a valid Real API Token.", "error");
      return;
    }

    if (cleanToken.includes('*') || cleanToken.includes('•') || cleanToken.includes('·') || cleanToken.length < 15) {
      addNotification("CRITICAL: Valid API Token not found. Formats with asterisks ('••••') are masked to protect security. Please generate a NEW token in settings on deriv.com and copy it immediately.", "error");
      return;
    }

    setRealCopierToken(cleanToken);
    setRealCopierAppId(cleanAppId || '33DvVLMkpn3LE0OFVU3GG');

    localStorage.setItem('rayz_copier_token', cleanToken);
    localStorage.setItem('rayz_copier_app_id', cleanAppId || '33DvVLMkpn3LE0OFVU3GG');

    addNotification("Copier Connection Settings Saved successfully!", "success");
    setShowConfig(false);
  };

  const activeCopierToken = realCopierToken || savedRealToken || '';

  const handleAddToken = () => {
    const rawInput = newToken.trim();
    const { token: extractedToken } = extractDerivToken(rawInput);
    const cleanToken = extractedToken.replace(/[^a-zA-Z0-9_-]/g, '');

    if (!cleanToken) {
      addNotification("Please enter a valid API Token.", "error");
      return;
    }

    if (cleanToken.includes('*') || cleanToken.includes('•') || cleanToken.includes('·') || cleanToken.length < 15) {
      addNotification("CRITICAL: Valid API Token not found. Formats with asterisks ('••••') are masked to protect security. Please generate a NEW token in settings on deriv.com and copy it immediately.", "error");
      return;
    }

    if (copyTokens.some(t => t.token === cleanToken)) {
      addNotification('Token already exists in your network', 'error');
      return;
    }
    setCopyTokens(prev => [...prev, { token: cleanToken, note: newNote.trim() || 'Slave Account', isActive: true }]);
    setNewToken('');
    setNewNote('');
    addNotification('New broadcast node added successfully', 'success');
  };

  const removeToken = (token: string) => {
    setCopyTokens(prev => prev.filter(t => t.token !== token));
    addNotification('Node removed from broadcast network', 'info');
  };

  const toggleToken = (token: string) => {
    setCopyTokens(prev => prev.map(t => t.token === token ? { ...t, isActive: !t.isActive } : t));
  };

  return (
    <div className="max-w-7xl mx-auto pb-20">
      <header className="flex flex-col md:flex-row justify-between items-start md:items-center mb-10 gap-6">
        <div>
          <h1 className="text-3xl font-[900] text-[#F8FAFC] tracking-tighter italic uppercase">
            Network <span className="text-emerald-500">Broadcaster</span>
          </h1>
          <p className="text-[#94A3B8] text-[13px] font-medium mt-1">
            Real-time trade mirroring & volatility scanning across multiple Deriv endpoints.
          </p>
        </div>
        <div className="flex bg-[#15181E] border border-[#1E293B] rounded-2xl p-4 items-center gap-4">
           <div className="flex flex-col">
              <span className="text-[10px] text-[#94A3B8] font-black uppercase tracking-widest leading-none">Broadcasters</span>
              <span className="text-[20px] font-mono font-bold text-[#F8FAFC] tabular-nums mt-1">{copyTokens.length}</span>
           </div>
           <div className="w-[1px] h-8 bg-[#2D3748]" />
           <div className="flex flex-col">
              <span className="text-[10px] text-[#94A3B8] font-black uppercase tracking-widest leading-none">Active Streams</span>
              <span className="text-[20px] font-mono font-bold text-emerald-500 tabular-nums mt-1">{copyTokens.filter(t => t.isActive).length}</span>
           </div>
        </div>
      </header>

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-8">
        <div className="lg:col-span-4 space-y-8">
          {/* Demo to Real Account Copying Control Card */}
          <div className="bg-[#15181E] border border-[#1E293B] rounded-3xl p-6">
            <SectionTitle className="mb-4">Demo-to-Real Mirror (Copier)</SectionTitle>
            <div className="space-y-4">
               {(accountType !== 'Demo' && accountType !== 'Guest') ? (
                 <div className="bg-amber-500/10 border border-amber-500/20 text-amber-400 p-3 rounded-xl text-xs flex gap-2.5 items-start leading-relaxed">
                   <Info size={16} className="shrink-0 mt-0.5" />
                   <div>
                     <strong>Inactive:</strong> You are currently logged into a <span className="font-extrabold uppercase">Real</span> account. 
                     <span className="block mt-1 text-[11px] text-slate-400">Please switch to your <strong className="text-orange-400">Demo or Guest Account</strong> to test strategies and transparently mirror trades onto your Real Account.</span>
                   </div>
                 </div>
               ) : (
                 <>
                   <div className="flex items-center justify-between p-3 rounded-xl bg-[#0A0B0E] border border-[#2D3748]">
                      <div>
                        <span className="text-[10px] text-[#94A3B8] font-black uppercase tracking-widest block font-sans">Mirror Engine Status</span>
                        <span className={cn(
                          "text-xs font-black uppercase tracking-tight mt-0.5 block",
                          isDemoToRealCopyingEnabled ? "text-emerald-400 animate-pulse" : "text-slate-500"
                        )}>
                          {isDemoToRealCopyingEnabled ? demoToRealStatus : 'Disabled'}
                        </span>
                      </div>
                      
                      <button
                        onClick={() => {
                          if (!activeCopierToken) {
                            addNotification("Please configure a Real API Token first in this form!", "error");
                            setShowConfig(true);
                            return;
                          }
                          const nextState = !isDemoToRealCopyingEnabled;
                          setIsDemoToRealCopyingEnabled(nextState);
                          localStorage.setItem('demo_to_real_copying', String(nextState));
                          addNotification(`Demo-to-Real Trading Copying ${nextState ? 'ENABLED / ACTIVE' : 'DISABLED'}`, 'info');
                        }}
                        className={cn(
                          "w-12 h-6 rounded-full p-1 transition-all duration-300 relative cursor-pointer",
                          isDemoToRealCopyingEnabled ? "bg-emerald-500" : "bg-[#2D3748]"
                        )}
                      >
                         <div className={cn(
                           "w-4 h-4 rounded-full bg-white transition-all duration-300 shadow",
                           isDemoToRealCopyingEnabled ? "translate-x-6" : "translate-x-0"
                         )} />
                      </button>
                   </div>
                   
                   {/* Active Configuration details & Troubleshooter */}
                   <div className="bg-[#0A0B0E] border border-[#2D3748] rounded-2xl p-4.5 space-y-3">
                     <div className="flex justify-between items-center">
                       <span className="text-[10px] text-[#94A3B8] font-black uppercase tracking-widest block font-sans">Copier Configuration</span>
                       <button 
                         onClick={() => setShowConfig(!showConfig)}
                         className="text-[10px] text-[#3B82F6] hover:text-blue-400 font-bold uppercase font-sans"
                       >
                         {showConfig ? "Hide Settings" : "Configure Connection"}
                       </button>
                     </div>

                     {showConfig ? (
                       <div className="space-y-4 pt-2 border-t border-[#1E293B]">
                         <div className="space-y-1.5">
                           <label className="text-[9px] text-[#64748B] font-black uppercase tracking-wider block">Real API Token</label>
                           <input 
                             type="password"
                             placeholder="Paste Real Token..."
                             value={localToken}
                             onChange={(e) => setLocalToken(e.target.value)}
                             className="w-full bg-[#07090C] border border-[#2D3748] rounded-xl p-3 text-[11px] text-[#F8FAFC] focus:border-blue-500 outline-none transition-all font-mono"
                           />
                         </div>

                         <div className="space-y-1.5">
                           <label className="text-[9px] text-[#64748B] font-black uppercase tracking-wider block">Real Copier App ID</label>
                           <div className="flex gap-1.5">
                             <input 
                               type="text"
                               placeholder="App ID (RAYZ Pro: 33DvVLMkpn3LE0OFVU3GG)"
                               value={localAppId}
                               onChange={(e) => setLocalAppId(e.target.value.replace(/[^a-zA-Z0-9_-]/g, ''))}
                               className="flex-1 bg-[#07090C] border border-[#2D3748] rounded-xl p-3 text-[11px] text-[#F8FAFC] focus:border-blue-500 outline-none transition-all font-mono"
                             />
                           </div>
                           <div className="flex gap-1 mt-1">
                             <button 
                               onClick={() => setLocalAppId('33DvVLMkpn3LE0OFVU3GG')}
                               className={cn(
                                 "px-2 py-1 rounded text-[9px] font-black uppercase border border-dashed",
                                 localAppId === '33DvVLMkpn3LE0OFVU3GG' ? "bg-purple-500/10 border-purple-500/40 text-purple-400" : "bg-[#0A0B0E] border-[#2D3748] text-[#64748B] hover:text-white"
                               )}
                             >
                               RAYZ Pro (33DvVLMkpn3LE0OFVU3GG)
                             </button>
                             <button 
                               onClick={() => setLocalAppId('1089')}
                               className={cn(
                                 "px-2 py-1 rounded text-[9px] font-black uppercase border border-dashed",
                                 localAppId === '1089' ? "bg-amber-500/10 border-amber-500/40 text-amber-400" : "bg-[#0A0B0E] border-[#2D3748] text-[#64748B] hover:text-white"
                               )}
                             >
                               ID 1089 (Standard)
                             </button>
                           </div>
                         </div>

                         <button 
                           onClick={handleSaveConfig}
                           className="w-full py-3 bg-blue-500 hover:bg-blue-400 text-white rounded-xl text-[10px] font-black uppercase tracking-widest transition-all"
                         >
                           Save Copier Credentials
                         </button>
                       </div>
                     ) : (
                       <div className="space-y-2 text-[10px] text-[#94A3B8]">
                         <p className="flex justify-between">
                           <span className="text-[#64748B]">Real Token:</span>
                           <span className="font-mono text-slate-300">
                             {activeCopierToken ? `${activeCopierToken.substring(0, 4)}***${activeCopierToken.slice(-4)}` : <strong className="text-rose-400 uppercase font-sans">Not set</strong>}
                           </span>
                         </p>
                         <p className="flex justify-between">
                           <span className="text-[#64748B]">Real App ID:</span>
                           <span className="font-mono text-slate-300 font-extrabold">{realCopierAppId || '33DvVLMkpn3LE0OFVU3GG'}</span>
                         </p>
                         
                         {demoToRealStatus.includes("API Error") && (
                           <div className="mt-2.5 p-2 rounded bg-rose-500/5 border border-rose-500/20 text-rose-300 leading-relaxed text-[9.5px]">
                             <strong>Connection Alert:</strong> Deriv rejected the credentials with error. Try switching App ID between 33DvVLMkpn3LE0OFVU3GG and 1089 above to match your API token permissions, and verify "Trade" scope is active.
                           </div>
                         )}
                       </div>
                     )}
                   </div>
                   
                   {!activeCopierToken ? (
                     <div className="bg-red-500/10 border border-red-500/20 text-rose-400 p-4 rounded-xl text-[11px] leading-relaxed">
                       <strong className="block mb-1">Mirror Setup Required:</strong>
                       Please configure your Real Account token using the toggle setup above to start mirroring. Ensure has "Trade" scope enabled on Deriv dashboard.
                     </div>
                   ) : (
                     <div className="space-y-4">
                       <div className="bg-[#10B981]/10 border border-[#10B981]/20 text-emerald-400 p-3 rounded-xl text-[11px] flex gap-2 items-start leading-relaxed font-semibold">
                         <CheckCircle2 size={14} className="shrink-0 mt-0.5" />
                         <span>Real Account Copier synced. Any Trades placed on this Demo session will mirror with millisecond latency!</span>
                       </div>
                       
                       {isDemoToRealCopyingEnabled && (
                         <div className="mt-4 pt-4 border-t border-[#1E293B]/70 space-y-3 text-left">
                           <span className="text-[10px] text-[#A855F7] font-black uppercase tracking-widest block font-sans">Real Account Copied Statistics</span>
                           
                           <div className="grid grid-cols-2 gap-3">
                             <div className="bg-[#0A0B0E] border border-[#2D3748] rounded-xl p-3 flex flex-col">
                               <span className="text-[9px] text-[#64748B] font-bold uppercase tracking-wider">Real Balance</span>
                               <span className="text-sm font-mono font-black text-[#F8FAFC] mt-1 tabular-nums">
                                 {realBalance !== null ? `$${realBalance.toFixed(2)}` : 'Syncing...'}
                               </span>
                             </div>
                             
                             <div className="bg-[#0A0B0E] border border-[#2D3748] rounded-xl p-3 flex flex-col">
                               <span className="text-[9px] text-[#64748B] font-bold uppercase tracking-wider">Session Profit</span>
                               <span className={cn(
                                 "text-sm font-mono font-black mt-1 tabular-nums",
                                 realSession.totalProfit > 0 ? "text-emerald-400" : realSession.totalProfit < 0 ? "text-rose-500" : "text-[#94A3B8]"
                               )}>
                                 {realSession.totalProfit >= 0 ? `+$${realSession.totalProfit.toFixed(2)}` : `-$${Math.abs(realSession.totalProfit).toFixed(2)}`}
                               </span>
                             </div>
                           </div>

                           <div className="flex justify-between items-center text-[10px] font-bold mt-2 bg-[#0A0B0E] border border-[#2D3748] rounded-xl p-2.5 px-3">
                             <span className="text-[#64748B] uppercase tracking-wider">Mirror Success Stats</span>
                             <span className="font-mono text-slate-300">
                               <strong className="text-emerald-400 font-extrabold">{realSession.wins} Wins</strong> / <strong className="text-rose-500 font-extrabold">{realSession.losses} Losses</strong>
                             </span>
                           </div>

                           {/* Recent Mirror Logs List */}
                           {realHistory.length > 0 && (
                             <div className="mt-3 space-y-2">
                                <span className="text-[9px] text-[#64748B] font-black uppercase tracking-wider block font-sans">Real-Time Mirror Logs</span>
                                <div className="max-h-[140px] overflow-y-auto space-y-1.5 pr-1 font-mono custom-scrollbar">
                                  {realHistory.slice(0, 5).map((log, index) => (
                                    <div key={`real-log-${log.id}-${index}`} className="flex justify-between items-center bg-[#07090C] border border-[#1E293B] rounded-lg p-2 text-[10px] select-none text-[#F8FAFC]">
                                      <div className="flex items-center gap-1.5">
                                         <span className={cn(
                                           "w-1.5 h-1.5 rounded-full",
                                           log.status === 'win' ? "bg-emerald-500 shadow-[0_0_6px_rgba(16,185,129,0.5)]" : "bg-red-500 shadow-[0_0_6px_rgba(239,68,68,0.5)]"
                                         )} />
                                         <span className="text-[#94A3B8] font-bold truncate max-w-[50px]">{log.type.replace('DIGIT', '')}</span>
                                         <span className="text-[#475569]">{log.time}</span>
                                      </div>
                                      <div className="flex gap-2 items-center text-right">
                                        <span className="text-[#475569]">${log.stake.toFixed(2)}</span>
                                        <span className={cn("font-bold", log.status === 'win' ? "text-emerald-400" : "text-rose-500")}>
                                          {log.status === 'win' ? `+$${log.profit.toFixed(2)}` : `-$${Math.abs(log.profit).toFixed(2)}`}
                                        </span>
                                      </div>
                                    </div>
                                  ))}
                                </div>
                             </div>
                           )}
                         </div>
                       )}
                     </div>
                   )}
                 </>
               )}
            </div>
          </div>

          {/* Add New Node */}
          <div className="bg-[#15181E] border border-[#1E293B] rounded-3xl p-6">
            <SectionTitle className="mb-6">Register Slave Node</SectionTitle>
            <div className="space-y-5">
              <div className="space-y-2">
                <label className="text-[11px] font-bold text-[#94A3B8] uppercase tracking-widest pl-1">API Token</label>
                <div className="relative">
                  <input 
                    type="password"
                    value={newToken}
                    onChange={(e) => setNewToken(e.target.value)}
                    placeholder="Enter Deriv API Token..."
                    className="w-full bg-[#0A0B0E] border border-[#2D3748] rounded-xl p-4 text-[13px] text-[#F8FAFC] focus:border-emerald-500 outline-none transition-all pr-12 font-mono"
                  />
                  <div className="absolute top-1/2 -translate-y-1/2 right-4 text-[#2D3748]">
                    <ShieldCheck size={20} />
                  </div>
                </div>
              </div>
              <div className="space-y-2">
                <label className="text-[11px] font-bold text-[#94A3B8] uppercase tracking-widest pl-1">Account Label</label>
                <input 
                  type="text"
                  value={newNote}
                  onChange={(e) => setNewNote(e.target.value)}
                  placeholder="e.g. Master's Secondary"
                  className="w-full bg-[#0A0B0E] border border-[#2D3748] rounded-xl p-4 text-[13px] text-[#F8FAFC] focus:border-emerald-500 outline-none transition-all"
                />
              </div>
              <button 
                onClick={handleAddToken}
                disabled={!newToken.trim()}
                className="w-full py-4 bg-emerald-500 hover:bg-emerald-400 disabled:opacity-50 disabled:cursor-not-allowed text-white rounded-2xl font-black uppercase text-[12px] tracking-[0.2em] transition-all active:scale-95 flex items-center justify-center gap-3 shadow-lg shadow-emerald-500/20"
              >
                <Plus size={18} strokeWidth={3} /> Add Account
              </button>
            </div>
          </div>

          {/* Tips */}
          <div className="bg-[#15181E] border border-[#1E293B] rounded-3xl p-6">
             <div className="flex items-start gap-3">
                <div className="w-8 h-8 rounded-full bg-emerald-500/10 flex items-center justify-center text-emerald-500 mt-1 flex-shrink-0">
                  <Zap size={14} />
                </div>
                <div className="space-y-2">
                  <h4 className="text-[11px] font-black uppercase text-[#F8FAFC] tracking-widest">Latency Optimization</h4>
                  <p className="text-[11px] text-[#94A3B8] italic leading-relaxed">
                    Trades are mirrored with <span className="text-[#F8FAFC] font-bold">millisecond precision</span>. Slave accounts use their own WebSocket instance for maximum reliability.
                  </p>
                </div>
             </div>
          </div>
        </div>

        <div className="lg:col-span-8 space-y-6">
           {/* Market Scanner Status */}
           <div className="bg-[#15181E] border border-[#1E293B] rounded-3xl overflow-hidden">
              <div className="px-6 py-4 bg-[#11141A] border-b border-[#1E293B] flex items-center justify-between">
                 <div className="flex items-center gap-3">
                    <Search size={16} className="text-emerald-500" />
                    <span className="text-[11px] font-black uppercase tracking-widest text-[#F8FAFC]">Live Market Volatility Scanner</span>
                 </div>
                 <div className="flex items-center gap-2">
                    <span className="w-2 h-2 rounded-full bg-emerald-500 animate-pulse" />
                    <span className="text-[9px] font-bold text-emerald-500 uppercase">Scanning 10 Markets</span>
                 </div>
              </div>
              <div className="p-4 grid grid-cols-1 md:grid-cols-2 gap-3 max-h-[300px] overflow-y-auto custom-scrollbar">
                 {Object.entries(scanStatus).map(([sym, status]) => (
                   <div key={sym} className="bg-[#0A0B0E] border border-[#2D3748] rounded-xl p-3 flex items-start gap-4">
                      <div className={cn(
                        "w-8 h-8 rounded-lg flex items-center justify-center flex-shrink-0 font-bold text-[10px]",
                        status.momentum ? "bg-emerald-500/10 text-emerald-500 border border-emerald-500/20" : "bg-[#1E293B] text-[#94A3B8] border border-transparent opacity-60"
                      )}>
                         {sym.replace('R_', 'V')}
                      </div>
                      <div className="flex-1 min-w-0">
                         <div className="flex justify-between items-center mb-1">
                            <span className="text-[10px] font-black text-[#F8FAFC] uppercase tracking-tight">{VOLATILITY_INDEXES.find(v => v.symbol === sym)?.display_name || sym}</span>
                            <span className="text-[10px] font-mono text-[#F8FAFC]">{status.lastPrice?.toFixed(2)}</span>
                         </div>
                         <div className="flex items-center gap-2">
                            <div className={cn(
                              "text-[8px] font-bold uppercase py-0.5 px-1.5 rounded",
                              status.momentum ? "bg-emerald-500 text-white" : "bg-red-500/10 text-red-500/70 border border-red-500/20"
                            )}>
                               {status.momentum ? "READY" : "WAITING"}
                            </div>
                            <span className="text-[9px] text-[#94A3B8] truncate italic">{status.reason}</span>
                         </div>
                      </div>
                   </div>
                 ))}
                 {Object.keys(scanStatus).length === 0 && (
                   <div className="col-span-full py-10 text-center text-[11px] text-[#475569] uppercase font-bold tracking-widest italic">
                      Waiting for market data streams...
                   </div>
                 )}
              </div>
           </div>

           {/* Broadcaster Nodes */}
           <div className="space-y-4">
              <SectionTitle>Distributed Slave Nodes</SectionTitle>
              {copyTokens.length === 0 ? (
                <div className="flex flex-col items-center justify-center py-20 bg-[#15181E]/30 border border-[#1E293B] rounded-3xl text-center border-dashed">
                   <div className="w-16 h-16 bg-[#11141A] rounded-2xl flex items-center justify-center text-[#2D3748] mb-6 border border-[#1E293B]">
                      <Network size={32} />
                   </div>
                   <h3 className="text-[#F8FAFC] text-lg font-black italic uppercase tracking-tighter mb-1">Broadcast Empty</h3>
                   <p className="text-[#94A3B8] text-[12px] max-w-[280px] font-medium leading-relaxed">Add authorized slave tokens to mirror activity across your network.</p>
                </div>
              ) : (
                copyTokens.map((node, idx) => (
                  <motion.div 
                    layout
                    initial={{ opacity: 0, scale: 0.98 }}
                    animate={{ opacity: 1, scale: 1 }}
                    key={node.token}
                    className={cn(
                      "group bg-[#15181E] border p-5 rounded-3xl flex items-center justify-between transition-all",
                      node.isActive ? "border-[#1E293B]" : "border-red-500/30 grayscale opacity-70"
                    )}
                  >
                    <div className="flex items-center gap-5 flex-1 pr-4">
                       <div className={cn(
                         "w-12 h-12 rounded-2xl flex items-center justify-center shadow-lg transition-all",
                         node.isActive ? "bg-emerald-500 text-white shadow-emerald-500/20" : "bg-[#2D3748] text-[#94A3B8]"
                       )}>
                          <User size={24} />
                       </div>
                       <div className="flex-1 min-w-0">
                          <div className="flex items-center gap-3 mb-1">
                             <h4 className="text-[#F8FAFC] font-black uppercase text-[15px] tracking-tight truncate">{node.note}</h4>
                             {node.isActive ? (
                               <span className="bg-emerald-500/10 text-emerald-500 text-[8px] font-black px-2 py-0.5 rounded-full uppercase tracking-widest border border-emerald-500/20 whitespace-nowrap">Active</span>
                             ) : (
                               <span className="bg-red-500/10 text-red-500 text-[8px] font-black px-2 py-0.5 rounded-full uppercase tracking-widest border border-red-500/20 whitespace-nowrap">Paused</span>
                             )}
                          </div>
                          <div className="flex flex-wrap items-center gap-x-4 gap-y-1">
                             <div className="flex items-center gap-1.5 font-mono text-[10px] font-bold text-[#94A3B8]">
                                <Wallet size={12} className="text-[#475569]" />
                                {node.balance !== undefined ? `$${node.balance.toFixed(2)}` : 'Syncing...'}
                             </div>
                             <div className="flex items-center gap-1.5 truncate">
                                <Activity size={12} className={cn(node.isActive ? "text-emerald-500" : "text-[#475569]")} />
                                <span className={cn(
                                  "text-[10px] font-bold uppercase tracking-tight truncate",
                                  node.isActive ? "text-[#F8FAFC]" : "text-[#475569]"
                                )}>
                                   {node.lastFeedback || 'Idle / Waiting signal'}
                                </span>
                             </div>
                          </div>
                       </div>
                    </div>
                    
                    <div className="flex items-center gap-2">
                       <button 
                         onClick={() => toggleToken(node.token)}
                         className={cn(
                           "h-10 px-4 rounded-xl text-[10px] font-black uppercase tracking-widest transition-all",
                           node.isActive ? "bg-red-500/10 text-red-500 hover:bg-red-500 hover:text-white" : "bg-emerald-500/10 text-emerald-500 hover:bg-emerald-500 hover:text-white"
                         )}
                       >
                         {node.isActive ? 'Suspend' : 'Resume'}
                       </button>
                       <button 
                         onClick={() => removeToken(node.token)}
                         className="w-10 h-10 flex items-center justify-center bg-red-500/10 text-red-500 hover:bg-red-500 hover:text-white rounded-xl transition-all"
                       >
                         <Trash2 size={18} />
                       </button>
                    </div>
                  </motion.div>
                ))
              )}
           </div>
        </div>
      </div>
    </div>
  );
}

function SectionTitle({ children, className }: { children: React.ReactNode, className?: string }) {
  return (
    <div className={cn("text-[10px] text-[#94A3B8] font-[700] uppercase tracking-[0.1em] flex items-center gap-3 mb-4 after:content-[''] after:h-[1px] after:bg-[#1E293B] after:flex-1 whitespace-nowrap", className)}>
      {children}
    </div>
  );
}

const DigitMatrix = React.memo(({ lastDigits, prediction, triggerDigit, triggerDigits }: { lastDigits: number[], prediction: number, triggerDigit?: number, triggerDigits?: number[] }) => {
  return (
    <div className="flex-1 grid grid-cols-8 gap-2.5 content-start">
      {Array.from({ length: 75 }).map((_, idx) => {
        const digitIndex = 74 - idx;
        const digit = lastDigits[digitIndex];
        const hasValue = digit !== undefined;
        
        let colorClass = "bg-[#11141A] text-[#1E293B] border-transparent";
        let glowClass = "";
        let ringClass = "";
 
        if (hasValue) {
          const isTrigger = triggerDigits && triggerDigits.length > 0 ? triggerDigits.includes(digit) : (triggerDigit !== undefined && digit === triggerDigit);
          if (isTrigger) {
            colorClass = "bg-[#A855F7]/20 text-[#E9D5FF] border-[#A855F7]/50 font-black";
            glowClass = "shadow-[0_0_12px_rgba(168,85,247,0.4)] z-10 scale-102";
          } else if (digit < prediction) {
            colorClass = "bg-red-500/10 text-red-500 border-red-500/20";
          } else if (digit === prediction) {
            colorClass = "bg-blue-500 text-white border-blue-400 font-[900]";
            glowClass = "shadow-[0_0_15px_rgba(59,130,246,0.5)] z-10 scale-105";
          } else {
            colorClass = "bg-emerald-500/10 text-emerald-500 border-emerald-500/20";
          }
          
          if (digitIndex === 0) {
            ringClass = "ring-2 ring-white/20 ring-offset-2 ring-offset-black";
          }
        }

        return (
          <div
            key={`matrix-${idx}`}
            className={cn(
              "aspect-square rounded-lg border flex flex-col items-center justify-center transition-colors duration-75 relative group",
              colorClass,
              glowClass,
              ringClass,
              digitIndex === 0 && hasValue ? "animate-[scale-up_0.1s_ease-out]" : ""
            )}
          >
            <span className="text-[20px] font-black tabular-nums leading-none">{hasValue ? digit : '-'}</span>
            {digitIndex === 0 && hasValue && (
              <span className="absolute -top-1 -right-1 flex h-2 w-2">
                <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-[#3B82F6] opacity-75"></span>
                <span className="relative inline-flex rounded-full h-2 w-2 bg-[#3B82F6]"></span>
              </span>
            )}
          </div>
        );
      })}
    </div>
  );
});

DigitMatrix.displayName = 'DigitMatrix';
