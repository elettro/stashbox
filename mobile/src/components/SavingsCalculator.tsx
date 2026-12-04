import { useEffect, useState } from 'react';
import { savings, type ArAction } from '../lib/ar-native';

const DEFAULT_LABELS = {
  use: 'Dein Stromverbrauch pro Jahr',
  saves: 'Ersparnis pro Jahr',
  costs: 'Das System kostet',
  payback: 'Hat sich bezahlt nach',
  years: 'ca. {n} Jahren',
  locale: 'de-DE'
};

/** Labels the brand set, over the German defaults the web scanner uses. */
export function calcLabels(labels: ArAction['labels']): typeof DEFAULT_LABELS {
  const out = { ...DEFAULT_LABELS };
  for (const k of Object.keys(out) as (keyof typeof DEFAULT_LABELS)[]) {
    const v = labels?.[k];
    if (v) out[k] = v;
  }
  return out;
}

/** Whole euros in the label locale: "1.234 €" for German, "€1,234" otherwise (same as the web scanner). */
export function money(n: number, locale: string): string {
  let nf: Intl.NumberFormat;
  try {
    nf = new Intl.NumberFormat(locale);
  } catch {
    nf = new Intl.NumberFormat('de-DE');
  }
  const v = nf.format(Math.round(n));
  return locale.startsWith('de') ? `${v} €` : `€${v}`;
}

/**
 * The savings calculator from the web scanner (apps/ar-viewer sheet.js renderCalculator): a slider for yearly
 * electricity use, 1-3 systems to pick from, and the estimated savings, price and payback time. Runs on the phone;
 * nothing is sent anywhere.
 */
export function SavingsCalculator({ c, onOpen }: { c: ArAction; onOpen: (url: string) => void }) {
  const kwh = c.kwh || { min: 1500, max: 6000, step: 100, value: 3200 };
  const systems = c.systems || [];
  const L = calcLabels(c.labels);
  const [use, setUse] = useState(kwh.value);
  const [pick, setPick] = useState(0);
  useEffect(() => {
    setUse(kwh.value);
    setPick(0);
  }, [c]); // eslint-disable-line react-hooks/exhaustive-deps

  const sys = systems[Math.min(pick, systems.length - 1)];
  if (!sys) return null;
  let nf: Intl.NumberFormat;
  try {
    nf = new Intl.NumberFormat(L.locale);
  } catch {
    nf = new Intl.NumberFormat('de-DE');
  }
  const r = savings({ use, kwp: sys.kwp, selfUse: sys.selfUse, yieldPerKwp: c.yieldPerKwp ?? 900, pricePerKwh: c.pricePerKwh ?? 0.35, price: sys.price });
  const button = typeof c.cta === 'string' && c.cta ? c.cta : 'Dieses System ansehen';

  return (
    <div className="calc" style={c.accent ? ({ '--calc-accent': c.accent } as React.CSSProperties) : undefined}>
      <label className="calc__use">
        <span className="calc__head"><span>{L.use}</span><b>{nf.format(use)} kWh</b></span>
        <input type="range" min={kwh.min} max={kwh.max} step={kwh.step} value={use} aria-label={L.use} onChange={(e) => setUse(Number(e.target.value))} />
      </label>
      {systems.length > 1 && (
        <div className="calc__seg" role="group" aria-label="System">
          {systems.map((s, i) => (
            <button key={i} type="button" aria-pressed={i === pick} onClick={() => setPick(i)}>
              {s.label}
              {s.sub && <small>{s.sub}</small>}
            </button>
          ))}
        </div>
      )}
      <div className="calc__row calc__row--big"><span>{L.saves}</span><b>≈ {money(r.perYear, L.locale)}</b></div>
      <div className="calc__row"><span>{L.costs}</span><b>{money(sys.price, L.locale)}</b></div>
      <div className="calc__row"><span>{L.payback}</span><b>{r.years ? L.years.replace('{n}', String(Math.max(1, Math.round(r.years)))) : '–'}</b></div>
      {sys.url && <button type="button" className="cta calc__cta" onClick={() => onOpen(sys.url!)}>{button}</button>}
      {c.note && <p className="calc__note">{c.note}</p>}
    </div>
  );
}
