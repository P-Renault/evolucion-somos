# NV-04 · Corrección de informes y actualización automática de gastos

## Alcance
Cambios limitados a `crm.html`, `crm.js` y el script SQL `NV-04-GASTOS-REALTIME.sql`. No se modifican otros módulos ni se alteran registros existentes.

## Correcciones
- El filtro de período se inicializa con el mes actual de `America/Santiago`.
- KPI, tabla detallada y distribución por categoría utilizan el mismo mes seleccionado.
- La tabla deja de mostrar todos los meses cuando el selector está vacío.
- Los estados `Anulado` y `Cancelado` se excluyen de los totales reales y del desglose.
- La proyección mensual/anual se calcula desde las reglas recurrentes activas, una vez por regla, no desde cada ocurrencia generada. Esto evita multiplicar el mismo compromiso al acumular meses.
- Se agregan eventos Supabase Realtime para `crm_expenses` y `crm_recurring_expenses`; si la vista de gastos está abierta, se vuelve a consultar y renderizar automáticamente tras cambios.
- Las fechas de generación de recurrentes usan la zona horaria `America/Santiago`.

## Aplicación
1. Reemplazar `crm.html` y `crm.js` por las versiones incluidas.
2. Ejecutar `NV-04-GASTOS-REALTIME.sql` en Supabase SQL Editor para habilitar los cambios en tiempo real.
3. Recargar el CRM y abrir NV-04 · Gastos y costos.

## Validaciones realizadas
- `node --check` sobre `crm.js`.
- `node --check` sobre los bloques JavaScript inline de `crm.html`.
- El script SQL es idempotente y solo añade las dos tablas de gastos a `supabase_realtime` cuando existen y aún no están publicadas.

## Nota funcional
La proyección representa compromisos recurrentes activos configurados. Los gastos únicos se reflejan en los gastos reales del mes, pero no se extrapolan al futuro.
