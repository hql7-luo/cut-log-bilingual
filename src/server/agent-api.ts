import { classifyMeal, type FlexiblePolicy } from "../lib/meal-intent.ts";
import { DEFAULT_PROFILE, type Row, type FoodLog, type FlexibleMealScene } from "../lib/model.ts";
import { AGENT_TOKEN, IDEMPOTENCY_KEY, MAX_AGENT_BODY, AgentInputError, apiFoodRow, type normalizeAgentBatch } from "../lib/agent-contract.ts";
import { CLOUD_ENABLED, SUPABASE_KEY, SUPABASE_URL } from "../lib/public-config.ts";
import { json } from "./providers.ts";

export type AgentAction = "list" | "get" | "preview" | "assess_food" | "create" | "update" | "delete" | "create_workout";

export function agentToken(request: Request, tokenPattern = AGENT_TOKEN) {
  if (!CLOUD_ENABLED || process.env.FITNESS_AGENT_ENABLED !== "1") throw new AgentInputError("agent_disabled", "The agent API is disabled.", 503);
  const token = request.headers.get("authorization")?.replace(/^Bearer\s+/i, "") ?? "";
  if (!/^Bearer\s+/i.test(request.headers.get("authorization") ?? "") || !tokenPattern.test(token)) {
    throw new AgentInputError("invalid_token", "Use a dedicated connector bearer token.", 401);
  }
  return token;
}

export function idempotency(request: Request) {
  const key = request.headers.get("idempotency-key") ?? "";
  if (!IDEMPOTENCY_KEY.test(key)) throw new AgentInputError("idempotency_key_required", "Supply Idempotency-Key with 16–128 URL-safe characters.");
  return key;
}

export async function agentBody(request: Request) {
  if (Number(request.headers.get("content-length") ?? 0) > MAX_AGENT_BODY) throw new AgentInputError("body_too_large", "Request too large.", 413);
  const raw = await request.text();
  if (new TextEncoder().encode(raw).length > MAX_AGENT_BODY) throw new AgentInputError("body_too_large", "Request too large.", 413);
  try { return JSON.parse(raw); }
  catch { throw new AgentInputError("invalid_json", "Use a JSON object."); }
}

// The publishable key reaches a scoped RPC. PostgreSQL checks token, owner, quotas and revision.
async function callAgentRpc(rpc: "fitness_agent_request", token: string,
  action: AgentAction, document: unknown, key?: string) {
  const response = await fetch(SUPABASE_URL + "/rest/v1/rpc/" + rpc, {
    method: "POST", headers: { apikey: SUPABASE_KEY, "Content-Type": "application/json" },
    body: JSON.stringify({ p_token: token, p_action: action, p_document: document, p_key: key ?? null }),
    cache: "no-store", signal: AbortSignal.timeout(10_000), redirect: "error",
  });
  if (!response.ok) throw new Error("database_error");
  const data = await response.json();
  const status = Number(data?.status);
  if (!Number.isInteger(status) || status < 200 || status > 599) throw new Error("invalid_db_response");
  const { status: _status, ...body } = data;
  return { status, body };
}

export async function runAgent(token: string, action: AgentAction, document: unknown, key?: string) {
  try {
    const batch = document as ReturnType<typeof normalizeAgentBatch>;
    const decide = ({ rows, meal_context: context }: Record<string, unknown>) => {
      if (!context || !Array.isArray(rows)) return undefined;
      const contextData = context as { rows: Row[]; enabled: boolean; scene?: FlexibleMealScene; policy: FlexiblePolicy; today?: string };
      return classifyMeal(contextData.rows, rows.map(({ payload }: { payload: FoodLog }) => payload), batch.date, batch.meal,
        { intent: batch.meal_intent, scene: batch.meal_scene ?? contextData.scene }, contextData.enabled, { ...contextData.policy, today: contextData.today,
          profile: contextData.policy.profile ? { ...DEFAULT_PROFILE, ...contextData.policy.profile } : undefined });
    };
    let submitted = document;
    if (action === "create" && !batch.meal_intent && batch.flexible_mark === undefined) {
      const input = await callAgentRpc("fitness_agent_request", token, "assess_food", document, key);
      if (input.status !== 200) return { status: input.status, data: input.body };
      const context = input.body.meal_context as { cursor?: string } | undefined;
      if (decide(input.body) === "automatic" && context?.cursor !== undefined) {
        submitted = { ...batch, automatic_label: true, automatic_cursor: context.cursor };
      }
    }
    const { status, body: result } = await callAgentRpc("fitness_agent_request", token, action, submitted, key);
    const { rows, meal_context: _context, ...rest } = result;
    const items = Array.isArray(rows) ? rows.map(apiFoodRow) : undefined;
    const recommendation = action === "preview" && status === 200 ? decide(result) : undefined;
    return { status, data: { ...rest, ...(items ? { items } : {}),
      ...(recommendation ? { flexible_recommendation: recommendation } : {}) } };
  } catch { return { status: 503, data: { error: "agent_service_unavailable" } }; }
}

export async function agentResponse(handler: () => Promise<{ status: number; data: Record<string, unknown> }>) {
  try {
    const result = await handler();
    return json(result.data, result.status);
  } catch (failure) {
    if (failure instanceof AgentInputError) return json({ error: failure.code, message: failure.message }, failure.status);
    return json({ error: "agent_service_unavailable" }, 503);
  }
}
