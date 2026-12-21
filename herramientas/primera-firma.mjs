#!/usr/bin/env node
// Primera firma del ancla (época 1, transición 0001). Se corre en el equipo de Juan, dentro de la carpeta del ancla.
// No toca claves privadas: lee solo las dos `.pub`, comprueba sus huellas y escribe `raiz.pub`, `allowed_signers` (LF) y
// `transiciones/0001.json`. La firma la hace después `ssh-keygen -Y sign` (ver PRIMERA-FIRMA.cmd).
//
//   node herramientas/primera-firma.mjs --raiz <autoridad-raiz.pub> --respaldo <autoridad-respaldo.pub>
//   node herramientas/primera-firma.mjs comprobar     (después de firmar: la cadena con el mismo código de A-VERIF)
import { readFileSync, writeFileSync, existsSync, mkdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { leerClavePublica, huellaSsh, sha256, cadenaDesdeRaiz } from '../a-verif/nucleo.mjs';
import { HUELLA_RAIZ } from '../a-verif/constantes.mjs';
import { transicion } from '../a-verif/preparar.mjs';

/** Huella de la clave de respaldo que imprimió `ssh-keygen` en el equipo de Juan el 21/12/2026. */
export const HUELLA_RESPALDO = 'SHA256:d2oKQnI+6st8cR35viwZCSxqF3jl2pJBjSOj9wSok+A';

/** Lee una `.pub` de OpenSSH (`ssh-ed25519 AAAA… comentario`, con LF o CRLF) y devuelve la línea sin comentario y su huella. */
export function leerPub(texto) {
  const l = texto.replace(/\r?\n$/, '').replace(/\r$/, '');
  if (/[\r\n]/.test(l)) return null;
  const [tipo, b64] = l.split(' ');
  const k = leerClavePublica(`${tipo} ${b64}`);
  return k ? { linea: `${tipo} ${b64}`, huella: huellaSsh(k.blob) } : null;
}

export function documentos(raizTexto, respaldoTexto, esperadas = { raiz: HUELLA_RAIZ, respaldo: HUELLA_RESPALDO }) {
  const r = leerPub(raizTexto), s = leerPub(respaldoTexto);
  if (!r) throw new Error('la clave raíz no es una clave ssh-ed25519 válida');
  if (!s) throw new Error('la clave de respaldo no es una clave ssh-ed25519 válida');
  if (r.huella !== esperadas.raiz) throw new Error(`la huella de la clave raíz (${r.huella}) no es la fijada en constantes.mjs`);
  if (s.huella !== esperadas.respaldo) throw new Error(`la huella de la clave de respaldo (${s.huella}) no es la esperada`);
  if (r.huella === s.huella) throw new Error('raíz y respaldo son la misma clave');
  const signers = `juan-raiz ${r.linea}\njuan-respaldo ${s.linea}\n`;
  return { raizPub: `${r.linea} aether-raiz\n`, signers, t1: transicion({ numero: 1, epoca: 1, anterior: '', nuevo: signers }) };
}

/** Comprueba, con el código de A-VERIF, que la cadena de la carpeta actual verifica desde la raíz fijada. */
export function comprobar(leer = f => readFileSync(f, 'latin1'), huella = HUELLA_RAIZ) {
  const c = cadenaDesdeRaiz(huella, { raizPub: leer('raiz.pub'), allowedSigners: leer('allowed_signers'),
    transiciones: [{ json: Buffer.from(leer('transiciones/0001.json'), 'latin1'), sig: leer('transiciones/0001.json.sig') }] });
  if (!c.ok) throw new Error(`la cadena NO verifica (${c.codigo})`);
  return c;
}

function principal(argv) {
  if (argv[0] === 'comprobar') {
    // Si `ssh-keygen` de Windows escribió la firma con CRLF, se pasa a LF (solo el armado; los bytes firmados no cambian).
    const f = 'transiciones/0001.json.sig', sig = readFileSync(f, 'latin1');
    if (sig.includes('\r')) { writeFileSync(f, sig.replace(/\r\n/g, '\n')); process.stdout.write('firma pasada de CRLF a LF\n'); }
    const c = comprobar(); process.stdout.write(`cadena OK desde la raíz: ${c.firmantes.length} claves vigentes, época ${c.epoca}\n`); return; }
  const arg = n => { const i = argv.indexOf(n); return i >= 0 ? argv[i + 1] : undefined; };
  if (!arg('--raiz') || !arg('--respaldo')) throw new Error('faltan --raiz y --respaldo');
  const d = documentos(readFileSync(arg('--raiz'), 'latin1'), readFileSync(arg('--respaldo'), 'latin1'));
  const salida = { 'raiz.pub': Buffer.from(d.raizPub, 'latin1'), allowed_signers: Buffer.from(d.signers, 'latin1'), 'transiciones/0001.json': d.t1 };
  // Se puede volver a correr: un archivo igual se deja como está; uno distinto no se sobrescribe nunca.
  for (const [f, b] of Object.entries(salida)) if (existsSync(f) && !readFileSync(f).equals(b)) throw new Error(`${f} ya existe y es distinto: no se sobrescribe`);
  mkdirSync('transiciones', { recursive: true });
  for (const [f, b] of Object.entries(salida)) if (!existsSync(f)) writeFileSync(f, b);
  process.stdout.write(`huella raiz:     ${HUELLA_RAIZ} (coincide)\nhuella respaldo: ${HUELLA_RESPALDO} (coincide)\n`
    + `escrito raiz.pub, allowed_signers y transiciones/0001.json (sha256 ${sha256(d.t1)})\n`);
}
if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  try { principal(process.argv.slice(2)); } catch (e) { process.stdout.write(`primera-firma: ${e.message}\n`); process.exitCode = 1; }
}
