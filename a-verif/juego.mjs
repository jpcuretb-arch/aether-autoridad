// A-VERIF: lectura del ancla y del juego COMO DATOS (plan congelado §5.6 C2, C3 y C7; §15.2 y §15.3).
//
// - Solo se ejecutan `git` y `ssh` del sistema, con un entorno vacío de configuración (sin config global ni de sistema, sin hooks,
//   sin fsmonitor, sin preguntas). Nunca `npm`, `node` sobre archivos del juego, `tsx` ni scripts; nada se importa ni se instala.
// - El juego se clona `--bare --filter=blob:none`: sin checkout, sin LFS y sin filtros de `.gitattributes` (no hay árbol de
//   trabajo). Los archivos se leen como blobs con `git cat-file`.
// - La dirección del juego (`GAME_REPOSITORY`) solo vive en memoria. La salida estándar y de errores de `git` y `ssh` se captura
//   y nunca se reenvía: cualquier fallo es un código neutral.
import { execFileSync } from 'node:child_process';
import { mkdtempSync, writeFileSync, chmodSync, statSync } from 'node:fs';
import { join, dirname, isAbsolute, delimiter } from 'node:path';
import { tmpdir } from 'node:os';
import { GITHUB_KNOWN_HOSTS, HERRAMIENTAS } from './constantes.mjs';

export class Neutral extends Error { constructor(codigo) { super(codigo); this.codigo = codigo; } }

/**
 * Herramientas por RUTA ABSOLUTA (Codex, Fase 5, ALTO): nunca se buscan en el `PATH` del proceso, que podría poner delante un
 * `git` o un `ssh` ajeno. La primera candidata que exista (de `HERRAMIENTAS`, constantes del ancla) es la que se usa.
 */
export function herramienta(nombre, candidatas = HERRAMIENTAS[nombre] ?? []) {
  for (const c of candidatas) { try { if (isAbsolute(c) && statSync(c).isFile()) return c; } catch { /* siguiente */ } }
  throw new Neutral(`herramienta-ausente`);
}
/** Entorno mínimo para `git` y `ssh`: nada del usuario, del sistema ni del juego puede añadir comandos. */
export function entornoAislado(extra = {}) {
  const casa = mkdtempSync(join(tmpdir(), 'a-verif-casa-'));
  // PATH reducido: solo las carpetas de las herramientas resueltas (git necesita encontrar sus propios ayudantes).
  const dirs = [...new Set(['git', 'ssh'].flatMap(n => { try { return [dirname(herramienta(n))]; } catch { return []; } }))];
  return {
    PATH: dirs.join(delimiter), HOME: casa, LANG: 'C', LC_ALL: 'C',
    GIT_CONFIG_NOSYSTEM: '1', GIT_CONFIG_GLOBAL: '/dev/null', GIT_TERMINAL_PROMPT: '0', GIT_ASKPASS: '/bin/false', SSH_ASKPASS: '/bin/false',
    GIT_LFS_SKIP_SMUDGE: '1', GIT_ATTR_NOSYSTEM: '1', GIT_NO_REPLACE_OBJECTS: '1',
    ...extra,
  };
}
/** Ejecutor por defecto: captura todo; un fallo lanza `Neutral(codigo)` sin el texto de `git`/`ssh` (AV-15). */
export function ejecutorReal(entorno) {
  return (cmd, args, codigo, { permitirFallo = false } = {}) => {
    try {
      return { estado: 0, salida: execFileSync(herramienta(cmd), args, { env: entorno, stdio: ['ignore', 'pipe', 'pipe'], maxBuffer: 256 * 1024 * 1024 }), error: Buffer.alloc(0) };
    } catch (e) {
      if (permitirFallo && typeof e?.status === 'number') return { estado: e.status, salida: e.stdout ?? Buffer.alloc(0), error: e.stderr ?? Buffer.alloc(0) };
      throw new Neutral(codigo);
    }
  };
}
const GIT_SEGURO = ['-c', 'core.hooksPath=/dev/null', '-c', 'core.fsmonitor=false', '-c', 'protocol.ext.allow=never', '-c', 'credential.helper='];

// ------------------------------------------------------------------------------------------------------------ dirección del juego
export const DIRECCION = /^[A-Za-z0-9-]{1,39}\/[A-Za-z0-9._-]{1,100}$/;
/** `GAME_REPOSITORY`: formato exacto o nada (AV-13). Nunca se imprime. */
export const direccionValida = v => typeof v === 'string' && DIRECCION.test(v) && !v.endsWith('.git') && !v.split('/')[1].startsWith('.');

