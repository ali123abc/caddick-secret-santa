"use strict";

const CONFIG_KEY = "caddicks:supabase";
const ROOM_PREFIX = "caddicks:room:";
const panel = document.getElementById("app-panel");
const setupCard = document.getElementById("setup-card");
const yearElement = document.getElementById("year");
const query = new URLSearchParams(window.location.search);
const sharedConfig = window.CADDICKS_CONFIG;
const hasSharedConfig = Boolean(sharedConfig && sharedConfig.url && sharedConfig.key);
let config = hasSharedConfig
  ? { url: sharedConfig.url.replace(/\/+$/, ""), key: sharedConfig.key }
  : readJson(localStorage.getItem(CONFIG_KEY));
let roomCode = normalizeCode(query.get("code")) || localStorage.getItem("caddicks:current-room") || "";
let message = null;
let busy = false;
let setupListenersInitialized = false;

yearElement.textContent = String(new Date().getFullYear());

function readJson(value) {
  if (!value) return null;
  try { return JSON.parse(value); } catch { return null; }
}

function normalizeCode(value) {
  return typeof value === "string" ? value.trim().toUpperCase() : "";
}

function escapeHtml(value) {
  return String(value ?? "").replace(/[&<>"']/g, (char) => ({
    "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;"
  })[char]);
}

function roomData(code = roomCode) {
  return readJson(localStorage.getItem(ROOM_PREFIX + code)) || {};
}

function saveRoom(code, data) {
  localStorage.setItem(ROOM_PREFIX + code, JSON.stringify(data));
  localStorage.setItem("caddicks:current-room", code);
}

function inviteUrl(code) {
  const url = new URL(window.location.href);
  url.search = "";
  url.searchParams.set("code", code);
  return url.toString();
}

function showError(error) {
  message = { type: "error", text: error.message || "Something went wrong. Please try again." };
  render();
}

function renderMessage() {
  if (!message) return "";
  const html = `<p class="${message.type === "error" ? "error-message" : "success-message"}" role="status">${escapeHtml(message.text)}</p>`;
  message = null;
  return html;
}

async function api(action, payload = {}) {
  if (!config || !config.url || !config.key) throw new Error("Connect the family draw to Supabase first.");
  const response = await fetch(`${config.url}/functions/v1/caddicks`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "apikey": config.key,
      "Authorization": `Bearer ${config.key}`
    },
    body: JSON.stringify({ action, ...payload })
  });
  const result = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(result.error || `The family draw could not be reached (${response.status}).`);
  return result;
}

function formMarkup({ title, eyebrow, submit, includeBudget = false, includeEventTitle = false, name = "", wishes = "", budget = "" }) {
  return `
    <div class="panel-head">
      <div class="step-label">${escapeHtml(eyebrow)}</div>
      <h2>${escapeHtml(title)}</h2>
    </div>
    <div class="panel-body">
      ${renderMessage()}
      <form id="signup-form">
        ${includeEventTitle ? `<label class="field"><span>Give your draw a name</span><input name="eventTitle" maxlength="60" value="The Caddick Christmas Draw" required></label>` : ""}
        <div class="${includeBudget ? "field-row" : ""}">
          <label class="field"><span>Your name</span><input name="name" maxlength="50" placeholder="e.g. Alex Caddick" value="${escapeHtml(name)}" autocomplete="name" required></label>
          ${includeBudget ? `<label class="field"><span>Gift budget <small>optional</small></span><input name="budget" maxlength="40" placeholder="e.g. £20" value="${escapeHtml(budget)}"></label>` : ""}
        </div>
        <label class="field"><span>Your wish list <small>optional</small></span><textarea name="wishes" maxlength="500" placeholder="Favourite things, sizes, hobbies, or a few ideas…">${escapeHtml(wishes)}</textarea></label>
        <button class="button button-dark" type="submit" ${busy ? "disabled" : ""}>${busy ? "Just a moment…" : `${escapeHtml(submit)} <span class="arrow" aria-hidden="true">→</span>`}</button>
      </form>
      <p class="privacy-note"><span aria-hidden="true">✦</span><span>Your wish list is only shown to the person buying for you. Even the organiser can't see the matches.</span></p>
    </div>`;
}

