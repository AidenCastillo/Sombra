const Database = require("better-sqlite3");
const path = require("node:path");
const fs = require("node:fs");

const dbPath = process.env.CTF_DB_PATH || "./data/ctf.sqlite";
const outputDir = process.env.CTF_DB_PATH || "exported_csv";

// Helper function to safely format an array of objects into CSV
function convertToCSV(rows) {
    if (!rows || rows.length === 0) return "";

    const headers = Object.keys(rows[0]);

    // Escape values containing commas, quotes, or newlines
    const escapeCell = (val) => {
        if (val === null || val === undefined) return "";
        const str = String(val);
        if (str.includes(",") || str.includes('"') || str.includes("\n")) {
            return `"${str.replace(/"/g, '""')}"`;
        }
        return str;
    };

    const csvRows = [
        headers.join(","), // Header row
        ...rows.map((row) =>
            headers.map((header) => escapeCell(row[header])).join(","),
        ),
    ];

    return csvRows.join("\n");
}

const db = new Database(dbPath);
// Query the table and write to file
db.prepare(
    "SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%'",
)
    .all()
    .forEach((row) => {
        if (row.name.startsWith("ctf_players")) return;
        const tableName = row.name;
        const rows = db.prepare(`SELECT * FROM ${tableName}`).all();
        const csvData = convertToCSV(rows);
        const outputPath = path.join(outputDir, `${tableName}.csv`);
        fs.writeFileSync(outputPath, csvData, "utf8");
        console.log(`Exported successfully to ${outputPath}`);
    });

db.close();
