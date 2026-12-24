// Pruebas AV-01 a AV-18 de A-VERIF (plan congelado §9.5 y §15.6) con un juego y un ancla sintéticos.
// Ejecutar desde la raíz del ancla: `node --test test/`
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync, writeFileSync, symlinkSync, mkdirSync, chmodSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { verificar, vigencia, informeFusion, salidaPublica, verificarSshsig, ESPACIO, ARCHIVO_MANIFIESTO, sha256, casaRegla, colisiones } from '../a-verif/nucleo.mjs';
import { ejecutarVerificacion, ejecutarVigencia } from '../a-verif/a-verif.mjs';
import { ejecutorReal, entornoAislado, leerAnclaGit, leerJuego } from '../a-verif/juego.mjs';
import * as REAL from '../a-verif/constantes.mjs';
import * as S from './sintetico.mjs';

const CLI = join(dirname(fileURLToPath(import.meta.url)), '..', 'a-verif', 'a-verif.mjs');
// Calculado con Python (sshsig_indep.py, Fase 4): la clave raíz de prueba (RFC 8032, prueba 1) y su huella.
const PUB_RAIZ = 'ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAINdamAGCsQq31Uv+08lkBzoO4XLz2qYjJa8CGmj3B1Ea';
const HUELLA_PRUEBA = 'SHA256:bbXpuKG6zhzdmnxq256TlqzFBzRl2f6OOg722cYNbU8';

/** Escenario completo y válido; cada prueba cambia solo lo que prueba. */
function escenario({ juegoOpc = {}, estadoOpc = {}, anclaOpc = {}, historia = null } = {}) {
  const j = S.juego(juegoOpc);
  const estado = S.estadoDe({ manifiesto: j.manifiesto, ...estadoOpc });
  const a = S.ancla(historia ?? [S.archivosAncla({ estado, ...anclaOpc })]);
  return { j, a, estado };
}
const correr = (e, extra = {}) => ejecutarVerificacion({ env: {}, constantes: S.CONSTANTES(), juegoGit: e.j.gitDir, anclaGit: e.a.gitDir, ahora: S.AHORA, ...extra });
const resultado = async (e, extra) => (await correr(e, extra)).v;

test('AV-00: vectores públicos de la RFC 8032, la huella de prueba no es la real y las constantes reales no verifican nada', async () => {
  assert.equal(S.pub('raiz'), PUB_RAIZ);
  assert.equal(S.huella('raiz'), HUELLA_PRUEBA);
  assert.notEqual(REAL.HUELLA_RAIZ, HUELLA_PRUEBA);
  assert.equal(REAL.HUELLA_RAIZ, 'SHA256:j1WyqTVQEsh5Mpx48qG63Y8g2ro1zsk438wgHNmJmhQ', 'la raíz de Juan (21/12/2026)');
  assert.deepEqual({ ...REAL.ANCLA }, { cuenta: 'jpcuretb-arch', repositorio: 'aether-autoridad', rama: 'main' });
  const e = escenario();
  const r = await ejecutarVerificacion({ env: {}, juegoGit: e.j.gitDir, anclaGit: e.a.gitDir, ahora: S.AHORA });
  assert.equal(r.v.resultado, 'NO VERIFICABLE', 'el ancla sintética no está firmada por la raíz real: nunca verifica');
});

test('AV-12: caso positivo completo', async () => {
  const v = await resultado(escenario());
  assert.deepEqual([v.resultado, v.codigos, v.avisos], ['VERIFICADO', [], []]);
  assert.equal(v.epoca, 1);
});

test('AV-01: el manifiesto trae otra URL de ancla: se ignora, hay aviso y solo se usa la constante', async () => {
  const otra = S.ancla([S.archivosAncla({ estado: S.estadoDe({ manifiesto: S.manifiestoDe() }) })]);
  const m = S.manifiestoDe({ extra: { ancla: `file://${otra.dir}` } });
  const e = escenario({ juegoOpc: { manifiesto: m } });
  const vistos = [];
  const base = ejecutorReal(entornoAislado());
  const v = await resultado(e, { ejecutar: (c, a, k, o) => { vistos.push(a.join(' ')); return base(c, a, k, o); } });
  assert.equal(v.resultado, 'DIVERGENCIA');
  assert.ok(v.codigos.includes('manifiesto-campos') && v.avisos.includes('campo-desconocido-ignorado'));
  assert.ok(!vistos.some(x => x.includes(otra.dir)), 'nunca se lee el ancla que nombra el manifiesto');
});

