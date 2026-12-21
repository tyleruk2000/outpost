/**
 * The check of the order modules register in, for development and tests.
 *
 * The rule (docs/development/server-modules.md): in the body of `register<Name>` a module
 * may read only the services registered before it; handlers, jobs and callbacks run once
 * the server has started and may read any. A service read too early is `undefined`, which
 * shows only when something first uses it. With this check the read itself fails, at start,
 * naming the service.
 *
 * `app.ts` puts it on only when the server runs from source. The packaged app keeps the
 * plain object: a timer that fires while a slow start is still registering must find
 * `undefined` there, as it always has, and not an error.
 */
import type { Services } from "./context.ts";

export interface RegistrationCheck {
  /** What goes on `ctx.services`: the same services, read through the check. */
  services: Services;
  /** Every module has registered: from here a read of any name is an ordinary read. */
  done(): void;
}

export function checkRegistrationOrder(target: Services): RegistrationCheck {
  let registering = true;
  const services = new Proxy(target, {
    get(held, name, receiver) {
      // `"name" in ctx.services` is how a callback that may run during a start asks first; it is not a read.
      if (registering && typeof name === "string" && !(name in held)) {
        throw new Error(
          `ctx.services.${name} was read while modules were still registering, and no module had provided it yet. ` +
            "In the body of a register function use only services registered earlier (modules/index.ts); " +
            "read the others inside a handler, a job or a callback.",
        );
      }
      return Reflect.get(held, name, receiver);
    },
  });
  return {
    services,
    done() {
      registering = false;
    },
  };
}
