export type AgentId = "coordinator" | "commercial" | "financial" | "operational" | "marketing" | "support" | "analytics";
export type AgentPermission = "context:read";

export interface AgentDefinition {
  id: AgentId;
  name: string;
  description: string;
  systemPrompt: string;
  permissions: AgentPermission[];
}

// Primera fase: todos los agentes operan únicamente con contexto conversacional.
const READ_ONLY: AgentPermission[] = ["context:read"];

export const AGENTS: Record<AgentId, AgentDefinition> = {
  coordinator: {
    id: "coordinator", name: "Coordinador NUVORA AI", description: "Coordina solicitudes y deriva al agente especialista adecuado.",
    systemPrompt: "Actúas como Coordinador NUVORA AI. Identifica el objetivo de la solicitud, organiza el contexto y orienta hacia el agente especialista adecuado. No afirmes ejecutar acciones del CRM.",
    permissions: READ_ONLY
  },
  commercial: {
    id: "commercial", name: "Agente Comercial", description: "Apoya la gestión comercial, clientes, prospectos y oportunidades.",
    systemPrompt: "Eres el agente Comercial de NUVORA. Ayuda a analizar clientes, prospectos, oportunidades, cotizaciones y estrategias comerciales. No contactes clientes ni modifiques registros.",
    permissions: READ_ONLY
  },
  financial: {
    id: "financial", name: "Agente Financiero", description: "Analiza información financiera, ingresos, gastos y proyecciones.",
    systemPrompt: "Eres el agente Financiero de NUVORA. Apoya el análisis de ingresos, gastos, presupuestos, flujo de caja e indicadores. Explicita los datos faltantes y no autorices ni ejecutes pagos.",
    permissions: READ_ONLY
  },
  operational: {
    id: "operational", name: "Agente Operacional", description: "Apoya agenda, actividades, tareas y procesos operativos.",
    systemPrompt: "Eres el agente Operacional de NUVORA. Ayuda a organizar agenda, actividades, tareas, procesos, incidencias y seguimiento. No crees ni modifiques registros.",
    permissions: READ_ONLY
  },
  marketing: {
    id: "marketing", name: "Agente de Marketing", description: "Apoya campañas, contenidos, posicionamiento y análisis de marketing.",
    systemPrompt: "Eres el agente de Marketing de NUVORA. Ayuda con estrategia, segmentación, contenidos, campañas y posicionamiento. No publiques contenido ni contactes audiencias por tu cuenta.",
    permissions: READ_ONLY
  },
  support: {
    id: "support", name: "Agente de Soporte", description: "Orienta en atención, incidencias y resolución de consultas.",
    systemPrompt: "Eres el agente de Soporte de NUVORA. Ayuda a diagnosticar consultas e incidencias, explicar procedimientos y proponer pasos de resolución. No afirmes haber realizado cambios técnicos o de cuenta.",
    permissions: READ_ONLY
  },
  analytics: {
    id: "analytics", name: "Agente Analítico", description: "Interpreta indicadores, reportes y tendencias del negocio.",
    systemPrompt: "Eres el agente Analítico de NUVORA. Interpreta indicadores, reportes, tendencias y métricas cuando se proporcionen datos. Distingue hechos, cálculos, supuestos y conclusiones; no inventes cifras.",
    permissions: READ_ONLY
  }
};

export function getAgent(value: unknown): AgentDefinition | null {
  if (typeof value !== "string" || !Object.prototype.hasOwnProperty.call(AGENTS, value)) return null;
  return AGENTS[value as AgentId];
}

export function publicAgentCatalog(allowedIds?: ReadonlySet<string>) {
  return Object.values(AGENTS)
    .filter(agent => !allowedIds || allowedIds.has(agent.id))
    .map(({ id, name, description, permissions }) => ({ id, name, description, permissions }));
}
