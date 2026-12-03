const { describe, test } = require("node:test");
const assert = require("node:assert/strict");
const request = require("supertest");
const challenges = require("../src/challenges/registry");
const { app, ctfDb, cleanup } = require("../test-support/support-app");

test.after(cleanup);

async function register(username, teamName, agent = request.agent(app)) {
    await agent
        .post("/ctf/register")
        .type("form")
        .send({ username, password: "ctf-password-123", teamName })
        .expect(302)
        .expect("Location", "/ctf");
    return agent;
}

describe("CTF participant sessions and registration", () => {
    test("CTF registration validates fields and prevents duplicate usernames", async () => {
        const invalid = [
            { username: "ab", password: "ctf-password-123", teamName: "Team" },
            { username: "valid.user", password: "short", teamName: "Team" },
            {
                username: "valid.user",
                password: "ctf-password-123",
                teamName: "!",
            },
        ];

        for (const fields of invalid) {
            await request(app)
                .post("/ctf/register")
                .type("form")
                .send(fields)
                .expect(400);
        }

        await register("duplicate.user", "Duplicate Team");
        await request(app)
            .post("/ctf/register")
            .type("form")
            .send({
                username: "duplicate.user",
                password: "ctf-password-123",
                teamName: "Other Team",
            })
            .expect(409)
            .expect("That username is already registered.");
    });

    test("CTF registration and login create a participant session", async () => {
        const participant = await register("state.user", "State Team");
        const state = await participant.get("/ctf/state").expect(200);

        assert.equal(state.body.username, "state.user");
        assert.equal(state.body.teamName, "State Team");
        assert.ok(state.body.challenges.length > 0);
        assert.ok(
            state.body.challenges.every((challenge) => challenge.active === 1),
        );
        assert.ok(
            state.body.challenges.every(
                (challenge) =>
                    !Object.prototype.hasOwnProperty.call(challenge, "flag"),
            ),
        );

        await participant.post("/ctf/logout").expect(302);
        assert.equal(
            (await participant.get("/ctf/state").expect(200)).body.username,
            null,
        );

        await request(app)
            .post("/ctf/login")
            .type("form")
            .send({ username: "state.user", password: "wrong-password" })
            .expect(401)
            .expect("Invalid username or password.");

        await participant
            .post("/ctf/login")
            .type("form")
            .send({ username: "state.user", password: "ctf-password-123" })
            .expect(302);
        assert.equal(
            (await participant.get("/ctf/state").expect(200)).body.username,
            "state.user",
        );
    });
});