/** Prepara la clave de despliegue y los hosts conocidos en una carpeta privada; devuelve el `GIT_SSH_COMMAND`. */
export function prepararSsh(clavePrivada, rutaSsh = herramienta('ssh')) {
  const d = mkdtempSync(join(tmpdir(), 'a-verif-ssh-'));
  const clave = join(d, 'id'), hosts = join(d, 'known_hosts');
  writeFileSync(clave, clavePrivada.endsWith('\n') ? clavePrivada : `${clavePrivada}\n`, { mode: 0o600 }); chmodSync(clave, 0o600);
  writeFileSync(hosts, GITHUB_KNOWN_HOSTS, { mode: 0o600 });
  const opciones = ['-F', process.platform === 'win32' ? 'NUL' : '/dev/null', '-i', clave, '-o', 'IdentitiesOnly=yes', '-o', 'StrictHostKeyChecking=yes', '-o', `UserKnownHostsFile=${hosts}`,
    '-o', 'BatchMode=yes', '-o', 'LogLevel=ERROR', '-o', 'ForwardAgent=no', '-o', 'PermitLocalCommand=no'];
  return { opciones, comando: [rutaSsh, ...opciones].map(x => (/[\s"']/.test(x) ? `"${x}"` : x)).join(' ') };
}
/**
 * §15.2, vía 1 (sin API): la clave de despliegue solo está en UN repositorio y `ssh -T git@github.com` responde «Hi OWNER/REPO!».
 * Se compara en memoria con `GAME_REPOSITORY` (sin distinguir mayúsculas). Liga la dirección a la clave, no al `repo_id`.
 */
export function comprobarClave(ejecutar, opcionesSsh, direccion) {
  const r = ejecutar('ssh', [...opcionesSsh, '-T', 'git@github.com'], 'clave-despliegue', { permitirFallo: true });
  const m = /^Hi ([A-Za-z0-9-]{1,39}\/[A-Za-z0-9._-]{1,100})! You've successfully authenticated/m.exec(Buffer.from(r.error).toString('utf8'));
  if (!m) throw new Neutral('clave-despliegue');
  if (m[1].toLowerCase() !== direccion.toLowerCase()) throw new Neutral('direccion-distinta');
}

// ------------------------------------------------------------------------------------------------------------ juego
/** Clon desnudo, parcial y sin ejecutar nada; `url` puede ser una ruta local (pruebas y equipo de Juan). */
export function clonarJuego(ejecutar, url, destino) {
  ejecutar('git', [...GIT_SEGURO, 'clone', '--quiet', '--bare', '--filter=blob:none', '--no-tags', '--single-branch', '--branch', 'main', url, destino], 'clonado-fallido');
  return destino;
}
/** Árbol de `main` (solo blobs normales; un submódulo o un enlace cuentan como lo que son: no son archivos firmables). */
export function leerJuego(ejecutar, gitDir) {
  const g = a => [...GIT_SEGURO, `--git-dir=${gitDir}`, ...a];
  const commit = Buffer.from(ejecutar('git', g(['rev-parse', '--verify', 'refs/heads/main^{commit}']), 'juego-ilegible').salida).toString('utf8').trim();
  if (!/^[0-9a-f]{40}([0-9a-f]{24})?$/.test(commit)) throw new Neutral('juego-ilegible');
  const crudo = Buffer.from(ejecutar('git', g(['ls-tree', '-r', '-z', '--full-tree', commit]), 'juego-ilegible').salida).toString('utf8');
  // Toda entrada cuenta (Codex, Fase 5, ALTO H-01): blobs normales, ejecutables, enlaces (120000) y submódulos (160000), con su
  // modo. Lo que no es un blob normal 100644 no se puede firmar; si casa con una regla o está firmado, es divergencia.
  const arbol = new Map();
  for (const ent of crudo.split('\0')) {
    if (!ent) continue;
    const m = /^(\d{6}) (blob|tree|commit) ([0-9a-f]{40,64})\t(.+)$/s.exec(ent);
    if (!m) throw new Neutral('juego-ilegible');
    arbol.set(m[4], { modo: m[1], tipo: m[2], oid: m[3] });
  }
  const leerBlob = oid => { try { return Buffer.from(ejecutar('git', g(['cat-file', 'blob', oid]), 'blob-ilegible').salida); } catch { return null; } };
  /** Bytes de una ruta SOLO si es un blob normal 100644; si no, `null`. */
  const leerRuta = ruta => { const x = arbol.get(ruta); return x && x.tipo === 'blob' && x.modo === '100644' ? leerBlob(x.oid) : null; };
  return { commit, arbol, leerBlob, leerRuta };
}

// ------------------------------------------------------------------------------------------------------------ ancla
/**
 * Ancla desde un clon desnudo de la rama de confianza: archivos de la PUNTA (solo blobs normales, nada de enlaces) y las épocas de
 * `estado.json` en toda la historia de la rama (anti-rollback, C5). Las firmas se leen como texto latin1 (ASCII en la práctica).
 */
export function leerAnclaGit(ejecutar, gitDir, rama) {
  const g = a => [...GIT_SEGURO, `--git-dir=${gitDir}`, ...a];
  const ref = `refs/heads/${rama}`;
  const punta = Buffer.from(ejecutar('git', g(['rev-parse', '--verify', `${ref}^{commit}`]), 'ancla-inalcanzable').salida).toString('utf8').trim();
  const lista = Buffer.from(ejecutar('git', g(['ls-tree', '-r', '-z', '--full-tree', punta]), 'ancla-inalcanzable').salida).toString('utf8');
  const arbol = new Map();
  for (const ent of lista.split('\0')) {
    if (!ent) continue;
    const m = /^(\d{6}) (blob|tree|commit) ([0-9a-f]{40,64})\t(.+)$/s.exec(ent);
    if (!m) return null;
    arbol.set(m[4], { modo: m[1], tipo: m[2], oid: m[3] });
  }
  const blob = ruta => {
    const x = arbol.get(ruta);
    if (!x || x.tipo !== 'blob' || x.modo !== '100644') return null; // ni enlaces ni ejecutables
    return Buffer.from(ejecutar('git', g(['cat-file', 'blob', x.oid]), 'ancla-inalcanzable').salida);
  };
  const texto = r => { const b = blob(r); return b ? b.toString('latin1') : null; };
  const raizPub = texto('raiz.pub'), allowedSigners = texto('allowed_signers'), estado = blob('estado.json'), estadoSig = texto('estado.json.sig');
  if (raizPub === null || allowedSigners === null || !estado || estadoSig === null) return null;
  const nombres = [...arbol.keys()].filter(r => r.startsWith('transiciones/') && r.endsWith('.json')).map(r => r.slice('transiciones/'.length)).sort();
  const transiciones = [];
  for (const [i, n] of nombres.entries()) {
    if (n !== `${String(i + 1).padStart(4, '0')}.json`) return null;
    const json = blob(`transiciones/${n}`), sig = texto(`transiciones/${n}.sig`);
    if (!json || sig === null) return null;
    transiciones.push({ json, sig });
  }
  // Historia: cada commit de la rama que tenga `estado.json` legible aporta su época (los ilegibles no cuentan, pero tampoco tapan).
  const commits = Buffer.from(ejecutar('git', g(['rev-list', ref]), 'ancla-inalcanzable').salida).toString('utf8').split('\n').filter(Boolean);
  const merges = Buffer.from(ejecutar('git', g(['rev-list', '--merges', ref]), 'ancla-inalcanzable').salida).toString('utf8').split('\n').filter(Boolean);
  const epocas = [];
  for (const c of commits) {
    const r = ejecutar('git', g(['cat-file', 'blob', `${c}:estado.json`]), 'ancla-inalcanzable', { permitirFallo: true });
    if (r.estado !== 0) continue;
    try { const v = JSON.parse(Buffer.from(r.salida).toString('utf8')); if (Number.isSafeInteger(v?.epoca)) epocas.push(v.epoca); } catch { /* no cuenta */ }
  }
  return { ancla: { raizPub, allowedSigners, estado, estadoSig, transiciones }, epocas, historiaLineal: merges.length === 0, punta };
}

// ------------------------------------------------------------------------------------------------------------ API (opcional, §15.3)
/**
 * Con la credencial de solo lectura de Kevin (`GAME_API_TOKEN`; Metadata y Pull requests de lectura): el `id` numérico del
 * repositorio y la cuenta que fusionó el PR del commit de `main`. Sin credencial no se llama a nada.
 * @returns { id: number|null, cuenta: string|null }   (errores → código neutral)
 */
export async function consultarApi(pedir, token, direccion, commit) {
  const h = { Accept: 'application/vnd.github+json', Authorization: `Bearer ${token}`, 'X-GitHub-Api-Version': '2022-11-28', 'User-Agent': 'a-verif' };
  let r;
  try { r = await pedir(`https://api.github.com/repos/${direccion}`, { headers: h }); } catch { throw new Neutral('api-inalcanzable'); }
  if (!r.ok) throw new Neutral('api-inalcanzable');
  const repo = await r.json().catch(() => null);
  const id = Number.isSafeInteger(repo?.id) ? repo.id : null;
  let cuenta = null;
  try {
    const p = await pedir(`https://api.github.com/repos/${direccion}/commits/${commit}/pulls`, { headers: h });
    if (p.ok) {
      const prs = await p.json();
      const pr = Array.isArray(prs) ? prs.find(x => x?.merge_commit_sha === commit && x?.merged_at) : null;
      if (pr && typeof pr.merged_by?.login === 'string') cuenta = pr.merged_by.login;
    }
  } catch { /* sin cuenta: se informa como no comprobado */ }
  return { id, cuenta };
}
