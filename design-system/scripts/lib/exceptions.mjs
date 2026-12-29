/** What a screen may draw by hand for good: exceptions.json names it, with how often and why. */
const covers = (exception, { file, rule, found }) => exception.path === file && exception.rule === rule && (!exception.match || found.includes(exception.match));

/** Takes out as many findings as each exception allows. One that allows more than there is left is a problem too. */
export function applyExceptions(findings, exceptions) {
  let left = findings;
  const problems = [];
  for (const exception of exceptions) {
    const { path, rule, match, count, reason } = exception;
    const name = `${path}, ${rule}${match ? `, "${match}"` : ""}`;
    const covered = left.filter((finding) => covers(exception, finding));
    const excused = new Set(covered.slice(0, count));
    if (!reason?.trim()) problems.push(`exceptions.json gives no reason for ${name}.`);
    if (covered.length < count) problems.push(`exceptions.json allows ${count} for ${name}, and there ${covered.length === 1 ? "is" : "are"} ${covered.length}. Lower the count, or take it out.`);
    left = left.filter((finding) => !excused.has(finding));
  }
  return { findings: left, problems };
}