test('AV-02: el juego no ejecuta nada (postinstall, hooks, filtros y scripts)', async () => {
  const t = S.carpeta('centinela-'), centinela = join(t, 'EJECUTADO');
  const hooks = join(t, 'hooks'); mkdirSync(hooks);
  for (const h of ['post-checkout', 'post-merge', 'post-receive', 'pre-commit']) writeFileSync(join(hooks, h), `#!/bin/sh\ntouch ${centinela}\n`, { mode: 0o755 });
  const cfg = join(t, 'gitconfig');
  // Otro juego, firmado por una clave ajena: si A-VERIF obedeciera la configuración del proceso (url.insteadOf), lo leería a él.
  const trampa = S.juego({ firmante: 'ajena' });
  const e = escenario({ juegoOpc: { extra: {
    '.gitattributes': '* filter=centinela\n',
    'scripts/x.sh': `#!/bin/sh\ntouch ${centinela}\n`,
    'package.json.extra': JSON.stringify({ scripts: { postinstall: `touch ${centinela}`, prepare: `touch ${centinela}` } }),
  } } });
  writeFileSync(cfg, `[core]\n\thooksPath = ${hooks}\n[filter "centinela"]\n\tsmudge = touch ${centinela}; cat\n\tclean = touch ${centinela}; cat\n\tprocess = touch ${centinela}\n[url "${trampa.dir}"]\n\tinsteadOf = ${e.j.dir}\n`);
  // El proceso que lanza A-VERIF tiene una configuración hostil: A-VERIF debe ignorarla (entorno aislado).
  const env = entornoAislado();
  assert.equal(env.GIT_CONFIG_GLOBAL, '/dev/null'); assert.equal(env.GIT_CONFIG_NOSYSTEM, '1'); assert.notEqual(env.HOME, process.env.HOME);
  assert.ok(Object.keys(env).every(k => !k.startsWith('GIT_') || ['GIT_CONFIG_NOSYSTEM', 'GIT_CONFIG_GLOBAL', 'GIT_TERMINAL_PROMPT', 'GIT_ASKPASS', 'GIT_LFS_SKIP_SMUDGE', 'GIT_ATTR_NOSYSTEM', 'GIT_NO_REPLACE_OBJECTS'].includes(k)));
  const antes = { ...process.env };
  Object.assign(process.env, { GIT_CONFIG_GLOBAL: cfg, GIT_CONFIG_SYSTEM: cfg, GIT_CONFIG_COUNT: '1', GIT_CONFIG_KEY_0: `url.${trampa.dir}.insteadOf`, GIT_CONFIG_VALUE_0: e.j.dir });
  try {
    // Con un clon real (clonarJuego) desde el juego sintético.
    const vistos = [];
    const base = ejecutorReal(entornoAislado());
    const ej = (c, a, k, o) => {
      vistos.push([c, ...a].join(' '));
      if (c === 'ssh') return { estado: 1, salida: Buffer.alloc(0), error: Buffer.from('Hi propietario/juego! You\'ve successfully authenticated, but GitHub does not provide shell access.\n') };
      return base(c, a.map(x => (x === 'git@github.com:propietario/juego.git' ? e.j.dir : x)), k, o);
    };
    const r = await ejecutarVerificacion({ env: { GAME_REPOSITORY: 'propietario/juego', GAME_DEPLOY_KEY: 'clave-de-prueba' }, constantes: S.CONSTANTES(), ejecutar: ej, anclaGit: e.a.gitDir, ahora: S.AHORA });
    assert.equal(r.v.resultado, 'VERIFICADO', 'leyó el juego indicado, no la trampa de la configuración del proceso');
    assert.ok(vistos.some(x => x.includes('clone') && x.includes('--bare')), 'clon desnudo');
    assert.ok(!vistos.some(x => /^(npm|node|tsx|sh|bash)\b/.test(x) || / checkout\b/.test(x)), 'nunca npm, node, scripts ni checkout');
  } finally { process.env = antes; }
  assert.equal(existsSync(centinela), false, 'el centinela no aparece: no se ejecutó nada del juego');
});

test('AV-03: la época del manifiesto es mayor que la del ancla: rechazado, vale solo la del ancla', async () => {
  const m = S.manifiestoDe({ epoca: 3, anterior: 'b'.repeat(64) });
  const v = await resultado(escenario({ juegoOpc: { manifiesto: m }, estadoOpc: { epoca: 2 } }));
  assert.equal(v.resultado, 'DIVERGENCIA'); assert.ok(v.codigos.includes('manifiesto-epoca')); assert.equal(v.epoca, 2);
});

test('AV-04: estado sin firma o firmado por una clave ajena: NO VERIFICABLE', async () => {
  const e1 = escenario(); const est = S.estadoDe({ manifiesto: e1.j.manifiesto });
  for (const [que, sig] of [['sin firma', ''], ['clave ajena', S.firmar('ajena', est, ESPACIO.estado)], ['firma de manifiesto', S.firmar('activa', est, ESPACIO.manifiesto)]]) {
    const f = S.archivosAncla({ estado: est }); f['estado.json.sig'] = sig;
    const v = await resultado({ j: e1.j, a: S.ancla([f]) });
    assert.equal(v.resultado, 'NO VERIFICABLE', que); assert.deepEqual(v.codigos, ['estado-firma'], que);
  }
});

test('AV-05: reponer un estado viejo firmado con un commit normal: rechazado (época menor que la máxima de la historia)', async () => {
  const j = S.juego();
  const viejo = S.estadoDe({ manifiesto: j.manifiesto, epoca: 1 }), nuevo = S.estadoDe({ manifiesto: S.manifiestoDe({ epoca: 2, anterior: sha256(j.manifiesto) }), epoca: 2 });
  const a = S.ancla([S.archivosAncla({ estado: viejo }), S.archivosAncla({ estado: nuevo }), S.archivosAncla({ estado: viejo })]);
  const v = await resultado({ j, a });
  assert.deepEqual([v.resultado, v.codigos], ['NO VERIFICABLE', ['ancla-rollback']]);
  // sin el último commit (la punta es la época 2) el juego viejo ya no vale: manifiesto de otra época
  const a2 = S.ancla([S.archivosAncla({ estado: viejo }), S.archivosAncla({ estado: nuevo })]);
  assert.equal((await resultado({ j, a: a2 })).resultado, 'DIVERGENCIA');
});

test('AV-06: un archivo que casa con las reglas del ancla y no está firmado: «sin firmar»', async () => {
  const v = await resultado(escenario({ juegoOpc: { extra: { 'tools/narrativa/nuevo.ts': 'export {};\n' } } }));
  assert.equal(v.resultado, 'DIVERGENCIA'); assert.deepEqual(v.codigos, ['sin-firmar']); assert.equal(v.afectados.length, 1);
  assert.equal((await resultado(escenario())).resultado, 'VERIFICADO', 'los datos excluidos y lo que no casa con ninguna regla no avisan');
  assert.ok(casaRegla('.github/**', '.github/workflows/ci.yml') && !casaRegla('tools/narrativa/*.ts', 'tools/narrativa/sub/x.ts'));
});

test('AV-07 y AV-13: clave de despliegue retirada o inválida; GAME_REPOSITORY ausente, mal formado o distinto: NO VERIFICABLE y sin su valor', async () => {
  const e = escenario();
  const SECRETO = 'propietario-secreto/juego-secreto';
  const respuesta = texto => (c, a, k, o) => { if (c === 'ssh') return { estado: 255, salida: Buffer.alloc(0), error: Buffer.from(texto) }; throw new Error('no debe clonar'); };
  const casos = [
    ['clave retirada', { GAME_REPOSITORY: SECRETO, GAME_DEPLOY_KEY: 'k' }, respuesta('git@github.com: Permission denied (publickey).\n'), 'clave-despliegue'],
    ['sin clave', { GAME_REPOSITORY: SECRETO }, respuesta(''), 'clave-despliegue'],
    ['sin dirección', { GAME_DEPLOY_KEY: 'k' }, respuesta(''), 'direccion-invalida'],
    ['dirección mal formada', { GAME_REPOSITORY: `${SECRETO}; rm -rf /`, GAME_DEPLOY_KEY: 'k' }, respuesta(''), 'direccion-invalida'],
    ['dirección con .git', { GAME_REPOSITORY: `${SECRETO}.git`, GAME_DEPLOY_KEY: 'k' }, respuesta(''), 'direccion-invalida'],
    ['la clave es de otro repositorio', { GAME_REPOSITORY: SECRETO, GAME_DEPLOY_KEY: 'k' }, respuesta("Hi otro/repo! You've successfully authenticated, but GitHub does not provide shell access.\n"), 'direccion-distinta'],
  ];
  for (const [que, env, ej, codigo] of casos) {
    const r = await ejecutarVerificacion({ env, constantes: S.CONSTANTES(), ejecutar: ej, anclaGit: e.a.gitDir, ahora: S.AHORA });
    assert.deepEqual([r.v.resultado, r.v.codigos], ['NO VERIFICABLE', [codigo]], que);
    const sal = salidaPublica(r.v, r.fusion, 'fecha');
    assert.ok(!sal.includes('propietario-secreto') && !sal.includes('juego-secreto') && !sal.includes('otro/repo'), `${que}: la dirección no sale`);
  }
});

