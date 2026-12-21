// A-VERIF, núcleo puro (Goal 16-0, ronda 5, Fase 5; plan congelado §5.1, §5.2, §5.6 y §15).
//
// Código de confianza del ANCLA, no del juego: no importa nada del repositorio del juego ni de ningún paquete (solo `node:`).
// Es una copia independiente de las reglas de `tools/narrativa/autoridad.ts` (formato SSHSIG Ed25519, `allowed_signers` estricto,
// cadena de transiciones desde la raíz, `estado.json` y manifiesto canónicos) más lo que solo puede hacer el ancla: la época
// máxima de la historia del ancla, el superconjunto de reglas de rutas, la vigencia de la última verificación y la salida pública.
//
// Ninguna función de este archivo hace E/S: todo llega como bytes o texto, y todo sale como códigos neutrales.
import { createHash, createPublicKey, verify as verificarFirma } from 'node:crypto';

export const FORMATO_MANIFIESTO = 'aether-coherencia-manifiesto/1';
export const FORMATO_ESTADO = 'aether-autoridad-estado/1';
export const FORMATO_TRANSICION = 'aether-autoridad-transicion/1';
export const ESPACIO = Object.freeze({ manifiesto: 'aether-coherencia', estado: 'aether-autoridad-estado', transicion: 'aether-autoridad-transicion' });
/** Rutas fijas del juego (las mismas que usa el check del juego). */
export const ARCHIVO_MANIFIESTO = 'tools/narrativa/coherencia-autoridad.json';
export const ARCHIVO_FIRMA = 'tools/narrativa/coherencia-autoridad.json.sig';
export const ARCHIVO_COBERTURA = 'tools/narrativa/cobertura-autoridad.json';

const HEX64 = /^[0-9a-f]{64}$/;
export const sha256 = b => createHash('sha256').update(b).digest('hex');

// ------------------------------------------------------------------------------------------------------------ JSON canónico
const porCodePoint = (a, b) => {
  const x = [...a], y = [...b];
  for (let i = 0; i < Math.min(x.length, y.length); i++) { const d = x[i].codePointAt(0) - y[i].codePointAt(0); if (d) return d; }
  return x.length - y.length;
};
/** JSON canónico de un valor salido de `JSON.parse` (claves por punto de código, enteros seguros, cadenas bien formadas), o `null`. */
export function jsonCanonico(v) {
  if (v === null) return 'null';
  if (v === true) return 'true';
  if (v === false) return 'false';
  if (typeof v === 'string') return v.isWellFormed() ? JSON.stringify(v) : null;
  if (typeof v === 'number') return Number.isSafeInteger(v) && !Object.is(v, -0) ? String(v) : null;
  if (Array.isArray(v)) { const p = v.map(jsonCanonico); return p.includes(null) ? null : `[${p.join(',')}]`; }
  if (typeof v === 'object') {
    const partes = [];
    for (const k of Object.keys(v).sort(porCodePoint)) {
      const p = jsonCanonico(v[k]); if (p === null || !k.isWellFormed()) return null;
      partes.push(`${JSON.stringify(k)}:${p}`);
    }
    return `{${partes.join(',')}}`;
  }
  return null;
}
/** Bytes → objeto, solo si son exactamente `jsonCanonico(v) + '\n'` en UTF-8 sin BOM. */
export function leerCanonico(bytes) {
  let texto;
  try { texto = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(bytes); } catch { return null; }
  if (!texto.endsWith('\n')) return null;
  let v;
  try { v = JSON.parse(texto.slice(0, -1)); } catch { return null; }
  if (v === null || typeof v !== 'object' || Array.isArray(v) || jsonCanonico(v) !== texto.slice(0, -1)) return null;
  return v;
}
export const canonicoBytes = v => { const j = jsonCanonico(v); if (j === null) throw new Error('no representable'); return Buffer.from(`${j}\n`, 'utf8'); };

