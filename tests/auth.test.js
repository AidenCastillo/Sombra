const { describe, test } = require("node:test");
const assert = require("node:assert/strict");
const request = require("supertest");
const { hashPassword, verifyPassword } = require("../src/auth/passwords");
const { app, cleanup } = require("../test-support/support-app");

test.after(cleanup);

describe("Authentication and access control", () => {
test("password hashes verify only the matching password", () => {
    const hash = hashPassword("test-password");

    assert.notEqual(hash, "test-password");
    assert.equal(verifyPassword("test-password", hash), true);
    assert.equal(verifyPassword("different-password", hash), false);
    assert.equal(verifyPassword("test-password", ""), false);
    assert.equal(verifyPassword("test-password", "unknown$format"), false);
});

test("portal login rejects unknown users and incorrect passwords", async () => {
    await request(app)
        .post("/login")
        .type("form")
        .send({ username: "not-a-user", password: "anything" })
        .expect(302)
        .expect("Location", "/login?error=1");

    await request(app)
        .post("/login")
        .type("form")
        .send({ username: "avery.patel", password: "incorrect" })
        .expect(302)
        .expect("Location", "/login?error=1");
});

test("portal login creates HttpOnly session cookies and unlocks protected pages", async () => {
    const agent = request.agent(app);
    const login = await agent
        .post("/login")
        .type("form")
        .send({ username: "avery.patel", password: "Sombra2026!" })
        .expect(302)
        .expect("Location", "/employee");

    assert.ok(
        login.headers["set-cookie"].some((cookie) =>
            /^portal_session=.*HttpOnly/.test(cookie),
        ),
    );
    await agent.get("/employee").expect(200);
});

test("protected portal pages redirect unauthenticated visitors", async () => {
    await request(app).get("/employee").expect(302).expect("Location", "/login");
    await request(app)
        .get("/api/documents")
        .expect(302)
        .expect("Location", "/login");
});

test("portal logout revokes the active session", async () => {
    const agent = request.agent(app);
    await agent
        .post("/login")
        .type("form")
        .send({ username: "avery.patel", password: "Sombra2026!" })
        .expect(302);

    const logout = await agent.post("/logout").expect(302).expect("Location", "/");
    assert.ok(
        logout.headers["set-cookie"].some((cookie) =>
            /portal_session=.*Max-Age=0/.test(cookie),
        ),
    );
    await agent.get("/employee").expect(302).expect("Location", "/login");
});

test("employee and editor roles are enforced by the appropriate routes", async () => {
    const employee = request.agent(app);
    await employee
        .post("/login")
        .type("form")
        .send({ username: "avery.patel", password: "Sombra2026!" })
        .expect(302);
    await employee.get("/employee/admin").expect(403);
    await employee.get("/employee/news/editor").expect(403);

    const editor = request.agent(app);
    await editor
        .post("/login")
        .type("form")
        .send({ username: "amanda.smith", password: "amandaLOVESdogs" })
        .expect(302);
    await editor.get("/employee/news/editor").expect(200);
});

test("gamemaster login refuses bad credentials and issues an authenticated cookie", async () => {
    await request(app)
        .post("/gamemaster/login")
        .type("form")
        .send({ password: "wrong-password" })
        .expect(302)
        .expect("Location", "/gamemaster/login?error=1");

    await request(app)
        .get("/gamemaster")
        .expect(302)
        .expect("Location", "/gamemaster/login");

    const login = await request(app)
        .post("/gamemaster/login")
        .type("form")
        .send({ password: "test-gamemaster-password" })
        .expect(302)
        .expect("Location", "/gamemaster");
    assert.ok(
        login.headers["set-cookie"].some((cookie) =>
            /gm_session=.*HttpOnly/.test(cookie),
        ),
    );

    const agent = request.agent(app);
    await agent
        .post("/gamemaster/login")
        .type("form")
        .send({ password: "test-gamemaster-password" })
        .expect(302);
    await agent.get("/gamemaster").expect(200);
});
});
