// A save is independent of deployment. Collapse quick edits into one hook call.
function createPublisher({ hook = process.env.VERCEL_DEPLOY_HOOK_URL, request = fetch,
  delay = 8000, retry = 3000 } = {}) {
  const valid = /^https:\/\/api\.vercel\.com\/v1\/integrations\/deploy\/[\w-]+\/[\w-]+$/.test(hook || "");
  let state = !hook ? "unconfigured" : valid ? "idle" : "invalid";
  let timer, running = false, pending = false, attempts = 0;
  const status = () => ({ state });

  function schedule(ms) {
    clearTimeout(timer);
    timer = setTimeout(send, ms);
    timer.unref?.();
  }

  function enqueue() {
    if (!valid) return status();
    attempts = 0;
    pending = true;
    state = "queued";
    if (!running) schedule(delay);
    return status();
  }

  async function send() {
    running = true;
    pending = false;
    state = "sending";
    attempts++;
    let accepted = false, transient = true;
    try {
      const response = await request(hook, {
        method: "POST", redirect: "error", signal: AbortSignal.timeout(10000)
      });
      transient = response.status >= 500 || [408, 429].includes(response.status);
      accepted = response.ok && Boolean((await response.json()).job?.id);
    } catch {
      // Never log the exception or request URL, which can contain the secret.
    }
    running = false;
    if (pending) {
      schedule(delay);
    } else if (accepted) {
      state = "requested";
    } else if (transient && attempts < 3) {
      state = "retrying";
      schedule(retry * 2 ** (attempts - 1));
    } else {
      state = "failed";
      console.warn("Catalogue deployment request failed. Retry from template admin.");
    }
  }

  return { enqueue, status };
}

module.exports = { createPublisher, publisher: createPublisher() };
