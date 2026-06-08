import React, { useState, useMemo, useEffect } from 'react';
import { 
  Calculator, 
  TrendingUp, 
  DollarSign, 
  Calendar, 
  ShieldAlert, 
  Info, 
  RefreshCw, 
  Sparkles, 
  ArrowRight,
  TrendingDown,
  Percent,
  CheckCircle2,
  ChevronDown,
  ChevronUp
} from 'lucide-react';

interface TotalProfitsCalculatorProps {
  currentBalance: number;
  initialBalance: number;
}

export function TotalProfitsCalculator({ currentBalance, initialBalance }: TotalProfitsCalculatorProps) {
  const [activeTab, setActiveTab] = useState<'compounding' | 'martingale'>('compounding');
  
  // --- COMPOUNDING CALCULATOR STATES ---
  const [startPrincipal, setStartPrincipal] = useState<number>(currentBalance || 100);
  const [targetGrowthPct, setTargetGrowthPct] = useState<number>(5);
  const [cycles, setCycles] = useState<number>(30);
  const [reinvestPct, setReinvestPct] = useState<number>(100);
  const [customCompoundLogOpen, setCustomCompoundLogOpen] = useState(false);

  // --- MARTINGALE CALCULATOR STATES ---
  const [martingaleBaseStake, setMartingaleBaseStake] = useState<number>(0.35);
  const [martingaleMultiplier, setMartingaleMultiplier] = useState<number>(2.1);
  const [maxLossCount, setMaxLossCount] = useState<number>(7);
  const [payoutRate, setPayoutRate] = useState<number>(95); // default to 95% payout for Even/Odd
  const [payoutPreset, setPayoutPreset] = useState<string>('evenodd');

  // Preset Payout Percentages and Recommend Multipliers for Contract Types
  const handlePresetChange = (preset: string) => {
    setPayoutPreset(preset);
    if (preset === 'differs') {
      setPayoutRate(9.8); // Differs pays ~9.8% of stake net profit
      setMartingaleMultiplier(11.5); // Requires massive multiplier because of tiny payout
    } else if (preset === 'evenodd') {
      setPayoutRate(95.0); // Even/Odd pays ~95%
      setMartingaleMultiplier(2.1); 
    } else if (preset === 'over3under6') {
      setPayoutRate(57.0); // Over 3 / Under 6 pays ~57% net profit
      setMartingaleMultiplier(2.8); 
    } else if (preset === 'over2under7') {
      setPayoutRate(39.0); // Over 2 / Under 7 pays ~39% net profit
      setMartingaleMultiplier(3.6); 
    } else if (preset === 'over5under4') {
      setPayoutRate(144.0); // Over 5 / Under 4 pays ~144% net profit
      setMartingaleMultiplier(1.75); 
    } else if (preset === 'matches') {
      setPayoutRate(810.0); // Matches pays ~810%
      setMartingaleMultiplier(1.15); 
    }
  };

  // Sync state principal with live balance
  const syncWithLiveBalance = () => {
    if (currentBalance && currentBalance > 0) {
      setStartPrincipal(Number(currentBalance.toFixed(2)));
    }
  };

  // Auto-sync start capital with account balance prop as requested
  useEffect(() => {
    if (currentBalance && currentBalance > 0) {
      setStartPrincipal(Number(currentBalance.toFixed(2)));
    }
  }, [currentBalance]);

  // Sync martingale stake input with standard minimum
  const resetMartingaleDefaults = () => {
    setMartingaleBaseStake(0.35);
    setMartingaleMultiplier(2.1);
    setMaxLossCount(7);
    handlePresetChange('evenodd');
  };

  // --- CALCULATE COMPOUNDING RESULTS ---
  const compoundingData = useMemo(() => {
    let current = startPrincipal;
    const history: Array<{ cycle: number; start: number; profit: number; ending: number; pocketed: number; accumulatedProfit: number }> = [];
    let cumulativePocketed = 0;
    let accumulatedRealProfit = 0;

    for (let i = 1; i <= cycles; i++) {
      const dailyGrossProfit = current * (targetGrowthPct / 100);
      const reinvested = dailyGrossProfit * (reinvestPct / 100);
      const pocketed = dailyGrossProfit - reinvested;
      
      const startVal = current;
      current += reinvested;
      cumulativePocketed += pocketed;
      accumulatedRealProfit += dailyGrossProfit;

      history.push({
        cycle: i,
        start: Number(startVal.toFixed(2)),
        profit: Number(dailyGrossProfit.toFixed(2)),
        pocketed: Number(pocketed.toFixed(2)),
        ending: Number(current.toFixed(2)),
        accumulatedProfit: Number(accumulatedRealProfit.toFixed(2))
      });
    }

    return {
      finalBalance: Number(current.toFixed(2)),
      totalPocketed: Number(cumulativePocketed.toFixed(2)),
      totalProfitGained: Number(accumulatedRealProfit.toFixed(2)),
      netGrowthPct: Number(((current + cumulativePocketed - startPrincipal) / startPrincipal * 100).toFixed(1)),
      history
    };
  }, [startPrincipal, targetGrowthPct, cycles, reinvestPct]);

  // --- CALCULATE MARTINGALE STEPS ---
  const martingaleData = useMemo(() => {
    const steps: Array<{ step: number; stake: number; cumulativeStake: number; expectedPayoutUnits: number; profitOnWin: number }> = [];
    let cumulative = 0;
    
    const payoutMultiplier = 1 + (payoutRate / 100);

    for (let i = 1; i <= maxLossCount; i++) {
      let stake = martingaleBaseStake;
      if (i > 1) {
        // Sequentially multiply previous level's stake to matches trading server mechanics precisely
        stake = Number((steps[i - 2].stake * martingaleMultiplier).toFixed(2));
      }
      
      // Enforce the brokerage hard minimum stake of $0.35
      if (stake < 0.35) {
        stake = 0.35;
      }
      
      cumulative = Number((cumulative + stake).toFixed(2));
      
      const rawPayout = stake * payoutMultiplier;
      const profitOnWin = Number((rawPayout - cumulative).toFixed(2));

      steps.push({
        step: i,
        stake,
        cumulativeStake: cumulative,
        expectedPayoutUnits: Number(rawPayout.toFixed(2)),
        profitOnWin
      });
    }

    const totalRequiredCapital = cumulative;
    const isSufficientBalance = currentBalance >= totalRequiredCapital;

    return {
      steps,
      totalRequiredCapital,
      isSufficientBalance
    };
  }, [martingaleBaseStake, martingaleMultiplier, maxLossCount, payoutRate, currentBalance]);

  // SVG Area Chart points logic for Compounding curve
  const svgPathData = useMemo(() => {
    if (compoundingData.history.length === 0) return '';
    const width = 450;
    const height = 120;
    const maxVal = Math.max(...compoundingData.history.map(d => d.ending), startPrincipal * 1.1);
    const minVal = startPrincipal;
    const valRange = maxVal - minVal || 1;

    const points = compoundingData.history.map((d, index) => {
      const divisor = compoundingData.history.length - 1 || 1;
      const x = (index / divisor) * (width - 20) + 10;
      const y = height - ((d.ending - minVal) / valRange) * (height - 30) - 15;
      return `${x},${y}`;
    });

    return {
      line: `M ${points.join(' L ')}`,
      area: `M 10,${height - 5} L ${points.join(' L ')} L ${width - 10},${height - 5} Z`
    };
  }, [compoundingData, startPrincipal]);

  return (
    <div className="bg-[#111317] border border-[#1E293B] rounded-[16px] overflow-hidden shadow-[0_4px_30px_rgba(0,0,0,0.5)] flex flex-col select-none">
      {/* Header Widget */}
      <div className="bg-[#15181E] px-4 py-3 border-b border-[#1E293B] flex items-center justify-between">
        <div className="flex items-center gap-2">
          <div className="p-1.5 rounded-lg bg-blue-500/10 text-blue-400 border border-blue-500/20">
            <Calculator size={16} />
          </div>
          <div>
            <h3 className="text-[13px] font-black uppercase tracking-wider text-slate-100 flex items-center gap-1.5">
              Intelligence Profit Center
              <span className="text-[9px] bg-emerald-500/10 text-emerald-400 border border-[#10B981]/20 px-1.5 py-0.5 rounded font-mono font-black">
                PRO ACTIVE
              </span>
            </h3>
            <p className="text-[10px] text-[#64748B] font-semibold">Simulate compounding targets and secure risk profiles</p>
          </div>
        </div>
      </div>

      {/* Tabs */}
      <div className="flex border-b border-[#1E293B] bg-[#0C0E12] p-1 gap-1">
        <button
          onClick={() => setActiveTab('compounding')}
          className={`flex-1 py-2 text-center text-[11px] font-extrabold uppercase tracking-widest rounded-lg flex items-center justify-center gap-2 transition-all cursor-pointer ${
            activeTab === 'compounding'
              ? 'bg-[#15181E] text-blue-400 border border-blue-500/10 shadow-[0_2px_8px_rgba(0,0,0,0.3)]'
              : 'text-[#64748B] hover:text-[#94A3B8] hover:bg-white/5'
          }`}
        >
          <TrendingUp size={13} />
          Compounding Forecaster
        </button>
        <button
          onClick={() => setActiveTab('martingale')}
          className={`flex-1 py-2 text-center text-[11px] font-extrabold uppercase tracking-widest rounded-lg flex items-center justify-center gap-2 transition-all cursor-pointer ${
            activeTab === 'martingale'
              ? 'bg-[#15181E] text-blue-400 border border-blue-500/10 shadow-[0_2px_8px_rgba(0,0,0,0.3)]'
              : 'text-[#64748B] hover:text-[#94A3B8] hover:bg-white/5'
          }`}
        >
          <ShieldAlert size={13} />
          Martingale Risk Estimator
        </button>
      </div>

      {/* Body content */}
      <div className="p-4 flex-1">
        {activeTab === 'compounding' ? (
          <div className="space-y-4">
            {/* Input Dashboard */}
            <div className="grid grid-cols-2 gap-3">
              {/* Principal Input */}
              <div className="space-y-1.5">
                <div className="flex justify-between items-center">
                  <label className="text-[10px] text-[#94A3B8] uppercase font-black tracking-wider flex items-center gap-1">
                    <DollarSign size={10} className="text-[#3B82F6]" /> Starting Capital
                  </label>
                  <button 
                    onClick={syncWithLiveBalance}
                    className="text-[8px] bg-blue-500/10 hover:bg-blue-500/20 text-blue-400 border border-blue-500/20 px-1 py-0.2 rounded font-black uppercase transition-colors"
                  >
                    Sync Live (${currentBalance?.toFixed(2) || '0.00'})
                  </button>
                </div>
                <div className="flex items-center bg-[#0C0E12] border border-[#1E293B] rounded-lg p-1.5 focus-within:border-blue-500/50">
                  <span className="text-[#64748B] text-[12px] pl-1 font-mono font-bold">$</span>
                  <input
                    type="number"
                    value={startPrincipal}
                    onChange={(e) => setStartPrincipal(Math.max(1, Number(e.target.value)))}
                    className="w-full bg-transparent border-0 outline-none text-[#F8FAFC] text-[13px] font-mono leading-none pl-1"
                  />
                </div>
              </div>

              {/* Target Growth % Input */}
              <div className="space-y-1.5">
                <div className="flex justify-between items-center">
                  <label className="text-[10px] text-[#94A3B8] uppercase font-black tracking-wider flex items-center gap-1">
                    <Percent size={10} className="text-emerald-400" /> Daily Target %
                  </label>
                  <span className="text-[10px] text-emerald-400 font-mono font-bold">{targetGrowthPct}%</span>
                </div>
                <div className="flex items-center gap-2">
                  <input
                    type="range"
                    min="1"
                    max="50"
                    step="0.5"
                    value={targetGrowthPct}
                    onChange={(e) => setTargetGrowthPct(Number(e.target.value))}
                    className="w-full h-1 bg-[#1E293B] rounded-lg appearance-none cursor-pointer accent-blue-500"
                  />
                </div>
              </div>

              {/* compounding periods slider */}
              <div className="space-y-1.5">
                <div className="flex justify-between items-center">
                  <label className="text-[10px] text-[#94A3B8] uppercase font-black tracking-wider flex items-center gap-1">
                    <Calendar size={10} className="text-[#3B82F6]" /> Active Periods
                  </label>
                  <span className="text-[10px] text-blue-400 font-mono font-bold">{cycles} sessions</span>
                </div>
                <input
                  type="range"
                  min="5"
                  max="90"
                  step="1"
                  value={cycles}
                  onChange={(e) => setCycles(Number(e.target.value))}
                  className="w-full h-1 bg-[#1E293B] rounded-lg appearance-none cursor-pointer accent-blue-500"
                />
              </div>

              {/* Reinvest Percentage Slider */}
              <div className="space-y-1.5">
                <div className="flex justify-between items-center">
                  <label className="text-[10px] text-[#94A3B8] uppercase font-black tracking-wider flex items-center gap-1">
                    <RefreshCw size={10} className="text-purple-400" /> Compound Ratio
                  </label>
                  <span className="text-[10px] text-purple-400 font-mono font-bold">{reinvestPct}%</span>
                </div>
                <input
                  type="range"
                  min="10"
                  max="100"
                  step="5"
                  value={reinvestPct}
                  onChange={(e) => setReinvestPct(Number(e.target.value))}
                  className="w-full h-1 bg-[#1E293B] rounded-lg appearance-none cursor-pointer accent-purple-500"
                />
              </div>
            </div>

            {/* Target Output Summary */}
            <div className="grid grid-cols-3 gap-2 bg-[#0C0E12] border border-[#1E293B]/60 p-3 rounded-xl">
              <div className="text-center rounded-lg bg-[#15181E]/40 p-1.5">
                <div className="text-[8px] text-[#94A3B8] uppercase font-black tracking-tight mb-1">Target End</div>
                <div className="text-[13px] font-black font-mono text-emerald-400">
                  ${compoundingData.finalBalance.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                </div>
              </div>
              <div className="text-center rounded-lg bg-[#15181E]/40 p-1.5">
                <div className="text-[8px] text-[#94A3B8] uppercase font-black tracking-tight mb-1">Total Profits</div>
                <div className="text-[13px] font-black font-mono text-blue-400">
                  +${compoundingData.totalProfitGained.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                </div>
              </div>
              <div className="text-center rounded-lg bg-[#15181E]/40 p-1.5">
                <div className="text-[8px] text-[#94A3B8] uppercase font-black tracking-tight mb-1">Total Growth</div>
                <div className="text-[13px] font-black font-mono text-purple-400">
                  +{compoundingData.netGrowthPct}%
                </div>
              </div>
            </div>

            {/* Spark Area Chart */}
            <div className="bg-[#0C0E12]/80 border border-[#1E293B] p-2 rounded-xl relative overflow-hidden h-[120px] flex flex-col justify-between">
              <div className="absolute top-2 left-2 z-10 flex items-center gap-1 pointer-events-none">
                <span className="w-1.5 h-1.5 rounded-full bg-emerald-400 inline-block animate-ping" />
                <span className="text-[8px] text-slate-400 font-extrabold uppercase tracking-widest">Compounding Growth Curve</span>
              </div>
              
              <div className="absolute top-2 right-2 text-[9px] font-mono text-slate-500 pointer-events-none text-right">
                Peak: ${compoundingData.finalBalance.toFixed(0)}<br/>
                Start: ${startPrincipal.toFixed(0)}
              </div>

              {/* Mini SVG Chart */}
              <div className="w-full h-[100px] mt-4 relative">
                <svg viewBox="0 0 450 120" className="w-full h-full" preserveAspectRatio="none">
                  <defs>
                    <linearGradient id="chartGrad" x1="0" y1="0" x2="0" y2="1">
                      <stop offset="0%" stopColor="#10B981" stopOpacity="0.25" />
                      <stop offset="100%" stopColor="#10B981" stopOpacity="0.00" />
                    </linearGradient>
                  </defs>
                  
                  {/* Grid Lines */}
                  <line x1="10" y1="30" x2="440" y2="30" stroke="#1E293B" strokeWidth="0.5" strokeDasharray="2,2" />
                  <line x1="10" y1="60" x2="440" y2="60" stroke="#1E293B" strokeWidth="0.5" strokeDasharray="2,2" />
                  <line x1="10" y1="90" x2="440" y2="90" stroke="#1E293B" strokeWidth="0.5" strokeDasharray="2,2" />

                  {/* Area */}
                  {svgPathData && (
                    <path 
                      d={svgPathData.area} 
                      fill="url(#chartGrad)" 
                    />
                  )}

                  {/* Line */}
                  {svgPathData && (
                    <path 
                      d={svgPathData.line} 
                      fill="none" 
                      stroke="#10B981" 
                      strokeWidth="2.5" 
                      strokeLinecap="round"
                    />
                  )}

                  {/* Interactive node spots at key intervals */}
                  {compoundingData.history.length > 0 && [0, Math.floor(cycles / 2), cycles - 1].map((idx) => {
                    if (idx < 0 || idx >= compoundingData.history.length) return null;
                    const val = compoundingData.history[idx];
                    const x = (idx / (compoundingData.history.length - 1)) * 430 + 10;
                    const maxVal = Math.max(...compoundingData.history.map(d => d.ending), startPrincipal * 1.1);
                    const minVal = startPrincipal;
                    const valRange = maxVal - minVal || 1;
                    const y = 120 - ((val.ending - minVal) / valRange) * 90 - 15;
                    return (
                      <g key={idx} className="group/dot">
                        <circle cx={x} cy={y} r="5" fill="#0C0E12" stroke="#10B981" strokeWidth="2" className="transition-all hover:scale-150 duration-200" />
                        <text x={x} y={y - 10} className="text-[8px] font-mono font-bold fill-slate-300 text-center" textAnchor="middle">
                          P{val.cycle}: ${val.ending.toFixed(0)}
                        </text>
                      </g>
                    );
                  })}
                </svg>
              </div>
            </div>

            {/* Reinvestment insights */}
            {reinvestPct < 100 && (
              <div className="p-2 border border-purple-500/10 bg-purple-500/5 rounded-lg flex items-start gap-2">
                <Info size={12} className="text-purple-400 mt-0.5" />
                <div className="text-[9px] text-[#94A3B8]">
                  Pocketing <span className="text-purple-400 font-bold">{100 - reinvestPct}%</span> of profits each session! You have pocketed <span className="text-emerald-400 font-bold">${compoundingData.totalPocketed}</span> in physical dividends while maintaining compound growth.
                </div>
              </div>
            )}

            {/* Expandable Step Details */}
            <div className="border-t border-[#1E293B] pt-2">
              <button
                onClick={() => setCustomCompoundLogOpen(!customCompoundLogOpen)}
                className="w-full flex justify-between items-center text-[9px] text-slate-400 uppercase font-extrabold tracking-widest hover:text-slate-200 transition-colors py-1 cursor-pointer"
              >
                <span>View Session-by-Session Path Log</span>
                {customCompoundLogOpen ? <ChevronUp size={11} /> : <ChevronDown size={11} />}
              </button>

              {customCompoundLogOpen && (
                <div className="mt-2 text-left max-h-[140px] overflow-y-auto border border-[#1E293B] rounded-lg bg-[#0C0E12] custom-scrollbar text-[10px] divide-y divide-[#1E293B]">
                  {compoundingData.history.map((h) => (
                    <div key={h.cycle} className="flex justify-between items-center py-1 px-2.5 font-mono">
                      <span className="text-slate-400">Session {h.cycle}</span>
                      <span className="text-[#64748B]">
                        Start: ${h.start.toFixed(2)}
                      </span>
                      <span className="text-emerald-400">
                        +{h.profit.toFixed(2)}
                      </span>
                      {h.pocketed > 0 && (
                        <span className="text-purple-400">
                          (Pock: ${h.pocketed})
                        </span>
                      )}
                      <span className="font-extrabold text-blue-400">
                        End: ${h.ending.toFixed(2)}
                      </span>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>
        ) : (
          <div className="space-y-4">
            {/* Martingale Risk inputs */}
            <div className="grid grid-cols-2 gap-3 bg-[#0C0E12]/40 rounded-xl p-3 border border-[#1E293B]/40">
              {/* Target / Base Stake */}
              <div className="space-y-1">
                <label className="text-[10px] text-[#94A3B8] uppercase font-black tracking-wider block">
                  Base Stake
                </label>
                <div className="flex items-center bg-[#0C0E12] border border-[#1E293B] rounded-md px-2 py-1">
                  <span className="text-slate-500 font-mono text-[11px]">$</span>
                  <input
                    type="number"
                    step="0.05"
                    min="0.35"
                    value={martingaleBaseStake}
                    onChange={(e) => setMartingaleBaseStake(Math.max(0.35, Number(e.target.value)))}
                    className="w-full bg-transparent border-0 outline-none text-[#F8FAFC] text-[11px] font-mono"
                  />
                </div>
              </div>

              {/* Multiplier factor */}
              <div className="space-y-1">
                <label className="text-[10px] text-[#94A3B8] uppercase font-black tracking-wider block">
                  Martingale Factor
                </label>
                <div className="flex items-center bg-[#0C0E12] border border-[#1E293B] rounded-md px-2 py-1">
                  <input
                    type="number"
                    step="0.1"
                    min="1.1"
                    max="5.0"
                    value={martingaleMultiplier}
                    onChange={(e) => setMartingaleMultiplier(Math.max(1.1, Number(e.target.value)))}
                    className="w-full bg-transparent border-0 outline-none text-[#F8FAFC] text-[11px] font-mono animate-none"
                  />
                  <span className="text-slate-500 font-mono text-[11px]">x</span>
                </div>
              </div>

              {/* Max level count */}
              <div className="space-y-1">
                <label className="text-[10px] text-[#94A3B8] uppercase font-black tracking-wider block">
                  Loss Step Depth
                </label>
                <div className="flex items-center bg-[#0C0E12] border border-[#1E293B] rounded-md px-2 py-1">
                  <input
                    type="number"
                    min="1"
                    max="15"
                    value={maxLossCount}
                    onChange={(e) => setMaxLossCount(Math.min(15, Math.max(1, Math.round(Number(e.target.value)))))}
                    className="w-full bg-transparent border-0 outline-none text-[#F8FAFC] text-[11px] font-mono"
                  />
                  <span className="text-slate-500 font-mono text-[10px]">steps</span>
                </div>
              </div>

              {/* Payout Strategy Selection */}
              <div className="space-y-1">
                <label className="text-[10px] text-[#94A3B8] uppercase font-black tracking-wider block">
                  Payout Strategy
                </label>
                <select
                  value={payoutPreset}
                  onChange={(e) => handlePresetChange(e.target.value)}
                  className="w-full bg-[#0C0E12] border border-[#1E293B] rounded-md px-2 py-1 text-[#F8FAFC] text-[11px] outline-none"
                >
                  <option value="evenodd">Even/Odd (~95% net)</option>
                  <option value="differs">Digit Differ (~9.8% net)</option>
                  <option value="over3under6">Over 3 / Under 6 (~57% net)</option>
                  <option value="over2under7">Over 2 / Under 7 (~39% net)</option>
                  <option value="over5under4">Over 5 / Under 4 (~144% net)</option>
                  <option value="matches">Digit Match (~810% net)</option>
                </select>
              </div>
            </div>

            {payoutPreset !== 'custom' && (
              <div className="p-2 bg-blue-500/5 border border-blue-500/10 rounded-lg flex items-start gap-1.5 text-[9px] text-[#94A3B8] -mt-1">
                <Info size={12} className="text-blue-400 shrink-0 mt-0.5" />
                <span>
                  The recommended martingale factor for <span className="font-bold text-blue-400">
                    {payoutPreset === 'evenodd' ? 'Even/Odd' : payoutPreset === 'differs' ? 'Digit Differ' : payoutPreset === 'over3under6' ? 'Over 3 / Under 6' : payoutPreset === 'over2under7' ? 'Over 2 / Under 7' : payoutPreset === 'over5under4' ? 'Over 5 / Under 4' : 'Digit Match'}
                  </span> is <span className="font-bold text-emerald-400">
                    {payoutPreset === 'evenodd' ? '2.1x' : payoutPreset === 'differs' ? '11.5x' : payoutPreset === 'over3under6' ? '2.8x' : payoutPreset === 'over2under7' ? '3.6x' : payoutPreset === 'over5under4' ? '1.75x' : '1.15x'}
                  </span> or higher to guarantee recovery of previous level losses!
                </span>
              </div>
            )}

            {/* Custom Net Payout Pct Field */}
            <div className="flex items-center justify-between text-[11px] border border-[#1E293B] p-2 rounded-lg bg-[#0C0E12]/50">
              <span className="text-[#94A3B8] font-black uppercase font-mono tracking-tight flex items-center gap-1.5">
                <Percent size={11} className="text-[#3B82F6]" /> Simulated Net Contract Payout
              </span>
              <div className="flex items-center gap-1">
                <input 
                  type="number" 
                  value={payoutRate}
                  onChange={(e) => {
                    setPayoutPreset('custom');
                    setPayoutRate(Math.max(1, Number(e.target.value)));
                  }}
                  className="w-[50px] bg-black/40 text-[#F8FAFC] font-mono text-[10px] text-right rounded border border-[#1E293B] px-1 focus:border-blue-500"
                />
                <span className="text-slate-500 text-[9px] font-black">%</span>
              </div>
            </div>

            {/* Required Safety Capital Indicator */}
            <div className="relative">
              <div className={`p-4 rounded-xl border flex items-center justify-between shadow-md transition-all ${
                martingaleData.isSufficientBalance 
                  ? 'bg-emerald-500/10 border-emerald-500/20' 
                  : 'bg-amber-500/10 border-amber-500/20 shadow-[0_0_15px_rgba(245,158,11,0.04)]'
              }`}>
                <div>
                  <div className="text-[9px] text-[#94A3B8] uppercase font-extrabold tracking-widest">
                    Required Capital Buffer
                  </div>
                  <div className="text-[24px] font-black font-mono text-[#F8FAFC] leading-none mt-1">
                    ${martingaleData.totalRequiredCapital.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                  </div>
                  <div className="text-[10px] text-slate-400 font-semibold mt-1">
                    Total balance consumed to survive <span className="font-extrabold text-[#3B82F6]">{maxLossCount}</span> losses consecutively
                  </div>
                </div>

                <div className="text-right">
                  {martingaleData.isSufficientBalance ? (
                    <div className="bg-emerald-500/20 text-emerald-400 font-black text-[10px] py-1 px-2.5 border border-emerald-500/30 rounded-lg uppercase tracking-wider flex items-center gap-1 shadow-inner">
                      <CheckCircle2 size={12} /> SECURED
                    </div>
                  ) : (
                    <div className="bg-amber-500/20 text-amber-400 font-black text-[10px] py-1 px-2.2 border border-amber-500/30 rounded-lg uppercase tracking-wider flex items-center gap-1 animate-pulse">
                      <ShieldAlert size={12} /> DANGER
                    </div>
                  )}
                  <span className="text-[9px] text-[#64748B] block mt-1">
                    Live Wallet: ${currentBalance?.toFixed(2) || '0.00'}
                  </span>
                </div>
              </div>

              {!martingaleData.isSufficientBalance && (
                <div className="mt-2 text-[9px] font-bold text-amber-300 bg-amber-500/5 border border-amber-500/10 p-2 rounded-lg flex gap-1.5 items-start">
                  <ShieldAlert size={14} className="text-amber-400 shrink-0 mt-0.5" />
                  <span>
                    Your active wallet cannot support a {maxLossCount}-trade losing run at {martingaleMultiplier}x martingale factor. Please reduce either the Loss Step Depth or the Martingale Factor to fit under your ${currentBalance?.toFixed(2)} balance!
                  </span>
                </div>
              )}
            </div>

            {/* Martingale Series Grid */}
            <div className="space-y-1">
              <label className="text-[10px] text-[#94A3B8] uppercase font-black tracking-widest block pl-1">
                Martingale Progression Table (Depth 1-{maxLossCount})
              </label>
              
              <div className="border border-[#1E293B] bg-[#0C0E12] rounded-xl overflow-hidden shadow-inner max-h-[160px] overflow-y-auto custom-scrollbar">
                <table className="w-full text-[10px] font-mono text-left select-text">
                  <thead className="bg-[#15181E] text-[#94A3B8] uppercase text-[8px] tracking-wider border-b border-[#1E293B] sticky top-0">
                    <tr>
                      <th className="py-2 px-3">Level</th>
                      <th className="py-2 px-3">Trade Stake</th>
                      <th className="py-2 px-3">Cumulative Risk</th>
                      <th className="py-2 px-3 text-right">Profit on Win</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#1E293B]/50">
                    {martingaleData.steps.map((st) => {
                      const isOverBalance = st.cumulativeStake > currentBalance;
                      return (
                        <tr 
                          key={st.step} 
                          className={`hover:bg-white/5 transition-colors ${
                            isOverBalance ? 'bg-red-500/5 text-slate-400' : 'text-[#F8FAFC]'
                          }`}
                        >
                          <td className="py-1.5 px-3 font-extrabold text-slate-400">
                            {st.step === 1 ? 'Base' : `L${st.step}`}
                          </td>
                          <td className="py-1.5 px-3">
                            ${st.stake.toFixed(2)}
                          </td>
                          <td className={`py-1.5 px-3 font-semibold ${isOverBalance ? 'text-red-400/80 font-black' : 'text-slate-300'}`}>
                            ${st.cumulativeStake.toFixed(2)}
                            {isOverBalance && <span className="text-[8px] bg-red-500/15 text-red-400 font-extrabold border border-red-500/20 rounded ml-1 px-1 py-0.2">OVER</span>}
                          </td>
                          <td className={`py-1.5 px-3 text-right font-black ${st.profitOnWin >= 0 ? 'text-emerald-400' : 'text-rose-500'}`}>
                            {st.profitOnWin >= 0 ? '+' : ''}${st.profitOnWin.toFixed(2)}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            </div>

            {/* Quick Actions */}
            <div className="flex items-center justify-between pt-2 border-t border-[#1E293B]">
              <span className="text-[9px] text-[#64748B] font-semibold">
                *Strive to keep total risk below 10-15% of your total bankroll!
              </span>
              <button 
                onClick={resetMartingaleDefaults}
                className="text-[9px] text-slate-400 hover:text-[#3B82F6] font-[800] uppercase tracking-wider flex items-center gap-1 transition-colors bg-white/5 hover:bg-white/10 px-2 py-1 rounded cursor-pointer"
              >
                <RefreshCw size={10} /> Reset Form
              </button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
