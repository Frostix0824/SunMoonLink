param([string]$Url = 'https://127.0.0.1:47990/sml/vdd/status', [string]$Method = 'GET')
$crt = 'C:\Users\26736\AppData\Local\SunMoonLink\client.crt'
$key = 'C:\Users\26736\AppData\Local\SunMoonLink\client.key'
$pw  = [guid]::NewGuid().ToString('N')
$x509 = [System.Security.Cryptography.X509Certificates.X509Certificate2]::CreateFromPemFile($crt, $key)
$pfxBytes = $x509.Export('Pkcs12', $pw)
$cert = New-Object System.Security.Cryptography.X509Certificates.X509Certificate2($pfxBytes, $pw, [System.Security.Cryptography.X509Certificates.X509KeyStorageFlags]'Exportable,PersistKeySet')
$handler = [System.Net.Http.HttpClientHandler]::new(); $handler.SslProtocols = [System.Security.Authentication.SslProtocols]::Tls12
$handler.ClientCertificateOptions = [System.Net.Http.ClientCertificateOption]::Manual
$handler.ClientCertificates.Add($cert) | Out-Null
$handler.ServerCertificateCustomValidationCallback = [System.Net.Http.HttpClientHandler]::DangerousAcceptAnyServerCertificateValidator
$client = [System.Net.Http.HttpClient]::new($handler)
$client.Timeout = [TimeSpan]::FromSeconds(20)
try {
  $req = [System.Net.Http.HttpRequestMessage]::new([System.Net.Http.HttpMethod]::new($Method), $Url)
  if ($Method -eq 'POST') { $req.Content = [System.Net.Http.StringContent]::new('{}', [System.Text.Encoding]::UTF8, 'application/json') }
  $resp = $client.SendAsync($req).GetAwaiter().GetResult()
  $body = $resp.Content.ReadAsStringAsync().GetAwaiter().GetResult()
  "HTTP $([int]$resp.StatusCode) $($resp.ReasonPhrase) content-type=$($resp.Content.Headers.ContentType)"
  $body
} catch {
  "REQUEST FAILED: $($_.Exception.Message)"
} finally { $client.Dispose() }