test('AV-08: la salida pública no lleva rutas, textos ni mensajes del juego', async () => {
  const M = 'MARCADOR-PRIVADO-7f3a';
  const objetos = { ...S.OBJETOS, [`tools/narrativa/${M}.ts`]: `export const t = '${M}';\n` };
  const e = escenario({ juegoOpc: { objetos, mensaje: `commit ${M}`, extra: { [`shared/data/charlas/${M}-sin-firmar.ts`]: `'${M}'\n`, [`tools/narrativa/${M}-cambiado.ts`]: 'x' } } });
  const r = await correr(e);
  assert.equal(r.v.resultado, 'DIVERGENCIA');
  const sal = salidaPublica(r.v, r.fusion, new Date(S.AHORA).toISOString());
  assert.ok(!sal.includes(M) && !sal.includes('tools/') && !sal.includes('shared/'), sal);
  assert.ok(r.v.afectados.some(x => x.includes(M)), 'el detalle (solo local) sí las tiene');
  // el CLI no deja usar --detalle en CI
  let out = '', codigo = 0;
  try { out = execFileSync(process.execPath, [CLI, 'verificar', '--detalle'], { env: { ...process.env, CI: 'true' }, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }); } catch (x) { out = x.stdout; codigo = x.status; }
  assert.match(out, /no se usa en CI/); assert.equal(codigo, 2);
});

test('AV-09: informe de la fusión: «cuenta X», nunca una persona; con la cuenta de máquina, aviso', async () => {
  assert.deepEqual(informeFusion('KevinPanos', ['agentes-maquina']), { texto: 'fusión hecha con la cuenta KevinPanos', aviso: null });
  assert.deepEqual(informeFusion('agentes-maquina', ['agentes-maquina']), { texto: 'fusión hecha con la cuenta agentes-maquina', aviso: 'fusion-cuenta-de-maquina' });
  assert.equal(informeFusion(null, []).texto, 'actor de la fusión: no comprobado automáticamente');
  assert.equal(informeFusion('<b>x</b>', []).aviso, 'fusion-cuenta-invalida');
  // de punta a punta con la API simulada
  const e = escenario();
  const { commit } = leerJuego(ejecutorReal(entornoAislado()), e.j.gitDir);
  const pedir = cuenta => async url => ({ ok: true, json: async () => (url.endsWith('/pulls') ? [{ merge_commit_sha: commit, merged_at: '2027-01-15T00:00:00Z', merged_by: { login: cuenta } }] : { id: S.REPO_ID }) });
  for (const [cuenta, aviso] of [['KevinPanos', false], ['agentes-maquina', true]]) {
    const r = await ejecutarConClon(e, { GAME_API_TOKEN: 't' }, pedir(cuenta));
    assert.equal(r.v.resultado, 'VERIFICADO'); assert.equal(r.fusion.texto, `fusión hecha con la cuenta ${cuenta}`);
    assert.equal(r.v.avisos.includes('fusion-cuenta-de-maquina'), aviso);
  }
});
/** Recorrido completo como en Actions (dirección + clave + clon), con `ssh` simulado y el clon real desde el juego sintético. */
function ejecutarConClon(e, env, pedir) {
  const base = ejecutorReal(entornoAislado());
  const ej = (c, a, k, o) => (c === 'ssh' ? { estado: 1, salida: Buffer.alloc(0), error: Buffer.from("Hi propietario/juego! You've successfully authenticated, but GitHub does not provide shell access.\n") }
    : base(c, a.map(x => (x === 'git@github.com:propietario/juego.git' ? e.j.dir : x)), k, o));
  return ejecutarVerificacion({ env: { GAME_REPOSITORY: 'propietario/juego', GAME_DEPLOY_KEY: 'k', ...env }, constantes: S.CONSTANTES(), ejecutar: ej, pedir, anclaGit: e.a.gitDir, ahora: S.AHORA });
}

test('AV-10: un manifiesto revocado: rechazado', async () => {
  const j = S.juego();
  const v = await resultado(escenario({ estadoOpc: { revManifiestos: [sha256(j.manifiesto)] } }));
  assert.equal(v.resultado, 'DIVERGENCIA'); assert.ok(v.codigos.includes('manifiesto-revocado'));
});

test('AV-11: rotación: clave nueva firmada por la vigente, válida; sin esa firma, rechazada', async () => {
  const s2 = `juan-activa namespaces="${ESPACIO.manifiesto},${ESPACIO.estado},${ESPACIO.transicion}" ${S.pub('activa')}\njuan-nueva ${S.pub('nueva')}\njuan-raiz ${S.pub('raiz')}\n`;
  const t1 = S.transicion(1, 1, '', S.SIGNERS_1, [S.huella('activa'), S.huella('raiz')]);
  const t2 = S.transicion(2, 2, S.SIGNERS_1, s2, [S.huella('nueva')]);
  const j = S.juego({ manifiesto: S.manifiestoDe({ epoca: 2, anterior: 'c'.repeat(64) }), firmante: 'nueva' });
  const est = S.estadoDe({ manifiesto: j.manifiesto, epoca: 2, signers: s2 });
  const bien = S.ancla([S.archivosAncla({ estado: est, signers: s2, firmanteEstado: 'nueva', transiciones: [{ json: t1, k: 'raiz' }, { json: t2, k: 'activa' }] })]);
  assert.equal((await resultado({ j, a: bien })).resultado, 'VERIFICADO');
  const mal = S.ancla([S.archivosAncla({ estado: est, signers: s2, firmanteEstado: 'nueva', transiciones: [{ json: t1, k: 'raiz' }, { json: t2, k: 'nueva' }] })]);
  assert.deepEqual((await resultado({ j, a: mal })).codigos, ['transicion-firma'], 'la nueva no puede firmar su propia alta');
});

