$ErrorActionPreference = "SilentlyContinue"
[Console]::InputEncoding = [System.Text.UTF8Encoding]::new($false)
[Console]::OutputEncoding = [System.Text.UTF8Encoding]::new($false)
Add-Type -AssemblyName System.Runtime.WindowsRuntime

[Windows.Media.Ocr.OcrEngine, Windows.Foundation, ContentType=WindowsRuntime] | Out-Null
[Windows.Graphics.Imaging.BitmapDecoder, Windows.Foundation, ContentType=WindowsRuntime] | Out-Null

$asTaskGeneric = ([System.WindowsRuntimeSystemExtensions].GetMethods() | Where-Object {
  $_.Name -eq 'AsTask' -and $_.GetParameters().Count -eq 1 -and $_.GetParameters()[0].ParameterType.Name -eq 'IAsyncOperation`1'
})[0]

function Await-WinRT($op, $resultType) {
  $task = $asTaskGeneric.MakeGenericMethod($resultType).Invoke($null, @($op))
  # An abandoned operation must not freeze telemetry. The caller reports it and the bridge moves on.
  if (-not $task.Wait(4000)) { throw [System.TimeoutException]::new("WinRT OCR timed out") }
  return $task.Result
}

$engine = [Windows.Media.Ocr.OcrEngine]::TryCreateFromUserProfileLanguages()
if ($null -eq $engine) {
  $lang = New-Object Windows.Globalization.Language("en-US")
  $engine = [Windows.Media.Ocr.OcrEngine]::TryCreateFromLanguage($lang)
}

[Console]::Out.WriteLine('{"ready":true}')
[Console]::Out.Flush()

while ($null -ne ($line = [Console]::In.ReadLine())) {
  $imgPath = $line.Trim()
  if (-not $imgPath) { continue }
  if ($imgPath -eq "__EXIT__") { break }

  try {
    # Release the crop file before OCR. WinRT can retain a StorageFile handle
    # across frames even when the previous decoder has already returned.
    $bytes = [System.IO.File]::ReadAllBytes($imgPath)
    $memory = [System.IO.MemoryStream]::new($bytes)
    $stream = [System.IO.WindowsRuntimeStreamExtensions]::AsRandomAccessStream($memory)
    $decoder = Await-WinRT ([Windows.Graphics.Imaging.BitmapDecoder]::CreateAsync($stream)) ([Windows.Graphics.Imaging.BitmapDecoder])
    $sbmp = Await-WinRT ($decoder.GetSoftwareBitmapAsync()) ([Windows.Graphics.Imaging.SoftwareBitmap])
    $res = Await-WinRT ($engine.RecognizeAsync($sbmp)) ([Windows.Media.Ocr.OcrResult])

    $w = [double]$sbmp.PixelWidth
    $h = [double]$sbmp.PixelHeight
    $items = New-Object System.Collections.ArrayList

    foreach ($ocrLine in $res.Lines) {
      $firstWord = $null
      foreach ($wd in $ocrLine.Words) { $firstWord = $wd; break }
      if ($null -ne $firstWord) {
        $rect = $firstWord.BoundingRect
        [void]$items.Add(@{
          text = $ocrLine.Text
          x = [math]::Round($rect.X / $w, 3)
          y = [math]::Round($rect.Y / $h, 3)
        })
      }
    }

    $out = @{ ok = $true; lines = $items } | ConvertTo-Json -Compress -Depth 4
    [Console]::Out.WriteLine($out)
    [Console]::Out.Flush()
  } catch {
    $errOut = @{ ok = $false; error = $_.Exception.Message } | ConvertTo-Json -Compress
    [Console]::Out.WriteLine($errOut)
    [Console]::Out.Flush()
  } finally {
    if ($sbmp) { $sbmp.Dispose(); $sbmp = $null }
    if ($stream) { $stream.Dispose(); $stream = $null }
    if ($memory) { $memory.Dispose(); $memory = $null }
  }
}
