// Juego y ancla SINTÉTICOS para las pruebas AV (plan congelado §9.5 y §15.6). Claves: vectores PÚBLICOS de la RFC 8032 §7.1
// (pruebas 1, 2 y 3) y uno más derivado de forma fija; nunca valen en producción.
import { createHash, createPrivateKey, createPublicKey, sign } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { tmpdir } from 'node:os';
import { cadenaSsh as s, huellaSsh, canonicoBytes, ESPACIO, FORMATO_MANIFIESTO, FORMATO_ESTADO, FORMATO_TRANSICION, ARCHIVO_MANIFIESTO, ARCHIVO_FIRMA, ARCHIVO_COBERTURA, sha256 } from '../a-verif/nucleo.mjs';

export const RFC = {
  raiz: '9d61b19deffd5a60ba844af492ec2cc44449c5697b326919703bac031cae7f60',
  activa: '4ccd089b28ff96da9db6c346ec114e0f5b8a319f35aba624da8cf6ed4fb8a6fb',
  ajena: 'c5aa8df43f9f837bedb7442f31dcb7b166d38535076f094b85ce3a2e0b4458f7',
  nueva: createHash('sha256').update('a-verif: clave de prueba «nueva», nunca de producción').digest('hex'),
};
const privada = k => createPrivateKey({ key: Buffer.concat([Buffer.from('302e020100300506032b657004220420', 'hex'), Buffer.from(RFC[k], 'hex')]), format: 'der', type: 'pkcs8' });
const x32 = k => Buffer.from(createPublicKey(privada(k)).export({ format: 'jwk' }).x, 'base64url');
export const blob = k => Buffer.concat([s('ssh-ed25519'), s(x32(k))]);
export const pub = k => `ssh-ed25519 ${blob(k).toString('base64')}`;
export const huella = k => huellaSsh(blob(k));
/** SSHSIG como `ssh-keygen -Y sign`. */
export function firmar(k, datos, ns) {
  const h = createHash('sha512').update(datos).digest();
  const firma = sign(null, Buffer.concat([Buffer.from('SSHSIG'), s(ns), s(''), s('sha512'), s(h)]), privada(k));
  const v = Buffer.alloc(4); v.writeUInt32BE(1);
  const b64 = Buffer.concat([Buffer.from('SSHSIG'), v, s(blob(k)), s(ns), s(''), s('sha512'), s(Buffer.concat([s('ssh-ed25519'), s(firma)]))]).toString('base64');
  return `-----BEGIN SSH SIGNATURE-----\n${b64.match(/.{1,70}/g).join('\n')}\n-----END SSH SIGNATURE-----\n`;
}

const GIT = ['-c', 'user.name=prueba', '-c', 'user.email=prueba@ejemplo.invalid', '-c', 'commit.gpgsign=false', '-c', 'core.hooksPath=/dev/null', '-c', 'init.defaultBranch=main'];
export const git = (dir, ...a) => execFileSync('git', [...GIT, '-C', dir, ...a], { env: { PATH: process.env.PATH, HOME: dir, GIT_CONFIG_NOSYSTEM: '1', GIT_CONFIG_GLOBAL: '/dev/null' }, stdio: ['ignore', 'pipe', 'pipe'] }).toString('utf8');
export const carpeta = pre => mkdtempSync(join(tmpdir(), pre));
function escribir(dir, archivos) {
  for (const [r, c] of Object.entries(archivos)) { const p = join(dir, r); mkdirSync(dirname(p), { recursive: true }); if (c === null) rmSync(p, { force: true }); else writeFileSync(p, c); }
}
export function commit(dir, archivos, mensaje = 'commit') { escribir(dir, archivos); git(dir, 'add', '-A'); git(dir, 'commit', '--quiet', '--allow-empty', '-m', mensaje); }
export function repo(pre) { const d = carpeta(pre); git(d, 'init', '--quiet', '-b', 'main'); return d; }

// --- juego sintético
export const REPO_ID = 987654321;
export const OBJETOS = {
  'tools/narrativa/coherencia.ts': 'export const verificador = 1;\n',
  'tools/narrativa/coherencia-registro.ts': 'export const registro = [];\n',
  'shared/data/charlas/ejemplo.ts': "export const x = 'texto';\n",
  'package.json': '{"name":"juego-sintetico","private":true}\n',
};
export const DATOS = { 'shared/data/misiones/index.ts': 'export const indice = [];\n', 'client/src/main.ts': 'console.log(1);\n' };
export const COBERTURA = '{"formato":"aether-coherencia-cobertura/1"}\n';
export const SIGNERS_1 = `juan-activa namespaces="${ESPACIO.manifiesto},${ESPACIO.estado},${ESPACIO.transicion}" ${pub('activa')}\njuan-raiz ${pub('raiz')}\n`;

