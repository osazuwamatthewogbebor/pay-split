export class InProcessMetrics {
  private httpRequestCount = 0;
  private httpErrorCount = 0;
  private readonly durationsMs: number[] = [];
  private splitExecutionsTotal = 0;
  private transferFailuresTotal = 0;

  public recordHttpRequest(durationMs: number, statusCode: number): void {
    this.httpRequestCount += 1;
    if (statusCode >= 500) this.httpErrorCount += 1;
    this.durationsMs.push(durationMs);
    if (this.durationsMs.length > 2000) {
      this.durationsMs.shift();
    }
  }

  public recordSplitExecution(): void {
    this.splitExecutionsTotal += 1;
  }

  public recordTransferFailure(): void {
    this.transferFailuresTotal += 1;
  }

  public snapshot(): {
    httpRequestCount: number;
    httpErrorCount: number;
    latencyMs: { p50: number; p95: number; p99: number };
    splitExecutionsTotal: number;
    transferFailuresTotal: number;
  } {
    const sorted = [...this.durationsMs].sort((a, b) => a - b);
    const pct = (q: number): number => {
      if (sorted.length === 0) return 0;
      const idx = Math.min(sorted.length - 1, Math.floor(q * sorted.length));
      return Math.round((sorted[idx] ?? 0) * 100) / 100;
    };
    return {
      httpRequestCount: this.httpRequestCount,
      httpErrorCount: this.httpErrorCount,
      latencyMs: { p50: pct(0.5), p95: pct(0.95), p99: pct(0.99) },
      splitExecutionsTotal: this.splitExecutionsTotal,
      transferFailuresTotal: this.transferFailuresTotal,
    };
  }
}
