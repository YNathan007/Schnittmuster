/** Stoffarten. Dicke und Dehnbarkeit bestimmen, wie der Stoff fällt. */
export interface Fabric {
  /** 0 = hauchdünn und weich, 100 = dick und steif */
  dicke: number;
  /** So viel Prozent lässt sich der Stoff leicht dehnen */
  dehnung: number;
}

export const FABRICS: Record<string, Fabric> = {
  "Jersey (dünn, dehnbar)": { dicke: 18, dehnung: 25 },
  "Seide / Viskose (dünn, fließend)": { dicke: 5, dehnung: 2 },
  "Baumwolle (mittel, fest)": { dicke: 40, dehnung: 1 },
  "Strick / Sweat (dick, dehnbar)": { dicke: 58, dehnung: 20 },
  "Jeans (dick, fest)": { dicke: 75, dehnung: 1 },
  "Wollstoff / Filz (sehr dick, steif)": { dicke: 100, dehnung: 1 },
};

/** Passender Stoff, solange niemand etwas anderes ausgesucht hat. */
export const DEFAULT_FABRIC: Record<string, string> = {
  hose: "Jeans (dick, fest)",
  tshirt: "Jersey (dünn, dehnbar)",
  pulli: "Strick / Sweat (dick, dehnbar)",
  kapuzenpulli: "Strick / Sweat (dick, dehnbar)",
  hemd: "Baumwolle (mittel, fest)",
  jacke: "Wollstoff / Filz (sehr dick, steif)",
  eigen: "Baumwolle (mittel, fest)",
};

/** Werte für die Simulation. */
export function physics(f: Fabric) {
  const t = f.dicke / 100;
  return {
    /** Maschenweite: dünner Stoff braucht feinere Maschen für kleine Falten */
    mesh: 1.45 + 0.5 * t,
    /** Widerstand gegen Knicken */
    bend: 0.003 * Math.pow(150, t),
    /** Widerstand gegen Zusammenschieben (weicher Stoff legt sich stattdessen in Falten) */
    squeeze: 0.12 + 0.45 * t,
    /** freie Dehnung, danach hält der Stoff */
    stretch: f.dehnung / 100,
    /** Abstand zur Haut in cm */
    thick: 0.45 + 0.45 * t,
  };
}
