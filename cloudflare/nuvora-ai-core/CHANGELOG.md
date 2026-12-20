# Changelog

## 0.1.0 — NUVORA AI Core inicial
- Añadido Worker independiente para Cloudflare.
- Añadido coordinador basado en Cloudflare Agents SDK y Durable Objects SQLite.
- Añadida autenticación Supabase y validación de membresía del workspace.
- Añadida persistencia de conversaciones por usuario y empresa.
- Añadido binding Workers AI configurable.
- Sin cambios en CRM, AI MAIL Titan, WhatsApp, OAuth ni publicación social.

## 0.1.1 - Validación previa a despliegue

- Sustituido el modelo retirado `@cf/meta/llama-3.2-3b-instruct` por `@cf/google/gemma-4-26b-a4b-it`.
- Desactivado el razonamiento extendido en el chat base y ampliada la normalización de salida del modelo.
- Confirmada en Supabase la existencia de `public.crm_list_my_workspaces()`, su retorno `workspace_id` y el permiso EXECUTE para `authenticated` (no para `anon`).
- Instalación de dependencias y compilación TypeScript siguen pendientes por timeout de acceso al registro npm; no se declara build exitoso.
