// Crea .env a partir de .env.example con contraseñas aleatorias. Nunca sobrescribe un .env existente.
import { randomBytes } from 'node:crypto';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';

if (existsSync('.env')) {
  console.log('.env ya existe; no se modificó.');
  process.exit(0);
}

const plantilla = readFileSync('.env.example', 'utf8');
const contenido = plantilla.replace(/^([A-Z_]+_PASSWORD)=cambiar$/gm, (_, nombre) => `${nombre}=${randomBytes(18).toString('base64url')}`);
writeFileSync('.env', contenido, { mode: 0o600 });
console.log('.env creado con contraseñas aleatorias. La de los usuarios de prueba está en SEED_PASSWORD.');
