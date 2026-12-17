const fs = require("node:fs");

const logPath = process.argv[2];
if (!logPath || !fs.existsSync(logPath)) process.exit(0);

const ansi = /\u001b\[[0-9;]*[a-zA-Z]/g;
const raw = fs.readFileSync(logPath, "utf8").replace(ansi, "").replace(/\r\n?/g, "\n");
const lines = raw.split("\n");
const escapeData = (value) =>
  String(value).replace(/%/g, "%25").replace(/\r/g, "%0D").replace(/\n/g, "%0A");
let emitted = 0;

for (let index = 0; index < lines.length && emitted < 20; index += 1) {
  const errorMatch = lines[index].match(/^(error(?:\[[A-Z0-9]+\])?):\s*(.+)$/);
  if (!errorMatch) continue;

  let location = null;
  for (let lookahead = index + 1; lookahead < Math.min(lines.length, index + 8); lookahead += 1) {
    const locationMatch = lines[lookahead].match(/^\s*-->\s+([^:\s][^:]*):(\d+):(\d+)/);
    if (locationMatch) {
      location = locationMatch;
      break;
    }
    if (/^(error|warning)(\[|:)/.test(lines[lookahead])) break;
  }

  const title = escapeData(errorMatch[1]);
  const message = escapeData(errorMatch[2].trim());
  const properties = location
    ? `file=${escapeData(location[1])},line=${location[2]},col=${location[3]},title=${title}`
    : `title=${title}`;
  console.log(`::error ${properties}::${message}`);
  emitted += 1;
}

if (emitted === 0) {
  console.log("::error title=Build failed::See the build log for details.");
}
