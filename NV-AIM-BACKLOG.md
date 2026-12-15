# NUVORA AI MAIL — Backlog ajustado al repositorio

| ID | Tarea | Dependencia | Estado |
|---|---|---|---|
| NV-AIM-01.01 | Auditar `crm.html`, `crm-data.js`, workspace y permisos | — | Hecho |
| NV-AIM-01.02 | Contrastar esquema Supabase live | — | Hecho |
| NV-AIM-01.03 | Inventariar Edge Functions y storage | — | Hecho |
| NV-AIM-01.04 | Definir arquitectura y contratos | 01.01–01.03 | Hecho |
| NV-AIM-02.01 | Crear permisos mail en catálogo NV-07.2 | 01 | Incluido en SQL |
| NV-AIM-02.02 | Provisionar matriz para roles existentes/nuevos | 02.01 | Incluido en SQL |
| NV-AIM-02.03 | Crear tablas cuentas/sync | 02.01 | Incluido en SQL |
| NV-AIM-02.04 | Crear tablas threads/messages/attachments | 02.03 | Incluido en SQL |
| NV-AIM-02.05 | Crear config, processing, actions y audit | 02.01 | Incluido en SQL |
| NV-AIM-02.06 | RLS, grants e índices | 02.03–02.05 | Incluido en SQL |
| NV-AIM-02.07 | Crear bucket privado de adjuntos | 02.04 | Incluido en SQL |
| NV-AIM-02.08 | Aplicar y verificar migración en Supabase | 02.01–02.07 | Pendiente |
| NV-AIM-03.01 | Configurar Google Cloud OAuth y scopes mínimos | 02.08 | Pendiente |
| NV-AIM-03.02 | Implementar Gmail OAuth/callback | 03.01 | Pendiente |
| NV-AIM-03.03 | Implementar Gmail watch/PubSub | 03.02 | Pendiente |
| NV-AIM-03.04 | Sincronización incremental e ingestión | 03.03 | Pendiente |
| NV-AIM-03.05 | Envío Gmail y control de Message-ID | 03.02 | Pendiente |
| NV-AIM-04.01 | Definir runtime Titan | 02.08 | Diseño revisado: GitHub Actions cada 5 min; validar costos/operación |
| NV-AIM-04.01a | Implementar worker de ejecución única y workflow programado | 04.01 | Incluido en parche GitHub Actions |
| NV-AIM-04.02 | Implementar IMAP TLS/UIDVALIDITY | 04.01 | Pendiente |
| NV-AIM-04.03 | Implementar SMTP TLS | 04.01 | Pendiente |
| NV-AIM-04.04 | Cifrado y rotación de credenciales | 04.01 | Pendiente |
| NV-AIM-05.01 | Worker de cola con claim atómico | 02.08 | Pendiente |
| NV-AIM-05.02 | Normalizador común Gmail/Titan | 03.04, 04.02 | Pendiente |
| NV-AIM-05.03 | Deduplicación y detección de loops | 05.02 | Pendiente |
| NV-AIM-06.01 | Integrar API LLM y presupuesto por workspace | 05 | Pendiente |
| NV-AIM-06.02 | Clasificación de intención/categoría | 06.01 | Pendiente |
| NV-AIM-06.03 | Contexto autorizado de contactos/leads | 06.02 | Pendiente |
| NV-AIM-06.04 | Herramientas CRM con permisos explícitos | 06.03 | Pendiente |
| NV-AIM-06.05 | Base de conocimiento empresarial | 06.01 | Pendiente |
| NV-AIM-07.01 | Motor de políticas y bloqueos | 06 | Pendiente |
| NV-AIM-07.02 | Generación de respuesta | 07.01 | Pendiente |
| NV-AIM-07.03 | Despacho idempotente | 03.05, 04.03, 07.02 | Pendiente |
| NV-AIM-07.04 | Escalamiento y aprobaciones | 07.01 | Pendiente |
| NV-AIM-08.01 | Integrar vista en navegación de `crm.html` | 02.08 | Pendiente |
| NV-AIM-08.02 | Agregar métodos al `CRMStore` existente | 02.08 | Pendiente |
| NV-AIM-08.03 | Bandeja unificada y conversación | 08.01–08.02 | Pendiente |
| NV-AIM-08.04 | Gestión de cuentas y agente | 08.01–08.02 | Pendiente |
| NV-AIM-09.01 | Pruebas de aislamiento por workspace | 02–08 | Pendiente |
| NV-AIM-09.02 | Pruebas de OAuth/IMAP/SMTP | 03–04 | Pendiente |
| NV-AIM-09.03 | Pruebas de idempotencia/loops | 05–07 | Pendiente |
| NV-AIM-09.04 | Evaluación de calidad y seguridad IA | 06–07 | Pendiente |
| NV-AIM-09.05 | Activación gradual de auto-send | 09.01–09.04 | Pendiente |

## Regla de despliegue
No habilitar `enabled` ni `auto_send_enabled` hasta terminar NV-AIM-09.
