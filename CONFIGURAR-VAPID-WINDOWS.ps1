$ErrorActionPreference = 'Stop'
$ProjectRef = 'yhfwuipuhavhngubmxxm'
$PublicKey = 'miTmI7Ml-MwVWJFDssmmnMH_6dXUKIbzy9n17C8kLbQbZPV6KF7aoTog9bqkICpOlYS8EfMuo5WpyqwFRpHRgg'
$PrivateKey = 'm9DcpNObP8qWh3n7XR_AzZCD9SKwAuUXvXA7HVHc4vY'
$Subject = 'mailto:soporte@somossoftware.cl'
Write-Host 'Configurando secretos VAPID en Supabase...' -ForegroundColor Cyan
supabase secrets set --project-ref $ProjectRef "VAPID_PUBLIC_KEY=$PublicKey" "VAPID_PRIVATE_KEY=$PrivateKey" "VAPID_SUBJECT=$Subject"
if ($LASTEXITCODE -ne 0) { throw 'No se pudieron guardar los secretos. Comprueba que Supabase CLI está instalado y que ejecutaste supabase login.' }
Write-Host 'Secretos VAPID configurados correctamente.' -ForegroundColor Green
Write-Host 'Ahora publica supabase-config.js en la raíz HTTPS del sitio y vuelve a cargar NUVORA.' -ForegroundColor Yellow