// ------------------------------------------------------------------------------------------------------------ formato SSH
class Cable {
  constructor(b) { this.b = b; this.p = 0; }
  bytes(n) { if (n < 0 || this.p + n > this.b.length) throw new Error('corto'); const r = this.b.subarray(this.p, this.p + n); this.p += n; return r; }
  u32() { return this.bytes(4).readUInt32BE(0); }
  cadena() { return this.bytes(this.u32()); }
  fin() { return this.p === this.b.length; }
}
export const cadenaSsh = b => { const x = Buffer.from(b); const l = Buffer.alloc(4); l.writeUInt32BE(x.length); return Buffer.concat([l, x]); };
function ed25519DeBlob(blob) {
  try {
    const c = new Cable(blob);
    if (c.cadena().toString('latin1') !== 'ssh-ed25519') return null;
    const k = c.cadena();
    return k.length === 32 && c.fin() ? Buffer.from(k) : null;
  } catch { return null; }
}
const claveNode = k32 => createPublicKey({ key: { kty: 'OKP', crv: 'Ed25519', x: k32.toString('base64url') }, format: 'jwk' });
/** Huella como `ssh-keygen -lf`: `SHA256:` + base64 sin relleno del SHA-256 del blob. */
export const huellaSsh = blob => `SHA256:${createHash('sha256').update(blob).digest('base64').replace(/=+$/, '')}`;
const B64 = /^[A-Za-z0-9+/]+={0,2}$/;
function base64Estricto(s) {
  if (!B64.test(s) || s.length % 4 !== 0) return null;
  const b = Buffer.from(s, 'base64');
  return b.toString('base64') === s ? b : null;
}
/** Una línea de clave pública OpenSSH `ssh-ed25519 <base64> [comentario]`. */
export function leerClavePublica(linea) {
  const m = /^ssh-ed25519 ([A-Za-z0-9+/=]+)(?: [^\r\n]*)?$/.exec(linea);
  if (!m) return null;
  const blob = base64Estricto(m[1]); if (!blob) return null;
  const k32 = ed25519DeBlob(blob);
  return k32 ? { blob, k32 } : null;
}
function fechaUtc(s) {
  const m = /^(\d{4})(\d{2})(\d{2})(?:(\d{2})(\d{2})(\d{2})?)?Z$/.exec(s);
  if (!m) return null;
  const [a, me, d, h = '0', mi = '0', se = '0'] = m.slice(1).map(x => x ?? undefined);
  const t = Date.UTC(+a, +me - 1, +d, +h, +mi, +se), f = new Date(t);
  if (f.getUTCFullYear() !== +a || f.getUTCMonth() !== +me - 1 || f.getUTCDate() !== +d || f.getUTCHours() !== +h || f.getUTCMinutes() !== +mi || f.getUTCSeconds() !== +se) return null;
  return t;
}
/** `allowed_signers` en el mismo subconjunto estricto que el check del juego. Cualquier línea rara invalida el archivo entero. */
export function leerAllowedSigners(texto) {
  const out = [];
  for (const l of texto.split('\n')) {
    if (l === '' || l.startsWith('#')) continue;
    const m = /^([A-Za-z0-9._@-]+) (?:((?:[a-z-]+="[^"\s]*")(?:,[a-z-]+="[^"\s]*")*) )?ssh-ed25519 ([A-Za-z0-9+/=]+)$/.exec(l);
    if (!m) return null;
    const blob = base64Estricto(m[3]); if (!blob) return null;
    const k32 = ed25519DeBlob(blob); if (!k32) return null;
    let espacios = null, desde = null, hasta = null;
    const vistos = new Set();
    for (const o of m[2] ? m[2].split(/,(?=[a-z-]+=")/) : []) {
      const [, k, v] = /^([a-z-]+)="([^"]*)"$/.exec(o);
      if (vistos.has(k)) return null; vistos.add(k);
      if (k === 'namespaces') { espacios = v.split(','); if (espacios.some(e => !/^[a-z0-9-]+$/.test(e))) return null; }
      else if (k === 'valid-after') { desde = fechaUtc(v); if (desde === null) return null; }
      else if (k === 'valid-before') { hasta = fechaUtc(v); if (hasta === null) return null; }
      else return null;
    }
    const huella = huellaSsh(blob);
    if (out.some(f => f.huella === huella)) return null;
    out.push({ principal: m[1], blob, k32, huella, espacios, desde, hasta });
  }
  return out;
}
/** SSHSIG armada (como `ssh-keygen -Y sign`): devuelve el blob de la clave que firmó, o `null`. */
export function verificarSshsig(datos, firmaArmada, espacio) {
  if (typeof firmaArmada !== 'string') return null;
  const m = /^-----BEGIN SSH SIGNATURE-----\n((?:[A-Za-z0-9+/=]{1,76}\n)+)-----END SSH SIGNATURE-----\n?$/.exec(firmaArmada);
  if (!m) return null;
  const blob = base64Estricto(m[1].replace(/\n/g, '')); if (!blob) return null;
  try {
    const c = new Cable(blob);
    if (c.bytes(6).toString('latin1') !== 'SSHSIG' || c.u32() !== 1) return null;
    const clave = Buffer.from(c.cadena());
    const ns = c.cadena(), reservado = c.cadena(), alg = c.cadena().toString('latin1'), firma = c.cadena();
    if (!c.fin() || ns.toString('utf8') !== espacio || reservado.length !== 0 || (alg !== 'sha512' && alg !== 'sha256')) return null;
    const k32 = ed25519DeBlob(clave); if (!k32) return null;
    const cf = new Cable(firma);
    if (cf.cadena().toString('latin1') !== 'ssh-ed25519') return null;
    const s = cf.cadena(); if (s.length !== 64 || !cf.fin()) return null;
    const h = createHash(alg).update(datos).digest();
    const firmado = Buffer.concat([Buffer.from('SSHSIG', 'latin1'), cadenaSsh(espacio), cadenaSsh(''), cadenaSsh(alg), cadenaSsh(h)]);
    return verificarFirma(null, firmado, claveNode(k32), s) ? clave : null;
  } catch { return null; }
}
function firmanteDe(datos, firma, espacio, firmantes, ahora) {
  const clave = verificarSshsig(datos, firma, espacio);
  if (!clave) return { ok: false, codigo: 'firma-invalida' };
  const f = firmantes.find(x => x.blob.equals(clave));
  if (!f || (f.espacios && !f.espacios.includes(espacio))) return { ok: false, codigo: 'firma-clave-ajena' };
  if (ahora !== null && ((f.desde !== null && ahora < f.desde) || (f.hasta !== null && ahora >= f.hasta))) return { ok: false, codigo: 'firma-clave-caducada' };
  return { ok: true, f };
}

