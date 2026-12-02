const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};

const encoder = new TextEncoder();
const codeAlphabet = "23456789ABCDEFGHJKLMNPQRSTUVWXYZ";

function response(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeaders, "Content-Type": "application/json" },
  });
}

function fail(message: string, status = 400): never {
  throw Object.assign(new Error(message), { status });
}

function text(value: unknown, label: string, maxLength: number, required = true): string {
  if (typeof value !== "string") {
    if (!required && (value === undefined || value === null)) return "";
    fail(`${label} is required.`);
  }
  const result = value.trim();
  if (required && !result) fail(`${label} is required.`);
  if (result.length > maxLength) fail(`${label} must be ${maxLength} characters or fewer.`);
  return result;
}

function randomKey(byteCount = 32): string {
  const bytes = crypto.getRandomValues(new Uint8Array(byteCount));
  return Array.from(bytes, (byte) => byte.toString(16).padStart(2, "0")).join("");
}

function randomCode(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(8));
  return Array.from(bytes, (byte) => codeAlphabet[byte % codeAlphabet.length]).join("");
}

async function hashKey(key: string): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", encoder.encode(key));
  return Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, "0")).join("");
}

function getEnvironment() {
  const url = Deno.env.get("SUPABASE_URL");
  const serviceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
  if (!url || !serviceKey) fail("The family draw server is not fully configured.", 503);
  return { url: url.replace(/\/+$/, ""), serviceKey };
}

async function database(path: string, init: RequestInit = {}): Promise<any> {
  const { url, serviceKey } = getEnvironment();
  const response = await fetch(`${url}/rest/v1/${path}`, {
    ...init,
    headers: {
      apikey: serviceKey,
      Authorization: `Bearer ${serviceKey}`,
      "Content-Type": "application/json",
      ...(init.headers || {}),
    },
  });
  const result = await response.text();
  if (!response.ok) {
    let detail = result;
    try { detail = JSON.parse(result).message || result; } catch { /* Keep the database response. */ }
    const error = new Error(detail);
    Object.assign(error, { status: response.status });
    throw error;
  }
  return result ? JSON.parse(result) : null;
}

function normalizeCode(value: unknown): string {
  const code = text(value, "Invite code", 8).toUpperCase();
  if (!/^[A-Z0-9]{8}$/.test(code)) fail("Enter a valid 8-character invite code.");
  return code;
}

async function getEvent(code: string): Promise<any> {
  const rows = await database(`caddick_events?code=eq.${encodeURIComponent(code)}&select=code,title,budget,created_at,drawn_at`);
  if (!rows.length) fail("Invite not found. Check the code and try again.", 404);
  return rows[0];
}

async function handleCreate(body: Record<string, unknown>): Promise<Response> {
  const title = text(body.title, "Draw name", 60);
  const name = text(body.name, "Your name", 50);
  const wishes = text(body.wishes, "Wish list", 500, false);
  const budget = text(body.budget, "Gift budget", 40, false);
  const participantKey = randomKey();
  const organizerKey = randomKey();
  const code = randomCode();

  const [participantHash, organizerHash] = await Promise.all([
    hashKey(participantKey),
    hashKey(organizerKey),
  ]);
  await database("caddick_events", {
    method: "POST",
    headers: { Prefer: "return=minimal" },
    body: JSON.stringify({ code, title, budget, organizer_secret_hash: organizerHash }),
  });
  await database("caddick_participants", {
    method: "POST",
    headers: { Prefer: "return=minimal" },
    body: JSON.stringify({
      event_code: code,
      name,
      wishes,
      secret_hash: participantHash,
    }),
  });
  return response({ code, participantKey, organizerKey });
}

