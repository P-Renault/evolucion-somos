// Leer primero permite detectar el caso crítico: Meta notificó el estado
          // antes de que whatsapp-api persistiera el mensaje saliente.
          const { data: existing, error: readError } = await supabase
            .from("whatsapp_messages")
            .select("id,direction,status,raw")
            .eq("wamid", status.id)
            .maybeSingle();

          if (readError) throw new Error(`whatsapp_messages status lookup: ${readError.message}`);

          if (!existing?.id) {
            unmatchedStatuses++;
            statusWarnings.push(`${status.id}:${status.status}`);
            console.warn("[whatsapp-webhook] Estado sin mensaje asociado", {
              wamid: status.id,
              status: status.status,
              recipient_id: status.recipient_id || null,
              timestamp: status.timestamp || null,
            });
            // No marcarlo como procesado: el payload completo queda conservado
            // en whatsapp_webhook_events para diagnóstico/reconciliación posterior.
            continue;
          }

          if (existing.direction !== "outbound") {
            ignoredStatuses++;
            console.warn("[whatsapp-webhook] Estado recibido para mensaje no saliente", {
              wamid: status.id,
              direction: existing.direction,
            });
            continue;
          }

          const mergedRaw = {
            ...(existing.raw || {}),
            latest_status: status,
            status_history: [
              ...((Array.isArray(existing.raw?.status_history) ? existing.raw.status_history : [])),
              status,
            ].slice(-20),
          };

          const update: Record<string, unknown> = { raw: mergedRaw };
          if (shouldAdvanceStatus(existing.status || null, status.status)) {
            update.status = status.status;
          }

          const { error: updateError } = await supabase
            .from("whatsapp_messages")
            .update(update)
            .eq("id", existing.id);

          if (updateError) throw new Error(`whatsapp_messages status update: ${updateError.message}`);
          processedStatuses++;
        }
      }
    }
    const warningText = statusWarnings.length
      ? `Estados sin mensaje asociado (${unmatchedStatuses}): ${statusWarnings.join(", ")}`
      : null;

    const { error: eventUpdateError } = await supabase.from("whatsapp_webhook_events")
      .update({ processing_status: "processed", error_message: warningText }).eq("id", eventId);
    if (eventUpdateError) {
      throw new Error(`No fue posible cerrar el evento webhook: ${eventUpdateError.message}`);
    }

    return json({
      ok: true,
      event_id: eventId,
      processed_messages: processedMessages,
      processed_statuses: processedStatuses,
      unmatched_statuses: unmatchedStatuses,
      ignored_statuses: ignoredStatuses,
      warnings: statusWarnings,
    });
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    if (eventId && supabase) {
      await supabase.from("whatsapp_webhook_events")
        .update({ processing_status: "error", error_message: message }).eq("id", eventId);
    }
    return json({ ok: false, event_id: eventId, error: message }, 500);
  }
});