// ------------------------------------------------------------------------------------------------------------ documentos
const claves = (o, esperadas) => { const k = Object.keys(o).sort(); return k.length === esperadas.length && [...esperadas].sort().every((x, i) => x === k[i]); };
const entero = (x, min) => typeof x === 'number' && Number.isSafeInteger(x) && x >= min;
const listaHex = x => Array.isArray(x) && x.every(h => typeof h === 'string' && HEX64.test(h)) && new Set(x).size === x.length;
const listaHuellas = x => Array.isArray(x) && x.every(h => typeof h === 'string' && /^SHA256:[A-Za-z0-9+/]{43}$/.test(h)) && new Set(x).size === x.length;
export const rutaValida = r => typeof r === 'string' && r.length > 0 && !r.startsWith('/') && !r.endsWith('/') && !/[\\\0-\x1f]/.test(r) && r.split('/').every(p => p !== '' && p !== '.' && p !== '..');
export const CAMPOS_MANIFIESTO = Object.freeze(['formato', 'repo_id', 'epoca', 'anterior', 'cobertura_sha256', 'objetos']);

/**
 * Manifiesto del juego. Devuelve `{ m, extra }`: `extra` son los campos que no son del formato (por ejemplo, una URL de otra ancla,
 * AV-01). Se IGNORAN para decidir de dónde sale la confianza (siempre la constante del ancla) y dan un aviso; además el manifiesto
 * deja de ser válido (el check del juego lo rechaza igual), así que el resultado es divergencia.
 */