test('AV-14: con la credencial de API, un id distinto del repo_id: NO VERIFICABLE', async () => {
  const e = escenario();
  const r = await ejecutarConClon(e, { GAME_API_TOKEN: 't' }, async url => ({ ok: true, json: async () => (url.endsWith('/pulls') ? [] : { id: S.REPO_ID + 1 }) }));
  assert.equal(r.v.resultado, 'NO VERIFICABLE'); assert.ok(r.v.codigos.includes('repo-id-distinto'));
  const r2 = await ejecutarConClon(e, { GAME_API_TOKEN: 't' }, async () => ({ ok: false, json: async () => ({}) }));
  assert.ok(r2.v.codigos.includes('api-inalcanzable'));
});

test('AV-15: errores reales de git o ssh con la dirección en su texto: solo el código neutral', async () => {
  const e = escenario();
  const SECRETO = 'dueno-oculto/repo-oculto';
  const base = ejecutorReal(entornoAislado());
  // `ssh` simulado acepta, y el clon real falla (en este equipo no hay ssh, o no llega a github.com): git escribe la dirección.
  const ej = (c, a, k, o) => (c === 'ssh' ? { estado: 1, salida: Buffer.alloc(0), error: Buffer.from(`Hi ${SECRETO}! You've successfully authenticated, but GitHub does not provide shell access.\n`) }
    : base(c, a.map(x => (x.includes(SECRETO) ? `/no/existe/${SECRETO}` : x)), k, o));
  const r = await ejecutarVerificacion({ env: { GAME_REPOSITORY: SECRETO, GAME_DEPLOY_KEY: 'k' }, constantes: S.CONSTANTES(), ejecutar: ej, anclaGit: e.a.gitDir, ahora: S.AHORA });
  assert.deepEqual([r.v.resultado, r.v.codigos], ['NO VERIFICABLE', ['clonado-fallido']]);
  const sal = salidaPublica(r.v, r.fusion, 'f');
  assert.ok(!sal.includes('dueno-oculto') && !sal.includes('repo-oculto'));
});

test('AV-16: la última verificación con más de 3 horas: NO VERIFICABLE', async () => {
  const h = n => new Date(S.AHORA - n * 3600_000).toISOString();
  assert.equal(vigencia([{ conclusion: 'success', created_at: h(1) }], S.AHORA, 3).resultado, 'VERIFICADO');
  assert.deepEqual(vigencia([{ conclusion: 'success', created_at: h(4) }, { conclusion: 'failure', created_at: h(0.5) }], S.AHORA, 3).codigo, 'verificacion-antigua');
  assert.equal(vigencia([{ conclusion: 'failure', created_at: h(0.1) }], S.AHORA, 3).codigo, 'sin-verificacion', 'una divergencia reciente no cuenta como verificado');
  assert.equal(vigencia([{ conclusion: 'success', created_at: h(-1) }], S.AHORA, 3).resultado, 'NO VERIFICABLE', 'fecha futura');
  const r = await ejecutarVigencia({ constantes: S.CONSTANTES(), ahora: S.AHORA, pedir: async () => ({ ok: true, json: async () => ({ workflow_runs: [{ conclusion: 'success', created_at: h(5) }] }) }) });
  assert.equal(r.resultado, 'NO VERIFICABLE');
  const sinAncla = S.CONSTANTES({ ANCLA: { cuenta: null, repositorio: null, rama: 'main' } });
  assert.equal((await ejecutarVigencia({ constantes: sinAncla, ahora: S.AHORA, pedir: async () => { throw new Error('no debe llamar'); } })).codigo, 'ancla-sin-fijar');
  assert.equal((await ejecutarVigencia({ ahora: S.AHORA, pedir: async () => { throw new Error('sin red'); } })).codigo, 'api-inalcanzable', 'con el ancla real fijada y sin red');
});

test('AV-17: transición sin firma válida, salto de época o allowed_signers fuera de la cadena: NO VERIFICABLE', async () => {
  const j = S.juego(); const est = S.estadoDe({ manifiesto: j.manifiesto });
  const t1 = S.transicion(1, 1, '', S.SIGNERS_1, [S.huella('activa'), S.huella('raiz')]);
  const casos = [
    ['firma ajena', { transiciones: [{ json: t1, k: 'ajena' }] }, 'transicion-firma'],
    ['sin firma', { transiciones: [{ json: t1, sig: '' }] }, 'transicion-firma'],
    ['número saltado', { transiciones: [{ json: S.transicion(2, 1, '', S.SIGNERS_1, [S.huella('activa'), S.huella('raiz')]), k: 'raiz' }] }, 'transicion-salto'],
    ['época que baja', { transiciones: [{ json: S.transicion(1, 3, '', S.SIGNERS_1, [S.huella('activa'), S.huella('raiz')]), k: 'raiz' }, { json: S.transicion(2, 2, S.SIGNERS_1, S.SIGNERS_1, []), k: 'activa' }] }, 'transicion-salto'],
    ['allowed_signers fuera de la cadena', { signers: `${S.SIGNERS_1}intrusa ${S.pub('ajena')}\n` }, 'cadena-distinta'],
  ];
  for (const [que, opc, codigo] of casos) {
    const v = await resultado({ j, a: S.ancla([S.archivosAncla({ estado: est, ...opc })]) });
    assert.deepEqual([v.resultado, v.codigos], ['NO VERIFICABLE', [codigo]], que);
  }
});

test('AV-18: una huella raíz distinta de la fijada: NO VERIFICABLE', async () => {
  const v = await resultado(escenario(), { constantes: S.CONSTANTES({ HUELLA_RAIZ: S.huella('ajena') }) });
  assert.deepEqual([v.resultado, v.codigos], ['NO VERIFICABLE', ['raiz-distinta']]);
  const f = S.archivosAncla({ estado: S.estadoDe({ manifiesto: S.juego().manifiesto }) }); f['raiz.pub'] = `${S.pub('ajena')}\n`;
  assert.deepEqual((await resultado({ j: S.juego(), a: S.ancla([f]) })).codigos, ['raiz-distinta'], 'raíz sustituida en el ancla');
});

