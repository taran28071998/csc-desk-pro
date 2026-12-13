using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.Drawing;
using System.IO;
using System.IO.Compression;
using System.Net;
using System.Net.Sockets;
using System.Reflection;
using System.Text;
using System.Text.RegularExpressions;
using System.Threading;
using System.Web.Script.Serialization;
using System.Windows.Forms;
using System.Xml;

namespace CyberCafeStudio {
  internal static class Program {
    private static readonly JavaScriptSerializer Json = new JavaScriptSerializer { MaxJsonLength = 16777216 };
    private static AccessDb _db;
    private static LicenseStatus _lic;
    private static int _port;
    private static HttpListener _listener;
    private static Dictionary<string, byte[]> _ramAssets;
    private static string _wwwDir;
    private static volatile bool _running = true;

    private static readonly string LogDir = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), "CSCDeskPro", "Logs");
    private static readonly string LogFile = Path.Combine(LogDir, "app.log");
    private const string AppVersion = "1.2.0";

    private static void WriteLog(string level, string message) {
      try {
        Directory.CreateDirectory(LogDir);
        if (File.Exists(LogFile) && new FileInfo(LogFile).Length > 524288) {
          string prev = LogFile + ".prev";
          if (File.Exists(prev)) File.Delete(prev);
          File.Move(LogFile, prev);
        }
        File.AppendAllText(LogFile, DateTime.Now.ToString("yyyy-MM-dd HH:mm:ss") + " [" + level + "] " + message + Environment.NewLine, Encoding.UTF8);
      } catch { }
    }

    [STAThread]
    static void Main(string[] args) {
      Application.EnableVisualStyles();
      Application.SetCompatibleTextRenderingDefault(false);
      Application.SetUnhandledExceptionMode(UnhandledExceptionMode.CatchException);
      Application.ThreadException += (s, exArgs) => {
        WriteLog("UI-ERROR", Convert.ToString(exArgs.Exception));
        MessageBox.Show("An unexpected UI error occurred (logged for support).\n\nSupport: M. 9803721979\n" + exArgs.Exception.Message, "CSC Desk Pro", MessageBoxButtons.OK, MessageBoxIcon.Warning);
      };
      AppDomain.CurrentDomain.UnhandledException += (s, exArgs) => {
        WriteLog("FATAL", Convert.ToString(exArgs.ExceptionObject));
      };

      bool createdNew;
      using (var mutex = new Mutex(true, @"Global\CSCDeskProMutex_v1", out createdNew)) {
        if (!createdNew) {
          try {
            using (var wake = EventWaitHandle.OpenExisting(@"Global\CSCDeskProWake_v1")) {
              wake.Set();
            }
          } catch {
            MessageBox.Show("CSC Desk Pro is already running in the system tray.", "CSC Desk Pro", MessageBoxButtons.OK, MessageBoxIcon.Information);
          }
          return;
        }

        WriteLog("INFO", "Starting CSC Desk Pro v" + AppVersion);
        EventWaitHandle wakeHandle = null;
        try {
          wakeHandle = new EventWaitHandle(false, EventResetMode.AutoReset, @"Global\CSCDeskProWake_v1");
          var wakeThread = new Thread(() => {
            while (_running) {
              try {
                if (wakeHandle.WaitOne(800)) {
                  LaunchAppWindow();
                }
              } catch { break; }
            }
          }) { IsBackground = true };
          wakeThread.Start();
        } catch { }

        _wwwDir = Path.Combine(AppDomain.CurrentDomain.BaseDirectory, "www");
        LoadRamBundle();
        if ((_ramAssets == null || _ramAssets.Count == 0) && !Directory.Exists(_wwwDir)) {
          MessageBox.Show("Application package missing. Please reinstall CSC Desk Pro.\n\n© Intellectual Technology (intellectualtechnology.in)", "CSC Desk Pro", MessageBoxButtons.OK, MessageBoxIcon.Error);
          return;
        }

        try {
          _db = new AccessDb(AccessDb.ResolveDefaultDbPath());
        } catch (Exception ex) {
          MessageBox.Show("Could not initialize Microsoft Access database:\n" + ex.Message, "Database Error", MessageBoxButtons.OK, MessageBoxIcon.Error);
          return;
        }

        _lic = LicenseCrypto.LoadAndVerifyStored(_db);
        if (!_lic.valid) {
          using (var dlg = new ActivationForm(_db, _lic)) {
            if (dlg.ShowDialog() != DialogResult.OK || dlg.ActivatedStatus == null || !dlg.ActivatedStatus.valid) {
              return;
            }
            _lic = dlg.ActivatedStatus;
          }
        }

        try {
          var existing = _db.GetShopSettingsDict();
          if ((!existing.ContainsKey("shopName") || string.IsNullOrWhiteSpace(Convert.ToString(existing["shopName"])))
              && !string.IsNullOrWhiteSpace(_lic.shopName)) {
            existing["shopName"] = _lic.shopName;
            existing["upiName"] = _lic.shopName;
            _db.SaveShopSettingsDict(existing);
          }
        } catch { }

        _port = FindFreeTcpPort();
        StartHttpServer();
        LaunchAppWindow();
        RunTrayLoop();
        if (wakeHandle != null) { try { wakeHandle.Dispose(); } catch { } }
      }
    }

    private static void LoadRamBundle() {
      try {
        using (Stream s = Assembly.GetExecutingAssembly().GetManifestResourceStream("www.zip")) {
          if (s == null) return;
          var map = new Dictionary<string, byte[]>(StringComparer.OrdinalIgnoreCase);
          using (var zip = new ZipArchive(s, ZipArchiveMode.Read)) {
            foreach (var entry in zip.Entries) {
              if (string.IsNullOrEmpty(entry.Name)) continue;
              string key = entry.FullName.Replace('\\', '/').TrimStart('/');
              using (var es = entry.Open())
              using (var ms = new MemoryStream()) {
                es.CopyTo(ms);
                map[key] = ms.ToArray();
              }
            }
          }
          _ramAssets = map;
        }
      } catch { }
    }

    private static int FindFreeTcpPort() {
      var l = new TcpListener(IPAddress.Loopback, 0);
      l.Start();
      int port = ((IPEndPoint)l.LocalEndpoint).Port;
      l.Stop();
      return port;
    }

    private static void StartHttpServer() {
      _listener = new HttpListener();
      _listener.Prefixes.Add("http://127.0.0.1:" + _port + "/");
      _listener.Start();
      var th = new Thread(AcceptLoop) { IsBackground = true };
      th.Start();
    }

    private static void AcceptLoop() {
      while (_running && _listener.IsListening) {
        try {
          var ctx = _listener.GetContext();
          ThreadPool.QueueUserWorkItem(_ => HandleRequest(ctx));
        } catch {
          if (!_running) break;
        }
      }
    }

    private static bool IsTrustedLoopbackRequest(HttpListenerContext ctx) {
      string host = ctx.Request.Headers["Host"] ?? "";
      if (!string.Equals(host, "127.0.0.1:" + _port, StringComparison.OrdinalIgnoreCase)) {
        return false; // Block DNS rebinding attempts
      }
      string origin = ctx.Request.Headers["Origin"];
      if (!string.IsNullOrEmpty(origin) &&
          !string.Equals(origin, "http://127.0.0.1:" + _port, StringComparison.OrdinalIgnoreCase)) {
        return false; // Block cross-origin browser requests
      }
      string secFetch = ctx.Request.Headers["Sec-Fetch-Site"];
      if (string.Equals(secFetch, "cross-site", StringComparison.OrdinalIgnoreCase)) {
        return false; // Block cross-site form/CSRF requests
      }
      return true;
    }

    private static void ApplySecurityHeaders(HttpListenerResponse resp) {
      resp.AddHeader("X-Content-Type-Options", "nosniff");
      resp.AddHeader("X-Frame-Options", "DENY");
      resp.AddHeader("Referrer-Policy", "no-referrer");
      resp.AddHeader("Cache-Control", "no-store");
      resp.AddHeader("Content-Security-Policy",
        "default-src 'self' blob: data:; " +
        "script-src 'self' https://cdn.jsdelivr.net 'wasm-unsafe-eval'; " +
        "worker-src 'self' blob:; " +
        "style-src 'self' 'unsafe-inline'; " +
        "img-src 'self' data: blob:; " +
        "connect-src 'self' https://cdn.jsdelivr.net data: blob:; " +
        "object-src 'none'; frame-ancestors 'none'; base-uri 'self'");
    }

    private static void HandleRequest(HttpListenerContext ctx) {
      try {
        if (!IsTrustedLoopbackRequest(ctx)) {
          ctx.Response.StatusCode = 403;
          ctx.Response.Close();
          return;
        }

        string path = (ctx.Request.Url.AbsolutePath ?? "/").TrimStart('/');
        if (path.StartsWith("api/")) {
          HandleApi(ctx, path);
          return;
        }

        if (string.IsNullOrEmpty(path)) path = "index.html";
        byte[] data = null;
        if (_ramAssets != null && _ramAssets.TryGetValue(path, out data)) {
          // Served directly from encrypted/packed RAM resource bundle
        } else if (!string.IsNullOrEmpty(_wwwDir) && Directory.Exists(_wwwDir) &&
            Regex.IsMatch(path, @"^(index\.html|manifest\.webmanifest|sw\.js|(assets|styles|src|vendor)/.+)$", RegexOptions.IgnoreCase)) {
          string wwwRoot = Path.GetFullPath(_wwwDir).TrimEnd(Path.DirectorySeparatorChar) + Path.DirectorySeparatorChar;
          string safeRel = path.Replace('/', Path.DirectorySeparatorChar);
          string full = Path.GetFullPath(Path.Combine(wwwRoot, safeRel));
          if (full.StartsWith(wwwRoot, StringComparison.OrdinalIgnoreCase) && File.Exists(full)) {
            data = File.ReadAllBytes(full);
          }
        }

        if (data == null) {
          ctx.Response.StatusCode = 404;
          ctx.Response.Close();
          return;
        }

        ctx.Response.ContentType = GetMime(path);
        ctx.Response.ContentLength64 = data.Length;
        ApplySecurityHeaders(ctx.Response);
        ctx.Response.OutputStream.Write(data, 0, data.Length);
        ctx.Response.Close();
      } catch {
        try { ctx.Response.StatusCode = 500; ctx.Response.Close(); } catch { }
      }
    }

    private static void HandleApi(HttpListenerContext ctx, string path) {
      // Live runtime license & anti-tamper re-verification on every API call
      if (path != "api/license/status" && path != "api/license/activate") {
        var liveCheck = LicenseCrypto.LoadAndVerifyStored(_db);
        if (!liveCheck.valid) {
          _lic = liveCheck;
          WriteJson(ctx, 403, new { error = liveCheck.error ?? "Software license invalid or tampered." });
          return;
        }
        _lic = liveCheck;
      }

      string method = ctx.Request.HttpMethod.ToUpperInvariant();
      if (path == "api/db/bootstrap" && method == "GET") {
        WriteJson(ctx, 200, new {
          desktop = true,
          appVersion = AppVersion,
          engine = "Microsoft Access (.mdb)",
          dbPath = _db.DbPath,
          logDir = LogDir,
          settings = _db.GetShopSettingsDict(),
          recentBills = _db.GetRecentInvoices(200),
          savedTemplates = _db.GetResumeTemplates(),
          customers = _db.GetCustomerProfiles(),
          license = _lic
        });
        return;
      }

      if (path == "api/system/open-logs" && method == "POST") {
        try {
          Directory.CreateDirectory(LogDir);
          Process.Start("explorer.exe", "\"" + LogDir + "\"");
        } catch { }
        WriteJson(ctx, 200, new { ok = true, logDir = LogDir });
        return;
      }

      if (path == "api/db/settings" && method == "POST") {
        var dict = ReadBodyDict(ctx);
        // Permanently lock Shop Name to the activated License Shop Name
        if (dict != null && !string.IsNullOrWhiteSpace(_lic.shopName)) {
          dict["shopName"] = _lic.shopName;
        }
        _db.SaveShopSettingsDict(dict);
        WriteJson(ctx, 200, new { ok = true, shopName = _lic.shopName });
        return;
      }

      if (path == "api/db/invoice" && method == "POST") {
        var dict = ReadBodyDict(ctx);
        _db.UpsertInvoice(dict);
        WriteJson(ctx, 200, new { ok = true });
        return;
      }

      if (path == "api/db/template" && method == "POST") {
        var dict = ReadBodyDict(ctx);
        _db.SaveResumeTemplate(dict);
        WriteJson(ctx, 200, new { ok = true, savedTemplates = _db.GetResumeTemplates() });
        return;
      }

      if (path == "api/db/template/delete" && method == "POST") {
        var dict = ReadBodyDict(ctx);
        string id = dict != null && dict.ContainsKey("id") ? Convert.ToString(dict["id"]) : "";
        _db.DeleteResumeTemplate(id);
        WriteJson(ctx, 200, new { ok = true, savedTemplates = _db.GetResumeTemplates() });
        return;
      }

      if (path == "api/db/customer" && method == "POST") {
        var dict = ReadBodyDict(ctx);
        _db.SaveCustomerProfile(dict);
        WriteJson(ctx, 200, new { ok = true, customers = _db.GetCustomerProfiles() });
        return;
      }

      if (path == "api/db/customer/delete" && method == "POST") {
        var dict = ReadBodyDict(ctx);
        string id = dict != null && dict.ContainsKey("id") ? Convert.ToString(dict["id"]) : "";
        _db.DeleteCustomerProfile(id);
        WriteJson(ctx, 200, new { ok = true, customers = _db.GetCustomerProfiles() });
        return;
      }

      if (path == "api/db/backup-mdb" && method == "GET") {
        byte[] mdbBytes = File.ReadAllBytes(_db.DbPath);
        ctx.Response.StatusCode = 200;
        ctx.Response.ContentType = "application/x-msaccess";
        ctx.Response.AddHeader("Content-Disposition", "attachment; filename=\"CSCDeskPro-Backup.mdb\"");
        ApplySecurityHeaders(ctx.Response);
        ctx.Response.ContentLength64 = mdbBytes.Length;
        ctx.Response.OutputStream.Write(mdbBytes, 0, mdbBytes.Length);
        ctx.Response.Close();
        return;
      }

      if (path == "api/db/open-folder" && method == "POST") {
        try { Process.Start("explorer.exe", "/select,\"" + _db.DbPath + "\""); } catch { }
        WriteJson(ctx, 200, new { ok = true });
        return;
      }

      if (path == "api/db/select-location" && method == "POST") {
        string chosenFolder = null;
        var t = new Thread(() => {
          using (var fbd = new FolderBrowserDialog {
            Description = "Select folder to store/attach CSC Desk Pro MS Access Database (e.g. D:\\CSCDeskPro_DB):",
            SelectedPath = Path.GetDirectoryName(_db.DbPath)
          }) {
            if (fbd.ShowDialog() == DialogResult.OK) chosenFolder = fbd.SelectedPath;
          }
        });
        t.SetApartmentState(ApartmentState.STA);
        t.Start();
        t.Join();

        if (string.IsNullOrEmpty(chosenFolder)) {
          WriteJson(ctx, 200, new { ok = false, cancelled = true, dbPath = _db.DbPath });
          return;
        }

        bool attachedExisting = _db.SwitchDatabaseFolder(chosenFolder);
        WriteJson(ctx, 200, new {
          ok = true,
          attachedExisting = attachedExisting,
          dbPath = _db.DbPath,
          settings = _db.GetShopSettingsDict(),
          recentBills = _db.GetRecentInvoices(200),
          savedTemplates = _db.GetResumeTemplates(),
          customers = _db.GetCustomerProfiles()
        });
        return;
      }

      if (path == "api/db/restore-mdb" && method == "POST") {
        if (ctx.Request.ContentLength64 > 64L * 1024 * 1024) {
          WriteJson(ctx, 413, new { error = "Database backup exceeds 64 MB safety limit." });
          return;
        }
        using (var ms = new MemoryStream()) {
          ctx.Request.InputStream.CopyTo(ms);
          _db.ReplaceDatabaseBytes(ms.ToArray());
        }
        WriteJson(ctx, 200, new {
          ok = true,
          dbPath = _db.DbPath,
          settings = _db.GetShopSettingsDict(),
          recentBills = _db.GetRecentInvoices(200),
          savedTemplates = _db.GetResumeTemplates(),
          customers = _db.GetCustomerProfiles()
        });
        return;
      }

      if (path == "api/license/status" && method == "GET") {
        WriteJson(ctx, 200, _lic);
        return;
      }

      if (path == "api/license/activate" && method == "POST") {
        var dict = ReadBodyDict(ctx);
        string token = dict != null && dict.ContainsKey("key") ? Convert.ToString(dict["key"]) : "";
        var res = LicenseCrypto.SaveIfValid(token, _db);
        if (res.valid) _lic = res;
        WriteJson(ctx, res.valid ? 200 : 400, res);
        return;
      }

      if ((path == "api/jobs/daily" || path == "api/jobs/search") && method == "GET") {
        string q = (ctx.Request.QueryString["q"] ?? "").Trim();
        if (q.Length > 120) q = q.Substring(0, 120);
        try {
          var list = FetchLiveIndianJobs(q);
          WriteJson(ctx, 200, new { ok = true, date = DateTime.Now.ToString("yyyy-MM-dd"), fetchedAt = DateTime.UtcNow.ToString("o"), items = list });
        } catch (Exception ex) {
          WriteJson(ctx, 502, new { ok = false, error = ex.Message, items = new object[0] });
        }
        return;
      }

      WriteJson(ctx, 404, new { error = "Unknown API endpoint" });
    }

    private static List<Dictionary<string, string>> _dailyJobsCache = null;
    private static string _dailyJobsCacheDate = "";

    private static string HttpGetUtf8(string url, int timeoutMs) {
      ServicePointManager.SecurityProtocol = (SecurityProtocolType)3072 | SecurityProtocolType.Tls12;
      var req = (HttpWebRequest)WebRequest.Create(url);
      req.Timeout = timeoutMs;
      req.UserAgent = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) CSCDeskPro/1.2";
      using (var resp = req.GetResponse())
      using (var sr = new StreamReader(resp.GetResponseStream(), Encoding.UTF8)) {
        return sr.ReadToEnd();
      }
    }

    private static List<Dictionary<string, string>> FetchLiveIndianJobs(string query) {
      string today = DateTime.Now.ToString("yyyy-MM-dd");
      if (string.IsNullOrWhiteSpace(query) && _dailyJobsCache != null && _dailyJobsCacheDate == today) {
        return _dailyJobsCache;
      }

      var items = new List<Dictionary<string, string>>();
      try {
        string rawJson = HttpGetUtf8("https://www.indgovtjobs.in/feeds/posts/default?alt=json&max-results=25", 9000);
        var root = Json.DeserializeObject(rawJson) as Dictionary<string, object>;
        var feed = root != null && root.ContainsKey("feed") ? root["feed"] as Dictionary<string, object> : null;
        var entries = feed != null && feed.ContainsKey("entry") ? feed["entry"] as System.Collections.IEnumerable : null;
        if (entries != null) {
          foreach (object entryObj in entries) {
            var entry = entryObj as Dictionary<string, object>;
            if (entry == null) continue;
            var titleObj = entry.ContainsKey("title") ? entry["title"] as Dictionary<string, object> : null;
            var contentObj = entry.ContainsKey("content") ? entry["content"] as Dictionary<string, object> : null;
            string title = titleObj != null && titleObj.ContainsKey("$t") ? Convert.ToString(titleObj["$t"]) : "";
            string html = contentObj != null && contentObj.ContainsKey("$t") ? Convert.ToString(contentObj["$t"]) : "";
            if (string.IsNullOrWhiteSpace(title)) continue;

            string postUrl = "";
            var links = entry.ContainsKey("link") ? entry["link"] as System.Collections.IEnumerable : null;
            if (links != null) {
              foreach (object lo in links) {
                var ld = lo as Dictionary<string, object>;
                if (ld != null && ld.ContainsKey("rel") && Convert.ToString(ld["rel"]) == "alternate" && ld.ContainsKey("href")) {
                  postUrl = Convert.ToString(ld["href"]);
                  break;
                }
              }
            }

            string lastDate = "";
            var mTitleDt = Regex.Match(title, @"Last\s+Date\s*[:\-]?\s*([0-9]{1,2}[-/][0-9]{1,2}[-/][0-9]{2,4}|[0-9]{1,2}\s+[A-Za-z]+\s+[0-9]{4})", RegexOptions.IgnoreCase);
            if (mTitleDt.Success) lastDate = mTitleDt.Groups[1].Value;
            if (string.IsNullOrEmpty(lastDate)) {
              var mHtmlDt = Regex.Match(html, @"Last\s+Date[^0-9]{0,25}([0-9]{1,2}[./-][0-9]{1,2}[./-][0-9]{2,4}|[0-9]{1,2}(?:st|nd|rd|th)?\s+[A-Za-z]+\s+[0-9]{4})", RegexOptions.IgnoreCase);
              if (mHtmlDt.Success) lastDate = mHtmlDt.Groups[1].Value;
            }
            if (string.IsNullOrEmpty(lastDate)) {
              var mValid = Regex.Match(html, @"""validThrough""\s*:\s*""([0-9]{4}-[0-9]{2}-[0-9]{2})""");
              if (mValid.Success) lastDate = mValid.Groups[1].Value;
            }

            string org = "";
            var mOrg = Regex.Match(html, @"""hiringOrganization""\s*:\s*\{[^}]*""name""\s*:\s*""([^""]+)""");
            if (mOrg.Success) org = mOrg.Groups[1].Value;

            string vacancies = "";
            var mVac = Regex.Match(title, @"(\d[\d,]*)\s*(?:\+?\s*)?(?:Posts?|Vacancies)", RegexOptions.IgnoreCase);
            if (mVac.Success) vacancies = mVac.Groups[1].Value + " Posts";

            string applyUrl = "";
            string fallbackUrl = "";
            foreach (Match lm in Regex.Matches(html, @"https?://[^\s""'<>]+")) {
              string u = lm.Value;
              if (Regex.IsMatch(u, @"indgovtjobs|freejobalert|schema\.org|blogger|googleusercontent|facebook|twitter|instagram|youtube|whatsapp|t\.me|telegram|w3\.org|drive\.google\.com", RegexOptions.IgnoreCase)) continue;
              if (string.IsNullOrEmpty(fallbackUrl)) fallbackUrl = u;
              if (Regex.IsMatch(u, @"apply|rec|career|rect|nic\.in|gov\.in", RegexOptions.IgnoreCase)) { applyUrl = u; break; }
            }
            if (string.IsNullOrEmpty(applyUrl)) applyUrl = fallbackUrl;

            string clean = Regex.Replace(html, @"<script[\s\S]*?</script>|<style[\s\S]*?</style>|<[^>]+>", " ");
            clean = Regex.Replace(WebUtility.HtmlDecode(clean), @"\s+", " ").Trim();
            if (clean.Length > 210) clean = clean.Substring(0, 210) + "...";

            items.Add(new Dictionary<string, string> {
              { "title", title },
              { "org", org },
              { "vacancies", vacancies },
              { "lastDate", string.IsNullOrEmpty(lastDate) ? "Check Notice" : lastDate },
              { "applyUrl", applyUrl },
              { "link", applyUrl != "" ? applyUrl : postUrl },
              { "sourceUrl", postUrl },
              { "details", clean },
              { "source", "IndGovtJobs Live" },
              { "pubDate", today }
            });
          }
        }
      } catch { }

      if (string.IsNullOrWhiteSpace(query) && items.Count > 0) {
        _dailyJobsCache = items;
        _dailyJobsCacheDate = today;
        return items;
      }

      if (!string.IsNullOrWhiteSpace(query)) {
        string ql = query.ToLowerInvariant();
        var filtered = new List<Dictionary<string, string>>();
        foreach (var it in items) {
          string hay = (it["title"] + " " + it["org"] + " " + it["details"]).ToLowerInvariant();
          bool match = true;
          foreach (string tok in ql.Split(new[] { ' ' }, StringSplitOptions.RemoveEmptyEntries)) {
            if (tok.Length > 2 && tok != "2026" && tok != "jobs" && !hay.Contains(tok)) { match = false; break; }
          }
          if (match) filtered.Add(it);
        }
        if (filtered.Count >= 3) return filtered;

        // Supplement with live Google News RSS for query
        try {
          string rssUrl = "https://news.google.com/rss/search?q=" + Uri.EscapeDataString(query + " recruitment last date apply official website India") + "&hl=en-IN&gl=IN&ceid=IN:en";
          string xmlStr = HttpGetUtf8(rssUrl, 8000);
          var doc = new XmlDocument { XmlResolver = null };
          doc.LoadXml(xmlStr);
          var nodes = doc.SelectNodes("//item");
          if (nodes != null) {
            foreach (XmlNode n in nodes) {
              if (filtered.Count >= 18) break;
              string t = n["title"] != null ? n["title"].InnerText : "";
              string l = n["link"] != null ? n["link"].InnerText : "";
              string pd = n["pubDate"] != null ? n["pubDate"].InnerText : "";
              string s = n["source"] != null ? n["source"].InnerText : "Job Alert";
              if (string.IsNullOrWhiteSpace(t)) continue;
              filtered.Add(new Dictionary<string, string> {
                { "title", t },
                { "org", s },
                { "vacancies", "" },
                { "lastDate", "Check Notice" },
                { "applyUrl", l },
                { "link", l },
                { "sourceUrl", l },
                { "details", t },
                { "source", s },
                { "pubDate", pd.Length > 16 ? pd.Substring(0, 16) : pd }
              });
            }
          }
        } catch { }
        return filtered;
      }
      return items;
    }

    private static Dictionary<string, object> ReadBodyDict(HttpListenerContext ctx) {
      if (ctx.Request.ContentLength64 > 4L * 1024 * 1024) {
        throw new InvalidOperationException("Request payload too large.");
      }
      using (var sr = new StreamReader(ctx.Request.InputStream, Encoding.UTF8)) {
        string raw = sr.ReadToEnd();
        return string.IsNullOrWhiteSpace(raw) ? null : Json.Deserialize<Dictionary<string, object>>(raw);
      }
    }

    private static void WriteJson(HttpListenerContext ctx, int status, object obj) {
      byte[] bytes = Encoding.UTF8.GetBytes(Json.Serialize(obj));
      ctx.Response.StatusCode = status;
      ctx.Response.ContentType = "application/json; charset=utf-8";
      ApplySecurityHeaders(ctx.Response);
      ctx.Response.ContentLength64 = bytes.Length;
      ctx.Response.OutputStream.Write(bytes, 0, bytes.Length);
      ctx.Response.Close();
    }

    private static string GetMime(string path) {
      string ext = Path.GetExtension(path).ToLowerInvariant();
      switch (ext) {
        case ".html": return "text/html; charset=utf-8";
        case ".js": case ".mjs": return "application/javascript; charset=utf-8";
        case ".css": return "text/css; charset=utf-8";
        case ".json": case ".webmanifest": return "application/json; charset=utf-8";
        case ".svg": return "image/svg+xml";
        case ".png": return "image/png";
        case ".jpg": case ".jpeg": return "image/jpeg";
        case ".wasm": return "application/wasm";
        case ".onnx": case ".ort": return "application/octet-stream";
        default: return "application/octet-stream";
      }
    }

    private static string FindEdgePath() {
      string[] candidates = new[] {
        @"C:\Program Files (x86)\Microsoft\Edge\Application\msedge.exe",
        @"C:\Program Files\Microsoft\Edge\Application\msedge.exe"
      };
      foreach (string p in candidates) if (File.Exists(p)) return p;
      return null;
    }

    private static Process _uiProc;
    private static void LaunchAppWindow() {
      string url = "http://127.0.0.1:" + _port + "/";
      string edge = FindEdgePath();
      if (!string.IsNullOrEmpty(edge)) {
        string prof = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), "CSCDeskPro", "WebProfile");
        if (!Directory.Exists(prof)) Directory.CreateDirectory(prof);
        var psi = new ProcessStartInfo(edge,
          "--app=\"" + url + "\" --user-data-dir=\"" + prof + "\" --window-size=1360,860 --no-first-run") {
          UseShellExecute = false
        };
        _uiProc = Process.Start(psi);
      } else {
        Process.Start(new ProcessStartInfo(url) { UseShellExecute = true });
      }
    }

    private static void RunTrayLoop() {
      Icon appIco = SystemIcons.Application;
      try { appIco = Icon.ExtractAssociatedIcon(Application.ExecutablePath) ?? SystemIcons.Application; } catch { }

      var menu = new ContextMenuStrip();
      menu.Items.Add("Open CSC Desk Pro", null, (s, e) => LaunchAppWindow());
      menu.Items.Add("Open MS Access DB Folder", null, (s, e) => {
        try { Process.Start("explorer.exe", "/select,\"" + _db.DbPath + "\""); } catch { }
      });
      menu.Items.Add("Open Logs Folder", null, (s, e) => {
        try { Directory.CreateDirectory(LogDir); Process.Start("explorer.exe", "\"" + LogDir + "\""); } catch { }
      });
      menu.Items.Add("About & License (" + _lic.plan + ")", null, (s, e) => {
        MessageBox.Show(
          "CSC Desk Pro v1.2.0 — Desktop Edition\n" +
          "© 2026 Intellectual Technology (intellectualtechnology.in). All Rights Reserved.\n" +
          "Support & Licensing: M. 9803721979\n\n" +
          "Shop: " + _lic.shopName + "\nPlan: " + _lic.plan + "\nValid till: " + _lic.expiresAt + "\nHardware ID: " + _lic.machineId + "\nDatabase: " + _db.DbPath,
          "About CSC Desk Pro", MessageBoxButtons.OK, MessageBoxIcon.Information);
      });
      menu.Items.Add(new ToolStripSeparator());
      menu.Items.Add("Exit Application", null, (s, e) => Application.Exit());

      using (var tray = new NotifyIcon {
        Icon = appIco,
        Visible = true,
        Text = "CSC Desk Pro (" + (_lic.shopName ?? "Licensed") + ")",
        ContextMenuStrip = menu
      }) {
        tray.DoubleClick += (s, e) => LaunchAppWindow();
        if (_uiProc != null) {
          _uiProc.EnableRaisingEvents = true;
          _uiProc.Exited += (s, e) => Application.Exit();
        }
        Application.Run();
      }

      _running = false;
      try { if (_listener != null) _listener.Stop(); } catch { }
    }
  }

  internal sealed class ActivationForm : Form {
    public LicenseStatus ActivatedStatus { get; private set; }
    private readonly AccessDb _db;
    private readonly TextBox _txtKey;
    private readonly Label _lblStatus;

    public ActivationForm(AccessDb db, LicenseStatus current) {
      _db = db;
      Text = "CSC Desk Pro — Software Activation";
      try { Icon = Icon.ExtractAssociatedIcon(Application.ExecutablePath); } catch { }
      ClientSize = new Size(576, 464);
      FormBorderStyle = FormBorderStyle.FixedDialog;
      MaximizeBox = false;
      StartPosition = FormStartPosition.CenterScreen;
      BackColor = Color.FromArgb(15, 23, 42);
      ForeColor = Color.White;
      Font = new Font("Segoe UI", 9.5f);

      PictureBox picLogo = null;
      try {
        using (Stream ls = Assembly.GetExecutingAssembly().GetManifestResourceStream("logo.png")) {
          if (ls != null) {
            picLogo = new PictureBox {
              Image = Image.FromStream(ls),
              SizeMode = PictureBoxSizeMode.Zoom,
              Location = new Point(22, 16),
              Size = new Size(54, 54)
            };
          }
        }
      } catch { }

      int hx = picLogo != null ? 88 : 22;
      var lblHead = new Label {
        Text = "Activate CSC Desk Pro",
        Location = new Point(hx, 15),
        Size = new Size(460, 26),
        Font = new Font("Segoe UI", 14f, FontStyle.Bold),
        ForeColor = Color.White
      };
      var lblPower = new Label {
        Text = "Intellectual Technology  ·  intellectualtechnology.in  ·  M. 9803721979",
        Location = new Point(hx, 44),
        Size = new Size(465, 20),
        Font = new Font("Segoe UI", 9f),
        ForeColor = Color.FromArgb(148, 163, 184)
      };

      var lblSub = new Label {
        Text = "Enter your Product Key (CCPROD1...) or load a .lic file. Activated software is locked to this computer.",
        Location = new Point(22, 80),
        Size = new Size(532, 22),
        ForeColor = Color.FromArgb(203, 213, 225)
      };

      var lblKeyTitle = new Label { Text = "Product Key (CCPROD1... / CCLIC1...):", Location = new Point(22, 114), AutoSize = true, Font = new Font("Segoe UI", 9.5f, FontStyle.Bold) };
      _txtKey = new TextBox {
        Multiline = true,
        ScrollBars = ScrollBars.Vertical,
        Location = new Point(22, 136),
        Size = new Size(532, 102),
        BackColor = Color.FromArgb(30, 41, 59),
        ForeColor = Color.White,
        BorderStyle = BorderStyle.FixedSingle,
        Font = new Font("Consolas", 8.5f)
      };

      var lblMidTitle = new Label { Text = "PC Hardware ID (Only needed if requested for machine-locked licensing):", Location = new Point(22, 248), AutoSize = true, ForeColor = Color.FromArgb(148, 163, 184), Font = new Font("Segoe UI", 8.5f) };
      var txtMid = new TextBox {
        Text = current.machineId,
        ReadOnly = true,
        Location = new Point(22, 268),
        Size = new Size(418, 25),
        BackColor = Color.FromArgb(30, 41, 59),
        ForeColor = Color.FromArgb(52, 211, 153),
        BorderStyle = BorderStyle.FixedSingle,
        Font = new Font("Consolas", 9.5f, FontStyle.Bold)
      };
      var btnCopy = new Button {
        Text = "Copy ID",
        Location = new Point(450, 267),
        Size = new Size(104, 26),
        FlatStyle = FlatStyle.Flat,
        BackColor = Color.FromArgb(51, 65, 85),
        ForeColor = Color.White
      };
      btnCopy.Click += (s, e) => {
        Clipboard.SetText(current.machineId);
        _lblStatus.Text = "Hardware ID copied.";
      };

      _lblStatus = new Label {
        Text = string.IsNullOrEmpty(current.error) ? "Paste your Product Key above and click Activate & Launch." : current.error,
        Location = new Point(22, 304),
        Size = new Size(532, 38),
        ForeColor = Color.FromArgb(251, 191, 36)
      };

      var btnLoadFile = new Button {
        Text = "Load .lic File...",
        Location = new Point(22, 354),
        Size = new Size(138, 36),
        FlatStyle = FlatStyle.Flat,
        BackColor = Color.FromArgb(51, 65, 85),
        ForeColor = Color.White
      };
      btnLoadFile.Click += (s, e) => {
        using (var ofd = new OpenFileDialog { Filter = "License Files (*.lic;*.txt)|*.lic;*.txt|All Files|*.*" }) {
          if (ofd.ShowDialog() == DialogResult.OK) _txtKey.Text = File.ReadAllText(ofd.FileName).Trim();
        }
      };

      var btnActivate = new Button {
        Text = "Activate & Launch",
        Location = new Point(290, 354),
        Size = new Size(162, 36),
        FlatStyle = FlatStyle.Flat,
        BackColor = Color.FromArgb(37, 99, 235),
        ForeColor = Color.White,
        Font = new Font("Segoe UI", 9.5f, FontStyle.Bold)
      };
      btnActivate.Click += (s, e) => {
        var st = LicenseCrypto.SaveIfValid(_txtKey.Text, _db);
        if (st.valid) {
          ActivatedStatus = st;
          DialogResult = DialogResult.OK;
          Close();
        } else {
          _lblStatus.ForeColor = Color.FromArgb(248, 113, 113);
          _lblStatus.Text = st.error;
        }
      };

      var btnExit = new Button {
        Text = "Exit",
        Location = new Point(462, 354),
        Size = new Size(92, 36),
        FlatStyle = FlatStyle.Flat,
        BackColor = Color.FromArgb(51, 65, 85),
        ForeColor = Color.White
      };
      btnExit.Click += (s, e) => { DialogResult = DialogResult.Cancel; Close(); };

      var lblCopyright = new Label {
        Text = "© 2026 Intellectual Technology (intellectualtechnology.in). All Rights Reserved.\nUnauthorized copying, cracking, or redistribution is strictly prohibited.  |  License: M. 9803721979",
        Location = new Point(22, 412),
        Size = new Size(532, 36),
        TextAlign = ContentAlignment.MiddleCenter,
        ForeColor = Color.FromArgb(148, 163, 184),
        Font = new Font("Segoe UI", 8f)
      };

      if (picLogo != null) Controls.Add(picLogo);
      Controls.AddRange(new Control[] { lblHead, lblPower, lblSub, lblMidTitle, txtMid, btnCopy, lblKeyTitle, _txtKey, _lblStatus, btnLoadFile, btnActivate, btnExit, lblCopyright });
    }
  }
}
