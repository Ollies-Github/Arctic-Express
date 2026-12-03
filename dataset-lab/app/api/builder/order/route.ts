import { offerFile, summary } from "../../../../lib/edition-offer";
import { buildEdition, digest, serialize } from "../../../../lib/dataset-builder";
import {
  productId,
  testLink,
  verifyPaid,
  type ProviderCheckout,
} from "../../../../lib/build-order";
import {
  attachOrder,
  creemKey,
  loadOrder,
  recordPaid,
  saveOrder,
} from "../../../../db/custom-orders";
export const dynamic = "force-dynamic";
const api = "https://test-api.creem.io/v1/checkouts";
const reply = (body: object, status = 200) =>
  Response.json(body, { status, headers: { "Cache-Control": "no-store" } });
function originFor(request: Request) {
  const incoming = new URL(request.url);
  if (["localhost", "127.0.0.1", "[::1]"].includes(incoming.hostname)) {
    const host = request.headers.get("host");
    if (host && /^(?:localhost|127\.0\.0\.1|\[::1\])(?::\d{1,5})?$/.test(host))
      return incoming.protocol + "//" + host;
    return incoming.origin;
  }
  const u = new URL(
    process.env.ARCTIC_SITE_ORIGIN || "https://arctic-dataset-lab.arnz.chatgpt.site",
  );
  if (u.protocol !== "https:") throw Error("Configure an HTTPS site address.");
  return u.origin;
}
async function provider(key: string, id?: string, create?: object) {
  const response = await fetch(id ? api + "?checkout_id=" + encodeURIComponent(id) : api, {
    method: id ? "GET" : "POST",
    headers: { "Content-Type": "application/json", "x-api-key": key },
    ...(create ? { body: JSON.stringify(create) } : {}),
    signal: AbortSignal.timeout(18000),
    cache: "no-store",
  });
  if (!response.ok)
    throw Error("Creem test checkout returned HTTP " + response.status + ". Retry this order.");
  return (await response.json()) as ProviderCheckout;
}
export async function POST(request: Request) {
  const origin = request.headers.get("origin");
  if (origin && origin !== new URL(request.url).origin && origin !== originFor(request))
    return reply({ error: "Open checkout from this site." }, 403);
  const bytes = await request.arrayBuffer();
  if (bytes.byteLength > 700000)
    return reply({ error: "Reduce the number or size of the source rows." }, 413);
  let args;
  try {
    args = JSON.parse(new TextDecoder().decode(bytes));
  } catch {
    return reply({ error: "Invalid edition request." }, 400);
  }
  if (!args || typeof args !== "object") return reply({ error: "Enter an edition request." }, 400);
  if (args.action === "preview") {
    try {
      const release = await offerFile(args.sha);
      return release
        ? reply(summary(release))
        : reply({ error: "This edition link could not be found." }, 404);
    } catch {
      return reply({ error: "The edition store is unavailable. Try again." }, 503);
    }
  }
  if (!["create", "download", "share"].includes(args.action))
    return reply({ error: "Unknown edition operation." }, 400);
  const isShare = args.action === "share";
  if (!isShare && (typeof args.claim !== "string" || !/^[0-9a-f]{64}$/.test(args.claim)))
    return reply({ error: "Missing order receipt. Start checkout in this browser." }, 400);
  const id = isShare ? "" : (await digest("arctic-order:" + args.claim)).slice(0, 40);
  if (args.action === "create" || isShare) {
    if (!isShare && /^https?:\/\/(?:127\.0\.0\.1|\[::1\])(?::|$)/.test(originFor(request)))
      return reply(
        {
          error:
            "For a local test checkout, open this app at localhost on the same port. Creem accepts localhost as a return address.",
        },
        422,
      );
    const key = creemKey();
    if (!isShare && !key)
      return reply(
        {
          error:
            "Creem test checkout is unavailable on this host. Your edition can still be reviewed.",
        },
        503,
      );
    let release;
    try {
      if (!isShare && args.offer !== undefined) {
        release = await offerFile(args.offer);
        if (!release) return reply({ error: "This edition link could not be found." }, 404);
      } else {
        const build = buildEdition(args.recipe);
        if (!build.included.some((row) => row.matched))
          return reply({ error: "Include at least one matched source row before checkout." }, 422);
        release = await serialize(build);
      }
      if (release.bytes > 1600000)
        return reply({ error: "Narrow the edition to 1.6 MB before checkout." }, 413);
      if (args.sha !== release.sha)
        return reply({ error: "The preview changed. Review the current edition and retry." }, 409);
    } catch (e) {
      return reply({ error: e instanceof Error ? e.message : "Invalid dataset rules." }, 422);
    }
    try {
      if (isShare) {
        await saveOrder("offer:" + release.sha, release.sha, release.body);
        return reply({ sha: release.sha, path: "/buy?edition=" + release.sha });
      }
      await saveOrder(id, release.sha, release.body);
      const frozen = await loadOrder(id);
      if (!frozen || frozen.digest !== release.sha)
        return reply({ error: "This order belongs to a different edition." }, 409);
      if (frozen.checkout_url)
        return reply({ url: frozen.checkout_url, order: id, sha: frozen.digest });
      const c = await provider(key!, undefined, {
        product_id: productId,
        request_id: id,
        success_url:
          originFor(request) +
          (args.offer ? "/buy?edition=" + release.sha + "&order=" : "/builder?order=") +
          id,
        metadata: { edition_sha256: release.sha, application: "arctic-custom-v1" },
      });
      const url = testLink(c.checkout_url);
      if (!url || !c.id)
        return reply({ error: "Creem did not supply a valid sandbox checkout." }, 502);
      await attachOrder(id, c.id, url);
      const saved = await loadOrder(id);
      if (!saved?.checkout_url)
        return reply({ error: "Retry to recover this reserved checkout." }, 503);
      return reply({ url: saved.checkout_url, order: id, sha: release.sha });
    } catch (e) {
      return reply(
        {
          error:
            e instanceof Error && e.message.startsWith("Creem test")
              ? e.message
              : "The order could not be saved or connected to Creem. Retry this same order.",
        },
        502,
      );
    }
  }
  try {
    const o = await loadOrder(id);
    if (!o || !o.checkout_id || o.id !== args.order)
      return reply({ error: "This browser receipt does not match that order." }, 404);
    if (!o.paid_order) {
      const key = creemKey();
      if (!key)
        return reply(
          { error: "Creem verification is unavailable. Keep this receipt and retry." },
          503,
        );
      const c = await provider(key, o.checkout_id);
      if (!verifyPaid(c, o))
        return reply(
          { error: "Payment for this exact edition has not been verified by Creem." },
          402,
        );
      await recordPaid(id, o.checkout_id, c.order!.id!);
    }
    if ((await digest(o.payload)) !== o.digest)
      return reply({ error: "The stored file failed its integrity check." }, 500);
    return new Response(o.payload, {
      headers: {
        "Content-Type": "application/json; charset=utf-8",
        "Cache-Control": "private, no-store",
        "Content-Disposition": 'attachment; filename="arctic-' + o.digest.slice(0, 12) + '.json"',
        "X-Edition-SHA256": o.digest,
      },
    });
  } catch {
    return reply(
      { error: "Creem or the order store is unavailable. Retry with this receipt." },
      502,
    );
  }
}