function renderHome() {
  panel.innerHTML = `${formMarkup({
    eyebrow: "START A CADDICK TRADITION",
    title: "Host the family draw",
    submit: "Create the Secret Santa",
    includeBudget: true,
    includeEventTitle: true
  })}
  <div class="panel-body" style="padding-top:0">
    <div class="divider">OR</div>
    <form id="join-form">
      <label class="field"><span>Join with your family invite code</span><input name="code" maxlength="8" placeholder="e.g. 7KPX4M9Q" autocapitalize="characters" required></label>
      <button class="button button-outline" type="submit">Join the family draw <span class="arrow" aria-hidden="true">→</span></button>
    </form>
  </div>`;
  const signupForm = document.getElementById("signup-form");
  signupForm.addEventListener("submit", createDraw);
  document.getElementById("join-form").addEventListener("submit", (event) => {
    event.preventDefault();
    openRoom(normalizeCode(new FormData(event.currentTarget).get("code")));
  });
}

function renderJoin(eventInfo) {
  panel.innerHTML = formMarkup({
    eyebrow: "YOU'RE INVITED",
    title: "Join the Caddick draw",
    submit: "Join the Secret Santa"
  }) + `<div class="panel-body" style="padding-top:0"><button class="text-button" id="back-home" type="button">← Back to start</button></div>`;
  document.getElementById("signup-form").addEventListener("submit", joinDraw);
  document.getElementById("back-home").addEventListener("click", () => {
    roomCode = "";
    updateUrl("");
    render();
  });
  if (eventInfo) {
    const heading = panel.querySelector(".panel-head h2");
    heading.textContent = eventInfo.title || "Join the Caddick draw";
  }
}

