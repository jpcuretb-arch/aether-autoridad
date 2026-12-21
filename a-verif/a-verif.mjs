#!/usr/bin/env node
// A-VERIF: verificador independiente del ancla (Goal 16-0, ronda 5, Fase 5; plan congelado §5.6 y §15).
//
// Uso:
//   node a-verif/a-verif.mjs verificar [--juego-git <clon desnudo>] [--ancla-git <clon desnudo>] [--salida <archivo>] [--detalle]
//   node a-verif/a-verif.mjs vigencia
//
// En Actions (sin argumentos de clon): clona el ancla de la constante `ANCLA` (público, por HTTPS) y el juego con la clave de
// despliegue (`GAME_DEPLOY_KEY`) y la dirección `GAME_REPOSITORY`, los dos secretos de Actions del ancla. `GAME_API_TOKEN` es
// opcional (§15.3). En el equipo de Juan se pueden pasar clones ya hechos.
//
// Salida pública (stdout y --salida): solo resultado, códigos, número de afectados, época y SHA (AV-08). `--detalle` añade las rutas
// afectadas y solo funciona fuera de CI (es para el equipo de Juan).
// Código de salida: 0 VERIFICADO, 1 DIVERGENCIA, 2 NO VERIFICABLE.
import { writeFileSync, mkdtempSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';
import { verificar, informeFusion, vigencia, salidaPublica } from './nucleo.mjs';
import * as C from './constantes.mjs';
import { HERRAMIENTAS } from './constantes.mjs';
import { Neutral, herramienta, entornoAislado, ejecutorReal, direccionValida, prepararSsh, comprobarClave, clonarJuego, leerJuego, leerAnclaGit, consultarApi } from './juego.mjs';

export const CODIGO_SALIDA = Object.freeze({ VERIFICADO: 0, DIVERGENCIA: 1, 'NO VERIFICABLE': 2 });
const enCi = env => !!(env.CI || env.GITHUB_ACTIONS);

/**
 * Una verificación completa. Todo lo de fuera llega inyectado (para las pruebas): `env`, `constantes`, `ejecutar`, `pedir` (fetch)
 * y `ahora`. Nunca lanza: cualquier fallo es un código neutral.
 */
export async function ejecutarVerificacion({ env = process.env, constantes = C, ejecutar = null, pedir = globalThis.fetch, ahora = Date.now(), juegoGit = null, anclaGit = null } = {}) {
  const nv = codigo => ({ resultado: 'NO VERIFICABLE', codigos: [codigo], avisos: [], afectados: [], epoca: null, manifiesto_sha256: null });
  const K = constantes;
  if (!K.ANCLA.cuenta || !K.ANCLA.repositorio || !K.ANCLA.rama) return { v: nv('ancla-sin-fijar'), fusion: null };
  const anclaDir = `${K.ANCLA.cuenta}/${K.ANCLA.repositorio}`;
  // C4: en Actions, el workflow solo vale si corre en el propio ancla (no en un fork ni en otra cuenta).
  if (env.GITHUB_ACTIONS && (env.GITHUB_REPOSITORY ?? '').toLowerCase() !== anclaDir.toLowerCase()) return { v: nv('repositorio-distinto'), fusion: null };
  const tmp = mkdtempSync(join(tmpdir(), 'a-verif-'));
  let ssh = null;
  const base = entornoAislado();
  try {
    // --- juego: dirección y clave (solo si no se dio un clon)
    let direccion = null;
    if (!juegoGit) {
      direccion = env.GAME_REPOSITORY ?? null;
      if (!direccionValida(direccion)) return { v: nv('direccion-invalida'), fusion: null };
      if (!env.GAME_DEPLOY_KEY) return { v: nv('clave-despliegue'), fusion: null };
      ssh = prepararSsh(env.GAME_DEPLOY_KEY, herramienta('ssh', (K.HERRAMIENTAS ?? HERRAMIENTAS).ssh));
    }
    const ej = ejecutar ?? ejecutorReal(ssh ? { ...base, GIT_SSH_COMMAND: ssh.comando } : base);
    if (!juegoGit) {
      comprobarClave(ej, ssh.opciones, direccion);
      juegoGit = clonarJuego(ej, `git@github.com:${direccion}.git`, join(tmp, 'juego.git'));
    }
    // --- ancla: siempre de la constante (C4/C6), salvo un clon local dado a mano en el equipo de Juan
    if (!anclaGit) {
      anclaGit = join(tmp, 'ancla.git');
      ej('git', ['-c', 'core.hooksPath=/dev/null', 'clone', '--quiet', '--bare', '--single-branch', '--branch', K.ANCLA.rama, `https://github.com/${anclaDir}.git`, anclaGit], 'ancla-inalcanzable');
    }
    let a = null;
    try { a = leerAnclaGit(ej, anclaGit, K.ANCLA.rama); } catch (e) { if (!(e instanceof Neutral)) throw e; }
    let juego = null;
    try { juego = leerJuego(ej, juegoGit); } catch (e) { if (!(e instanceof Neutral)) throw e; }
    const v = verificar({ huellaRaiz: K.HUELLA_RAIZ, ancla: a?.ancla ?? null, epocasHistoria: a?.epocas ?? null, juego, reglas: K.REGLAS, excluidas: K.EXCLUIDAS, ahora });
    if (a && !a.historiaLineal) v.avisos.push('ancla-historia-no-lineal');
    // --- API opcional (§15.3): repo_id y cuenta de la fusión
    let fusion = informeFusion(null, K.CUENTAS_MAQUINA);
    if (env.GAME_API_TOKEN && direccion && juego && v.resultado !== 'NO VERIFICABLE') {
      try {
        const r = await consultarApi(pedir, env.GAME_API_TOKEN, direccion, juego.commit);
        const est = a ? JSON.parse(Buffer.from(a.ancla.estado).toString('utf8')) : null;
        if (r.id === null || r.id !== est?.repo_id) return { v: { ...v, resultado: 'NO VERIFICABLE', codigos: [...v.codigos, 'repo-id-distinto'] }, fusion };
        fusion = informeFusion(r.cuenta, K.CUENTAS_MAQUINA);
        if (fusion.aviso) v.avisos.push(fusion.aviso);
      } catch (e) {
        if (!(e instanceof Neutral)) throw e;
        return { v: { ...v, resultado: 'NO VERIFICABLE', codigos: [...v.codigos, e.codigo] }, fusion };
      }
    }
    return { v, fusion };
  } catch (e) {
    return { v: nv(e instanceof Neutral ? e.codigo : 'error-interno'), fusion: null };
  }
}

/** Vigencia pública (§15.4, AV-16): lee las ejecuciones del workflow del ancla con la API pública (sin credenciales). */
export async function ejecutarVigencia({ constantes = C, pedir = globalThis.fetch, ahora = Date.now() } = {}) {
  const K = constantes;
  if (!K.ANCLA.cuenta || !K.ANCLA.repositorio) return { resultado: 'NO VERIFICABLE', codigo: 'ancla-sin-fijar', ultima: null };
  try {
    const r = await pedir(`https://api.github.com/repos/${K.ANCLA.cuenta}/${K.ANCLA.repositorio}/actions/workflows/${K.WORKFLOW}/runs?branch=${encodeURIComponent(K.ANCLA.rama)}&per_page=50`,
      { headers: { Accept: 'application/vnd.github+json', 'User-Agent': 'a-verif' } });
    if (!r.ok) return { resultado: 'NO VERIFICABLE', codigo: 'api-inalcanzable', ultima: null };
    const j = await r.json();
    return vigencia(j?.workflow_runs ?? [], ahora, K.UMBRAL_HORAS);
  } catch { return { resultado: 'NO VERIFICABLE', codigo: 'api-inalcanzable', ultima: null }; }
}

async function principal(argv, env) {
  const [orden, ...resto] = argv;
  const arg = n => { const i = resto.indexOf(n); return i >= 0 ? resto[i + 1] ?? null : null; };
  if (orden === 'vigencia') {
    const r = await ejecutarVigencia();
    process.stdout.write(`A-VERIF vigencia: ${r.resultado}${r.codigo ? ` (${r.codigo})` : ''}; última verificación: ${r.ultima ?? 'ninguna'}\n`);
    return r.resultado === 'VERIFICADO' ? 0 : 2;
  }
  if (orden !== 'verificar') { process.stdout.write('uso: a-verif.mjs verificar|vigencia\n'); return 2; }
  const detalle = resto.includes('--detalle');
  if (detalle && enCi(env)) { process.stdout.write('A-VERIF: --detalle no se usa en CI (la salida es pública)\n'); return 2; }
  const { v, fusion } = await ejecutarVerificacion({ env, juegoGit: arg('--juego-git'), anclaGit: arg('--ancla-git') });
  const texto = salidaPublica(v, fusion, new Date().toISOString());
  process.stdout.write(texto);
  const salida = arg('--salida'); if (salida) writeFileSync(salida, texto);
  if (detalle && v.afectados.length) process.stdout.write(`detalle (solo local):\n${v.afectados.map(r => `  ${r}`).join('\n')}\n`);
  return CODIGO_SALIDA[v.resultado];
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  principal(process.argv.slice(2), process.env).then(c => { process.exitCode = c; }, () => { process.stdout.write('A-VERIF NO VERIFICABLE\ncodigos: error-interno\n'); process.exitCode = 2; });
}