async function handleJoin(body: Record<string, unknown>): Promise<Response> {
  const code = normalizeCode(body.code);
  const name = text(body.name, "Your name", 50);
  const wishes = text(body.wishes, "Wish list", 500, false);
  const participantKey = randomKey();
  const result = await database("rpc/caddick_register_participant", {
    method: "POST",
    body: JSON.stringify({
      p_code: code,
      p_name: name,
      p_wishes: wishes,
      p_secret_hash: await hashKey(participantKey),
    }),
  });
  return response({ code, participantKey, participant: result });
}

async function handleStatus(body: Record<string, unknown>): Promise<Response> {
  const code = normalizeCode(body.code);
  const event = await getEvent(code);
  const countRows = await database(`caddick_participants?event_code=eq.${encodeURIComponent(code)}&select=id`);
  const result: Record<string, unknown> = {
    event: {
      title: event.title,
      budget: event.budget,
      drawnAt: event.drawn_at,
      participantCount: countRows.length,
    },
    participant: null,
    recipient: null,
  };

  const participantKey = text(body.participantKey, "Participant key", 128, false);
  if (participantKey) {
    const participantRows = await database(
      `caddick_participants?event_code=eq.${encodeURIComponent(code)}&secret_hash=eq.${await hashKey(participantKey)}&select=id,name`,
    );
    if (!participantRows.length) fail("Your participant key isn't valid in this draw. Please join again.", 403);
    result.participant = { name: participantRows[0].name };
    if (event.drawn_at) {
      const assigned = await database(
        `caddick_participants?id=eq.${encodeURIComponent(participantRows[0].id)}&select=assigned_to`,
      );
      if (assigned[0]?.assigned_to) {
        const recipientRows = await database(
          `caddick_participants?id=eq.${encodeURIComponent(assigned[0].assigned_to)}&select=name,wishes`,
        );
        if (recipientRows[0]) result.recipient = recipientRows[0];
      }
    }
  }
  return response(result);
}

async function handleDraw(body: Record<string, unknown>): Promise<Response> {
  const code = normalizeCode(body.code);
  const organizerKey = text(body.organizerKey, "Host key", 128);
  const event = await getEvent(code);
  const eventRows = await database(
    `caddick_events?code=eq.${encodeURIComponent(code)}&select=organizer_secret_hash`,
  );
  const storedHash = eventRows[0]?.organizer_secret_hash;
  if (!storedHash || storedHash !== await hashKey(organizerKey)) fail("Only the host can draw these names.", 403);
  if (event.drawn_at) fail("This family draw has already happened.", 409);

  await database("rpc/caddick_draw_names", {
    method: "POST",
    body: JSON.stringify({ p_code: code }),
  });
  return response({ drawn: true });
}

Deno.serve(async (request: Request) => {
  if (request.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });
  if (request.method !== "POST") return response({ error: "Use POST for family draw actions." }, 405);

  try {
    getEnvironment();
    const body = await request.json();
    if (!body || typeof body !== "object" || Array.isArray(body)) fail("Invalid request.");
    const action = text(body.action, "Action", 20);
    switch (action) {
      case "create": return await handleCreate(body);
      case "join": return await handleJoin(body);
      case "status": return await handleStatus(body);
      case "draw": return await handleDraw(body);
      default: fail("Unknown family draw action.");
    }
  } catch (error) {
    const status = Number((error as { status?: number }).status) || 400;
    const detail = error instanceof Error ? error.message : "The family draw could not be completed.";
    if (detail.includes("duplicate key")) return response({ error: "That name has already signed up. Ask them to use a different name." }, 409);
    if (detail.includes("EVENT_NOT_FOUND")) return response({ error: "Invite not found. Check the code and try again." }, 404);
    if (detail.includes("DRAW_ALREADY_COMPLETE")) return response({ error: "This family draw has already happened." }, 409);
    if (detail.includes("NEED_AT_LEAST_TWO")) return response({ error: "At least two people must join before drawing names." }, 409);
    console.error("Caddick Secret Santa request failed:", detail);
    return response({ error: detail }, status);
  }
});
