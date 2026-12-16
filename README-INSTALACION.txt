NUVORA CRM — Corrección de carga del JavaScript

CAUSA IDENTIFICADA
En el ZIP original, crm.html importaba:
  import { CRMStore } from './crm-data.js?v=NV-04.3-EXPENSE-RECOVERY';

Pero el archivo que se venía corrigiendo era crm.js. Por eso el navegador seguía ejecutando
crm-data.js, cuyo timeout de meta-insights continuaba en 25 segundos.

CAMBIOS INCLUIDOS
1. crm.html: ahora importa ./crm.js?v=NV-04.4-INSIGHTS-TIMEOUT-FIX
2. crm.js: conserva la versión del repositorio que ya establece el timeout de Insights en 45 segundos.

NO SE MODIFICÓ
- supabase/functions/meta-insights/index.ts
- Permisos ni tokens de Facebook o Instagram
- Lógica de Facebook
- Base de datos

INSTALACIÓN
1. Haz copia de seguridad de crm.html y crm.js publicados.
2. Sube ambos archivos de este ZIP a la misma carpeta raíz donde está crm.html.
3. Reemplaza los dos archivos existentes.
4. No subas crm-data.js ni cambies la Edge Function para esta corrección.
5. En el navegador, fuerza recarga/limpia caché y vuelve a pulsar "Actualizar Insights reales".

IMPORTANTE
Esta corrección hace que el navegador cargue realmente crm.js, que ya contiene el límite de
45 segundos. El código de la Edge Function se deja intacto porque esta falla concreta se
originaba en que el HTML importaba un archivo distinto del que se estaba actualizando.
La sincronización debe probarse después de publicar ambos archivos.
