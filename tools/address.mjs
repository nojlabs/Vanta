// Prints the port from local/config.json, for "Start Vanta.bat".
import fs from 'node:fs';
console.log(JSON.parse(fs.readFileSync(new URL('../local/config.json', import.meta.url), 'utf8')).port || 4350);
