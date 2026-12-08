import autocannon from 'autocannon';

const targetUrl = process.env['BENCH_URL'] ?? 'http://localhost:4000/health';

async function run() {
  console.log(`Running autocannon latency benchmark against ${targetUrl} ...`);
  const res = await autocannon({
    url: targetUrl,
    connections: 20,
    duration: 10,
  });

  console.log({
    requestsPerSecAvg: res.requests.average,
    latencyMs: {
      p50: res.latency.p50,
      p95: res.latency.p97_5,
      p99: res.latency.p99,
      max: res.latency.max,
    },
    errors: res.errors,
    non2xx: res.non2xx,
  });
}

void run();
