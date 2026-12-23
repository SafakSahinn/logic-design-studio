// Imported before the app: circuitEngine then skips building (and routing) every preset as it loads, as in the
// simulation worker. The benchmark routes what it measures itself.
(globalThis as { WorkerGlobalScope?: unknown }).WorkerGlobalScope ??= {};
