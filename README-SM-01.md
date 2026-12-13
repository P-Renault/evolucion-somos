# NUVORA Social Media · SM-01

## Alcance
- Reutiliza `social_publication_calendar`; no crea un segundo calendario.
- Añade workspace multicliente y membresías con roles.
- Asigna las planificaciones heredadas sin `organization_id` al workspace piloto Somos Software cuando el propietario autenticado inicialice el módulo.
- Sustituye las políticas globales del calendario por políticas basadas en membresía.
- Crea un bucket privado `sm-media-assets` con rutas `workspace_uuid/...`.
- El CRM inicializa el workspace mediante `sm_ensure_workspace()` y filtra las consultas/operaciones del calendario por `organization_id`.

## Instalación
1. Hacer respaldo de Supabase.
2. Ejecutar `SM-01-FUNDAMENTOS-MULTICLIENTE.sql` en SQL Editor.
3. Reemplazar `crm-data.js` por el incluido en este parche.
4. Publicar y entrar con la cuenta propietaria de Somos Software.
5. Verificar que las planificaciones históricas siguen visibles y que una nueva planificación se guarda.

## Importante
- La primera cuenta autenticada que ejecute `sm_ensure_workspace()` será propietaria del workspace piloto y recibirá las planificaciones heredadas sin workspace. Ejecutar primero con la cuenta administradora de Somos Software.
- No se concede acceso automático a otras cuentas. Los colaboradores se incorporarán mediante membresías explícitas en `sm_members`; la pantalla de administración de miembros se desarrollará en una fase posterior.
- Este SM-01 solo aísla el calendario existente y prepara el espacio de trabajo y almacenamiento. No conecta Meta ni publica automáticamente. Tampoco cambia las tablas históricas `social_accounts`, `social_posts` o `social_metrics`; sus adaptadores multicliente se abordarán al implementar las conexiones SM-04 y la analítica SM-06.
- El bucket admite archivos multimedia, pero la interfaz de biblioteca y carga se implementará en SM-03.