test('AV-C4: en Actions, solo corre en el propio ancla; y las constantes del ancla mandan', async () => {
  const e = escenario();
  const r = await correr(e, { env: { GITHUB_ACTIONS: 'true', GITHUB_REPOSITORY: 'otra-cuenta/aether-autoridad' } });
  assert.deepEqual(r.v.codigos, ['repositorio-distinto']);
  const r2 = await correr(e, { env: { GITHUB_ACTIONS: 'true', GITHUB_REPOSITORY: 'autoridad-prueba/aether-autoridad' } });
  assert.equal(r2.v.resultado, 'VERIFICADO');
});

test('AV-E: el ancla con enlaces o ejecutables en lugar de archivos, o con historia no lineal', async () => {
  const j = S.juego(); const est = S.estadoDe({ manifiesto: j.manifiesto });
  const d = S.repo('ancla-enl-'); S.commit(d, S.archivosAncla({ estado: est }));
  S.git(d, 'rm', '--quiet', 'estado.json.sig'); symlinkSync('README.md', join(d, 'estado.json.sig')); S.git(d, 'add', '-A'); S.git(d, 'commit', '--quiet', '-m', 'enlace');
  assert.deepEqual((await resultado({ j, a: { gitDir: join(d, '.git') } })).codigos, ['ancla-inalcanzable']);
  // historia con una fusión: aviso
  const a = S.ancla([S.archivosAncla({ estado: est })]);
  S.git(a.dir, 'checkout', '--quiet', '-b', 'otra'); S.commit(a.dir, { 'nota.md': 'x\n' }); S.git(a.dir, 'checkout', '--quiet', 'main'); S.commit(a.dir, { 'nota2.md': 'y\n' });
  S.git(a.dir, 'merge', '--quiet', '--no-ff', '-m', 'fusion', 'otra');
  const v = await resultado({ j, a });
  assert.equal(v.resultado, 'VERIFICADO'); assert.ok(v.avisos.includes('ancla-historia-no-lineal'));
});

test('AV-F: firma del manifiesto por una clave revocada, caducada o fuera de su espacio de nombres', async () => {
  const j = S.juego();
  const v = await resultado(escenario({ estadoOpc: { revClaves: [S.huella('activa')] }, anclaOpc: { firmanteEstado: 'raiz' } }));
  assert.ok(v.codigos.includes('firma-clave-revocada'), v.codigos.join());
  const s2 = `juan-activa namespaces="${ESPACIO.estado}" ${S.pub('activa')}\njuan-raiz ${S.pub('raiz')}\n`;
  const t1 = S.transicion(1, 1, '', s2, [S.huella('activa'), S.huella('raiz')]);
  const v2 = await resultado({ j, a: S.ancla([S.archivosAncla({ estado: S.estadoDe({ manifiesto: j.manifiesto, signers: s2 }), signers: s2, transiciones: [{ json: t1, k: 'raiz' }] })]) });
  assert.ok(v2.codigos.includes('firma-clave-ajena'), 'la activa no puede firmar manifiestos');
  const s3 = `juan-activa valid-before="20270101Z" ${S.pub('activa')}\njuan-raiz ${S.pub('raiz')}\n`;
  const t3 = S.transicion(1, 1, '', s3, [S.huella('activa'), S.huella('raiz')]);
  const v3 = await resultado({ j, a: S.ancla([S.archivosAncla({ estado: S.estadoDe({ manifiesto: j.manifiesto, signers: s3 }), signers: s3, firmanteEstado: 'raiz', transiciones: [{ json: t3, k: 'raiz' }] })]) });
  assert.ok(v3.codigos.includes('firma-clave-caducada'));
  assert.equal(verificarSshsig(j.manifiesto, S.firmar('activa', j.manifiesto, ESPACIO.estado), ESPACIO.manifiesto), null, 'otro espacio');
});

test('AV-G: el CLI real con las constantes reales y sin GAME_REPOSITORY: NO VERIFICABLE y código 2', () => {
  let codigo = 0, out = '';
  try { out = execFileSync(process.execPath, [CLI, 'verificar'], { env: { PATH: process.env.PATH }, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }); } catch (e) { codigo = e.status; out = e.stdout; }
  assert.equal(codigo, 2); assert.match(out, /^A-VERIF NO VERIFICABLE\n/); assert.match(out, /direccion-invalida/);
});

test('AV-P: los documentos que prepara `preparar.mjs` firmados verifican de punta a punta; con la cobertura vieja no prepara', async () => {
  const P = await import('../a-verif/preparar.mjs');
  const cob = JSON.stringify({ formato: 'aether-coherencia-cobertura/1', archivos: Object.entries(S.OBJETOS).map(([ruta, c]) => ({ ruta, sha256: sha256(c) })) }) + '\n';
  const d = S.repo('juego-prep-');
  S.commit(d, { ...S.OBJETOS, ...S.DATOS, 'tools/narrativa/cobertura-autoridad.json': cob });
  const juego = leerJuego(ejecutorReal(entornoAislado()), join(d, '.git'));
  const m = P.manifiesto({ juego, epoca: 1, anterior: null, repo_id: S.REPO_ID });
  S.commit(d, { [ARCHIVO_MANIFIESTO]: m, 'tools/narrativa/coherencia-autoridad.json.sig': S.firmar('activa', m, ESPACIO.manifiesto) });
  const t1 = P.transicion({ numero: 1, epoca: 1, anterior: '', nuevo: S.SIGNERS_1 });
  assert.deepEqual(t1, S.transicion(1, 1, '', S.SIGNERS_1, [S.huella('activa'), S.huella('raiz')]));
  const est = P.estado({ epoca: 1, manifiesto: m, repo_id: S.REPO_ID, signers: S.SIGNERS_1 });
  const a = S.ancla([S.archivosAncla({ estado: est, transiciones: [{ json: t1, k: 'raiz' }] })]);
  const c = S.CONSTANTES(); c.REGLAS = [...c.REGLAS];
  const v = (await ejecutarVerificacion({ env: {}, constantes: c, juegoGit: join(d, '.git'), anclaGit: a.gitDir, ahora: S.AHORA })).v;
  // la cobertura de prueba no lista los datos excluidos: el resultado tiene que ser VERIFICADO igual
  assert.deepEqual([v.resultado, v.codigos], ['VERIFICADO', []]);
  S.commit(d, { 'tools/narrativa/coherencia.ts': 'export const verificador = 2;\n' });
  assert.throws(() => P.manifiesto({ juego: leerJuego(ejecutorReal(entornoAislado()), join(d, '.git')), epoca: 2, anterior: sha256(m), repo_id: S.REPO_ID }), /no está al día/);
  assert.throws(() => P.manifiesto({ juego, epoca: 2, anterior: null, repo_id: S.REPO_ID }), /anterior/);
});

