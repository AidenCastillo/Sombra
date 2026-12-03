const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const Database = require("better-sqlite3");

const root = path.resolve(__dirname, "..");
const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "sombra-tests-"));

process.env.PORTAL_DB_PATH = path.join(tempDir, "portal.sqlite");
process.env.CTF_DB_PATH = path.join(tempDir, "ctf.sqlite");
process.env.SESSION_SECRET = "test-session-secret";
process.env.GM_PASSWORD = "test-gamemaster-password";

const portalSetupDb = new Database(process.env.PORTAL_DB_PATH);
portalSetupDb.pragma("foreign_keys = ON");
portalSetupDb.exec(
    fs.readFileSync(path.join(root, "src/db/portal_schema.sql"), "utf8"),
);
require(path.join(root, "src/db/seed"))(portalSetupDb);
portalSetupDb.close();

const ctfSetupDb = new Database(process.env.CTF_DB_PATH);
ctfSetupDb.pragma("foreign_keys = ON");
ctfSetupDb.exec(
    fs.readFileSync(path.join(root, "src/db/ctf_schema.sql"), "utf8"),
);
require(path.join(root, "src/db/seed_ctf"))(ctfSetupDb);
ctfSetupDb.close();

const app = require(path.join(root, "src/app"));
const portalDb = require(path.join(root, "src/db/portal_connection"));
const ctfDb = require(path.join(root, "src/db/ctf_connection"));

let cleaned = false;
function cleanup() {
    if (cleaned) return;
    cleaned = true;
    portalDb.close();
    ctfDb.close();
    fs.rmSync(tempDir, { recursive: true, force: true });
}

module.exports = { app, portalDb, ctfDb, cleanup };
