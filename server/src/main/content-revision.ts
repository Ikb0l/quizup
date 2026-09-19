export function expectedContentRevision(value: any): number {
  if (typeof value !== 'number' || !Number.isInteger(value) || value < 1) {
    throw new Error('A content revision is required. Reload this record before saving.');
  }
  return value;
}

export function requireContentWrite(result: nkruntime.SqlExecResult): void {
  if (!result || Number(result.rowsAffected) !== 1) {
    throw new Error('EDIT_CONFLICT: This record changed since you opened it. Your draft is preserved. Review the latest version before saving.');
  }
}
