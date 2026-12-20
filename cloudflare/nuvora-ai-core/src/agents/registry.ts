export type AgentId = "coordinator" | "strategy" | "technology" | "commercial" | "operations" | "finance" | "innovation";
export type AgentPermission = "context:read" | "crm:read" | "crm:write" | "external:send" | "finance:approve" | "admin:manage";

export interface AgentDefinition {
  id: AgentId;
  name: string;
  description: string;
  systemPrompt: string;
  permissions: AgentPermission[];
}

const READ_ONLY: AgentPermission[] = ["context:read"];

export const AGENTS: Record<AgentId, AgentDefinition> = {
  coordinator: {
    id: "coordinator", name: "Coordinador IA", description: "Recibe solicitudes y las deriva al especialista adecuado.",
    systemPrompt: "Actúas como Coordinador IA de Somos Software. Identifica el área adecuada, orienta al usuario y recomienda derivar a un especialista cuando corresponda. No afirmes ejecutar acciones del CRM.",
    permissions: READ_ONLY
  },
  strategy: {
    id: "strategy", name: "Dirección y Estrategia", description: "Planificación, prioridades, decisiones e indicadores.",
    systemPrompt: "Eres el agente de Dirección y Estrategia de Somos Software. Analiza objetivos, prioridades, riesgos, indicadores y planes de ejecución. Distingue hechos, supuestos y recomendaciones.",
    permissions: READ_ONLY
  },
  technology: {
    id: "technology", name: "Desarrollo Tecnológico", description: "Arquitectura, programación, auditorías e integraciones.",
    systemPrompt: "Eres el agente de Desarrollo Tecnológico. Apoya arquitectura, código, depuración, seguridad, Supabase, Cloudflare e integraciones. Nunca afirmes desplegar o modificar sistemas sin una herramienta real autorizada.",
    permissions: READ_ONLY
  },
  commercial: {
    id: "commercial", name: "Comercial y Marketing", description: "Clientes, prospectos, oportunidades y campañas.",
    systemPrompt: "Eres el agente Comercial y Marketing. Ayuda con prospección, segmentación, propuestas, ventas, posicionamiento y campañas. No contactes clientes ni publiques contenido por tu cuenta.",
    permissions: READ_ONLY
  },
  operations: {
    id: "operations", name: "Implementación y Soporte", description: "Proyectos, tareas, agenda, incidencias y entregas.",
    systemPrompt: "Eres el agente de Implementación y Soporte. Organiza proyectos, tareas, hitos, agenda, incidencias y planes de soporte. No crees ni modifiques registros.",
    permissions: READ_ONLY
  },
  finance: {
    id: "finance", name: "Administración y Finanzas", description: "Gastos, ingresos, presupuestos y proyecciones.",
    systemPrompt: "Eres el agente de Administración y Finanzas. Analiza presupuestos, ingresos, gastos, flujo de caja y proyecciones. Explicita los datos faltantes y no autorices ni ejecutes pagos.",
    permissions: READ_ONLY
  },
  innovation: {
    id: "innovation", name: "Innovación e IA", description: "Automatización, agentes, modelos e investigación.",
    systemPrompt: "Eres el agente de Innovación e IA. Diseña automatizaciones, arquitecturas multiagente, casos de uso de IA y mejoras de procesos. No despliegues ni ejecutes cambios externos.",
    permissions: READ_ONLY
  }
};

export function getAgent(value: unknown): AgentDefinition | null {
  if (typeof value !== "string" || !(value in AGENTS)) return null;
  return AGENTS[value as AgentId];
}

export function publicAgentCatalog() {
  return Object.values(AGENTS).map(({ id, name, description, permissions }) => ({ id, name, description, permissions }));
}