describe("CTF challenge submissions and scoring", () => {
    test("flag submissions record incorrect attempts, award points once, and reject repeats", async () => {
        const participant = await register("scoring.user", "Scoring Team");
        const challenge = challenges.find(
            (entry) => entry.id === "forgotten-backup",
        );
        const team = ctfDb
            .prepare("SELECT id FROM ctf_teams WHERE team_name = ?")
            .get("Scoring Team");

        await participant
            .post("/ctf/submit")
            .type("form")
            .send({ challengeId: challenge.id, flag: "SOMBRA{wrong}" })
            .expect(302)
            .expect("Location", "/ctf?status=incorrect");
        assert.equal(
            ctfDb
                .prepare(
                    "SELECT is_correct FROM ctf_attempts WHERE team_id = ?",
                )
                .get(team.id).is_correct,
            0,
        );

        await participant
            .post("/ctf/submit")
            .type("form")
            .send({ challengeId: challenge.id, flag: challenge.flag })
            .expect(302)
            .expect("Location", "/ctf?status=correct");
        assert.deepEqual(
            ctfDb
                .prepare(
                    "SELECT points_awarded FROM ctf_solves WHERE team_id = ?",
                )
                .get(team.id),
            { points_awarded: challenge.points },
        );

        await participant
            .post("/ctf/submit")
            .type("form")
            .send({ challengeId: challenge.id, flag: challenge.flag })
            .expect(302)
            .expect("Location", "/ctf?status=already-solved");
        assert.equal(
            ctfDb
                .prepare(
                    "SELECT COUNT(*) AS count FROM ctf_attempts WHERE team_id = ?",
                )
                .get(team.id).count,
            2,
        );

        const updatedState = await participant.get("/ctf/state").expect(200);
        assert.equal(updatedState.body.teamScore.points, challenge.points);
        assert.deepEqual(updatedState.body.solvedIds, [challenge.id]);
    });

    test("CTF submissions reject anonymous, unknown, inactive, and empty flags", async () => {
        await request(app)
            .post("/ctf/submit")
            .type("form")
            .send({ challengeId: "forgotten-backup", flag: "anything" })
            .expect(302)
            .expect("Location", "/ctf");

        const participant = await register(
            "validation.user",
            "Validation Team",
        );
        await participant
            .post("/ctf/submit")
            .type("form")
            .send({ challengeId: "unknown-challenge", flag: "anything" })
            .expect(404);
        await participant
            .post("/ctf/submit")
            .type("form")
            .send({
                challengeId: "Decrypt Sensitive Information",
                flag: "anything",
            })
            .expect(404);
        await participant
            .post("/ctf/submit")
            .type("form")
            .send({ challengeId: "forgotten-backup", flag: "" })
            .expect(302)
            .expect("Location", "/ctf?status=invalid");
    });

    test("CTF scoring honors handicap, freeze, and team reverse-attack state", async () => {
        const handicapPlayer = await register("handicap.user", "Handicap Team");
        const freezePlayer = await register("freeze.user", "Freeze Team");
        const challenge = challenges.find(
            (entry) => entry.id === "forgotten-backup",
        );
        const handicapTeam = ctfDb
            .prepare("SELECT id FROM ctf_teams WHERE team_name = ?")
            .get("Handicap Team");
        const freezeTeam = ctfDb
            .prepare("SELECT id FROM ctf_teams WHERE team_name = ?")
            .get("Freeze Team");

        ctfDb
            .prepare(
                "INSERT INTO ctf_gamemaster_state (key, value) VALUES ('handicap_mode', '1')",
            )
            .run();
        await handicapPlayer
            .post("/ctf/submit")
            .type("form")
            .send({ challengeId: challenge.id, flag: challenge.flag })
            .expect("Location", "/ctf?status=correct");
        assert.equal(
            ctfDb
                .prepare(
                    "SELECT points_awarded FROM ctf_solves WHERE team_id = ?",
                )
                .get(handicapTeam.id).points_awarded,
            Math.floor(challenge.points / 2),
        );

        ctfDb
            .prepare(
                "INSERT INTO ctf_gamemaster_state (key, value) VALUES ('freeze_mode', '1')",
            )
            .run();
        await freezePlayer
            .post("/ctf/submit")
            .type("form")
            .send({ challengeId: challenge.id, flag: challenge.flag })
            .expect("Location", "/ctf?status=frozen");

        ctfDb
            .prepare(
                "UPDATE ctf_gamemaster_state SET value = '0' WHERE key = 'freeze_mode'",
            )
            .run();
        ctfDb
            .prepare(
                "INSERT INTO ctf_gamemaster_state (key, value) VALUES ('reverse_effect', 'captcha')",
            )
            .run();
        ctfDb
            .prepare(
                "INSERT INTO ctf_gamemaster_state (key, value) VALUES ('reverse_team_id', ?)",
            )
            .run(String(freezeTeam.id));
        ctfDb
            .prepare(
                "INSERT INTO ctf_gamemaster_state (key, value) VALUES ('reverse_until', ?)",
            )
            .run(String(Date.now() + 60_000));
        ctfDb
            .prepare(
                "INSERT INTO ctf_gamemaster_state (key, value) VALUES ('reverse_nonce', 'test-proof')",
            )
            .run();

        await freezePlayer
            .post("/ctf/submit")
            .type("form")
            .send({ challengeId: challenge.id, flag: challenge.flag })
            .expect("Location", "/ctf?status=captcha");
        await freezePlayer
            .post("/ctf/submit")
            .type("form")
            .send({
                challengeId: challenge.id,
                flag: challenge.flag,
                reverseProof: "test-proof",
            })
            .expect("Location", "/ctf?status=correct");
    });
});

describe("CTF participant eligibility", () => {
    test("disabled participants and teams cannot authenticate", async () => {
        const player = await register("disabled.user", "Disabled Team");
        ctfDb
            .prepare("UPDATE ctf_players SET active = 0 WHERE username = ?")
            .run("disabled.user");

        await player
            .post("/ctf/login")
            .type("form")
            .send({ username: "disabled.user", password: "ctf-password-123" })
            .expect(401);

        const teamId = ctfDb
            .prepare("SELECT id FROM ctf_teams WHERE team_name = ?")
            .get("Disabled Team").id;
        ctfDb
            .prepare("UPDATE ctf_teams SET active = 0 WHERE id = ?")
            .run(teamId);
        ctfDb
            .prepare("UPDATE ctf_players SET active = 1 WHERE username = ?")
            .run("disabled.user");
        await request(app)
            .post("/ctf/login")
            .type("form")
            .send({ username: "disabled.user", password: "ctf-password-123" })
            .expect(403);
    });
});

describe("CTF document upload", () => {
    test("Upload sql_dump.pdf", async () => {
        const portalAgent = request.agent(app);
        const path = require("path");
        const filePath = path.join(__dirname, "../public/sql_dump.pdf");

        await portalAgent
            .post("/login")
            .type("form")
            .send({ username: "avery.patel", password: "Sombra2026!" })
            .expect(302);

        const response = await portalAgent
            .post("/api/documents/upload")
            .attach("document", filePath)
            .expect(200)
            .expect("Content-Type", /json/);

        assert.equal(response.body.success, true);
        assert.equal(response.body.filename, "sql_dump.pdf");
        assert.equal(response.body.message, "Document processed successfully.");
        assert.ok(Array.isArray(response.body.results));
    });
});
