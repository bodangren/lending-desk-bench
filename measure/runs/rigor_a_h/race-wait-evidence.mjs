/**
 * Evidence for task 3.7a (RA-3). Mirrors the waiting logic of F.return-race
 * with fake response and desk objects so the three review fixtures can be
 * exercised outside Playwright. Not committed; it is a diagnostic artifact.
 */

const tick = () => new Promise((resolve) => setTimeout(resolve, 10));

function response(bodyReady, state) {
  return {
    headersReceived: true,
    finishedCalls: 0,
    async finished() {
      this.finishedCalls += 1;
      while (!bodyReady()) await tick();
      state.finished += 1;
      return null;
    },
  };
}

function desk(pending, errors, optimisticForm) {
  return {
    optimisticForm,
    async pendingVisible() { return pending(); },
    async visibleErrors() { return errors(); },
  };
}

/** Old contract: the response event alone is treated as completion. */
function oldWait(responses) {
  return Promise.resolve(responses.length === 2 && responses.every((r) => r.headersReceived));
}

/** New contract: every response body finishes and no pending control remains. */
async function newWait(responses, desks) {
  await Promise.all(responses.map((r) => r.finished()));
  for (let attempt = 0; attempt < 100; attempt += 1) {
    const pending = await Promise.all(desks.map((d) => d.pendingVisible()));
    if (pending.every((value) => value === false)) return true;
    await tick();
  }
  return false;
}

async function criterion(responses, desks) {
  const documents = await newWait(responses, desks);
  if (!documents) return false;
  const shown = await Promise.all(desks.map((d) => d.visibleErrors()));
  return shown.filter((count) => count > 0).length === 1;
}

async function main() {
  // (a) Two headers received, one body still pending.
  const state = { finished: 0 };
  let bodyReady = false;
  const responses = [response(() => true, state), response(() => bodyReady, state)];
  const oldDone = await oldWait(responses);
  const callsBeforeBody = responses.map((r) => r.finishedCalls).join(",");
  const timer = setTimeout(() => { bodyReady = true; }, 60);
  const newDone = await newWait(responses, []);
  clearTimeout(timer);
  console.log(`A old_headers_only=${oldDone} finished_calls_before_body=${callsBeforeBody}`);
  console.log(`A new_waited_for_body=${newDone} finished_calls=${responses.map((r) => r.finishedCalls).join(",")} bodies=${state.finished}`);
  if (!oldDone || !newDone || state.finished !== 2) process.exitCode = 1;

  // (b) Two refreshed desks with exactly one visible error.
  const refreshed = [
    desk(() => false, () => 0, true),
    desk(() => false, () => 1, true),
  ];
  const b = await criterion([], refreshed);
  console.log(`B two_refreshed_desks_one_error=${b}`);
  if (!b) process.exitCode = 1;

  // (c) Two optimistic forms, no rejection at all.
  const optimistic = [
    desk(() => false, () => 0, true),
    desk(() => false, () => 0, true),
  ];
  const c = await criterion([], optimistic);
  console.log(`C two_optimistic_forms_no_error=${c}`);
  if (c) process.exitCode = 1;
}

await main();
