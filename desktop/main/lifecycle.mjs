export function startupErrorDetails(error, seen = new Set()) {
  if (!error || seen.has(error)) return '';
  seen.add(error);
  return [
    error.code,
    error.stack || error.message,
    error.details,
    startupErrorDetails(error.cause, seen),
    ...(Array.isArray(error.errors)
      ? error.errors.map((cause) => startupErrorDetails(cause, seen))
      : []),
  ]
    .filter(Boolean)
    .join('\n');
}

const startupNeeds = (error, action) => ({
  needsRuntimeArchive: action === 'runtime-pack',
  needsWsl: action === 'install-wsl',
  needsStorage: action === 'choose-folder',
});

const retryGaps = [5_000, 15_000, 60_000, 300_000, 900_000];
const ownerGap = 120_000;
const offlineCheck = 5_000;
const requestGap = 30_000;
const steadyTime = 300_000;
const resetTime = 600_000;
const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms).unref?.());

export function createDesktopLifecycle({
  openDatabase,
  prepareRuntime,
  stopRuntime,
  replaceComputer,
  validateStart,
  startEngine,
  stopEngine,
  onRuntimeStatus,
  onRuntime,
  resume,
  active = () => true,
  online = () => true,
  failureReason = () => 'unknown',
  ownerAction = () => undefined,
  resettable = () => false,
}) {
  let database;
  let opened;
  let runtime;
  let warming;
  let serving;
  let installing;
  let closing;
  let closed = false;
  let failure;
  let cleanupRequired = false;
  let movedWaiters = [];
  let unopened = false;
  let started = false;
  let shown;
  let shownFailure;
  let automatic = false;
  let quiet = false;
  let withheld;
  let fault;
  let failedAt = 0;
  let readyAt = 0;
  let servedAt = Infinity;
  let losses = 0;
  let confirming;
  let attempt;
  let choose;
  const chosen = new Promise((resolve) => {
    choose = resolve;
  });
  const controllers = new Set();
  const computerRetry = retrying(again);
  const engineRetry = retrying(() => void resume({ retry: true, automatic: true }).catch(() => {}));

  function retrying(run) {
    let timer;
    const retry = {
      tries: 0,
      get waiting() {
        return timer !== undefined;
      },
      cancel() {
        clearTimeout(timer);
        timer = undefined;
      },
      now() {
        retry.cancel();
        if (!closed) run();
      },
      after(delay, connected = online()) {
        retry.cancel();
        if (closed) return;
        const step = connected ? delay : Math.min(delay, offlineCheck);
        timer = setTimeout(() => {
          const returned = !connected && online();
          if (returned) retry.tries = 0;
          if (returned || step === delay) retry.now();
          else retry.after(delay - step, false);
        }, step);
        timer.unref?.();
      },
      later: () => retry.after(retryGaps[Math.min(retry.tries++, retryGaps.length - 1)]),
    };
    return retry;
  }

  function checkOpen(signal) {
    if (closed || signal?.aborted) throw new Error('Nod is closing.');
  }

  function controlled() {
    const controller = new AbortController();
    controllers.add(controller);
    return controller;
  }

  function aborted(signal) {
    return new Promise((_, reject) =>
      signal.addEventListener('abort', () => reject(new Error('Nod is closing.')), { once: true }),
    );
  }

  function report(value) {
    if (closed) return;
    const phase = value.phase ?? 'preparing';
    if (quiet && phase === 'preparing') {
      withheld = value;
      if (!Number.isFinite(value.progress)) return;
      quiet = false;
    }
    shown = phase;
    onRuntimeStatus({
      phase,
      stage: 'computer',
      progress: undefined,
      secondsLeft: undefined,
      reason: undefined,
      ...startupNeeds(),
      needsComputerReset: false,
      dataInComputer: opened?.pendingMove === true,
      automatic,
      ...value,
    });
  }

  function reportFailure(error) {
    const action = ownerAction(error);
    const reason = failureReason(error);
    const needsComputerReset = fault?.times >= 3 && Date.now() - fault.since >= resetTime;
    const text = `${error.code} ${error.message} ${needsComputerReset}`.replace(/\d+/g, '0');
    if (quiet && shown === 'error' && text === shownFailure) return action;
    shownFailure = text;
    report({
      phase: 'error',
      message: error.message,
      details: startupErrorDetails(error),
      failure: error,
      reason,
      ...startupNeeds(error, action),
      needsComputerReset,
    });
    return action;
  }

  function runtimeFailure(error) {
    if (closed || failure === error) return;
    failure = error;
    failedAt = Date.now();
    const action = reportFailure(error);
    onRuntime?.({ error, automatic });
    computerRetry.later();
    if (action) computerRetry.after(ownerGap);
  }

  function countFault(error) {
    const reason =
      resettable(error, opened?.pendingMove === true) && `${error.code} ${failureReason(error)}`;
    if (reason !== fault?.reason) fault = reason && { reason, since: Date.now(), times: 0 };
    if (fault) fault.times++;
  }

  function again() {
    if (warming || installing || confirming || (unopened ? serving : runtime)) return;
    if (!active()) return computerRetry.after(ownerGap);
    automatic = quiet = true;
    void (async () => {
      const options = { retry: true, automatic: true };
      try {
        await (!unopened
          ? computer(options)
          : started
            ? (resume ?? start)(options)
            : warmup(options));
        await warming;
      } catch {
      } finally {
        automatic = quiet = false;
        withheld = undefined;
      }
      if (failure && !computerRetry.waiting && !warming && !installing)
        computerRetry.after(ownerGap);
    })();
  }

  function speak() {
    if (!quiet) return;
    quiet = false;
    if (withheld) report(withheld);
  }

  function requested(retry) {
    if (retry) computerRetry.tries = engineRetry.tries = 0;
    automatic = false;
    speak();
  }

  async function interrupt() {
    if (!quiet || !warming) return;
    attempt.abort();
    await warming.catch(() => {});
  }

  function storage(signal) {
    database ??= openDatabase({ signal, automatic }).then(
      (value) => (opened = value),
      (error) => {
        database = undefined;
        throw error;
      },
    );
    return database;
  }

  function moved() {
    fault = undefined;
    for (const resolve of movedWaiters.splice(0)) resolve();
  }

  function warmup({ retry = false, automatic: background = false } = {}) {
    checkOpen();
    if (!background) requested(retry);
    void serve().catch((error) => {
      if (!closed && failure !== error) reportFailure(error);
    });
    return computer({ retry, automatic: background });
  }

  function reportReady() {
    report({
      phase: 'ready',
      stage: 'ready',
      message: 'Your private computer is ready.',
      notice: runtime?.notice,
    });
  }

  function computer({ retry = false, automatic: background = false } = {}) {
    checkOpen();
    if (runtime) {
      if (shown === 'error') reportReady();
      return Promise.resolve(runtime);
    }
    if (warming) return warming;
    if (installing) return installing;
    if (failure && !retry) return Promise.reject(failure);
    const previous = failure;
    failure = undefined;
    computerRetry.cancel();
    if (previous) onRuntime?.({ preparing: true });
    const controller = controlled();
    attempt = controller;
    automatic ||= background;
    warming = Promise.resolve()
      .then(async () => {
        const value = await storage(controller.signal);
        checkOpen(controller.signal);
        report({ message: 'Setting up Nod on this computer…' });
        const prepared = await prepareRuntime({
          signal: controller.signal,
          automatic,
          database: value,
          onMoving: speak,
          onMoved: moved,
          onLost: computerLost,
          onStatus: (status) =>
            report({
              message: typeof status === 'string' ? status : status.message,
              stage: typeof status === 'object' ? (status.stage ?? 'computer') : 'computer',
              progress: typeof status === 'object' ? status.progress : undefined,
              secondsLeft: typeof status === 'object' ? status.secondsLeft : undefined,
            }),
        });
        runtime = prepared;
        checkOpen();
        computerRetry.tries = 0;
        fault = undefined;
        readyAt = Date.now();
        reportReady();
        onRuntime?.({ environment: prepared.environment });
        return prepared;
      })
      .catch((error) => {
        if ([error.code, error.cause?.code].includes('NOD_RUNTIME_STOP_FAILED'))
          cleanupRequired = true;
        const interrupted = controller.signal.aborted && previous;
        const outcome = interrupted || error;
        if (!interrupted) countFault(error);
        runtimeFailure(outcome);
        throw outcome;
      })
      .finally(() => {
        warming = undefined;
        automatic = false;
        controllers.delete(controller);
      });
    return warming;
  }

  function serve(options) {
    checkOpen();
    if (serving) return serving;
    engineRetry.cancel();
    const controller = controlled();
    serving = Promise.resolve()
      .then(async () => {
        let value;
        try {
          value = await storage(controller.signal);
          checkOpen(controller.signal);
          if (value.pendingMove) {
            const waiting = new Promise((resolve) => movedWaiters.push(resolve));
            await Promise.race([waiting, computer(options), aborted(controller.signal)]);
            if (value.pendingMove)
              throw failure ?? new Error('Nod could not move your saved data.');
          }
        } catch (error) {
          unopened = true;
          runtimeFailure(error);
          throw error;
        }
        if (unopened) {
          unopened = false;
          if (!warming) failure = undefined;
          speak();
        }
        await Promise.race([chosen, aborted(controller.signal)]);
        checkOpen(controller.signal);
        await validateStart();
        checkOpen(controller.signal);
        try {
          await startEngine({ database: value, signal: controller.signal });
        } catch (error) {
          if (!engineRetry.waiting && !/^NOD_/.test(error.code)) engineRetry.later();
          throw error;
        }
        servedAt = Date.now();
      })
      .finally(() => {
        serving = undefined;
        controllers.delete(controller);
      });
    return serving;
  }

  function start(options) {
    checkOpen();
    started = true;
    if (!options?.automatic) requested(options?.retry);
    choose();
    return validateStart()
      .then(() => serve(options))
      .then(() => {
        void computer(options).catch(() => {});
      });
  }

  function install(installer, { warmup: prepare = true } = {}) {
    checkOpen();
    if ((warming && !quiet) || installing || runtime)
      throw new Error('Wait for Nod to finish its current setup step.');
    const controller = controlled();
    installing = interrupt()
      .then(async () => {
        checkOpen(controller.signal);
        if (runtime) throw new Error('Nod’s private computer is ready now.');
        report({ message: 'Setting up Nod on this computer…' });
        await installer({ signal: controller.signal, onStatus: report });
        checkOpen(controller.signal);
        failure = undefined;
        if (!prepare) computerRetry.after(ownerGap);
      })
      .catch((error) => {
        if (!runtime) {
          runtimeFailure(error);
          computerRetry.after(ownerGap);
        }
        throw error;
      })
      .finally(() => {
        installing = undefined;
        controllers.delete(controller);
      })
      .then(() => (prepare ? computer({ retry: true }) : undefined));
    return installing;
  }

  async function confirm(value, signal) {
    for (let tries = 0; ; tries++) {
      try {
        return await value.check(signal);
      } catch (error) {
        if (signal.aborted || tries >= 2) throw error;
        await Promise.race([wait(2_000), aborted(signal)]);
      }
    }
  }

  function computerLost(reason) {
    if (closed || !runtime || confirming) return;
    const lost = runtime;
    const controller = controlled();
    onRuntime?.({ preparing: true });
    confirming = confirm(lost, controller.signal)
      .then(
        () => undefined,
        (error) => error,
      )
      .then((error) => {
        confirming = undefined;
        controllers.delete(controller);
        if (closed) return;
        if (!error) return onRuntime?.({ environment: lost.environment });
        runtime = undefined;
        cleanupRequired = true;
        losses = Date.now() - readyAt < steadyTime ? losses + 1 : 1;
        onRuntime?.({ preparing: true, lost: reason, cause: error });
        if (losses === 1) return void computer({ automatic: true }).catch(() => {});
        computerRetry.tries = losses - 2;
        runtimeFailure(
          Object.assign(
            new Error(
              'Nod’s private computer stopped again soon after it started. Nod keeps trying to start it.',
              { cause: error },
            ),
            { code: 'NOD_COMPUTER_LOST' },
          ),
        );
      });
  }

  function serverConnecting({ automatic: background = false } = {}) {
    engineRetry.cancel();
    if (!background) engineRetry.tries = 0;
  }

  function engineStopped() {
    if (Date.now() - servedAt >= steadyTime) engineRetry.tries = 0;
    servedAt = Infinity;
    engineRetry.later();
    return engineRetry.tries;
  }

  function wake() {
    fault = undefined;
    if (engineRetry.waiting) {
      engineRetry.tries = 0;
      engineRetry.now();
    }
    if (runtime) return computerLost('wake');
    if (!failure) return;
    computerRetry.tries = 0;
    computerRetry.now();
  }

  function needed() {
    if (failure && (computerRetry.tries < 3 || Date.now() - failedAt >= requestGap))
      computerRetry.now();
  }

  function close() {
    if (closing) return closing;
    closed = true;
    computerRetry.cancel();
    engineRetry.cancel();
    for (const controller of controllers) controller.abort();
    closing = (async () => {
      await Promise.allSettled(
        [confirming, warming, serving, installing, database].filter(Boolean),
      );
      try {
        await stopEngine();
      } finally {
        try {
          if (runtime) await runtime.close?.();
          else if (cleanupRequired) await stopRuntime?.();
          runtime = undefined;
          cleanupRequired = false;
        } finally {
          await opened?.close();
          opened = undefined;
          database = undefined;
        }
      }
    })().catch((error) => {
      closing = undefined;
      throw error;
    });
    return closing;
  }

  return {
    warmup,
    start,
    allowEngine: () => choose(),
    install,
    close,
    interrupt,
    computerLost,
    wake,
    needed,
    serverConnecting,
    serverUnreachable: () => engineRetry.later(),
    engineStopped,
    get busy() {
      return Boolean(installing || (!quiet && (warming || serving)));
    },
    get computerBusy() {
      return Boolean(installing || (!quiet && warming));
    },
    async replaceComputer({ keep = false } = {}) {
      checkOpen();
      if ((warming && !quiet) || installing)
        throw new Error('Wait for Nod to finish its current setup step.');
      installing = interrupt()
        .then(async () => {
          if (runtime) throw new Error('Nod’s private computer is ready now.');
          if (opened?.pendingMove !== keep)
            throw new Error(
              keep
                ? 'Nod didn’t start fresh, because it has just moved your saved data.'
                : 'Nod can’t reset its private computer until your saved data has moved out of it.',
            );
          await (keep ? opened.startFresh() : replaceComputer());
          fault = undefined;
        })
        .finally(() => {
          installing = undefined;
          if (!runtime) computerRetry.after(ownerGap);
        });
      await installing;
    },
  };
}