export function leerManifiesto(bytes) {
  const v = leerCanonico(bytes);
  if (!v) return { ok: false, codigo: 'manifiesto-no-canonico', extra: [] };
  const extra = Object.keys(v).filter(k => !CAMPOS_MANIFIESTO.includes(k));
  const malo = { ok: false, codigo: 'manifiesto-campos', extra };
  if (extra.length || !claves(v, CAMPOS_MANIFIESTO)) return malo;
  if (v.formato !== FORMATO_MANIFIESTO || !entero(v.repo_id, 1) || !entero(v.epoca, 1)) return malo;
  if (v.epoca === 1 ? v.anterior !== null : !(typeof v.anterior === 'string' && HEX64.test(v.anterior))) return malo;
  if (typeof v.cobertura_sha256 !== 'string' || !HEX64.test(v.cobertura_sha256) || !Array.isArray(v.objetos) || !v.objetos.length) return malo;
  let previa = '';
  for (const o of v.objetos) {
    if (o === null || typeof o !== 'object' || Array.isArray(o) || !claves(o, ['ruta', 'sha256'])) return malo;
    if (typeof o.sha256 !== 'string' || !HEX64.test(o.sha256) || !rutaValida(o.ruta) || !(o.ruta > previa)) return malo;
    previa = o.ruta;
  }
  return { ok: true, m: v, extra: [] };
}
export function leerEstado(bytes) {
  const v = leerCanonico(bytes);
  if (!v || !claves(v, ['formato', 'epoca', 'manifiesto_sha256', 'repo_id', 'allowed_signers_sha256', 'revocadas'])) return null;
  if (v.formato !== FORMATO_ESTADO || !entero(v.epoca, 1) || !entero(v.repo_id, 1)) return null;
  if (typeof v.manifiesto_sha256 !== 'string' || !HEX64.test(v.manifiesto_sha256)) return null;
  if (typeof v.allowed_signers_sha256 !== 'string' || !HEX64.test(v.allowed_signers_sha256)) return null;
  const r = v.revocadas;
  if (!r || typeof r !== 'object' || Array.isArray(r) || !claves(r, ['claves', 'manifiestos']) || !listaHuellas(r.claves) || !listaHex(r.manifiestos)) return null;
  return v;
}
export function leerTransicion(bytes) {
  const v = leerCanonico(bytes);
  if (!v || !claves(v, ['formato', 'numero', 'epoca', 'anterior_sha256', 'allowed_signers', 'anade', 'retira'])) return null;
  if (v.formato !== FORMATO_TRANSICION || !entero(v.numero, 1) || !entero(v.epoca, 1)) return null;
  if (typeof v.anterior_sha256 !== 'string' || !HEX64.test(v.anterior_sha256) || typeof v.allowed_signers !== 'string') return null;
  if (!listaHuellas(v.anade) || !listaHuellas(v.retira)) return null;
  return v;
}

// ------------------------------------------------------------------------------------------------------------ ancla
/** Cadena de transiciones desde la raíz (validada por su huella FIJADA, nunca por el ancla). */
export function cadenaDesdeRaiz(huellaRaiz, a) {
  const raiz = leerClavePublica(a.raizPub.replace(/\n$/, ''));
  if (!raiz) return { ok: false, codigo: 'raiz-invalida' };
  if (huellaSsh(raiz.blob) !== huellaRaiz) return { ok: false, codigo: 'raiz-distinta' };
  let firmantes = [{ principal: 'raiz', blob: raiz.blob, k32: raiz.k32, huella: huellaRaiz, espacios: null, desde: null, hasta: null }];
  let textoPrevio = '', epoca = 0;
  if (!a.transiciones.length) return { ok: false, codigo: 'transicion-salto' };
  for (let i = 0; i < a.transiciones.length; i++) {
    const t = leerTransicion(a.transiciones[i].json);
    if (!t) return { ok: false, codigo: 'transicion-invalida' };
    const f = firmanteDe(a.transiciones[i].json, a.transiciones[i].sig, ESPACIO.transicion, firmantes, null);
    if (!f.ok) return { ok: false, codigo: 'transicion-firma' };
    if (t.numero !== i + 1 || t.epoca < epoca || t.anterior_sha256 !== sha256(textoPrevio)) return { ok: false, codigo: 'transicion-salto' };
    const nuevos = leerAllowedSigners(t.allowed_signers);
    if (!nuevos || !nuevos.length) return { ok: false, codigo: 'transicion-invalida' };
    const antes = new Set(i === 0 ? [] : firmantes.map(x => x.huella)), despues = new Set(nuevos.map(x => x.huella));
    const anade = [...despues].filter(h => !antes.has(h)).sort(), retira = [...antes].filter(h => !despues.has(h)).sort();
    if (JSON.stringify(anade) !== JSON.stringify([...t.anade].sort()) || JSON.stringify(retira) !== JSON.stringify([...t.retira].sort())) return { ok: false, codigo: 'transicion-invalida' };
    firmantes = nuevos; textoPrevio = t.allowed_signers; epoca = t.epoca;
  }
  if (a.allowedSigners !== textoPrevio) return { ok: false, codigo: 'cadena-distinta' };
  return { ok: true, firmantes, epoca };
}