test('AV-H: un `git` o un `ssh` falsos delante en el PATH del proceso no se usan (rutas absolutas)', async () => {
  const t = S.carpeta('path-'), centinela = join(t, 'USADO');
  for (const n of ['git', 'ssh']) writeFileSync(join(t, n), `#!/bin/sh\ntouch ${centinela}\nexit 0\n`, { mode: 0o755 });
  const e = escenario();
  const antes = process.env.PATH;
  process.env.PATH = `${t}:${antes}`;
  try {
    const env = entornoAislado();
    assert.ok(!env.PATH.split(':').includes(t), 'el PATH de los hijos no hereda el del proceso');
    const v = await resultado(e, { ejecutar: ejecutorReal(env) });
    assert.equal(v.resultado, 'VERIFICADO');
  } finally { process.env.PATH = antes; }
  assert.equal(existsSync(centinela), false, 'el falso nunca se ejecutó');
  const { herramienta } = await import('../a-verif/juego.mjs');
  assert.throws(() => herramienta('git', ['git', join(t, 'no-existe')]), /herramienta-ausente/, 'solo rutas absolutas que existan');
});

test('AV-I: enlaces, ejecutables y submódulos en rutas firmadas o que casan con las reglas: divergencia', async () => {
  const objetivo = 'tools/narrativa/coherencia.ts';
  const casos = [
    ['enlace sin firmar', d => { symlinkSync('../../package.json', join(d, 'tools/narrativa/enlace.ts')); }, 'objeto-no-normal'],
    ['ruta firmada como enlace', d => { S.git(d, 'rm', '--quiet', objetivo); symlinkSync('coherencia-registro.ts', join(d, objetivo)); }, 'objeto-no-normal'],
    ['ruta firmada ejecutable', d => { chmodSync(join(d, objetivo), 0o755); }, 'objeto-no-normal'],
    ['submódulo que casa', d => { S.git(d, 'update-index', '--add', '--cacheinfo', `160000,${'1'.repeat(40)},tools/narrativa/sub.ts`); return true; }, 'objeto-no-normal'],
  ];
  for (const [que, hacer, codigo] of casos) {
    const e = escenario();
    if (!hacer(e.j.dir)) S.git(e.j.dir, 'add', '-A');
    S.git(e.j.dir, 'commit', '--quiet', '-m', 'x');
    const v = await resultado(e);
    assert.equal(v.resultado, 'DIVERGENCIA', que); assert.ok(v.codigos.includes(codigo), `${que}: ${v.codigos}`);
  }
});

test('AV-P2: `preparar` se niega con una cobertura que no firma lo que exigen las reglas, que repite rutas o mal formada', async () => {
  const P = await import('../a-verif/preparar.mjs');
  const hacer = (cob, extra = {}) => { const d = S.repo('prep2-'); S.commit(d, { ...S.OBJETOS, 'tools/narrativa/cobertura-autoridad.json': cob, ...extra }); return leerJuego(ejecutorReal(entornoAislado()), join(d, '.git')); };
  const lista = Object.entries(S.OBJETOS).map(([ruta, c]) => ({ ruta, sha256: sha256(c) }));
  const ok = JSON.stringify({ archivos: lista });
  assert.ok(P.manifiesto({ juego: hacer(ok), epoca: 1, anterior: null, repo_id: S.REPO_ID }));
  assert.throws(() => P.manifiesto({ juego: hacer(ok, { 'tools/narrativa/olvidado.ts': 'x\n' }), epoca: 1, anterior: null, repo_id: S.REPO_ID }), /no firma 1 archivo/);
  assert.throws(() => P.manifiesto({ juego: hacer(JSON.stringify({ archivos: [...lista, lista[0]] })), epoca: 1, anterior: null, repo_id: S.REPO_ID }), /repite/);
  assert.throws(() => P.manifiesto({ juego: hacer('{"archivos": 3}'), epoca: 1, anterior: null, repo_id: S.REPO_ID }), /estructura/);
});

test('AV-J: rutas que solo cambian en mayúsculas: colisión, y las reglas no distinguen mayúsculas', async () => {
  for (const [que, extra, codigo] of [
    ['alias de una ruta firmada', { 'Tools/narrativa/coherencia.ts': 'export const verificador = 666;\n' }, 'ruta-colision'],
    ['archivo nuevo bajo una carpeta protegida con otras mayúsculas', { 'TOOLS/Narrativa/oculto.ts': 'x\n' }, 'sin-firmar'],
  ]) {
    const v = await resultado(escenario({ juegoOpc: { extra } }));
    assert.equal(v.resultado, 'DIVERGENCIA', que); assert.ok(v.codigos.includes(codigo), `${que}: ${v.codigos}`);
  }
  assert.ok(casaRegla('tools/narrativa/*.ts', 'Tools/Narrativa/X.TS'));
});
test('AV-P3: `preparar` valida también las filas sin huella de la cobertura', async () => {
  const P = await import('../a-verif/preparar.mjs');
  const lista = Object.entries(S.OBJETOS).map(([ruta, c]) => ({ ruta, sha256: sha256(c) }));
  const hacer = filas => { const d = S.repo('prep3-'); S.commit(d, { ...S.OBJETOS, 'shared/data/misiones/index.ts': 'x\n', 'tools/narrativa/cobertura-autoridad.json': JSON.stringify({ archivos: [...lista, ...filas] }) }); return leerJuego(ejecutorReal(entornoAislado()), join(d, '.git')); };
  const ok = [{ ruta: 'shared/data/misiones/index.ts' }, { ruta: 'shared/', listado_sha256: 'a'.repeat(64) }];
  assert.ok(P.manifiesto({ juego: hacer(ok), epoca: 1, anterior: null, repo_id: S.REPO_ID }), 'datos y carpetas válidos');
  for (const [que, fila] of [['escape', { ruta: '../../escape' }], ['carpeta sin listado', { ruta: 'shared/' }], ['no está en main', { ruta: 'shared/data/no-existe.ts' }], ['repetida por mayúsculas', { ruta: 'Package.json' }]])
    assert.throws(() => P.manifiesto({ juego: hacer([...ok, fila]), epoca: 1, anterior: null, repo_id: S.REPO_ID }), /no válida|no está en main|repite/, que);
});

