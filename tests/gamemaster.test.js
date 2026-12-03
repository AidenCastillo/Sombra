const { describe, test } = require("node:test");
const assert = require("node:assert/strict");
const request = require("supertest");
const { app, ctfDb, cleanup } = require("../test-support/support-app");

test.after(cleanup);

async function loginGamemaster() {
    const agent = request.agent(app);
    await agent
        .post("/gamemaster/login")
        .type("form")
        .send({ password: "test-gamemaster-password" })
        .expect(302);
    return agent;
}

async function registerParticipant(username, teamName) {
    const agent = request.agent(app);
    await agent
        .post("/ctf/register")
        .type("form")
        .send({ username, password: "ctf-password-123", teamName })
        .expect(302);
    return agent;
}

describe("Gamemaster operations and targeted effects", () => {
test("gamemaster controls persist trimmed state and update challenge availability", async () => {
    const gm = await loginGamemaster();

    await gm
        .post("/gamemaster/broadcast")
        .type("form")
        .send({ banner: "  Blue Team incident  " })
        .expect(302);
    await gm
        .post("/gamemaster/mode")
        .type("form")
        .send({ incidentMode: "1", watchMode: "0" })
        .expect(302);
    await gm
        .post("/gamemaster/game_control")
        .type("form")
        .send({ handicapMode: "1", freezeMode: "1", showRoutes: "1" })
        .expect(302);

    const state = await request(app).get("/portal/live-state").expect(200);
    assert.equal(state.body.gamemaster.banner, "Blue Team incident");
    assert.equal(state.body.gamemaster.incidentMode, true);
    assert.equal(state.body.gamemaster.watchMode, false);
    assert.equal(state.body.gamemaster.handicapMode, true);
    assert.equal(state.body.gamemaster.freezeMode, true);
    assert.equal(state.body.gamemaster.showRoutes, true);

    await gm
        .post("/gamemaster/challenge")
        .type("form")
        .send({ challengeId: "forgotten-backup", active: "0" })
        .expect(302);
    assert.equal(
        ctfDb
            .prepare("SELECT active FROM ctf_challenges WHERE id = ?")
            .get("forgotten-backup").active,
        0,
    );
});

test("gamemaster reverse actions validate targets, effects, and duration", async () => {
    const gm = await loginGamemaster();
    const teamId = ctfDb
        .prepare("INSERT INTO ctf_teams (team_name) VALUES (?)")
        .run("Target Team").lastInsertRowid;

    await gm
        .post("/gamemaster/reverse_attack")
        .type("form")
        .send({ teamId, effect: "unknown", duration: "30" })
        .expect(400)
        .expect("Invalid reverse attack effect.");
    await gm
        .post("/gamemaster/reverse_attack")
        .type("form")
        .send({ teamId, effect: "captcha", duration: "15" })
        .expect(400)
        .expect("Invalid reverse attack duration.");
    await gm
        .post("/gamemaster/reverse_attack")
        .type("form")
        .send({ teamId: "0", effect: "throttle", duration: "30" })
        .expect(400)
        .expect("Select a target team.");
    await gm
        .post("/gamemaster/reverse_attack")
        .type("form")
        .send({ teamId: "999999", effect: "captcha", duration: "30" })
        .expect(400)
        .expect("Target team not found.");

    await gm
        .post("/gamemaster/reverse_attack")
        .type("form")
        .send({ teamId, effect: "captcha", duration: "30" })
        .expect(302);
    const stored = ctfDb
        .prepare("SELECT key, value FROM ctf_gamemaster_state")
        .all();
    const state = Object.fromEntries(stored.map((row) => [row.key, row.value]));
    assert.equal(state.reverse_effect, "captcha");
    assert.equal(Number(state.reverse_team_id), Number(teamId));
    assert.ok(Number(state.reverse_until) > Date.now());
    assert.ok(state.reverse_nonce);

    await gm
        .post("/gamemaster/reverse_attack")
        .type("form")
        .send({ effect: "none" })
        .expect(302);
    assert.equal(
        ctfDb
            .prepare("SELECT value FROM ctf_gamemaster_state WHERE key = 'reverse_effect'")
            .get().value,
        "none",
    );
});

test("reverse effects are visible only to the targeted participant team", async () => {
    const target = await registerParticipant("target.user", "Target Team");
    const other = await registerParticipant("other.user", "Other Team");
    const teamId = ctfDb
        .prepare("SELECT id FROM ctf_teams WHERE team_name = ?")
        .get("Target Team").id;
    const gm = await loginGamemaster();

    await gm
        .post("/gamemaster/reverse_attack")
        .type("form")
        .send({ teamId, effect: "throttle", duration: "60" })
        .expect(302);

    const targetState = await target.get("/portal/live-state").expect(200);
    const otherState = await other.get("/portal/live-state").expect(200);
    assert.equal(targetState.body.gamemaster.reverseEffect, "throttle");
    assert.ok(targetState.body.gamemaster.reverseUntil > Date.now());
    assert.equal(otherState.body.gamemaster.reverseEffect, "none");
});

test("gamemaster routes require an authenticated session", async () => {
    await request(app)
        .post("/gamemaster/broadcast")
        .type("form")
        .send({ banner: "unauthorized" })
        .expect(302)
        .expect("Location", "/gamemaster/login");
});
});