function renderDashboard(data) {
  const { event, participant, recipient } = data;
  const isHost = Boolean(roomData().organizerKey);
  const drawn = Boolean(event.drawnAt);
  const registered = Boolean(participant);
  const count = Number(event.participantCount) || 0;
  const share = inviteUrl(roomCode);
  panel.innerHTML = `
    <div class="panel-head">
      <div class="event-summary">
        <div><div class="step-label">${drawn ? "THE SECRET IS OUT" : "YOUR FAMILY DRAW"}</div><div class="event-title">${escapeHtml(event.title)}</div></div>
        <span class="count-pill">${count} ${count === 1 ? "person" : "people"}</span>
      </div>
      <p class="status-copy">${drawn ? "The names have been drawn. Your little surprise is waiting below." : `${event.budget ? `Suggested gift budget: ${escapeHtml(event.budget)}. ` : ""}The more Caddicks, the merrier. Invite everyone to add their wish list.`}</p>
    </div>
    <div class="panel-body">
      ${renderMessage()}
      ${!drawn ? `<div class="share-box"><span class="share-url">${escapeHtml(share)}</span><button class="copy-button" id="copy-link" type="button">Copy invite</button></div>` : ""}
      ${registered ? `
        <div class="section-heading"><h2>You're on the list</h2><span class="micro-label">✦ &nbsp;${escapeHtml(participant.name)}</span></div>
        ${drawn && recipient ? `
          <div class="recipient-card">
            <div class="micro-label">YOUR SECRET SANTA RECIPIENT</div>
            <div class="recipient-name">${escapeHtml(recipient.name)}</div>
            ${recipient.wishes ? `<div class="micro-label">A FEW THINGS THEY'D LOVE</div><p class="recipient-wishes">${escapeHtml(recipient.wishes)}</p>` : `<p class="recipient-wishes">No wish list this time — surprise them with something lovely.</p>`}
          </div>
          <p class="result-reminder">Psst… this is your secret to keep. The organiser can't see anyone else's match.</p>` : `
          <p class="participant-note">Lovely! Your wish list is tucked away, ready for your Secret Santa. We'll reveal your person here when the draw is done.</p>`}
      ` : `
        <div class="section-heading"><h2>Save your seat</h2><span class="micro-label">A CADDICK TRADITION</span></div>
        ${drawn ? `<p class="participant-note">This draw has already happened, so new sign-ups are closed.</p>` : `
          <form id="signup-form">
            <label class="field"><span>Your name</span><input name="name" maxlength="50" placeholder="e.g. Alex Caddick" autocomplete="name" required></label>
            <label class="field"><span>Your wish list <small>optional</small></span><textarea name="wishes" maxlength="500" placeholder="Favourite things, sizes, hobbies, or a few ideas…"></textarea></label>
            <button class="button button-dark" type="submit" ${busy ? "disabled" : ""}>${busy ? "Just a moment…" : `Join the Secret Santa <span class="arrow" aria-hidden="true">→</span>`}</button>
          </form>
          <p class="privacy-note"><span aria-hidden="true">✦</span><span>Your wish list is only shown to the person buying for you. Even the organiser can't see the matches.</span></p>`}
      `}
      ${isHost && !drawn ? `
        <div class="draw-area">
          <div class="section-heading"><h2>Ready to draw?</h2><span class="micro-label">HOST CONTROLS</span></div>
          <p class="participant-note">${count < 2 ? "Wait for at least one more person to join before drawing names." : "Everyone joined? Draw once to secretly assign each person a different Caddick."}</p>
          <button class="button button-red" id="draw-button" type="button" ${count < 2 || busy ? "disabled" : ""}>${busy ? "Drawing…" : `Draw the names <span aria-hidden="true">✦</span>`}</button>
          <p class="draw-caution">This can't be undone. Nobody, including the host, can see everyone else's match.</p>
        </div>` : ""}
      ${isHost && !drawn ? `<p class="privacy-note" style="margin-top:16px"><span aria-hidden="true">🔑</span><span>Keep this device's browser data: it holds your private host key and your personal match access.</span></p>` : ""}
      <div class="divider">A LITTLE MORE MAGIC</div>
      <button class="text-button" id="leave-room" type="button">← Use a different invite or start a new draw</button>
    </div>`;

  const copyButton = document.getElementById("copy-link");
  if (copyButton) copyButton.addEventListener("click", copyInvite);
  const signupForm = document.getElementById("signup-form");
  if (signupForm) signupForm.addEventListener("submit", joinDraw);
  const drawButton = document.getElementById("draw-button");
  if (drawButton) drawButton.addEventListener("click", drawNames);
  document.getElementById("leave-room").addEventListener("click", () => {
    roomCode = "";
    localStorage.removeItem("caddicks:current-room");
    updateUrl("");
    render();
  });
}

function updateUrl(code) {
  const url = new URL(window.location.href);
  url.search = "";
  if (code) url.searchParams.set("code", code);
  window.history.replaceState({}, "", url);
}

async function createDraw(event) {
  event.preventDefault();
  const fields = new FormData(event.currentTarget);
  busy = true;
  render();
  try {
    const result = await api("create", {
      title: String(fields.get("eventTitle") || "").trim(),
      name: String(fields.get("name") || "").trim(),
      wishes: String(fields.get("wishes") || "").trim(),
      budget: String(fields.get("budget") || "").trim()
    });
    roomCode = result.code;
    saveRoom(roomCode, { participantKey: result.participantKey, organizerKey: result.organizerKey });
    updateUrl(roomCode);
    message = { type: "success", text: "Your family draw is ready. Share the invite with everyone!" };
    await loadRoom();
  } catch (error) {
    busy = false;
    showError(error);
  }
}

async function openRoom(code) {
  if (!/^[A-Z0-9]{8}$/.test(code)) {
    message = { type: "error", text: "Enter the 8-character invite code from your family." };
    render();
    return;
  }
  roomCode = code;
  localStorage.setItem("caddicks:current-room", code);
  updateUrl(code);
  await loadRoom();
}

async function joinDraw(event) {
  event.preventDefault();
  const fields = new FormData(event.currentTarget);
  busy = true;
  panel.innerHTML = `<div class="loading-state"><span class="spinner"></span> Adding you to the family list…</div>`;
  try {
    const result = await api("join", {
      code: roomCode,
      name: String(fields.get("name") || "").trim(),
      wishes: String(fields.get("wishes") || "").trim()
    });
    saveRoom(roomCode, { ...roomData(), participantKey: result.participantKey });
    message = { type: "success", text: "You're in! Your wish list is tucked away." };
    await loadRoom();
  } catch (error) {
    busy = false;
    showError(error);
  }
}

async function drawNames() {
  if (!window.confirm("Ready to draw? This is final, and nobody will be able to see all the matches. You will only see your own.")) return;
  busy = true;
  panel.innerHTML = `<div class="loading-state"><span class="spinner"></span> Tucking the names into their envelopes…</div>`;
  try {
    await api("draw", { code: roomCode, organizerKey: roomData().organizerKey });
    message = { type: "success", text: "The draw is done! Your own recipient is revealed below." };
    await loadRoom();
  } catch (error) {
    busy = false;
    showError(error);
  }
}

async function copyInvite() {
  const button = document.getElementById("copy-link");
  try {
    await navigator.clipboard.writeText(inviteUrl(roomCode));
  } catch {
    const input = document.createElement("textarea");
    input.value = inviteUrl(roomCode);
    input.style.position = "fixed";
    input.style.opacity = "0";
    document.body.appendChild(input);
    input.select();
    const copied = document.execCommand("copy");
    input.remove();
    if (!copied) {
      message = { type: "error", text: "Couldn't copy automatically. Press and hold the invite link to copy it." };
      render();
      return;
    }
  }
  button.textContent = "Copied!";
  window.setTimeout(() => {
    if (document.body.contains(button)) button.textContent = "Copy invite";
  }, 1800);
}

async function loadRoom() {
  busy = true;
  panel.innerHTML = `<div class="loading-state"><span class="spinner"></span> Checking the family list…</div>`;
  try {
    const access = roomData();
    const result = await api("status", {
      code: roomCode,
      participantKey: access.participantKey || ""
    });
    busy = false;
    renderDashboard(result);
  } catch (error) {
    busy = false;
    if (/not found|unknown invite/i.test(error.message)) {
      message = { type: "error", text: "We couldn't find that family invite. Check the code with the person who shared it." };
      renderJoin();
      return;
    }
    if (/private key|participant/i.test(error.message)) {
      const savedRoom = roomData();
      delete savedRoom.participantKey;
      saveRoom(roomCode, savedRoom);
      message = { type: "error", text: "This browser doesn't have your sign-up saved. Please join with your name again." };
      await loadRoom();
      return;
    }
    showError(error);
  }
}

function setupControls() {
  const connected = Boolean(config && config.url && config.key);
  setupCard.hidden = hasSharedConfig;
  const toggle = document.getElementById("setup-toggle");
  const form = document.getElementById("setup-form");
  setupCard.querySelector("h2").textContent = connected ? "Family backend connected" : "One little setup step";
  setupCard.querySelector("p").textContent = connected
    ? "Your private family draw is connected. Update these settings if you change Supabase projects."
    : "Connect a free Supabase project to share sign-ups across the family and keep every draw private.";
  if (form.hidden) toggle.textContent = connected ? "Change connection →" : "Set up the family draw →";
  if (setupListenersInitialized) {
    return;
  }
  toggle.addEventListener("click", () => {
    form.hidden = !form.hidden;
    toggle.textContent = form.hidden
      ? (config ? "Change connection →" : "Set up the family draw →")
      : "Hide setup";
  });
  form.addEventListener("submit", (event) => {
    event.preventDefault();
    const url = document.getElementById("project-url").value.trim().replace(/\/+$/, "");
    const key = document.getElementById("anon-key").value.trim();
    if (!/^https:\/\/[a-z0-9-]+\.supabase\.co$/i.test(url)) {
      message = { type: "error", text: "Enter your Supabase project URL, such as https://your-project.supabase.co." };
      render();
      return;
    }
    config = { url, key };
    localStorage.setItem(CONFIG_KEY, JSON.stringify(config));
    form.hidden = true;
    render();
  });
  setupListenersInitialized = true;
}

function render() {
  setupControls();
  if (!config || !config.url || !config.key) {
    panel.innerHTML = `<div class="panel-head"><div class="step-label">READY WHEN YOU ARE</div><h2>Bring the family together</h2></div><div class="panel-body"><p class="participant-note">Connect your free family draw backend below to start a shared, private Secret Santa.</p><p class="privacy-note"><span aria-hidden="true">✦</span><span>It's designed for phones, and the secret matches stay private — even from the person hosting.</span></p></div>`;
    return;
  }
  if (roomCode) {
    loadRoom();
    return;
  }
  renderHome();
}

document.getElementById("project-url").value = config && config.url ? config.url : "";
document.getElementById("anon-key").value = config && config.key ? config.key : "";
render();