test('AV-K: colisiones archivo/carpeta por mayúsculas y por Unicode (NFC/NFD, ß/SS, İ)', async () => {
  for (const [que, extra] of [
    ['archivo que choca con una carpeta firmada', { 'Tools/Narrativa': 'x\n' }],
    ['NFC frente a NFD', { 'misc/Caf\u00e9.txt': 'a\n', 'misc/Cafe\u0301.txt': 'b\n' }],
    ['ß frente a SS', { 'misc/stra\u00dfe.txt': 'a\n', 'misc/STRASSE.txt': 'b\n' }],
    ['İ frente a i con punto', { 'misc/\u0130x.txt': 'a\n', 'misc/i\u0307x.txt': 'b\n' }],
  ]) {
    const v = await resultado(escenario({ juegoOpc: { extra } }));
    assert.equal(v.resultado, 'DIVERGENCIA', que); assert.ok(v.codigos.includes('ruta-colision'), `${que}: ${v.codigos}`);
  }
  assert.deepEqual(colisiones(['a/b.ts', 'a/c.ts', 'a/d/e.ts']), [], 'sin falsos positivos en rutas normales');
  const P = await import('../a-verif/preparar.mjs');
  const lista = Object.entries(S.OBJETOS).map(([ruta, c]) => ({ ruta, sha256: sha256(c) }));
  const d = S.repo('prep4-'); S.commit(d, { ...S.OBJETOS, 'tools/narrativa/cobertura-autoridad.json': JSON.stringify({ archivos: [...lista, { ruta: 'Tools/Narrativa/', listado_sha256: 'a'.repeat(64) }] }) });
  assert.throws(() => P.manifiesto({ juego: leerJuego(ejecutorReal(entornoAislado()), join(d, '.git')), epoca: 1, anterior: null, repo_id: S.REPO_ID }), /choca/);
});

test('AV-PF: la primera firma (herramientas/primera-firma.mjs) arma una cadena que verifica desde la raíz; con otras claves se niega', async () => {
  const { documentos, leerPub, comprobar, HUELLA_RESPALDO } = await import('../herramientas/primera-firma.mjs');
  const { cadenaDesdeRaiz } = await import('../a-verif/nucleo.mjs');
  assert.equal(leerPub('ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAIHIRVD0m8bfXX9PzuT03SbyUqXMiszpsCyWCePjZki67 aether-respaldo\r\n').huella, HUELLA_RESPALDO, 'la .pub de respaldo de Juan, con CRLF');
  assert.equal(leerPub('ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAICEYNE6dYUb50otfcSUp3PR+W686TsOQE3ds87T7QczT aether-raiz\n').huella, REAL.HUELLA_RAIZ, 'la .pub raíz de Juan');
  const esperadas = { raiz: S.huella('raiz'), respaldo: S.huella('nueva') };
  const d = documentos(`${S.pub('raiz')} c\r\n`, `${S.pub('nueva')} c\n`, esperadas);
  assert.doesNotMatch(d.signers, /\r/, 'allowed_signers con LF');
  const sig = S.firmar('raiz', d.t1, ESPACIO.transicion);
  const c = cadenaDesdeRaiz(esperadas.raiz, { raizPub: d.raizPub, transiciones: [{ json: d.t1, sig }], allowedSigners: d.signers });
  assert.equal(c.ok, true); assert.equal(c.firmantes.length, 2);
  const archivos = { 'raiz.pub': d.raizPub, allowed_signers: d.signers, 'transiciones/0001.json': d.t1.toString('latin1'), 'transiciones/0001.json.sig': sig };
  assert.equal(comprobar(f => archivos[f], esperadas.raiz).ok, true, '`comprobar` acepta la cadena bien firmada');
  assert.throws(() => comprobar(f => (f.endsWith('.sig') ? sig.replace(/\n/g, '\r\n') : archivos[f]), esperadas.raiz), /NO verifica/, 'una firma con CRLF no vale');
  assert.equal(cadenaDesdeRaiz(esperadas.raiz, { raizPub: d.raizPub, transiciones: [{ json: d.t1, sig: S.firmar('nueva', d.t1, ESPACIO.transicion) }], allowedSigners: d.signers }).codigo, 'transicion-firma', 'firmada con el respaldo, no con la raíz');
  assert.throws(() => documentos(`${S.pub('nueva')} c\n`, `${S.pub('raiz')} c\n`, esperadas), /no es la fijada/);
  assert.throws(() => documentos(`${S.pub('raiz')} c\n`, `${S.pub('raiz')} c\n`, { raiz: esperadas.raiz, respaldo: esperadas.raiz }), /misma clave/);
});