export function startRuntimeWakeMonitor({
  powerMonitor,
  active,
  checkHealth,
  recover,
  onError,
  retryDelayMs = 1_000,
}) {
  let stopped = false;
  let checking = false;
  let resumePending = false;
  let retryTimer;
  let currentController;

  const delay = (ms, signal) =>
    new Promise((resolve) => {
      if (signal.aborted) return resolve(false);
      const onAbort = () => {
        clearTimeout(retryTimer);
        retryTimer = undefined;
        resolve(false);
      };
      signal.addEventListener('abort', onAbort, { once: true });
      retryTimer = setTimeout(() => {
        signal.removeEventListener('abort', onAbort);
        retryTimer = undefined;
        resolve(true);
      }, ms);
      retryTimer.unref?.();
    });

  const run = async () => {
    if (stopped || checking || !active()) return;
    checking = true;
    const controller = new AbortController();
    currentController = controller;
    try {
      let lastError;
      for (let attempt = 0; attempt < 2; attempt++) {
        if (stopped || controller.signal.aborted || !active()) return;
        try {
          await checkHealth(controller.signal);
          return;
        } catch (error) {
          lastError = error;
          if (attempt === 0) {
            const waited = await delay(retryDelayMs, controller.signal);
            if (!waited) return;
          }
        }
      }
      if (!stopped && !controller.signal.aborted && active()) {
        await recover(lastError);
      }
    } catch (error) {
      if (!stopped && !controller.signal.aborted) onError?.(error);
    } finally {
      if (currentController === controller) currentController = undefined;
      checking = false;
      if (resumePending && !stopped) {
        resumePending = false;
        void run();
      }
    }
  };

  const onResume = () => {
    if (stopped || !active()) return;
    if (checking) resumePending = true;
    else void run();
  };

  powerMonitor.on('resume', onResume);
  return () => {
    stopped = true;
    resumePending = false;
    clearTimeout(retryTimer);
    retryTimer = undefined;
    currentController?.abort();
    currentController = undefined;
    powerMonitor.removeListener('resume', onResume);
  };
}
