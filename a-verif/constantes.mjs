// A-VERIF: constantes de confianza (plan congelado §5.6 C4 y C6, §15.5). Las escribe Juan a mano, con un commit propio en el ancla.
// Ningún dato del juego, ningún argumento y ningún campo del manifiesto puede cambiarlas.

/** El ancla: cuenta de autoridad (D-R5-10), repositorio público y rama de confianza. Los creó Juan el 21/12/2026. */
export const ANCLA = Object.freeze({ cuenta: 'jpcuretb-arch', repositorio: 'aether-autoridad', rama: 'main' });

/**
 * Huella SHA-256 de la clave pública RAÍZ de Juan, como la imprime `ssh-keygen -lf autoridad-raiz.pub` (`SHA256:…`).
 * Es la misma que fija `HUELLA_RAIZ` en `tools/narrativa/autoridad.ts` del juego y la que Juan guarda fuera de línea (§15.5).
 * Fijada el 21/12/2026 (Fase 5). Si fuera `null`, el resultado sería siempre NO VERIFICABLE.
 */
export const HUELLA_RAIZ = 'SHA256:j1WyqTVQEsh5Mpx48qG63Y8g2ro1zsk438wgHNmJmhQ';

/** Nombre del archivo del workflow (para la consulta de vigencia). */
export const WORKFLOW = 'a-verif.yml';

/** Umbral de antigüedad de la última verificación con éxito (§15.4). Propuesta: 3 horas. */
export const UMBRAL_HORAS = 3;

/** Cuentas de máquina de los agentes (D-R5-08, Kevin). Una fusión hecha con una de ellas da aviso (AV-09). */
export const CUENTAS_MAQUINA = Object.freeze([]);

/**
 * Superconjunto conservador (§5.6, punto 6): todo archivo de `main` del juego que case con estas reglas tiene que estar en el
 * manifiesto firmado; si no, «sin firmar» (divergencia). `**` = cualquier número de carpetas; `*` = cualquier texto sin `/`.
 * No depende del cálculo de cobertura del juego. Revisar cuando cambie la cobertura (cada regla nueva, con su commit en el ancla).
 */
export const REGLAS = Object.freeze([
  '.github/**',
  '.gitignore',
  'package.json',
  'package-lock.json',
  'client/package.json',
  'server/package.json',
  '**/tsconfig*.json',
  'tools/narrativa/*.ts',
  'tools/integridad/*.ts',
  'tools/tests-en-fila.mjs',
  'shared/data/charlas/*.ts',
  'shared/data/misiones/*.ts',
  'server/test/autoridad.test.ts',
  'server/test/cobertura-autoridad.test.ts',
  'server/test/coherencia-*.test.ts',
  'server/test/biblia-mundo.test.ts',
]);
/**
 * Excepciones a `REGLAS`: archivos de datos que la cobertura lista SIN huella por decisión de Juan («Verificador y narrativa»,
 * 20/12/2026: datos sin hash). Mismo formato de patrón.
 */
export const EXCLUIDAS = Object.freeze([
  'shared/data/charlas/index.ts',
  'shared/data/misiones/index.ts',
  'shared/data/misiones/banderas.ts',
  'shared/data/misiones/banderas-salobre.ts',
  'shared/data/misiones/grupos.ts',
  'shared/data/misiones/pnj.ts',
  'shared/data/misiones/sagradas.ts',
]);

/**
 * Claves de host publicadas por GitHub para `github.com` (las tres de
 * https://docs.github.com/en/authentication/keeping-your-account-and-data-secure/githubs-ssh-key-fingerprints). Juan las coteja con
 * esa página antes de subir este archivo. Con ellas, `ssh` nunca acepta otro servidor (StrictHostKeyChecking=yes).
 */
export const GITHUB_KNOWN_HOSTS = [
  'github.com ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAIOMqqnkVzrm0SdG6UOoqKLsabgH5C9okWi0dh2l9GKJl',
].join('\n') + '\n';

/**
 * Rutas absolutas de `git` y `ssh` (nunca por el `PATH` del proceso). Se usa la primera que exista. En el runner de GitHub
 * (ubuntu-24.04) son las de `/usr/bin`; en el equipo de Juan (Windows), las de Git for Windows y OpenSSH de Windows.
 */
export const HERRAMIENTAS = Object.freeze({
  git: Object.freeze(['/usr/bin/git', 'C:\\Program Files\\Git\\cmd\\git.exe']),
  ssh: Object.freeze(['/usr/bin/ssh', 'C:\\Windows\\System32\\OpenSSH\\ssh.exe', 'C:\\Program Files\\Git\\usr\\bin\\ssh.exe']),
});
