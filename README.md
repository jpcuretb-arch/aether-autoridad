# Ancla de autoridad de Crónicas de Aether

Repositorio público de Juan, en su cuenta de autoridad (D-R5-10). Solo guarda **metadatos de autoridad**: nada del juego, ni textos, ni rutas, ni el nombre del repositorio del juego.

Ese repositorio contiene:

- `raiz.pub`: la clave pública raíz. Solo vale si su huella es la que está fijada en tres sitios: en tu papel o gestor de contraseñas, en `a-verif/constantes.mjs` y en `tools/narrativa/autoridad.ts` del juego.
- `transiciones/NNNN.json` y su `.sig`: la cadena de cambios de `allowed_signers`. Cada eslabón lo firma una clave que ya valía antes de ese cambio.
- `allowed_signers`: las claves vigentes. Tiene que ser igual al último eslabón de la cadena.
- `estado.json` y su `.sig`: la época, el SHA del único manifiesto vigente, el `repo_id` del juego, el SHA de `allowed_signers` y las claves y manifiestos revocados.
- `a-verif/`: el verificador (A-VERIF). Solo usa Node, sin dependencias. Lee el juego como datos y nunca ejecuta nada de él.
- `herramientas/primera-firma.mjs` y `PRIMERA-FIRMA.cmd`: la primera firma (época 1) en tu equipo.
- `.github/workflows/a-verif.yml`: corre cada 30 minutos y a mano. Si el resultado no es VERIFICADO, abre un aviso neutral.

## Resultados

- **VERIFICADO.** El `main` del juego coincide con el manifiesto vigente firmado.
- **DIVERGENCIA.** Hay algo sin firmar o distinto. El aviso público solo da códigos y cuentas. El detalle lo ves en tu equipo con `--detalle`.
- **NO VERIFICABLE.** No se pudo leer el ancla o el juego, o falla la cadena de confianza. **Nunca cuenta como verificado.**

**Vigencia.** Si la última ejecución VERIFICADO tiene más de 3 horas, el estado vigente es NO VERIFICABLE. Lo consultás con `node a-verif/a-verif.mjs vigencia`.

## Puesta en marcha (época 1)

