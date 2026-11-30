import {loadPyodide} from 'https://cdn.jsdelivr.net/pyodide/v314.0.8/full/pyodide.mjs';

try {
  const [python, source] = await Promise.all([loadPyodide(), fetch('./build.py', {cache:'no-cache'})]);
  if (!source.ok) throw Error(`Could not load build.py (HTTP ${source.status}).`);
  // Run the same snapshot builder used by the CLI with browser-backed HTTP requests.
  python.FS.writeFile('build.py', await source.text());
  const payload = await python.runPythonAsync(`
import asyncio
import json
from js import AbortSignal
from pyodide.http import pyfetch
from build import (
    MAX_CONCURRENT_REQUESTS,
    REQUEST_TIMEOUT_SECONDS,
    ESPN_SCOREBOARD_URL,
    build_snapshots,
    request_url,
)

async def sync_snapshots():
    request_slots = asyncio.Semaphore(MAX_CONCURRENT_REQUESTS)

    async def fetch_json(path):
        async with request_slots:
            try:
                response = await pyfetch(
                    request_url(path),
                    cache="no-store",
                    signal=AbortSignal.timeout(REQUEST_TIMEOUT_SECONDS * 1000),
                )
                response.raise_for_status()
                return await response.json()
            except Exception:
                if path.startswith(ESPN_SCOREBOARD_URL):
                    return {}
                raise

    builder = build_snapshots()
    paths = next(builder)
    while True:
        responses = await asyncio.gather(*(fetch_json(path) for path in paths))
        try:
            paths = builder.send(responses)
        except StopIteration as complete:
            league, projections, lineups = complete.value
            return json.dumps({"league": league, "projections": projections, "lineups": lineups},
                              allow_nan=False, separators=(",", ":"))

await sync_snapshots()
`);
  postMessage({payload});
} catch (error) {
  postMessage({error: error.message});
}
