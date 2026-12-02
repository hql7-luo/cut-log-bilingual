import { agentBody, agentResponse, agentToken } from "../../../../server/agent-api.ts";
import { SUPABASE_KEY, SUPABASE_URL } from "../../../../lib/public-config.ts";

async function rpc(name: "daybaseline_sync_steps" | "daybaseline_verify_steps", token: string, inputs: Record<string, unknown>) {
  const response = await fetch(SUPABASE_URL + "/rest/v1/rpc/" + name, {
    method: "POST",
    headers: { apikey: SUPABASE_KEY, "Content-Type": "application/json" },
    body: JSON.stringify({ p_token: token, ...inputs }),
    cache: "no-store",
    redirect: "error",
    signal: AbortSignal.timeout(8_000),
  });
  if (!response.ok) throw new Error("steps_unavailable");
  return response.json();
}

export function POST(request: Request) {
  return agentResponse(async () => {
    const token = agentToken(request, /^sleep_[a-f0-9]{64}$/);
    const payload: unknown = await agentBody(request);
    let result;
    try {
      result = await rpc("daybaseline_sync_steps", token, { p_payload: payload });
    } catch {
      return { status: 503, data: { verified: false, error: "steps_unavailable" } };
    }
    if ([401, 409, 422, 429].includes(result?.status))
      return { status: result.status, data: { verified: false, error: result.error } };
    if (result?.status === 200 && typeof result.receipt === "string") {
      try {
        const readback = await rpc("daybaseline_verify_steps", token, { p_receipt: result.receipt });
        if (readback?.status === 200 && readback.verified === true)
          return { status: 200, data: { verified: true, confirmed: readback.confirmed, saved: result.saved } };
      } catch {
        // Retrying the same source snapshot is safe if the first write committed.
      }
    }
    return { status: 503, data: { verified: false, error: "steps_readback_unavailable" } };
  });
}
