import { priceFits, type Vote } from "../../../lib/price-survey";
import { readSurvey, recordVote, withdrawVote } from "../../../db/price-feedback";

export const dynamic = "force-dynamic";
const cookieName = "arctic_price_respondent";

function respondent(req: Request) {
  const prefix = cookieName + "=";
  const id = (req.headers.get("cookie") ?? "").split(";").map(s => s.trim()).find(s => s.startsWith(prefix))?.slice(prefix.length);
  return id && /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/.test(id) ? id : null;
}

function reply(json: unknown, status = 200, extra: Record<string, string> = {}) {
  return Response.json(json, { status, headers: { "Cache-Control": "private, no-store", ...extra } });
}

async function serve(req: Request) {
  const existing = respondent(req);
  const id = existing ?? crypto.randomUUID();
  try {
    if (req.method !== "GET") {
      const origin = req.headers.get("origin");
      if (origin && new URL(req.url).origin !== origin && req.headers.get("sec-fetch-site") !== "same-origin") return reply({ error: "Open the survey on this site." }, 403);
      if (!existing) return reply({ error: "Reload the page and allow first-party cookies to save your response." }, 400);
      if (req.method === "DELETE") {
        await withdrawVote(id);
      } else {
        const vote = await req.json().catch(() => null) as Vote | null;
        if (!vote || !Number.isSafeInteger(vote.cents) || vote.cents < 0 || vote.cents > 10000000 ||
            typeof vote.fit !== "string" || !Object.hasOwn(priceFits, vote.fit)) {
          return reply({ error: "Enter a price from US$0 to US$100,000 and choose how the release fits." }, 400);
        }
        await recordVote(id, vote);
      }
    }
    const result = await readSurvey(id);
    const secure = new URL(req.url).protocol === "https:" ? "; Secure" : "";
    return reply(result, 200, existing ? {} : { "Set-Cookie": cookieName + "=" + id + "; HttpOnly; SameSite=Lax; Path=/api/price-feedback; Max-Age=31536000" + secure });
  } catch {
    return reply({ error: "The survey could not sync. Reload the responses before retrying." }, 503);
  }
}

export const GET = serve;
export const POST = serve;
export const DELETE = serve;
