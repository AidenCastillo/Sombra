const { describe, test } = require("node:test");
const assert = require("node:assert/strict");
const request = require("supertest");
const { app, portalDb, cleanup } = require("../test-support/support-app");

test.after(cleanup);

async function login(username, password) {
    const agent = request.agent(app);
    await agent
        .post("/login")
        .type("form")
        .send({ username, password })
        .expect(302);
    return agent;
}

describe("Portal documents and employee workflows", () => {
test("document APIs return only company documents and reject missing records", async () => {
    const agent = await login("avery.patel", "Sombra2026!");
    const response = await agent
        .get("/api/documents")
        .set("Accept", "application/json")
        .expect(200);

    assert.ok(response.body.length > 0);
    assert.ok(response.body.every((document) => document.access_level === "company"));

    const restricted = portalDb
        .prepare(
            "INSERT INTO documents (title, category, body, access_level) VALUES (?, ?, ?, ?)",
        )
        .run("Private test document", "Test", "Private body", "restricted");
    const visible = await agent.get("/api/documents").expect(200);
    assert.ok(visible.body.every((document) => document.title !== "Private test document"));
    await agent
        .get(`/documents/${restricted.lastInsertRowid}`)
        .expect(404)
        .expect("Document not found.");
});

test("document upload validates file presence and extension", async () => {
    const agent = await login("avery.patel", "Sombra2026!");

    await agent
        .post("/api/documents/upload")
        .expect(400)
        .expect({ error: "No document uploaded." });

    await agent
        .post("/api/documents/upload")
        .attach("document", Buffer.from("not a PDF"), "notes.txt")
        .expect(400)
        .expect({ error: "Only PDF documents are accepted." });
});

test("ticket creation requires subject and description and normalizes priority", async () => {
    const agent = await login("avery.patel", "Sombra2026!");

    await agent
        .post("/employee/tickets")
        .type("form")
        .send({ subject: "   ", description: "details" })
        .expect(400)
        .expect("Subject and description are required.");

    await agent
        .post("/employee/tickets")
        .type("form")
        .send({ subject: " Test request ", description: "Need assistance", priority: "invalid" })
        .expect(302)
        .expect("Location", "/employee/tickets");

    const ticket = portalDb
        .prepare(
            "SELECT subject, description, priority, requester_id FROM support_tickets WHERE subject = ?",
        )
        .get("Test request");
    assert.equal(ticket.description, "Need assistance");
    assert.equal(ticket.priority, "normal");
    assert.equal(ticket.requester_id, 3);
});

test("employees see only their own tickets while IT can update ticket status", async () => {
    const employee = await login("avery.patel", "Sombra2026!");
    await employee
        .post("/employee/tickets")
        .type("form")
        .send({ subject: "Avery private ticket", description: "Private details" })
        .expect(302);

    const employeePage = await employee.get("/employee/tickets").expect(200);
    assert.match(employeePage.text, /Avery private ticket/);
    assert.doesNotMatch(employeePage.text, /Email server outage/);

    const ticketId = portalDb
        .prepare("SELECT id FROM support_tickets WHERE ticket_no = ?")
        .get("ST-1001").id;
    await employee
        .post(`/employee/tickets/${ticketId}/status`)
        .type("form")
        .send({ status: "resolved" })
        .expect(403);

    const admin = await login("morgan.lee", "Sombra2026!");
    await admin
        .post(`/employee/tickets/${ticketId}/status`)
        .type("form")
        .send({ status: "resolved" })
        .expect(302);
    assert.equal(
        portalDb.prepare("SELECT status FROM support_tickets WHERE id = ?").get(ticketId).status,
        "resolved",
    );

    await admin
        .post(`/employee/tickets/${ticketId}/status`)
        .type("form")
        .send({ status: "not-a-status" })
        .expect(400)
        .expect("Invalid ticket status.");
});

test("profile and directory routes validate lookup and support JSON responses", async () => {
    const agent = await login("avery.patel", "Sombra2026!");

    await agent
        .get("/employee/profile")
        .expect(400)
        .expect("Missing employee ID.");
    await agent
        .get("/employee/profile?id=999999")
        .expect(404)
        .expect("Employee not found.");

    const directory = await agent
        .get("/directory")
        .set("Accept", "application/json")
        .expect(200);
    assert.ok(directory.body.length > 0);
    assert.ok(
        directory.body.every(
            (employee) => employee.first_name && employee.last_name && employee.email,
        ),
    );
});
});
