/** What a screen may draw by hand for good: exceptions.json names it, with how often and why. */
const covers = (exception, { file, rule, found }) => exception.path === file && exception.rule === rule && (!exception.match || found.includes(exception.match));

const isCount = (count) => Number.isInteger(count) && count > 0;

/** Takes out as many findings as each exception allows. One that allows more than there is left is a problem too. */
export function applyExceptions(findings, exceptions) {
  let left = findings;
  const problems = [];
  for (const exception of exceptions) {
    const { path, rule, match, count, reason } = exception;
    const name = `${path}, ${rule}${match ? `, "${match}"` : ""}`;
    if (!isCount(count)) {
      problems.push(`exceptions.json needs a count of 1 or more for ${name}.`);
      continue;
    }
    const covered = left.filter((finding) => covers(exception, finding));
    const excused = new Set(covered.slice(0, count));
    if (!reason?.trim()) problems.push(`exceptions.json gives no reason for ${name}.`);
    if (covered.length < count) problems.push(`exceptions.json allows ${count} for ${name}, and there ${covered.length === 1 ? "is" : "are"} ${covered.length}. Lower the count, or take it out.`);
    left = left.filter((finding) => !excused.has(finding));
  }
  return { findings: left, problems };
}

const totals = (exceptions) => exceptions.filter(({ count }) => isCount(count)).reduce((sum, { rule, count }) => ({ ...sum, [rule]: (sum[rule] ?? 0) + count }), {});

/** The list may only get shorter: exception-ceiling.json holds how many of each rule it may excuse, no more and no less. */
export function ceilingProblems(exceptions, ceiling) {
  const used = totals(exceptions);
  return Object.keys({ ...ceiling, ...used })
    .sort()
    .flatMap((rule) => {
      const [count, most] = [used[rule] ?? 0, ceiling[rule] ?? 0];
      if (count > most) {
        return [`exceptions.json excuses ${count} ${rule}, and exception-ceiling.json allows ${most}. The list may only get shorter: take a shared part or name instead. A higher number needs the owner's yes: ask the owner first, then change it in design-system/scripts/exception-ceiling.json.`];
      }
      if (count < most) return [`exception-ceiling.json still allows ${most} ${rule}, and exceptions.json excuses ${count}. Write the smaller number: npm run design:check -- --lower`];
      return [];
    });
}

/** The ceiling brought down to what the list excuses, never up, and what that changes. */
export function loweredCeiling(exceptions, ceiling) {
  const used = totals(exceptions);
  const rules = Object.entries(ceiling).map(([rule, was]) => ({ rule, was, now: Math.min(was, used[rule] ?? 0) }));
  return {
    ceiling: Object.fromEntries(rules.filter(({ now }) => now > 0).map(({ rule, now }) => [rule, now])),
    changes: rules.filter(({ was, now }) => was !== now).map(({ rule, was, now }) => `${rule} ${was} to ${now}`),
  };
}
