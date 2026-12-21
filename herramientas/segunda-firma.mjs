#!/usr/bin/env node
// Segunda firma (época 1): el manifiesto del juego y estado.json. Se corre en el equipo de Juan, dentro de la carpeta del ancla, con
// los dos documentos que preparó A-VERIF (`preparar.mjs`) desde main del juego. No toca claves privadas: comprueba los documentos
// antes de firmar y, después, las firmas con el mismo código de A-VERIF (ver SEGUNDA-FIRMA.cmd).
//
//   node herramientas/segunda-firma.mjs antes      (antes de firmar: qué se va a firmar y que encaja con el ancla)
//   node herramientas/segunda-firma.mjs despues    (después de firmar: las dos firmas con el código de A-VERIF)
import { readFileSync, writeFileSync, existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { sha256, verificarSshsig, leerAllowedSigners, leerClavePublica, huellaSsh, ESPACIO } from '../a-verif/nucleo.mjs';
import { HUELLA_RAIZ } from '../a-verif/constantes.mjs';

export const REPO_ID = 1448669472;
const M = 'coherencia-autoridad.json', E = 'estado.json';

export function antes(leer = f => readFileSync(f), huellaRaiz = HUELLA_RAIZ) {
  const m = leer(M), e = leer(E), signers = leer('allowed_signers').toString('latin1');
  let man, est;
  try { man = JSON.parse(m.toString('utf8')); est = JSON.parse(e.toString('utf8')); } catch { throw new Error('el manifiesto o el estado no son JSON'); }
  if (man.formato !== 'aether-coherencia-manifiesto/1' || man.epoca !== 1 || man.anterior !== null || man.repo_id !== REPO_ID) throw new Error('el manifiesto no es el de la época 1 del juego');
  if (!Array.isArray(man.objetos) || man.objetos.length < 100) throw new Error('el manifiesto no trae los objetos del juego');
  if (est.formato !== 'aether-autoridad-estado/1' || est.epoca !== 1 || est.repo_id !== REPO_ID) throw new Error('el estado no es el de la época 1 del juego');
  if (est.manifiesto_sha256 !== sha256(m)) throw new Error('el estado no apunta a este manifiesto');
  if (est.allowed_signers_sha256 !== sha256(Buffer.from(signers, 'latin1'))) throw new Error('el estado no apunta a este allowed_signers');
  if (est.revocadas?.claves?.length || est.revocadas?.manifiestos?.length) throw new Error('el estado de la época 1 no revoca nada');
  const raiz = leerClavePublica(leer('raiz.pub').toString('latin1').replace(/\r?\n$/, ''));
  if (!raiz || huellaSsh(raiz.blob) !== huellaRaiz) throw new Error('raiz.pub no es la raíz fijada');
  return { objetos: man.objetos.length, manifiesto: sha256(m), estado: sha256(e) };
}

export function despues(leer = f => readFileSync(f), huellaRaiz = HUELLA_RAIZ) {
  antes(leer, huellaRaiz);
  const vigentes = leerAllowedSigners(leer('allowed_signers').toString('latin1'));
  const raiz = vigentes?.find(f => f.huella === huellaRaiz);
  if (!raiz) throw new Error('la raíz no está en allowed_signers');
  for (const [doc, espacio] of [[M, ESPACIO.manifiesto], [E, ESPACIO.estado]]) {
    const clave = verificarSshsig(leer(doc), leer(`${doc}.sig`).toString('latin1'), espacio);
    if (!clave || !clave.equals(raiz.blob)) throw new Error(`la firma de ${doc} NO verifica con la raíz (espacio ${espacio})`);
  }
  return true;
}

function principal(orden) {
  if (orden === 'antes') {
    const r = antes();
    process.stdout.write(`manifiesto: ${r.objetos} archivos del juego, sha256 ${r.manifiesto}\nestado:     época 1, apunta a ese manifiesto y a tu allowed_signers\n`);
  } else if (orden === 'despues') {
    for (const f of [`${M}.sig`, `${E}.sig`]) { if (!existsSync(f)) throw new Error(`falta ${f}`); const s = readFileSync(f, 'latin1'); if (s.includes('\r')) { writeFileSync(f, s.replace(/\r\n/g, '\n')); process.stdout.write(`${f}: pasada de CRLF a LF\n`); } }
    despues();
    process.stdout.write('las dos firmas verifican con la raíz (código de A-VERIF)\n');
  } else throw new Error('orden: antes | despues');
}
if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  try { principal(process.argv[2]); } catch (e) { process.stdout.write(`segunda-firma: ${e.message}\n`); process.exitCode = 1; }
}