/**
 * Patrón de ruta de las reglas del ancla: `**` = cualquier número de segmentos (también cero), `*` = cualquier texto sin `/`.
 * Todo lo demás es literal.
 */
/**
 * Equivalencia de nombres de A-VERIF (Codex, Fase 5 R3): dos rutas son «la misma» si coinciden tras normalizar a NFC y plegar
 * mayúsculas con `toUpperCase().toLowerCase()` (así `ß`/`SS` y `İ`/`i̇` también se juntan). Es más amplia que la de cualquier
 * sistema de archivos concreto, a propósito: una colisión de más es una divergencia que Juan revisa, una de menos sería un alias.
 */
export const claveRuta = r => r.normalize('NFC').toUpperCase().toLowerCase().normalize('NFC');
/**
 * Colisiones entre rutas y carpetas: cada prefijo de cada ruta (cada carpeta y el archivo) entra con su clave; dos grafías
 * distintas con la misma clave chocan, sea archivo contra archivo, carpeta contra carpeta o archivo contra carpeta.
 * @returns rutas implicadas (vacío si no hay colisión)
 */
export function colisiones(rutas) {
  const vistas = new Map(), choque = new Set();
  for (const ruta of rutas) {
    const partes = ruta.split('/');
    for (let i = 1; i <= partes.length; i++) {
      const crudo = partes.slice(0, i).join('/'), k = claveRuta(crudo);
      const previo = vistas.get(k);
      if (previo === undefined) vistas.set(k, { crudo, ruta });
      else if (previo.crudo !== crudo) { choque.add(ruta); choque.add(previo.ruta); }
    }
  }
  return [...choque];
}
export function casaRegla(regla, ruta) {
  const segs = regla.split('/');
  const re = segs.map((seg, i) => {
    const ultimo = i === segs.length - 1;
    if (seg === '**') return ultimo ? '.*' : '(?:[^/]+/)*';
    return seg.replace(/[.+?^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '[^/]*') + (ultimo ? '' : '/');
  }).join('');
  // Sin distinguir mayúsculas (Codex, Fase 5 R2, MEDIO): en Windows `Tools/x.ts` y `tools/x.ts` son el mismo archivo.
  return new RegExp(`^${re}$`, 'i').test(claveRuta(ruta)) || new RegExp(`^${re}$`, 'i').test(ruta);
}

/**
 * Veredicto completo de A-VERIF.
 * @param e.huellaRaiz       constante de A-VERIF (nunca del ancla ni del juego)
 * @param e.ancla            { raizPub, transiciones[], allowedSigners, estado, estadoSig } leídos de la rama de confianza, o null
 * @param e.epocasHistoria   épocas de `estado.json` en TODA la historia de la rama de confianza (incluida la actual), o null
 * @param e.juego            { arbol: Map<ruta, { modo, tipo, oid }>, leerRuta(ruta) → bytes de un blob normal 100644 | null } de `main`, o null
 * @param e.reglas           reglas de rutas del ancla (superconjunto que debe estar firmado)
 * @param e.excluidas        excepciones a las reglas (datos sin huella por decisión de Juan)
 * @param e.ahora            ms
 * @returns { resultado: 'VERIFICADO'|'DIVERGENCIA'|'NO VERIFICABLE', codigos[], avisos[], afectados: string[] (rutas, SOLO para el detalle local), epoca, manifiesto_sha256 }
 */
export function verificar(e) {
  const nv = new Set(), dv = new Set(), avisos = new Set(), afectados = new Set();
  let epoca = null, manifiestoSha = null;
  const fin = () => {
    const resultado = nv.size ? 'NO VERIFICABLE' : dv.size ? 'DIVERGENCIA' : 'VERIFICADO';
    return { resultado, codigos: [...nv, ...dv], avisos: [...avisos], afectados: [...afectados].sort(), epoca, manifiesto_sha256: manifiestoSha };
  };
  if (e.huellaRaiz === null) nv.add('raiz-sin-fijar');
  if (!e.ancla) nv.add('ancla-inalcanzable');
  if (!e.juego) nv.add('juego-inalcanzable');
  if (nv.size) return fin();
  // 1. El ancla: raíz → cadena → allowed_signers → estado firmado por una clave vigente no revocada.
  const cad = cadenaDesdeRaiz(e.huellaRaiz, e.ancla);
  if (!cad.ok) { nv.add(cad.codigo); return fin(); }
  const est = leerEstado(e.ancla.estado);
  if (!est) { nv.add('estado-invalido'); return fin(); }
  const revocadas = new Set(est.revocadas.claves);
  const vigentes = cad.firmantes.filter(f => !revocadas.has(f.huella));
  const fe = firmanteDe(e.ancla.estado, e.ancla.estadoSig, ESPACIO.estado, vigentes, e.ahora);
  if (!fe.ok) { nv.add('estado-firma'); return fin(); }
  if (est.allowed_signers_sha256 !== sha256(e.ancla.allowedSigners) || est.epoca < cad.epoca) { nv.add('estado-signers'); return fin(); }
  // 2. Anti-rollback del propio ancla (C5): la época vigente es la máxima de su historia.
  if (!Array.isArray(e.epocasHistoria) || !e.epocasHistoria.length) { nv.add('historia-ancla'); return fin(); }
  if (e.epocasHistoria.some(x => !Number.isSafeInteger(x)) || Math.max(...e.epocasHistoria) !== est.epoca) { nv.add('ancla-rollback'); return fin(); }
  epoca = est.epoca;
  // 3. El manifiesto de `main` del juego.
  const bm = e.juego.leerRuta(ARCHIVO_MANIFIESTO), bf = e.juego.leerRuta(ARCHIVO_FIRMA);
  if (!bm) { dv.add('manifiesto-ausente'); return fin(); }
  if (!bf) dv.add('firma-ausente');
  manifiestoSha = sha256(bm);
  const lm = leerManifiesto(bm);
  if (lm.extra.length) avisos.add('campo-desconocido-ignorado');
  if (!lm.ok) { dv.add(lm.codigo); return fin(); }
  const m = lm.m;
  if (bf) {
    const fm = firmanteDe(bm, Buffer.from(bf).toString('latin1'), ESPACIO.manifiesto, cad.firmantes, e.ahora);
    if (!fm.ok) dv.add(fm.codigo);
    else if (revocadas.has(fm.f.huella)) dv.add('firma-clave-revocada');
  }
  if (m.epoca !== est.epoca) dv.add('manifiesto-epoca');
  if (manifiestoSha !== est.manifiesto_sha256) dv.add('manifiesto-sha');
  if (est.revocadas.manifiestos.includes(manifiestoSha)) dv.add('manifiesto-revocado');
  if (m.repo_id !== est.repo_id) dv.add('manifiesto-repo');
  // 4. Cada objeto, contra el blob de `main`; y la cobertura.
  // `leerRuta` solo da bytes de un blob normal 100644: un enlace, un ejecutable o un submódulo en una ruta firmada no coincide.
  const normal = r => { const x = e.juego.arbol.get(r); return !!x && x.tipo === 'blob' && x.modo === '100644'; };
  const bc = e.juego.leerRuta(ARCHIVO_COBERTURA);
  if (!bc || sha256(bc) !== m.cobertura_sha256) { dv.add('cobertura-sha'); afectados.add(ARCHIVO_COBERTURA); }
  const firmados = new Set();
  for (const o of m.objetos) {
    firmados.add(o.ruta);
    if (e.juego.arbol.has(o.ruta) && !normal(o.ruta)) { dv.add('objeto-no-normal'); afectados.add(o.ruta); continue; }
    const b = e.juego.leerRuta(o.ruta);
    if (!b || sha256(b) !== o.sha256) { dv.add('objeto-sha'); afectados.add(o.ruta); }
  }
  // 5. Dos rutas del árbol que solo se distinguen por mayúsculas son el mismo archivo en Windows: divergencia, siempre.
  //    Lo mismo con normalización Unicode, y entre un archivo y una carpeta (`Tools/Narrativa` frente a `tools/narrativa/…`).
  for (const r of colisiones([...e.juego.arbol.keys()])) { dv.add('ruta-colision'); afectados.add(r); }
  // 6. Superconjunto conservador: lo que casa con las reglas del ancla y no está firmado (archivo, enlace, ejecutable o submódulo).
  //    Una variante por mayúsculas de una ruta firmada o reservada no está firmada (cuenta como «sin firmar» si casa con una regla).
  const exentos = new Set([ARCHIVO_MANIFIESTO, ARCHIVO_FIRMA, ARCHIVO_COBERTURA]);
  for (const [ruta, x] of e.juego.arbol) {
    if (exentos.has(ruta) && !normal(ruta)) { dv.add('objeto-no-normal'); afectados.add(ruta); continue; }
    if (exentos.has(ruta) || firmados.has(ruta)) continue;
    if (e.reglas.some(r => casaRegla(r, ruta)) && !(e.excluidas ?? []).some(r => casaRegla(r, ruta))) {
      dv.add(x.tipo === 'blob' && x.modo === '100644' ? 'sin-firmar' : 'objeto-no-normal'); afectados.add(ruta);
    }
  }
  return fin();
}

// ------------------------------------------------------------------------------------------------------------ fusión y vigencia
/**
 * Informe de la última fusión (§5.7, §15.3, AV-09). Nunca afirma qué persona lo hizo: solo «fusión hecha con la cuenta X».
 * @param cuenta  login que devolvió la API, o null si no hay credencial de API
 */
export function informeFusion(cuenta, cuentasMaquina) {
  if (cuenta === null) return { texto: 'actor de la fusión: no comprobado automáticamente', aviso: null };
  if (!/^[A-Za-z0-9-]{1,39}(\[bot\])?$/.test(cuenta)) return { texto: 'actor de la fusión: respuesta no válida', aviso: 'fusion-cuenta-invalida' };
  return { texto: `fusión hecha con la cuenta ${cuenta}`, aviso: cuentasMaquina.includes(cuenta) ? 'fusion-cuenta-de-maquina' : null };
}
/**
 * Vigencia (§15.4, AV-16): VERIFICADO solo si la última ejecución con resultado VERIFICADO (conclusión `success` del workflow)
 * tiene como mucho `umbralHoras`. Cualquier otra cosa, NO VERIFICABLE.
 * @param ejecuciones [{ conclusion, created_at }]
 */
export function vigencia(ejecuciones, ahora, umbralHoras) {
  const ok = (ejecuciones ?? []).filter(x => x && x.conclusion === 'success' && typeof x.created_at === 'string')
    .map(x => Date.parse(x.created_at)).filter(Number.isFinite).sort((a, b) => b - a);
  if (!ok.length) return { resultado: 'NO VERIFICABLE', codigo: 'sin-verificacion', ultima: null };
  const edad = ahora - ok[0];
  if (edad < 0 || edad > umbralHoras * 3600_000) return { resultado: 'NO VERIFICABLE', codigo: 'verificacion-antigua', ultima: new Date(ok[0]).toISOString() };
  return { resultado: 'VERIFICADO', codigo: null, ultima: new Date(ok[0]).toISOString() };
}

// ------------------------------------------------------------------------------------------------------------ salida pública
/**
 * Lo único que se publica (registro de Actions y aviso del ancla, que son públicos; AV-08): resultado, códigos neutrales,
 * avisos neutrales, número de objetos afectados, época, SHA del manifiesto y el texto fijo de la fusión. Nunca rutas, nombres de
 * archivo, contenido, mensajes de commit ni la dirección del juego.
 */
export function salidaPublica(v, fusion, ahoraIso) {
  return [
    `A-VERIF ${v.resultado}`,
    `fecha: ${ahoraIso}`,
    `codigos: ${v.codigos.length ? v.codigos.join(', ') : 'ninguno'}`,
    `avisos: ${v.avisos.length ? v.avisos.join(', ') : 'ninguno'}`,
    `objetos afectados: ${v.afectados.length}`,
    `epoca: ${v.epoca ?? 'desconocida'}`,
    `manifiesto: ${v.manifiesto_sha256 ?? 'desconocido'}`,
    fusion ? fusion.texto : 'actor de la fusión: no comprobado automáticamente',
  ].join('\n') + '\n';
}
