# 给 C 机拉取 host 二进制用的临时文件服务（只读，跑完即关）
param([string]$Dir = "D:\dev\SunMoonLink\host", [int]$Port = 8811)
$listener = [System.Net.HttpListener]::new()
$listener.Prefixes.Add("http://+:$Port/")
$listener.Start()
"LISTENING on $Port" | Out-File -FilePath "$Dir\..\docs\0.3-06-evidence\serve-host.log" -Append
while ($true) {
  try { $ctx = $listener.GetContext() } catch { Start-Sleep -Milliseconds 200; continue }
  $name = $ctx.Request.Url.AbsolutePath.TrimStart('/')
  $path = Join-Path $Dir $name
  if ($name -and (Test-Path -LiteralPath $path -PathType Leaf)) {
    $fs = [System.IO.File]::OpenRead($path)
    $len = $fs.Length
    $ctx.Response.ContentType = "application/octet-stream"
    $ctx.Response.ContentLength64 = $len
    $fs.CopyTo($ctx.Response.OutputStream)
    $fs.Dispose()
    "$(Get-Date -Format o) sent $name $len" | Out-File -FilePath "$Dir\..\docs\0.3-06-evidence\serve-host.log" -Append
  } else {
    $ctx.Response.StatusCode = 404
  }
  $ctx.Response.Close()
}
