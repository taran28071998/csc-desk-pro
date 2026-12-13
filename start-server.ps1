param(
    [int]$Port = 8090
)

$Root = $PSScriptRoot
$Prefix = "http://localhost:$Port/"

$MimeTypes = @{
    '.html'        = 'text/html; charset=utf-8'
    '.js'          = 'application/javascript; charset=utf-8'
    '.mjs'         = 'application/javascript; charset=utf-8'
    '.wasm'        = 'application/wasm'
    '.ort'         = 'application/octet-stream'
    '.css'         = 'text/css; charset=utf-8'
    '.json'        = 'application/json; charset=utf-8'
    '.webmanifest' = 'application/manifest+json; charset=utf-8'
    '.svg'         = 'image/svg+xml'
    '.png'         = 'image/png'
    '.jpg'         = 'image/jpeg'
    '.ico'         = 'image/x-icon'
}

$script:JobCacheDate = ''
$script:JobCacheItems = @()

function Get-LiveIndianJobs([string]$Query) {
    $ProgressPreference = 'SilentlyContinue'
    [Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12
    $today = (Get-Date).ToString('yyyy-MM-dd')

    if ([string]::IsNullOrWhiteSpace($Query) -and $script:JobCacheDate -eq $today -and $script:JobCacheItems.Count -gt 0) {
        return $script:JobCacheItems
    }

    $items = New-Object System.Collections.ArrayList
    try {
        $raw = (Invoke-WebRequest -Uri 'https://www.indgovtjobs.in/feeds/posts/default?alt=json&max-results=25' -UseBasicParsing -TimeoutSec 9 -UserAgent 'Mozilla/5.0').Content
        $j = $raw | ConvertFrom-Json
        foreach ($e in $j.feed.entry) {
            $title = [string]$e.title.'$t'
            $html  = [string]$e.content.'$t'
            if ([string]::IsNullOrWhiteSpace($title)) { continue }
            $postUrl = ($e.link | Where-Object { $_.rel -eq 'alternate' } | Select-Object -First 1 -ExpandProperty href)

            $lastDate = ''
            if ($title -match 'Last\s+Date\s*[:\-]?\s*([0-9]{1,2}[-/][0-9]{1,2}[-/][0-9]{2,4}|[0-9]{1,2}\s+[A-Za-z]+\s+[0-9]{4})') { $lastDate = $Matches[1] }
            elseif ($html -match 'Last\s+Date[^0-9]{0,25}([0-9]{1,2}[./-][0-9]{1,2}[./-][0-9]{2,4}|[0-9]{1,2}(?:st|nd|rd|th)?\s+[A-Za-z]+\s+[0-9]{4})') { $lastDate = $Matches[1] }
            elseif ($html -match '"validThrough"\s*:\s*"([0-9]{4}-[0-9]{2}-[0-9]{2})"') { $lastDate = $Matches[1] }

            $org = if ($html -match '"hiringOrganization"\s*:\s*\{[^}]*"name"\s*:\s*"([^"]+)"') { $Matches[1] } else { '' }
            $vac = if ($title -match '(\d[\d,]*)\s*(?:\+?\s*)?(?:Posts?|Vacancies)') { "$($Matches[1]) Posts" } else { '' }

            $allLinks = [regex]::Matches($html, 'https?://[^\s"''<>]+') | ForEach-Object { $_.Value } | Select-Object -Unique
            $officials = $allLinks | Where-Object { $_ -notmatch 'indgovtjobs|freejobalert|schema\.org|blogger|googleusercontent|facebook|twitter|instagram|youtube|whatsapp|t\.me|telegram|w3\.org|drive\.google\.com' }
            $applyUrl = ($officials | Where-Object { $_ -match 'apply|rec|career|rect|nic\.in|gov\.in' } | Select-Object -First 1)
            if (-not $applyUrl) { $applyUrl = ($officials | Select-Object -First 1) }

            $clean = (($html -replace '<script[\s\S]*?</script>', ' ') -replace '<style[\s\S]*?</style>', ' ') -replace '<[^>]+>', ' '
            $clean = ([System.Net.WebUtility]::HtmlDecode($clean) -replace '\s+', ' ').Trim()
            if ($clean.Length -gt 210) { $clean = $clean.Substring(0, 210) + '...' }

            [void]$items.Add(@{
                title     = $title
                org       = $org
                vacancies = $vac
                lastDate  = if ($lastDate) { $lastDate } else { 'Check Notice' }
                applyUrl  = [string]$applyUrl
                link      = if ($applyUrl) { [string]$applyUrl } else { [string]$postUrl }
                sourceUrl = [string]$postUrl
                details   = $clean
                source    = 'IndGovtJobs Live'
                pubDate   = $today
            })
        }
    } catch { }

    if ([string]::IsNullOrWhiteSpace($Query) -and $items.Count -gt 0) {
        $script:JobCacheDate = $today
        $script:JobCacheItems = $items
        return $items
    }

    if (-not [string]::IsNullOrWhiteSpace($Query)) {
        $qLow = $Query.ToLowerInvariant()
        $toks = $qLow.Split(@(' '), [System.StringSplitOptions]::RemoveEmptyEntries)
        $filtered = New-Object System.Collections.ArrayList
        foreach ($it in $items) {
            $hay = ($it.title + ' ' + $it.org + ' ' + $it.details).ToLowerInvariant()
            $ok = $true
            foreach ($tk in $toks) {
                if ($tk.Length -gt 2 -and $tk -ne '2026' -and $tk -ne 'jobs' -and -not $hay.Contains($tk)) { $ok = $false; break }
            }
            if ($ok) { [void]$filtered.Add($it) }
        }
        if ($filtered.Count -lt 3) {
            try {
                $rssUrl = 'https://news.google.com/rss/search?q=' + [Uri]::EscapeDataString("$Query recruitment last date apply official website India") + '&hl=en-IN&gl=IN&ceid=IN:en'
                $xmlText = (Invoke-WebRequest -Uri $rssUrl -UseBasicParsing -TimeoutSec 8 -UserAgent 'Mozilla/5.0').Content
                [xml]$xml = $xmlText
                foreach ($n in ($xml.rss.channel.item | Select-Object -First 15)) {
                    $t = [string]$n.title
                    $l = [string]$n.link
                    $pd = [string]$n.pubDate
                    $s = if ($n.source.'#text') { [string]$n.source.'#text' } else { 'Job Alert' }
                    if ([string]::IsNullOrWhiteSpace($t)) { continue }
                    [void]$filtered.Add(@{
                        title = $t; org = $s; vacancies = ''; lastDate = 'Check Notice'
                        applyUrl = $l; link = $l; sourceUrl = $l; details = $t
                        source = $s; pubDate = if ($pd.Length -gt 16) { $pd.Substring(0, 16) } else { $pd }
                    })
                }
            } catch { }
        }
        return $filtered
    }
    return $items
}

$listener = New-Object System.Net.HttpListener
$listener.Prefixes.Add($Prefix)
$listener.Start()
Write-Host "Cyber Cafe Studio running at $Prefix (serving $Root)"

try {
    while ($listener.IsListening) {
        $ctx = $listener.GetContext()
        $req = $ctx.Request
        $res = $ctx.Response

        $absPath = $req.Url.AbsolutePath.TrimStart('/')
        if ($absPath -eq 'api/jobs/daily' -or $absPath -eq 'api/jobs/search') {
            $q = [string]$req.QueryString['q']
            $list = Get-LiveIndianJobs $q
            $payload = @{
                ok        = $true
                date      = (Get-Date).ToString('yyyy-MM-dd')
                fetchedAt = (Get-Date).ToUniversalTime().ToString('o')
                items     = $list
            } | ConvertTo-Json -Depth 4
            $buf = [System.Text.Encoding]::UTF8.GetBytes($payload)
            $res.ContentType = 'application/json; charset=utf-8'
            $res.AddHeader('Cache-Control', 'no-store')
            $res.ContentLength64 = $buf.Length
            try { $res.OutputStream.Write($buf, 0, $buf.Length) } catch {}
            try { $res.Close() } catch {}
            continue
        }

        $relPath = if ([string]::IsNullOrWhiteSpace($absPath)) { 'index.html' } else { $absPath }
        $isAllowedWebAsset = $relPath -match '^(index\.html|manifest\.webmanifest|sw\.js|(assets|styles|src|vendor)/[^?]+)$'
        $relPath = $relPath -replace '/', [System.IO.Path]::DirectorySeparatorChar
        $rootPrefix = [System.IO.Path]::GetFullPath($Root).TrimEnd([System.IO.Path]::DirectorySeparatorChar) + [System.IO.Path]::DirectorySeparatorChar
        $fullPath = [System.IO.Path]::GetFullPath((Join-Path $rootPrefix $relPath))

        if (-not $isAllowedWebAsset -or -not $fullPath.StartsWith($rootPrefix, [System.StringComparison]::OrdinalIgnoreCase) -or -not (Test-Path $fullPath -PathType Leaf)) {
            $res.StatusCode = 404
            $buf = [System.Text.Encoding]::UTF8.GetBytes('Not Found')
            $res.OutputStream.Write($buf, 0, $buf.Length)
            $res.Close()
            continue
        }

        $ext = [System.IO.Path]::GetExtension($fullPath).ToLowerInvariant()
        $res.ContentType = if ($MimeTypes.ContainsKey($ext)) { $MimeTypes[$ext] } else { 'application/octet-stream' }
        $res.AddHeader('Cache-Control', 'no-store')
        $bytes = [System.IO.File]::ReadAllBytes($fullPath)
        $res.ContentLength64 = $bytes.Length
        try {
            if ($req.HttpMethod -ne 'HEAD') {
                $res.OutputStream.Write($bytes, 0, $bytes.Length)
            }
        } catch {
        } finally {
            try { $res.Close() } catch {}
        }
    }
} finally {
    $listener.Stop()
}