export function manifiestoDe({ objetos = OBJETOS, epoca = 1, anterior = null, repo_id = REPO_ID, extra = {} } = {}) {
  const lista = Object.entries(objetos).map(([ruta, c]) => ({ ruta, sha256: sha256(c) })).sort((a, b) => (a.ruta < b.ruta ? -1 : 1));
  return canonicoBytes({ formato: FORMATO_MANIFIESTO, repo_id, epoca, anterior, cobertura_sha256: sha256(COBERTURA), objetos: lista, ...extra });
}
/** Juego con su manifiesto firmado en `main`. */
export function juego({ objetos = OBJETOS, datos = DATOS, manifiesto = manifiestoDe({ objetos }), firmante = 'activa', extra = {}, mensaje = 'juego' } = {}) {
  const d = repo('juego-');
  commit(d, { ...objetos, ...datos, [ARCHIVO_COBERTURA]: COBERTURA, [ARCHIVO_MANIFIESTO]: manifiesto, [ARCHIVO_FIRMA]: firmar(firmante, manifiesto, ESPACIO.manifiesto), ...extra }, mensaje);
  return { dir: d, gitDir: join(d, '.git'), manifiesto };
}

// --- ancla sintética
export const transicion = (numero, epoca, anterior, signers, anade, retira = []) => canonicoBytes({ formato: FORMATO_TRANSICION, numero, epoca, anterior_sha256: sha256(anterior), allowed_signers: signers, anade: [...anade].sort(), retira: [...retira].sort() });
export const estadoDe = ({ epoca = 1, manifiesto, repo_id = REPO_ID, signers = SIGNERS_1, revClaves = [], revManifiestos = [] }) =>
  canonicoBytes({ formato: FORMATO_ESTADO, epoca, manifiesto_sha256: sha256(manifiesto), repo_id, allowed_signers_sha256: sha256(signers), revocadas: { claves: revClaves, manifiestos: revManifiestos } });
/** Archivos de un ancla con la transición 0001 (raíz → activa + raíz) y un estado firmado. */
export function archivosAncla({ estado, firmanteEstado = 'activa', signers = SIGNERS_1, transiciones = null }) {
  const t1 = transicion(1, 1, '', SIGNERS_1, [huella('activa'), huella('raiz')]);
  const ts = transiciones ?? [{ json: t1, k: 'raiz' }];
  const f = { 'raiz.pub': `${pub('raiz')} juan-raiz-prueba\n`, allowed_signers: signers, 'estado.json': estado, 'estado.json.sig': firmar(firmanteEstado, estado, ESPACIO.estado), 'README.md': 'ancla de prueba\n' };
  ts.forEach(({ json, k, sig }, i) => { const n = String(i + 1).padStart(4, '0'); f[`transiciones/${n}.json`] = json; f[`transiciones/${n}.json.sig`] = sig ?? firmar(k, json, ESPACIO.transicion); });
  return f;
}
export function ancla(commits) { const d = repo('ancla-'); for (const c of commits) commit(d, c, 'ancla'); return { dir: d, gitDir: join(d, '.git') }; }

export const CONSTANTES = (extra = {}) => ({
  ANCLA: { cuenta: 'autoridad-prueba', repositorio: 'aether-autoridad', rama: 'main' }, HUELLA_RAIZ: huella('raiz'), WORKFLOW: 'a-verif.yml', UMBRAL_HORAS: 3,
  CUENTAS_MAQUINA: ['agentes-maquina'], REGLAS: ['tools/narrativa/*.ts', 'shared/data/charlas/*.ts', 'shared/data/misiones/*.ts', 'package.json', '.github/**'],
  EXCLUIDAS: ['shared/data/misiones/index.ts'],
  // en este contenedor no hay `ssh`: las pruebas lo simulan siempre; `/bin/true` solo da una ruta absoluta que existe
  HERRAMIENTAS: { git: ['/usr/bin/git'], ssh: ['/bin/true'] }, ...extra,
});
export const AHORA = Date.UTC(2027, 0, 15, 12);
