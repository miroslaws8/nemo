import { plugins } from "../plugins";
import type { IPlugins, IResourceGateway } from "../types";

/**
 * What the tests may create, one gateway per kind of record: how to read one back by id, list the
 * test user's own, and delete one. `track: { kind, title }` and the setups name these kinds;
 * cleanup and `nemo sweep` go through them, and the guard (./guard.ts) checks every record first.
 *
 * None ship: a gateway calls the app's own API, so each app writes its own — an object with kind,
 * fetch, listOwned and remove in nemo.plugins.ts → gateways (docs/guide.md → Test data and cleanup).
 */
export function gateways(
  source: IPlugins = plugins()
): readonly IResourceGateway[] {
  return source.gateways;
}

/** The kinds of record a gateway is registered for. */
export function gatewayKinds(source: IPlugins = plugins()): string[] {
  return gateways(source).map((gateway) => gateway.kind);
}

/** The gateway of a kind; a kind nobody registered is a mistake in a test or a setup. */
export function gatewayFor(
  kind: string,
  source: IPlugins = plugins()
): IResourceGateway {
  const gateway = gateways(source).find((candidate) => candidate.kind === kind);
  if (gateway === undefined) {
    const known = gatewayKinds(source);
    throw new Error(
      `No resource gateway for "${kind}" — ${
        known.length === 0
          ? "none is registered"
          : `registered: ${known.join(", ")}`
      } (nemo.plugins.ts → gateways)`
    );
  }
  return gateway;
}
