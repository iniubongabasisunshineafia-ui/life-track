// Run at deploy time: flips the Prisma datasource from SQLite (local dev) to PostgreSQL (hosting).
// Local development keeps using SQLite, so nobody needs a database server installed to work on the project.
const fs = require('fs');
const path = require('path');

const file = path.join(__dirname, '../prisma/schema.prisma');
const src = fs.readFileSync(file, 'utf8');

if (/provider\s*=\s*"postgresql"/.test(src)) {
  console.log('schema.prisma already targets postgresql');
  process.exit(0);
}
const out = src.replace(/(datasource\s+db\s*\{[^}]*?provider\s*=\s*)"sqlite"/, '$1"postgresql"');
if (out === src) {
  console.error('Could not find the sqlite datasource in schema.prisma');
  process.exit(1);
}
fs.writeFileSync(file, out);
console.log('schema.prisma now targets postgresql');
