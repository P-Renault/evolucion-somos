# NUVORA AI MAIL — parche de aprovisionamiento Titan

Este parche corrige el aprovisionamiento de credenciales, la validación de conexión y el reporte de errores de sincronización.

## Archivos incluidos
- `.github/workflows/nuvora-ai-mail-titan.yml`
- `package.json`
- `src/connect.mjs`
- `src/test-connection.mjs`
- `src/worker.mjs`

## Instalación
1. Descomprime el ZIP en la raíz del repositorio `evolucion-somos`.
2. Reemplaza los archivos conservando exactamente sus rutas.
3. Publica el commit en `main`.
4. En GitHub > Settings > Secrets and variables > Actions, conserva:
   - `PROJECT_URL`
   - `PROJECT_SECRET_KEY`
   - `MAIL_ENCRYPTION_KEY`
5. Crea temporalmente `TITAN_EMAIL_PASSWORD` con la contraseña del buzón Titan. No la compartas en el chat ni la subas al repositorio.
6. En Actions > Sincronizar Titan Mail > Run workflow, selecciona `provision`.
7. Confirma que el log muestre `credential_saved: true` y `credential_verified: true`.
8. Si `provision` termina correctamente, ejecuta `test`.
9. Si `test` valida IMAP y SMTP, elimina el secreto temporal `TITAN_EMAIL_PASSWORD`.
10. Ejecuta `sync` manualmente o espera al cron cada cinco minutos.

## Cambios importantes
- `provision` ahora busca exactamente una cuenta existente, cifra la contraseña y hace upsert usando la PK real `(workspace_id, account_id)`.
- El aprovisionamiento realiza una lectura posterior para confirmar que la credencial quedó persistida. No imprime ni devuelve la contraseña ni el ciphertext.
- `provision` ya no ejecuta automáticamente `test`. Son operaciones independientes para que el resultado sea inequívoco.
- `test` distingue cuenta inexistente, credencial ausente, fallo de descifrado e incidencias de autenticación.
- El worker usa `maybeSingle()` para detectar una credencial ausente sin el error ambiguo de coerción a objeto único.
- El worker devuelve código de error no cero si alguna cuenta falla, para que GitHub Actions no muestre un falso éxito.
- Se verifican y reportan errores al guardar mensajes, trabajos de procesamiento y estado de sincronización.

## Importante sobre MAIL_ENCRYPTION_KEY
Debe ser exactamente la misma clave que se use en `provision`, `test` y `sync`. No la regeneres después del aprovisionamiento. Si ya se guardaron credenciales con una clave anterior, usa esa clave para descifrarlas o vuelve a aprovisionar la cuenta con la contraseña Titan y la clave actualmente configurada.
