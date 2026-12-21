#!/usr/bin/env node
// A-VERIF: prepara los documentos que Juan firma en SU equipo (plan congelado §5.2 y §15.5). No firma nada ni toca claves privadas:
// solo escribe JSON canónico (+ salto de línea) para firmarlo después con `ssh-keygen -Y sign`.
//
//   node a-verif/preparar.mjs transicion --numero 1 --epoca 1 --nuevo allowed_signers.nuevo [--anterior allowed_signers] --salida transiciones/0001.json
//   node a-verif/preparar.mjs manifiesto --juego-git <clon desnudo del juego> --epoca 1 [--anterior <sha256>] --repo-id <id> --salida coherencia-autoridad.json
//   node a-verif/preparar.mjs estado --epoca 1 --manifiesto coherencia-autoridad.json --repo-id <id> --signers allowed_signers [--revocar-clave SHA256:…] [--revocar-manifiesto <sha256>] --salida estado.json
//
// Lee el juego COMO DATOS (clon desnudo, `git cat-file`), igual que A-VERIF.
import { readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { canonicoBytes, leerAllowedSigners, sha256, rutaValida, casaRegla, claveRuta, colisiones, FORMATO_MANIFIESTO, FORMATO_ESTADO, FORMATO_TRANSICION, ARCHIVO_COBERTURA } from './nucleo.mjs';
import { REGLAS, EXCLUIDAS } from './constantes.mjs';
import { ejecutorReal, entornoAislado, leerJuego } from './juego.mjs';

const HEX64 = /^[0-9a-f]{64}$/;
export function transicion({ numero, epoca, anterior, nuevo }) {
  const antes = anterior === '' ? [] : leerAllowedSigners(anterior), despues = leerAllowedSigners(nuevo);
  if (!antes || !despues || !despues.length) throw new Error('allowed_signers no válido');
  const a = new Set(antes.map(f => f.huella)), d = new Set(despues.map(f => f.huella));
  return canonicoBytes({ formato: FORMATO_TRANSICION, numero, epoca, anterior_sha256: sha256(anterior), allowed_signers: nuevo,
    anade: [...d].filter(h => !a.has(h)).sort(), retira: [...a].filter(h => !d.has(h)).sort() });
}
/** Manifiesto desde la cobertura de `main`: los objetos con huella, comprobados uno a uno contra su blob. */
export function manifiesto({ juego, epoca, anterior, repo_id, reglas = REGLAS, excluidas = EXCLUIDAS }) {
  const cobertura = juego.leerRuta(ARCHIVO_COBERTURA);
  if (!cobertura) throw new Error('el juego no tiene la cobertura');
  let c;
  try { c = JSON.parse(cobertura.toString('utf8')); } catch { throw new Error('la cobertura no es JSON'); }
  if (!Array.isArray(c?.archivos) || c.archivos.some(x => !x || typeof x.ruta !== 'string' || ('sha256' in x && typeof x.sha256 !== 'string'))) throw new Error('la cobertura tiene una estructura no válida');
  if (new Set(c.archivos.map(x => claveRuta(x.ruta))).size !== c.archivos.length) throw new Error('la cobertura repite rutas');
  // Colisiones (mayúsculas, Unicode, archivo contra carpeta) en el árbol de `main` y entre las filas de la cobertura y el árbol.
  if (colisiones([...juego.arbol.keys()]).length) throw new Error('main tiene rutas que chocan entre sí (mayúsculas o Unicode): no se firma');
  if (colisiones([...juego.arbol.keys(), ...c.archivos.map(x => x.ruta.replace(/\/$/, ''))]).length) throw new Error('la cobertura nombra una ruta que choca con otra de main (mayúsculas o Unicode): no se firma');
  // Toda fila, con huella o sin ella (Codex, Fase 5 R2, BAJO): ruta relativa válida; las carpetas, con `/` final y su listado.
  for (const x of c.archivos) {
    const carpeta = x.ruta.endsWith('/');
    if (!(carpeta ? rutaValida(x.ruta.slice(0, -1)) && typeof x.listado_sha256 === 'string' && HEX64.test(x.listado_sha256) && !('sha256' in x) : rutaValida(x.ruta)))
      throw new Error('la cobertura tiene una ruta no válida');
    if (!carpeta && !('sha256' in x) && !juego.arbol.has(x.ruta)) throw new Error('la cobertura lista un archivo sin huella que no está en main');
  }
  const objetos = c.archivos.filter(x => typeof x.sha256 === 'string').map(x => ({ ruta: x.ruta, sha256: x.sha256 })).sort((x, y) => (x.ruta < y.ruta ? -1 : 1));
  for (const o of objetos) {
    if (!rutaValida(o.ruta) || !HEX64.test(o.sha256)) throw new Error('la cobertura tiene una entrada no válida');
    const b = juego.leerRuta(o.ruta);
    if (!b || sha256(b) !== o.sha256) throw new Error('la cobertura de main no está al día (una huella no coincide con su archivo, o no es un archivo normal): no se firma');
  }
  // Completitud mínima (Codex, Fase 5, MEDIO): todo lo que las reglas del ancla exigen tiene que venir firmado en la cobertura.
  // La completitud total de la cobertura la vigila el check del juego (B13: la cobertura guardada = la calculada); `preparar` no
  // ejecuta código del juego para recalcularla.
  const firmados = new Set(objetos.map(o => o.ruta));
  const faltan = [...juego.arbol.keys()].filter(r => ![ARCHIVO_COBERTURA, 'tools/narrativa/coherencia-autoridad.json', 'tools/narrativa/coherencia-autoridad.json.sig'].includes(r)
    && !firmados.has(r) && reglas.some(x => casaRegla(x, r)) && !excluidas.some(x => casaRegla(x, r)));
  if (faltan.length) throw new Error(`la cobertura no firma ${faltan.length} archivo(s) que las reglas del ancla exigen: no se firma`);
  if (epoca === 1 ? anterior !== null : !HEX64.test(anterior ?? '')) throw new Error('`anterior`: nulo solo en la época 1; si no, el SHA-256 del manifiesto anterior');
  return canonicoBytes({ formato: FORMATO_MANIFIESTO, repo_id, epoca, anterior, cobertura_sha256: sha256(cobertura), objetos });
}
export function estado({ epoca, manifiesto: m, repo_id, signers, revClaves = [], revManifiestos = [] }) {
  if (!leerAllowedSigners(signers)) throw new Error('allowed_signers no válido');
  return canonicoBytes({ formato: FORMATO_ESTADO, epoca, manifiesto_sha256: sha256(m), repo_id, allowed_signers_sha256: sha256(signers),
    revocadas: { claves: [...new Set(revClaves)].sort(), manifiestos: [...new Set(revManifiestos)].sort() } });
}

function principal(argv) {
  const [orden, ...r] = argv;
  const arg = n => { const i = r.indexOf(n); return i >= 0 ? r[i + 1] : undefined; };
  const todos = n => r.flatMap((x, i) => (x === n ? [r[i + 1]] : []));
  const num = n => { const v = Number(arg(n)); if (!Number.isSafeInteger(v) || v < 1) throw new Error(`falta ${n}`); return v; };
  const salida = arg('--salida'); if (!salida) throw new Error('falta --salida');
  let bytes;
  if (orden === 'transicion') bytes = transicion({ numero: num('--numero'), epoca: num('--epoca'), anterior: arg('--anterior') ? readFileSync(arg('--anterior'), 'latin1') : '', nuevo: readFileSync(arg('--nuevo'), 'latin1') });
  else if (orden === 'manifiesto') bytes = manifiesto({ juego: leerJuego(ejecutorReal(entornoAislado()), arg('--juego-git')), epoca: num('--epoca'), anterior: arg('--anterior') ?? null, repo_id: num('--repo-id') });
  else if (orden === 'estado') bytes = estado({ epoca: num('--epoca'), manifiesto: readFileSync(arg('--manifiesto')), repo_id: num('--repo-id'), signers: readFileSync(arg('--signers'), 'latin1'), revClaves: todos('--revocar-clave'), revManifiestos: todos('--revocar-manifiesto') });
  else throw new Error('orden: transicion | manifiesto | estado');
  writeFileSync(salida, bytes);
  process.stdout.write(`escrito ${salida} (sha256 ${sha256(bytes)})\n`);
}
if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  try { principal(process.argv.slice(2)); } catch (e) { process.stdout.write(`preparar: ${e.message}\n`); process.exitCode = 1; }
}
