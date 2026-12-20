# NUVORA AI Core v1

Primer runtime de agentes IA para NUVORA CRM. Proyecto aislado en Cloudflare Workers + Agents SDK; Supabase continúa siendo la fuente de verdad de usuarios y empresas.

## Alcance de esta entrega

- Worker HTTP con `GET /health` y `POST /v1/chat`.
- Validación de sesión contra Supabase Auth (`/auth/v1/user`).
- Verificación de pertenencia al workspace mediante el RPC existente `crm_list_my_workspaces()`.
- Un Durable Agent por `workspace_id` (coordinador inicial).
- Persistencia SQLite del agente para conversaciones y mensajes.
- Inferencia a través del binding Workers AI, sin introducir un VPS ni una clave de proveedor externa.
- Modelo inicial: `@cf/google/gemma-4-26b-a4b-it` (modelo activo en el catálogo de Cloudflare al preparar esta entrega).
- Sin herramientas de escritura del CRM, envío de mensajes ni autonomía externa en esta versión.

## Requisitos

- Node.js 22 o posterior.
- Cuenta Cloudflare con Workers, Durable Objects y Workers AI habilitados.
- Proyecto Supabase actual y RPC `public.crm_list_my_workspaces()` disponible para `authenticated`.

## Instalación

```bash
npm install
cp .dev.vars.example .dev.vars
```

En `.dev.vars`, define `SUPABASE_PUBLISHABLE_KEY` con la publishable key del proyecto Supabase. No usar `service_role` ni una secret key.

## Desarrollo local

```bash
npm run types
npm run check
npm run dev
```

`GET http://localhost:8787/health` comprueba el runtime. El chat requiere un JWT real de Supabase y una sesión que pertenezca al workspace solicitado.

## Configuración Cloudflare

El binding de Workers AI y la clase SQLite Durable Object están declarados en `wrangler.toml`. Antes del primer despliegue:

1. Confirmar en el Dashboard que Workers AI está habilitado para la cuenta.
2. Revisar el modelo configurado en `AI_MODEL` y confirmar que está habilitado para la cuenta. El modelo anterior `@cf/meta/llama-3.2-3b-instruct` fue retirado por Cloudflare el 20-11-2026; por eso se sustituyó por Gemma 4 26B A4B. Se desactiva el modo de razonamiento extendido para el chat inicial y se normalizan las variantes de respuesta documentadas por Workers AI.
3. Confirmar el consumo y los límites de Workers AI antes de habilitar usuarios comerciales.
4. Cargar la publishable key como variable secreta del Worker:

```bash
npx wrangler secret put SUPABASE_PUBLISHABLE_KEY
```

5. Desplegar:

```bash
npm run deploy
```

El primer despliegue registra la migración `v1` que crea `NuvoraCoordinatorAgent` con almacenamiento SQLite. No reutilizar ni renombrar esa clase después de producción sin una migración Durable Object planificada.

## API

`POST /v1/chat`

Headers:

```http
Authorization: Bearer <supabase_access_token>
Content-Type: application/json
```

Body:

```json
{
  "workspace_id": "UUID_DEL_WORKSPACE",
  "agent_id": "coordinator",
  "conversation_id": null,
  "message": "Ayúdame a organizar mis tareas de hoy"
}
```

Respuesta:

```json
{
  "conversation_id": "UUID_DE_CONVERSACION",
  "agent": "coordinator",
  "response": "..."
}
```

Para continuar una conversación, enviar el `conversation_id` recibido. Las conversaciones quedan asociadas al workspace y al usuario que las creó. No es posible abrir la conversación de otro usuario.

## Seguridad y límites de esta versión

- El Worker valida el JWT con Supabase Auth en cada petición.
- El workspace se acepta solo si aparece en `crm_list_my_workspaces()` para ese usuario.
- La llamada al Durable Object se hace mediante binding interno; no se publica una ruta directa al objeto.
- No se utiliza ni se solicita `service_role`.
- La instancia del Durable Object se deriva de `workspace_id + coordinator`.
- No hay herramientas CRM ni acceso a tablas comerciales en el agente.
- La conversación se guarda en SQLite del Durable Object; no se replica todavía a tablas Supabase ni se contabiliza por suscripción.
- El CORS permite `https://somossoftware.net` y los orígenes localhost indicados en `src/index.ts`. Ajustar explícitamente si el CRM se sirve desde otro dominio.
- El límite de 8.000 caracteres es por mensaje; aplicar además límites de uso/cuotas antes de habilitar clientes comerciales.
- No activar autoenvío, WhatsApp ni correo desde este agente.

## Pruebas de humo

1. `GET /health` debe responder `status: ok`.
2. Sin bearer, `POST /v1/chat` debe responder 401.
3. Con JWT inválido debe responder 401.
4. Con usuario autenticado fuera del workspace debe responder 403.
5. Con workspace válido y Workers AI habilitado debe devolver `conversation_id` y `response`.
6. Repetir con el mismo `conversation_id` y comprobar continuidad.
7. Probar que otro usuario no puede reutilizar el `conversation_id` ajeno.

La entrega no está desplegada en Cloudflare ni conectada todavía al frontend de NUVORA.