Todo esto se hace **en tu equipo**. Las claves privadas no salen de `%USERPROFILE%\.aether\`. Ningún agente las ve ni tiene acceso de escritura a este repositorio.

1. **Claves.** Si todavía no las creaste:
   ```
   ssh-keygen -t ed25519 -C aether-raiz -f "%USERPROFILE%\.aether\autoridad-raiz"
   ssh-keygen -t ed25519 -C aether-respaldo -f "%USERPROFILE%\.aether\autoridad-respaldo"
   ssh-keygen -lf "%USERPROFILE%\.aether\autoridad-raiz.pub"
   ```
   Anotá la huella que imprime el último comando (`SHA256:…`) en papel y en tu gestor de contraseñas. Guardá la clave de respaldo fuera de línea.

2. **Constantes.** Ya están puestas en `a-verif/constantes.mjs` (21/12/2026): `ANCLA` = `jpcuretb-arch/aether-autoridad`, rama `main`, y `HUELLA_RAIZ` = `SHA256:j1WyqTVQEsh5Mpx48qG63Y8g2ro1zsk438wgHNmJmhQ`. Cotejá esa huella con tu papel y la clave de host de `GITHUB_KNOWN_HOSTS` con la página oficial de huellas SSH de GitHub.

3. **Primera firma (pasos 3 a 5 de una vez).** Doble clic en `PRIMERA-FIRMA.cmd`, en la carpeta del ancla. Hace esto:
   - comprueba que las huellas de tus dos `.pub` son las esperadas (raíz y respaldo);
   - escribe `raiz.pub`, `allowed_signers` (dos líneas `juan-raiz …` y `juan-respaldo …`, con LF) y `transiciones/0001.json`;
   - firma la transición con la clave raíz (`ssh-keygen -Y sign -n aether-autoridad-transicion`), que te pide la frase;
   - verifica la firma con `ssh-keygen -Y verify` y la cadena con el mismo código de A-VERIF.

   Se puede volver a correr: no sobrescribe nunca un archivo distinto. Si todo sale bien, subí al ancla `raiz.pub`, `allowed_signers`, `transiciones/`, `a-verif/`, `herramientas/`, `test/` y este README. **La carpeta `.github/` todavía no**: va con `estado.json` (paso 7), para que el workflow no abra avisos mientras no hay estado.

6. **Manifiesto del juego.** Cuando `main` del juego ya tenga la huella raíz fijada (eso necesita un PR que fusiona Kevin):
   - con un clon desnudo del juego hecho con la clave de despliegue, corré:
     ```
     node a-verif/preparar.mjs manifiesto --juego-git juego.git --epoca 1 --repo-id <id> --salida coherencia-autoridad.json
     ssh-keygen -Y sign -n aether-coherencia -f "%USERPROFILE%\.aether\autoridad-raiz" coherencia-autoridad.json
     ```
   - los dos archivos van al juego, en `tools/narrativa/`, con un PR que fusiona Kevin.

   `preparar` se niega si la cobertura de `main` no está al día.

7. **Estado:**
   ```
   node a-verif/preparar.mjs estado --epoca 1 --manifiesto coherencia-autoridad.json --repo-id <id> --signers allowed_signers --salida estado.json
   ssh-keygen -Y sign -n aether-autoridad-estado -f "%USERPROFILE%\.aether\autoridad-raiz" estado.json
   ```

8. **Secretos de Actions del ancla.** Se cargan en Settings → Secrets and variables → Actions:
   - `GAME_REPOSITORY`: el `OWNER/REPO` del juego. Nunca va en un archivo.
   - `GAME_DEPLOY_KEY`: la mitad privada de una clave de despliegue **nueva**, distinta de las de firma. Kevin añade su mitad pública al repositorio del juego como clave de despliegue de **solo lectura** (D-R5-11).
   - `GAME_API_TOKEN` es opcional. Es el token fino de solo lectura de Kevin, con permisos Metadata y Pull requests (§15.3). Sin él, el informe dice «actor de la fusión: no comprobado automáticamente».

9. **Protección y arranque.**
   - Protegé la rama `main` del ancla: sin force-push y sin borrado.
   - Subí todo con un commit tuyo.
   - Lanzá el workflow a mano desde la pestaña Actions.

## Comprobación manual (§15.5)

Hacela después de cada firma y una vez al mes:

1. Cloná el ancla en tu equipo, sin tokens. Es pública.
2. Comprobá que la huella de `raiz.pub` (`ssh-keygen -lf raiz.pub`) coincide con la de tu papel.
3. Comprobá que la época y el SHA del manifiesto coinciden con tu copia fuera de línea.
4. Corré **tu copia local** de A-VERIF:
   ```
   node a-verif/a-verif.mjs verificar --ancla-git <clon desnudo del ancla> --juego-git <clon desnudo del juego> --detalle
   ```

Además, hacé un commit en el ancla al menos cada 45 días. Si no, GitHub apaga el workflow programado.

## Límites (constan por escrito)

- **Compromiso de la cuenta de autoridad.** Si alguien entra a la cuenta, A-VERIF programado deja de ser independiente: esa persona puede cambiar el código, los resultados y los avisos. Lo detecta solo tu comprobación manual con tu copia local y tus huellas fuera de línea.
- **Compromiso de la clave privada.** La autoridad queda comprometida del todo hasta que la revocás con la de respaldo y actualizás las huellas fijadas.
- **Anti-rollback.** El check del repositorio del juego no guarda una época propia. Un estado viejo y auténtico, entregado junto a su manifiesto viejo, lo detectan este verificador (época máxima de la historia del ancla) y tu comprobación manual. Si alguien reescribe la historia del ancla, solo lo detecta tu copia fuera de línea.
