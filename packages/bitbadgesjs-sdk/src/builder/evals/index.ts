/**
 * Failure-to-Eval Scaffolder & Strict Secret Scrubber (BB-364).
 */

export {
  scrubSensitiveTelemetry,
  scrubSensitiveTelemetryWithReport,
  containsSensitiveTelemetry,
  type ScrubReport,
  type ScrubOptions
} from './scrubber.js';

export {
  scaffoldGoldenCaseFromFailure,
  type FailureCluster,
  type GoldenEvalCase
} from './scaffolder.js';
