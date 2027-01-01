// Quine-McCluskey minimisation of one truth-table column.

/**
 * Quine-McCluskey algorithmic minimization for up to 6 variables
 * Computes Prime Implicants, Essential Prime Implicants, and minimal Sum of Products (SOP).
 */
export function minimizeBooleanExpression(
  varNames: string[],
  minterms: number[],
  dontCares: number[] = []
): {
  expression: string;
  primeImplicants: string[];
  essentialImplicants: string[];
} {
  const n = varNames.length;
  if (n === 0) return { expression: '0', primeImplicants: [], essentialImplicants: [] };
  if (minterms.length === 0) return { expression: '0', primeImplicants: [], essentialImplicants: [] };
  const allTerms = Array.from(new Set([...minterms, ...dontCares]));
  if (allTerms.length === Math.pow(2, n)) {
    return { expression: '1', primeImplicants: ['1'], essentialImplicants: ['1'] };
  }

  let terms = allTerms.map((m) => ({
    mask: m.toString(2).padStart(n, '0'),
    minterms: [m],
    combined: false,
  }));

  const primeImplicants: { mask: string; minterms: number[] }[] = [];

  while (terms.length > 0) {
    const groups: { [weight: number]: typeof terms } = {};
    for (let i = 0; i <= n; i++) groups[i] = [];
    for (const t of terms) {
      const ones = (t.mask.match(/1/g) || []).length;
      groups[ones].push(t);
    }

    const nextTermsMap = new Map<string, { mask: string; minterms: number[]; combined: boolean }>();
    let anyCombined = false;

    for (let w = 0; w < n; w++) {
      const grp1 = groups[w] || [];
      const grp2 = groups[w + 1] || [];

      for (const t1 of grp1) {
        for (const t2 of grp2) {
          let diffCount = 0;
          let diffIdx = -1;
          for (let k = 0; k < n; k++) {
            if (t1.mask[k] !== t2.mask[k]) {
              if (t1.mask[k] === '-' || t2.mask[k] === '-') {
                diffCount = 999;
                break;
              }
              diffCount++;
              diffIdx = k;
            }
          }

          if (diffCount === 1) {
            t1.combined = true;
            t2.combined = true;
            anyCombined = true;
            const newMask = t1.mask.substring(0, diffIdx) + '-' + t1.mask.substring(diffIdx + 1);
            if (!nextTermsMap.has(newMask)) {
              const combinedMinterms = Array.from(new Set([...t1.minterms, ...t2.minterms])).sort(
                (a, b) => a - b
              );
              nextTermsMap.set(newMask, {
                mask: newMask,
                minterms: combinedMinterms,
                combined: false,
              });
            }
          }
        }
      }
    }

    for (const t of terms) {
      if (!t.combined) {
        if (!primeImplicants.some((pi) => pi.mask === t.mask)) {
          primeImplicants.push({ mask: t.mask, minterms: t.minterms });
        }
      }
    }

    if (!anyCombined) break;
    terms = Array.from(nextTermsMap.values());
  }

  const targetMinterms = minterms.slice().sort((a, b) => a - b);

  function covers(mask: string, minterm: number) {
    const bin = minterm.toString(2).padStart(n, '0');
    for (let i = 0; i < n; i++) {
      if (mask[i] !== '-' && mask[i] !== bin[i]) return false;
    }
    return true;
  }

  const essentialPIs: typeof primeImplicants = [];
  const coveredMinterms = new Set<number>();

  for (const m of targetMinterms) {
    const covering = primeImplicants.filter((pi) => covers(pi.mask, m));
    if (covering.length === 1) {
      const epi = covering[0];
      if (!essentialPIs.some((e) => e.mask === epi.mask)) {
        essentialPIs.push(epi);
        for (const cm of targetMinterms) {
          if (covers(epi.mask, cm)) coveredMinterms.add(cm);
        }
      }
    }
  }

  const remainingMinterms = targetMinterms.filter((m) => !coveredMinterms.has(m));
  const chosenPIs = [...essentialPIs];

  // Exact cover of what the essentials leave: branch on the uncovered minterm with the fewest candidate PIs,
  // prune by the best term count so far (ties: fewer literals). A greedy "covers most" pick is not minimal
  // (about 2% of random 4-variable functions got an extra term or literals).
  if (remainingMinterms.length > 0) {
    const nonEssentialPIs = primeImplicants.filter(
      (pi) => !essentialPIs.some((e) => e.mask === pi.mask) && remainingMinterms.some((m) => covers(pi.mask, m))
    );
    const literals = (pi: { mask: string }) => pi.mask.split('').filter((ch) => ch !== '-').length;
    const coverOf = new Map(nonEssentialPIs.map((pi) => [pi, new Set(remainingMinterms.filter((m) => covers(pi.mask, m)))]));
    const pisOf = new Map(remainingMinterms.map((m) => [m, nonEssentialPIs.filter((pi) => coverOf.get(pi)!.has(m))]));
    // Start from the greedy cover, so the search only has to beat it
    let best: typeof primeImplicants = [];
    {
      let left = [...remainingMinterms];
      while (left.length > 0) {
        let top = nonEssentialPIs[0];
        let topN = -1;
        for (const pi of nonEssentialPIs) {
          const k = left.filter((m) => coverOf.get(pi)!.has(m)).length;
          if (k > topN || (k === topN && literals(pi) < literals(top))) {
            top = pi;
            topN = k;
          }
        }
        best.push(top);
        left = left.filter((m) => !coverOf.get(top)!.has(m));
      }
    }
    let bestLits = best.reduce((sum, pi) => sum + literals(pi), 0);
    // Lower bound: minterms no single PI covers two of, each needs its own term
    const lowerBound = (uncovered: number[]) => {
      const chosen: number[] = [];
      for (const m of uncovered) {
        if (chosen.every((c) => !pisOf.get(m)!.some((pi) => coverOf.get(pi)!.has(c)))) chosen.push(m);
      }
      return chosen.length;
    };
    const pick: typeof primeImplicants = [];
    const search = (uncovered: number[], lits: number) => {
      if (uncovered.length === 0) {
        if (pick.length < best.length || (pick.length === best.length && lits < bestLits)) {
          best = [...pick];
          bestLits = lits;
        }
        return;
      }
      if (pick.length + lowerBound(uncovered) > best.length) return;
      let options = pisOf.get(uncovered[0])!;
      for (const m of uncovered) {
        const o = pisOf.get(m)!;
        if (o.length < options.length) options = o;
      }
      options = [...options].sort((x, y) => {
        const cx = uncovered.filter((m) => coverOf.get(x)!.has(m)).length;
        const cy = uncovered.filter((m) => coverOf.get(y)!.has(m)).length;
        return cy - cx || literals(x) - literals(y);
      });
      for (const pi of options) {
        pick.push(pi);
        search(
          uncovered.filter((m) => !coverOf.get(pi)!.has(m)),
          lits + literals(pi)
        );
        pick.pop();
      }
    };
    search(remainingMinterms, 0);
    chosenPIs.push(...best);
  }

  // Single letters are written side by side (AB'C); with longer input names ("Cin", "A0 (LSB)") that would be
  // unreadable, so the literals are joined with a dot
  const joiner = varNames.some((v) => v.length > 1) ? '·' : '';
  function maskToExpression(mask: string) {
    const lits: string[] = [];
    for (let i = 0; i < n; i++) {
      const bit = mask[i];
      const v = varNames[i] || `X${i}`;
      if (bit === '1') {
        lits.push(v);
      } else if (bit === '0') {
        lits.push(`${v}'`);
      }
    }
    return lits.length === 0 ? '1' : lits.join(joiner);
  }

  const termsExpr = chosenPIs.map((pi) => maskToExpression(pi.mask));
  const finalExpr = termsExpr.length > 0 ? termsExpr.join(' + ') : '0';

  return {
    expression: finalExpr,
    // A prime made only of don't cares covers no required 1, so it is not listed
    primeImplicants: primeImplicants
      .filter((pi) => targetMinterms.some((m) => covers(pi.mask, m)))
      .map((pi) => maskToExpression(pi.mask)),
    essentialImplicants: essentialPIs.map((pi) => maskToExpression(pi.mask)),
  };
}
