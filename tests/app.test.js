const { describe, test } = require("node:test");
const assert = require("node:assert/strict");
const request = require("supertest");
const { app, cleanup } = require("../test-support/support-app");

test.after(cleanup);

describe("Application routes and HTTP behavior", () => {
test("public portal renders with the corporate reverse assets", async () => {
    const response = await request(app).get("/").expect(200);

    assert.match(response.text, /Sombra Technologies/);
    assert.match(response.text, /\/css\/portal-reverse\.css/);
    assert.match(response.text, /\/js\/portal-reverse\.js/);
});

test("security headers identify the intended HTTP asset policy", async () => {
    const response = await request(app).get("/").expect(200);

    assert.equal(response.headers["x-powered-by"], undefined);
    assert.match(response.headers["content-security-policy"], /default-src 'self'/);
    assert.doesNotMatch(
        response.headers["content-security-policy"],
        /upgrade-insecure-requests/,
    );
});

test("CTF page uses its own layout without portal reverse assets", async () => {
    const response = await request(app).get("/ctf").expect(200);

    assert.match(response.text, /Sombra/);
    assert.doesNotMatch(response.text, /portal-reverse\.css|portal-reverse\.js/);
});

test("report download is linked and returned as an attachment", async () => {
    const page = await request(app).get("/ctf").expect(200);
    assert.match(page.text, /href="\/ctf\/report\/download"/);

    const report = await request(app).get("/ctf/report/download").expect(200);
    assert.match(report.headers["content-disposition"], /attachment/);
    assert.match(report.text, /# Analysis Report/);
});

test("portal live state returns defaults and is not cached", async () => {
    const response = await request(app).get("/portal/live-state").expect(200);

    assert.equal(response.headers["cache-control"], "no-store");
    assert.equal(response.body.gamemaster.reverseEffect, "none");
    assert.equal(response.body.gamemaster.banner, "");
    assert.equal(response.body.gamemaster.freezeMode, false);
});

test("robots and archive routes expose the expected challenge material", async () => {
    const robots = await request(app).get("/robots.txt").expect(200);
    assert.match(robots.text, /Disallow: \/backup\//);

    const index = await request(app).get("/backup/").expect(200);
    assert.match(index.text, /Archive Directory/);

    const archive = await request(app)
        .get("/backup/it-archive-2024.html")
        .expect(200);
    assert.match(archive.text, /svc_archive/);
    assert.match(archive.text, /ST-4930/);
});

test("static assets are served and unknown routes return the app 404", async () => {
    await request(app).get("/css/public.css").expect(200);

    const response = await request(app).get("/route-that-does-not-exist").expect(404);
    assert.equal(response.text, "Page not found.");
});
});
