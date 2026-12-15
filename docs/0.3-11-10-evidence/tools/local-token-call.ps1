param([string]$Path = '/api/clients/list', [string]$Method = 'GET', [string]$Body = '')
# Unpair helper for evidence prep. Token is read from disk and sent as a header only;
# it is never printed, never put in the URL, and never written to the evidence files.
$token = (Get-Content 'C:\Program Files\SunMoonLink\config\local-auth.token' -Raw).Trim()
$handler = [System.Net.Http.HttpClientHandler]::new()
$handler.ServerCertificateCustomValidationCallback = [System.Net.Http.HttpClientHandler]::DangerousAcceptAnyServerCertificateValidator
$client = [System.Net.Http.HttpClient]::new($handler)
$client.Timeout = [TimeSpan]::FromSeconds(20)
$req = [System.Net.Http.HttpRequestMessage]::new([System.Net.Http.HttpMethod]::new($Method), "https://127.0.0.1:47990$Path")
$req.Headers.Add('X-Sunshine-Local-Token', $token)
if ($Body) { $req.Content = [System.Net.Http.StringContent]::new($Body, [System.Text.Encoding]::UTF8, 'application/json') }
try {
  $resp = $client.SendAsync($req).GetAwaiter().GetResult()
  $txt = $resp.Content.ReadAsStringAsync().GetAwaiter().GetResult()
  "HTTP $([int]$resp.StatusCode)"
  $txt
} catch { "REQUEST FAILED: $($_.Exception.Message)" } finally { $client.Dispose() }