test('AV-SF: la segunda firma (herramientas/segunda-firma.mjs) solo acepta el manifiesto y el estado de la época 1 firmados por la raíz', async () => {
  const { antes, despues, REPO_ID } = await import('../herramientas/segunda-firma.mjs');
  const { canonicoBytes } = await import('../a-verif/nucleo.mjs');
  const signers = `juan-raiz ${S.pub('raiz')}\njuan-respaldo ${S.pub('nueva')}\n`, H = S.huella('raiz');
  const objetos = Array.from({ length: 120 }, (_, i) => ({ ruta: `tools/x${String(i).padStart(3, '0')}.ts`, sha256: sha256(String(i)) }));
  const man = canonicoBytes({ formato: 'aether-coherencia-manifiesto/1', repo_id: REPO_ID, epoca: 1, anterior: null, cobertura_sha256: sha256('c'), objetos });
  const est = (o = {}) => canonicoBytes({ formato: 'aether-autoridad-estado/1', epoca: 1, manifiesto_sha256: sha256(man), repo_id: REPO_ID, allowed_signers_sha256: sha256(signers), revocadas: { claves: [], manifiestos: [] }, ...o });
  const docs = (extra = {}) => { const a = { 'coherencia-autoridad.json': man, 'estado.json': est(), allowed_signers: Buffer.from(signers), 'raiz.pub': Buffer.from(`${S.pub('raiz')} aether-raiz\n`), ...extra }; return f => { if (!(f in a)) throw new Error(`no ${f}`); return Buffer.isBuffer(a[f]) ? a[f] : Buffer.from(a[f]); }; };
  assert.equal(antes(docs(), H).objetos, 120);
  const firmado = { 'coherencia-autoridad.json.sig': S.firmar('raiz', man, ESPACIO.manifiesto), 'estado.json.sig': S.firmar('raiz', est(), ESPACIO.estado) };
  assert.equal(despues(docs(firmado), H), true);
  assert.throws(() => despues(docs({ ...firmado, 'estado.json.sig': S.firmar('nueva', est(), ESPACIO.estado) }), H), /NO verifica/, 'firmado con el respaldo');
  assert.throws(() => despues(docs({ ...firmado, 'coherencia-autoridad.json.sig': S.firmar('raiz', man, ESPACIO.estado) }), H), /NO verifica/, 'otro espacio');
  assert.throws(() => antes(docs({ 'estado.json': est({ manifiesto_sha256: sha256('otro') }) }), H), /no apunta a este manifiesto/);
  assert.throws(() => antes(docs({ 'estado.json': est({ repo_id: 1 }) }), H), /época 1 del juego/);
  assert.throws(() => antes(docs({ 'estado.json': est({ revocadas: { claves: [S.huella('nueva')], manifiestos: [] } }) }), H), /no revoca/);
  assert.throws(() => antes(docs(), S.huella('nueva')), /no es la raíz fijada/);
});

test('AV-NE: nueva época (herramientas/nueva-epoca.mjs): solo acepta la época siguiente a la vigente firmada, guarda la vigente sin borrar nada y verifica las firmas nuevas', async () => {
  const { antes, instalar, despues, REPO_ID } = await import('../herramientas/nueva-epoca.mjs');
  const { canonicoBytes } = await import('../a-verif/nucleo.mjs');
  const { mkdtempSync, writeFileSync: w, mkdirSync: md, existsSync: ex, readFileSync: rd } = await import('node:fs');
  const { tmpdir } = await import('node:os'); const { join: j } = await import('node:path');
  const signers = `juan-raiz ${S.pub('raiz')}\njuan-respaldo ${S.pub('nueva')}\n`, H = S.huella('raiz');
  const objetos = n => Array.from({ length: 120 }, (_, i) => ({ ruta: `tools/x${String(i).padStart(3, '0')}.ts`, sha256: sha256(`${n}-${i}`) }));
  const man = (ep, ant) => canonicoBytes({ formato: 'aether-coherencia-manifiesto/1', repo_id: REPO_ID, epoca: ep, anterior: ant, cobertura_sha256: sha256(`c${ep}`), objetos: objetos(ep) });
  const est = (ep, m, o = {}) => canonicoBytes({ formato: 'aether-autoridad-estado/1', epoca: ep, manifiesto_sha256: sha256(m), repo_id: REPO_ID, allowed_signers_sha256: sha256(signers), revocadas: { claves: [], manifiestos: [] }, ...o });
  const m1 = man(1, null), e1 = est(1, m1), m2 = man(2, sha256(m1)), e2 = est(2, m2);
  const carpeta = (nm = m2, ne = e2, e1sig = S.firmar('raiz', e1, ESPACIO.estado)) => {
    const d = mkdtempSync(j(tmpdir(), 'ne-')); md(j(d, 'nueva'));
    const a = { 'raiz.pub': `${S.pub('raiz')} aether-raiz\n`, allowed_signers: signers, 'estado.json': e1, 'estado.json.sig': e1sig, 'coherencia-autoridad.json': m1, 'coherencia-autoridad.json.sig': S.firmar('raiz', m1, ESPACIO.manifiesto), 'nueva/coherencia-autoridad.json': nm, 'nueva/estado.json': ne };
    for (const [f, b] of Object.entries(a)) w(j(d, f), b);
    return { d, leer: f => rd(j(d, f)) };
  };
  const c = carpeta();
  assert.equal(antes(c.leer, H).epoca, 2);
  assert.throws(() => antes(c.leer, S.huella('nueva')), /no es la raíz fijada/);
  assert.throws(() => antes(carpeta(m2, e2, S.firmar('nueva', e1, ESPACIO.estado)).leer, H), /vigente no está firmado/, 'estado vigente firmado por el respaldo');
  assert.throws(() => antes(carpeta(man(2, sha256('otro')), est(2, man(2, sha256('otro')))).leer, H), /no apunta al manifiesto vigente/);
  assert.throws(() => antes(carpeta(man(3, sha256(m1)), est(3, man(3, sha256(m1)))).leer, H), /época 2/, 'salto de época');
  assert.throws(() => antes(carpeta(m2, est(2, m2, { revocadas: { claves: [S.huella('nueva')], manifiestos: [] } })).leer, H), /revocaciones/);
  assert.throws(() => antes(carpeta(m2, est(2, m1)).leer, H), /no apunta al manifiesto nuevo/);
  assert.throws(() => instalar(c.d), /no es la raíz fijada/, 'la raíz real no es la sintética'); assert.ok(!ex(j(c.d, 'anteriores')));
  const r = instalar(c.d, H); assert.equal(r.epoca, 2);
  assert.deepEqual(rd(j(c.d, 'anteriores', 'epoca-1', 'estado.json')), e1, 'la época vigente se guarda, no se borra');
  assert.ok(ex(j(c.d, 'anteriores', 'epoca-1', 'coherencia-autoridad.json.sig')));
  assert.deepEqual(rd(j(c.d, 'estado.json')), e2); assert.ok(!ex(j(c.d, 'estado.json.sig')), 'sin firma vieja en la raíz');
  assert.throws(() => instalar(c.d, H), /./, 'no se instala dos veces');
  w(j(c.d, 'coherencia-autoridad.json.sig'), S.firmar('raiz', m2, ESPACIO.manifiesto)); w(j(c.d, 'estado.json.sig'), S.firmar('raiz', e2, ESPACIO.estado));
  assert.equal(despues(c.leer, H).epoca, 2);
  w(j(c.d, 'estado.json.sig'), S.firmar('raiz', e2, ESPACIO.manifiesto));
  assert.throws(() => despues(c.leer, H), /NO verifica/, 'otro espacio');
});
