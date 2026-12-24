#!/usr/bin/env node
// Nueva época (2, 3…): un manifiesto nuevo del juego y su estado.json, que sustituyen a los de la época vigente. Se corre en el
// equipo de Juan, dentro de la carpeta del ancla, con los documentos nuevos en `nueva/` (los prepara A-VERIF, `preparar.mjs`, desde
// main del juego) y los de la época vigente todavía en la raíz. No toca claves privadas (ver NUEVA-EPOCA.cmd).
//
//   node herramientas/nueva-epoca.mjs antes       comprueba que lo de `nueva/` sigue a la época vigente (firmada por la raíz)
//   node herramientas/nueva-epoca.mjs instalar    guarda la época vigente en `anteriores/epoca-N/` y pone lo nuevo en la raíz
//   node herramientas/nueva-epoca.mjs despues     comprueba las dos firmas nuevas con el código de A-VERIF
import { readFileSync, writeFileSync, existsSync, mkdirSync, renameSync, copyFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { sha256, verificarSshsig, leerAllowedSigners, leerClavePublica, huellaSsh, ESPACIO } from '../a-verif/nucleo.mjs';
import { HUELLA_RAIZ } from '../a-verif/constantes.mjs';

export const REPO_ID = 1448669472;
const M = 'coherencia-autoridad.json', E = 'estado.json', NUEVA = 'nueva';
const lf = s => s.replace(/\r\n/g, '\n');

function json(b, que) { try { return JSON.parse(b.toString('utf8')); } catch { throw new Error(`${que} no es JSON`); } }

function raizVigente(leer, huellaRaiz) {
  const raiz = leerClavePublica(leer('raiz.pub').toString('latin1').replace(/\r?\n$/, ''));
  if (!raiz || huellaSsh(raiz.blob) !== huellaRaiz) throw new Error('raiz.pub no es la raíz fijada');
  const vigentes = leerAllowedSigners(leer('allowed_signers').toString('latin1'));
  if (!vigentes?.some(f => f.huella === huellaRaiz)) throw new Error('la raíz no está en allowed_signers');
  return raiz.blob;
}

function firmaBuena(doc, sig, espacio, raiz) {
  const clave = verificarSshsig(doc, lf(sig.toString('latin1')), espacio);
  return !!clave && clave.equals(raiz);
}

/** El estado vigente (raíz del ancla) tiene que estar firmado por la raíz; lo nuevo, ser su época siguiente. */
export function antes(leer = f => readFileSync(f), huellaRaiz = HUELLA_RAIZ, dir = NUEVA) {
  const raiz = raizVigente(leer, huellaRaiz);
  const signers = leer('allowed_signers');
  const eAct = leer(E);
  if (!firmaBuena(eAct, leer(`${E}.sig`), ESPACIO.estado, raiz)) throw new Error('el estado vigente no está firmado por la raíz');
  const act = json(eAct, 'el estado vigente');
  const m = leer(join(dir, M)), e = leer(join(dir, E));
  const man = json(m, 'el manifiesto nuevo'), est = json(e, 'el estado nuevo');
  const n = act.epoca + 1;
  if (est.formato !== 'aether-autoridad-estado/1' || est.epoca !== n || est.repo_id !== REPO_ID) throw new Error(`el estado nuevo no es la época ${n} del juego`);
  if (man.formato !== 'aether-coherencia-manifiesto/1' || man.epoca !== n || man.repo_id !== REPO_ID) throw new Error(`el manifiesto nuevo no es la época ${n} del juego`);
  if (man.anterior !== act.manifiesto_sha256) throw new Error('el manifiesto nuevo no apunta al manifiesto vigente');
  if (!Array.isArray(man.objetos) || man.objetos.length < 100) throw new Error('el manifiesto nuevo no trae los objetos del juego');
  if (est.manifiesto_sha256 !== sha256(m)) throw new Error('el estado nuevo no apunta al manifiesto nuevo');
  if (est.allowed_signers_sha256 !== sha256(signers)) throw new Error('el estado nuevo no apunta a este allowed_signers');
  if (JSON.stringify(est.revocadas) !== JSON.stringify(act.revocadas)) throw new Error('el estado nuevo cambia las revocaciones (eso no se hace con esta herramienta)');
  return { epoca: n, objetos: man.objetos.length, manifiesto: sha256(m), estado: sha256(e), anterior: act.manifiesto_sha256 };
}

/** Guarda la época vigente en `anteriores/epoca-N/` (nada se borra) y copia lo de `nueva/` a la raíz. */
export function instalar(raizCarpeta = '.', huellaRaiz = HUELLA_RAIZ) {
  const r = antes(f => readFileSync(join(raizCarpeta, f)), huellaRaiz);
  const guardar = join(raizCarpeta, 'anteriores', `epoca-${r.epoca - 1}`);
  if (existsSync(guardar)) throw new Error(`ya existe ${guardar}: no piso nada`);
  mkdirSync(guardar, { recursive: true });
  for (const f of [E, `${E}.sig`, M, `${M}.sig`]) if (existsSync(join(raizCarpeta, f))) renameSync(join(raizCarpeta, f), join(guardar, f));
  for (const f of [M, E]) copyFileSync(join(raizCarpeta, NUEVA, f), join(raizCarpeta, f));
  return { ...r, guardada: guardar };
}

/** Las dos firmas nuevas, con el código de A-VERIF; y que siguen a la época guardada en `anteriores/`. */
export function despues(leer = f => readFileSync(f), huellaRaiz = HUELLA_RAIZ) {
  const raiz = raizVigente(leer, huellaRaiz);
  const m = leer(M), e = leer(E), est = json(e, 'el estado'), man = json(m, 'el manifiesto');
  const prev = `anteriores/epoca-${est.epoca - 1}`;
  const ePrev = leer(`${prev}/${E}`);
  if (!firmaBuena(ePrev, leer(`${prev}/${E}.sig`), ESPACIO.estado, raiz)) throw new Error('el estado guardado de la época anterior no está firmado por la raíz');
  const act = json(ePrev, 'el estado anterior');
  if (est.epoca !== act.epoca + 1 || man.epoca !== est.epoca || man.anterior !== act.manifiesto_sha256 || est.manifiesto_sha256 !== sha256(m)) throw new Error('lo firmado no sigue a la época anterior');
  for (const [doc, b, espacio] of [[M, m, ESPACIO.manifiesto], [E, e, ESPACIO.estado]]) {
    if (!firmaBuena(b, leer(`${doc}.sig`), espacio, raiz)) throw new Error(`la firma de ${doc} NO verifica con la raíz (espacio ${espacio})`);
  }
  return { epoca: est.epoca };
}

function principal(orden) {
  if (orden === 'antes') {
    const r = antes();
    process.stdout.write(`época ${r.epoca}: manifiesto de ${r.objetos} archivos del juego, sha256 ${r.manifiesto}\n  sigue al manifiesto vigente ${r.anterior}\n  el estado apunta a él y a tu allowed_signers, sin cambiar revocaciones\n`);
  } else if (orden === 'instalar') {
    const r = instalar();
    process.stdout.write(`época ${r.epoca - 1} guardada en ${r.guardada}; la época ${r.epoca} queda en la raíz, lista para firmar\n`);
  } else if (orden === 'despues') {
    for (const f of [`${M}.sig`, `${E}.sig`]) { if (!existsSync(f)) throw new Error(`falta ${f}`); const s = readFileSync(f, 'latin1'); if (s.includes('\r')) { writeFileSync(f, lf(s)); process.stdout.write(`${f}: pasada de CRLF a LF\n`); } }
    const r = despues();
    process.stdout.write(`época ${r.epoca}: las dos firmas verifican con la raíz (código de A-VERIF)\n`);
  } else throw new Error('orden: antes | instalar | despues');
}
if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  try { principal(process.argv[2]); } catch (e) { process.stdout.write(`nueva-epoca: ${e.message}\n`); process.exitCode = 1; }
}
