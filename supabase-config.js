// Somos Software CRM B9.4.9 — conexión Supabase
// Publishable key: segura para frontend cuando RLS está correctamente configurado.
// NUNCA colocar una service_role/secret key en este archivo.
window.SOMOS_SUPABASE = Object.freeze({
  enabled: true,
  url: "https://yhfwuipuhavhngubmxxm.supabase.co",
  anonKey: "sb_publishable_kkfUzY8Qb5-C_y90hf1CYw_toGAiMgR",
  // Clave pública VAPID: completar después de generarla. Nunca colocar aquí la privada.
  vapidPublicKey: "BFnLdYiNS6T5rJj4sj8H2fHTN0fyStUhzRQh4FtlZH-b1GKyNZg6naL3qDPKeIGcqo9dLZCIzzrAsc8t9ra-zTc",
  // Identificador público del workspace propietario de este formulario.
  workspaceId: "677b0b3c-5fb2-4309-adb4-be7d50b3faae"
});
