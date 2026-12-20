import { beforeEach } from "vitest";

// Wall-clock budget tests measure speed, not behaviour. Instrumented code runs
// several times slower, so they fail Stryker's initial run and would count slow
// mutants as killed. The normal suite still runs them. Matches the test's own
// name only: "unlock cycle budget" is a describe block of fake-clock tests.
const TIMING_TEST = /\bbudget\b|\bquickly\b|in (?:reasonable|a bounded) time/i;

beforeEach((context) => {
  if (TIMING_TEST.test(context.task.name)) context.skip();
});
