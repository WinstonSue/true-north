/**
 * Verify native Session recovery against independently read SQLite receipts.
 * @param cwd - Isolated recording or replay working directory.
 * @param logs - Actual native root Session logs collected by the official runner.
 * @returns normally when the saved todo, association receipts and review marker agree.
 */
export declare function verifyGrowthWorkflowRecoveryRecording(cwd: string, logs: readonly { content: string }[]): void
