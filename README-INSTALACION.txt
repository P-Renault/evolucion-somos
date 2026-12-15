NUVORA CRM — PAQUETE DE INTEGRACIÓN SOCIAL INSIGHTS

Este paquete es un parche para los archivos actuales del repositorio, no dos reemplazos completos.

Contenido:
- apply_social_insights_patch.py: añade el acceso a las tablas de Insights, el panel de métricas y el botón de sincronización.
- README-INSTALACION.txt: estas instrucciones.

Infraestructura ya aplicada en el proyecto Supabase:
- Tablas sm_account_insights_daily y sm_post_insights.
- Edge Function meta-insights (requiere la variable META_TOKEN_ENCRYPTION_KEY con la misma clave usada para cifrar los tokens OAuth).

Instalación:
1. Haz una copia de seguridad de crm.html y crm-data.js.
2. Descarga el repositorio P-Renault/evolucion-somos en tu computador.
3. Copia apply_social_insights_patch.py en la carpeta raíz del proyecto.
4. Abre una terminal en esa carpeta y ejecuta: python apply_social_insights_patch.py
5. Revisa los cambios: git diff -- crm.html crm-data.js
6. Sube únicamente crm.html y crm-data.js al repositorio.
7. Abre NUVORA → Redes & Canales → Actualizar Insights reales.

Importante:
- No agregues claves ni tokens al JavaScript del navegador.
- Los valores no disponibles se muestran como «—», no como cero.
- Meta puede devolver métricas parciales según permisos, tipo de cuenta y formato de publicación.
- Esta fase no incluye estadísticas de anuncios pagados, costo por lead ni atribución de ventas.
- La primera sincronización real aún debe ejecutarse y validarse desde el CRM.
