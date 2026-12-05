import {
  type LookupAddress,
  type LookupOptions,
  lookup as systemLookup,
} from "node:dns";
import { request as httpRequest, type IncomingMessage } from "node:http";
import { request as httpsRequest } from "node:https";
import { ipFamily, isPublicAddress } from "./public-address.ts";

/**
 * Webhook sending for the worker on Node (local and self-hosted). A
 * webhook's address is checked by name when it's saved, but on Node the
 * worker may sit inside a private network, and a public name can resolve
 * to a private address (or change to one after the check). So the name is
 * resolved here, once per connection, every address it gives is checked,
 * and the connection goes to the checked address itself: nothing resolves
 * it again in between, so a second answer can't swap it. Workers can't
 * reach private networks and keep the platform's fetch.
 */

export class BlockedAddressError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "BlockedAddressError";
  }
}

export type Resolve = (hostname: string) => Promise<LookupAddress[]>;

const resolveWithSystem: Resolve = (hostname) =>
  new Promise((resolve, reject) => {
    systemLookup(hostname, { all: true, verbatim: true }, (error, found) =>
      error ? reject(error) : resolve(found),
    );
  });

type EgressOptions = {
  /** Tests answer for DNS; the system resolver otherwise. */
  resolve?: Resolve;
  /** Tests allow a local server; public addresses only otherwise. */
  isAllowed?: (address: string) => boolean;
};

type LookupCallback = (
  error: Error | null,
  address: string | LookupAddress[],
  family?: number,
) => void;

/**
 * A `lookup` for Node's connections that refuses a name if any address it
 * resolves to isn't allowed, and otherwise hands back only those checked
 * addresses (one, or all when asked, as happy eyeballs does).
 */
export function guardedLookup({
  resolve = resolveWithSystem,
  isAllowed = isPublicAddress,
}: EgressOptions = {}) {
  return (
    hostname: string,
    options: LookupOptions | number,
    callback: LookupCallback,
  ) => {
    const wants = typeof options === "number" ? { family: options } : options;
    const family = Number(String(wants.family ?? 0).replace("IPv", ""));
    resolve(hostname).then(
      (found) => {
        const blocked = found.find((entry) => !isAllowed(entry.address));
        const usable = found.filter(
          (entry) => !family || entry.family === family,
        );
        const [first] = usable;
        if (blocked || !first) {
          const what = blocked ? ` (${blocked.address})` : "";
          callback(
            new BlockedAddressError(
              `${hostname} resolves to a private or reserved address${what}; webhooks only go to public addresses.`,
            ),
            "",
          );
          return;
        }
        if (wants.all) callback(null, usable);
        else callback(null, first.address, first.family);
      },
      (error: Error) => callback(error, ""),
    );
  };
}

function bodyOf(body: RequestInit["body"]): string | undefined {
  if (body === undefined || body === null) return undefined;
  if (typeof body === "string") return body;
  throw new TypeError("Webhook bodies are sent as text");
}

/**
 * A `fetch` for webhook deliveries on Node, through `guardedLookup`: one
 * request, redirects never followed, the answer's body never read.
 */
export function guardedFetch(options: EgressOptions = {}): typeof fetch {
  const isAllowed = options.isAllowed ?? isPublicAddress;
  const lookup = guardedLookup(options);
  return (input, init = {}) => {
    const url = new URL(input instanceof Request ? input.url : String(input));
    const host = url.hostname.replace(/^\[|\]$/g, "");
    // An address written out isn't looked up: check it as it is.
    if (ipFamily(host) && !isAllowed(host))
      return Promise.reject(
        new BlockedAddressError(
          `${host} is a private or reserved address; webhooks only go to public addresses.`,
        ),
      );
    const send = url.protocol === "http:" ? httpRequest : httpsRequest;
    const { signal } = init;
    return new Promise<Response>((resolve, reject) => {
      const answered = (response: IncomingMessage) => {
        response.resume();
        const status = response.statusCode ?? 500;
        // Node reads any 3-digit status, but a Response only holds 200-599
        // and throws otherwise, here, outside any catch.
        if (status < 200 || status > 599) {
          reject(
            new Error(`the server answered ${status}, not an HTTP status`),
          );
          return;
        }
        resolve(new Response(null, { status }));
      };
      const request = send(
        url,
        {
          method: init.method ?? "GET",
          headers: Object.fromEntries(new Headers(init.headers)),
          lookup,
          ...(signal ? { signal } : {}),
        },
        answered,
      );
      // An abort answers with its reason, such as a TimeoutError.
      request.on("error", (error) =>
        reject(signal?.aborted ? signal.reason : error),
      );
      request.end(bodyOf(init.body));
    });
  };
}
