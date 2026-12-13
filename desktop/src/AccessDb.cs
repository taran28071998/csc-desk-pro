using System;
using System.Collections.Generic;
using System.Data;
using System.Data.OleDb;
using System.IO;
using System.Runtime.InteropServices;
using System.Web.Script.Serialization;

namespace CyberCafeStudio {
  internal sealed class AccessDb {
    private static readonly JavaScriptSerializer Json = new JavaScriptSerializer();
    private readonly object _sync = new object();
    public string DbPath { get; private set; }
    private string ConnStr { get { return "Provider=Microsoft.Jet.OLEDB.4.0;Data Source=" + DbPath + ";"; } }

    public AccessDb(string dbPath) {
      DbPath = dbPath;
      EnsureDatabaseReady();
    }

    public static string ResolveDefaultDbPath() {
      string appData = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.CommonApplicationData), "CyberCafeStudio");
      if (!Directory.Exists(appData)) Directory.CreateDirectory(appData);
      string cfgPath = Path.Combine(appData, "dbpath.txt");
      if (File.Exists(cfgPath)) {
        string custom = File.ReadAllText(cfgPath).Trim();
        if (!string.IsNullOrEmpty(custom)) return custom;
      }
      string dbDir = Path.Combine(appData, "Database");
      if (!Directory.Exists(dbDir)) Directory.CreateDirectory(dbDir);
      return Path.Combine(dbDir, "CyberCafeStudio.mdb");
    }

    private void EnsureDatabaseReady() {
      lock (_sync) {
        string parent = Path.GetDirectoryName(DbPath);
        if (!string.IsNullOrEmpty(parent) && !Directory.Exists(parent)) Directory.CreateDirectory(parent);

        if (!File.Exists(DbPath)) {
          Type catType = Type.GetTypeFromProgID("ADOX.Catalog");
          object cat = Activator.CreateInstance(catType);
          try {
            catType.InvokeMember("Create", System.Reflection.BindingFlags.InvokeMethod, null, cat, new object[] { ConnStr });
          } finally {
            if (cat != null && Marshal.IsComObject(cat)) Marshal.ReleaseComObject(cat);
          }
        }

        using (var conn = new OleDbConnection(ConnStr)) {
          conn.Open();
          EnsureTable(conn, "AppSettings",
            "CREATE TABLE AppSettings (SettingKey VARCHAR(80) PRIMARY KEY, SettingVal MEMO, UpdatedAt VARCHAR(32))");
          EnsureTable(conn, "ServiceRates",
            "CREATE TABLE ServiceRates (RateID COUNTER PRIMARY KEY, ServiceName VARCHAR(200), Rate DOUBLE, SortOrder INTEGER)");
          EnsureTable(conn, "Invoices",
            "CREATE TABLE Invoices (InvoiceID COUNTER PRIMARY KEY, InvoiceNo VARCHAR(60), InvoiceDate VARCHAR(30), CustName VARCHAR(150), CustPhone VARCHAR(40), GstMode INTEGER, GstRate DOUBLE, Discount DOUBLE, PayMode VARCHAR(30), GrandTotal DOUBLE, ItemsJson MEMO, CreatedAt VARCHAR(32))");
          EnsureColumn(conn, "Invoices", "CashPaid", "DOUBLE");
          EnsureColumn(conn, "Invoices", "UpiPaid", "DOUBLE");
          EnsureColumn(conn, "Invoices", "DueAmount", "DOUBLE");
          EnsureColumn(conn, "Invoices", "UpiAccount", "VARCHAR(120)");
          EnsureTable(conn, "ResumeTemplates",
            "CREATE TABLE ResumeTemplates (TplID VARCHAR(80) PRIMARY KEY, TplName VARCHAR(160), Category VARCHAR(60), DataJson MEMO, SavedAt VARCHAR(32))");
          EnsureTable(conn, "Customers",
            "CREATE TABLE Customers (CustID VARCHAR(80) PRIMARY KEY, CustName VARCHAR(160), CustPhone VARCHAR(40), Email VARCHAR(120), Address VARCHAR(250), Gstin VARCHAR(40), Notes MEMO, OpeningDue DOUBLE, UpdatedAt VARCHAR(32))");
          EnsureTable(conn, "LicenseStore",
            "CREATE TABLE LicenseStore (ID INTEGER PRIMARY KEY, MachineId VARCHAR(80), LicenseBlob MEMO, LastSeenUtc VARCHAR(40))");
        }
      }
    }

    private static void EnsureTable(OleDbConnection conn, string tableName, string createSql) {
      DataTable schema = conn.GetOleDbSchemaTable(OleDbSchemaGuid.Tables, new object[] { null, null, tableName, "TABLE" });
      if (schema != null && schema.Rows.Count > 0) return;
      using (var cmd = new OleDbCommand(createSql, conn)) cmd.ExecuteNonQuery();
    }

    private static void EnsureColumn(OleDbConnection conn, string tableName, string colName, string columnDef) {
      DataTable cols = conn.GetOleDbSchemaTable(OleDbSchemaGuid.Columns, new object[] { null, null, tableName, colName });
      if (cols != null && cols.Rows.Count > 0) return;
      using (var cmd = new OleDbCommand("ALTER TABLE " + tableName + " ADD COLUMN " + colName + " " + columnDef, conn)) {
        cmd.ExecuteNonQuery();
      }
    }

    public Dictionary<string, object> GetShopSettingsDict() {
      lock (_sync) {
        using (var conn = new OleDbConnection(ConnStr)) {
          conn.Open();
          Dictionary<string, object> settings = null;
          using (var cmd = new OleDbCommand("SELECT SettingVal FROM AppSettings WHERE SettingKey = ?", conn)) {
            cmd.Parameters.AddWithValue("@k", "shop_settings_v1");
            object val = cmd.ExecuteScalar();
            if (val != null && val != DBNull.Value) {
              settings = Json.Deserialize<Dictionary<string, object>>(val.ToString());
            }
          }
          if (settings == null) settings = new Dictionary<string, object>();

          var rates = new List<Dictionary<string, object>>();
          using (var cmd = new OleDbCommand("SELECT ServiceName, Rate FROM ServiceRates ORDER BY SortOrder ASC, RateID ASC", conn))
          using (var rd = cmd.ExecuteReader()) {
            while (rd.Read()) {
              rates.Add(new Dictionary<string, object> {
                { "name", rd.IsDBNull(0) ? "" : rd.GetString(0) },
                { "rate", rd.IsDBNull(1) ? 0.0 : Convert.ToDouble(rd.GetValue(1)) }
              });
            }
          }
          if (rates.Count > 0) settings["quickServices"] = rates;
          return settings;
        }
      }
    }

    public void SaveShopSettingsDict(Dictionary<string, object> settings) {
      if (settings == null) return;
      lock (_sync) {
        using (var conn = new OleDbConnection(ConnStr)) {
          conn.Open();
          string now = DateTime.UtcNow.ToString("o");
          string json = Json.Serialize(settings);

          int count = 0;
          using (var chk = new OleDbCommand("SELECT COUNT(*) FROM AppSettings WHERE SettingKey = ?", conn)) {
            chk.Parameters.AddWithValue("@k", "shop_settings_v1");
            count = Convert.ToInt32(chk.ExecuteScalar());
          }
          if (count > 0) {
            using (var upd = new OleDbCommand("UPDATE AppSettings SET SettingVal = ?, UpdatedAt = ? WHERE SettingKey = ?", conn)) {
              upd.Parameters.AddWithValue("@v", json);
              upd.Parameters.AddWithValue("@u", now);
              upd.Parameters.AddWithValue("@k", "shop_settings_v1");
              upd.ExecuteNonQuery();
            }
          } else {
            using (var ins = new OleDbCommand("INSERT INTO AppSettings (SettingKey, SettingVal, UpdatedAt) VALUES (?, ?, ?)", conn)) {
              ins.Parameters.AddWithValue("@k", "shop_settings_v1");
              ins.Parameters.AddWithValue("@v", json);
              ins.Parameters.AddWithValue("@u", now);
              ins.ExecuteNonQuery();
            }
          }

          if (settings.ContainsKey("quickServices")) {
            var arr = settings["quickServices"] as object[];
            var list = settings["quickServices"] as System.Collections.IEnumerable;
            if (list != null) {
              using (var del = new OleDbCommand("DELETE FROM ServiceRates", conn)) del.ExecuteNonQuery();
              int order = 1;
              foreach (var itemObj in list) {
                var item = itemObj as Dictionary<string, object>;
                if (item == null) continue;
                string name = item.ContainsKey("name") ? Convert.ToString(item["name"]) : "";
                double rate = item.ContainsKey("rate") ? Convert.ToDouble(item["rate"]) : 0;
                if (string.IsNullOrWhiteSpace(name)) continue;
                using (var ins = new OleDbCommand("INSERT INTO ServiceRates (ServiceName, Rate, SortOrder) VALUES (?, ?, ?)", conn)) {
                  ins.Parameters.AddWithValue("@n", name);
                  ins.Parameters.AddWithValue("@r", rate);
                  ins.Parameters.AddWithValue("@o", order++);
                  ins.ExecuteNonQuery();
                }
              }
            }
          }
        }
      }
    }

    public List<Dictionary<string, object>> GetRecentInvoices(int limit = 200) {
      lock (_sync) {
        var list = new List<Dictionary<string, object>>();
        using (var conn = new OleDbConnection(ConnStr)) {
          conn.Open();
          string sql = "SELECT TOP " + Math.Max(1, limit) + " InvoiceNo, InvoiceDate, CustName, CustPhone, GstMode, GstRate, Discount, PayMode, GrandTotal, ItemsJson, CreatedAt, CashPaid, UpiPaid, DueAmount, UpiAccount FROM Invoices ORDER BY InvoiceID DESC";
          using (var cmd = new OleDbCommand(sql, conn))
          using (var rd = cmd.ExecuteReader()) {
            while (rd.Read()) {
              string itemsRaw = rd.IsDBNull(9) ? "[]" : rd.GetString(9);
              object items = Json.DeserializeObject(itemsRaw);
              string payMode = rd.IsDBNull(7) ? "UPI" : rd.GetString(7);
              double grandTotal = rd.IsDBNull(8) ? 0.0 : Convert.ToDouble(rd.GetValue(8));
              double cashPaid = !rd.IsDBNull(11) ? Convert.ToDouble(rd.GetValue(11)) : (payMode.Equals("Cash", StringComparison.OrdinalIgnoreCase) ? grandTotal : 0.0);
              double upiPaid = !rd.IsDBNull(12) ? Convert.ToDouble(rd.GetValue(12)) : ((payMode.Equals("UPI", StringComparison.OrdinalIgnoreCase) || payMode.Equals("Card", StringComparison.OrdinalIgnoreCase)) ? grandTotal : 0.0);
              double dueAmount = !rd.IsDBNull(13) ? Convert.ToDouble(rd.GetValue(13)) : (payMode.Equals("Due", StringComparison.OrdinalIgnoreCase) ? grandTotal : 0.0);
              string upiAccount = rd.IsDBNull(14) ? "" : rd.GetString(14);
              list.Add(new Dictionary<string, object> {
                { "invoiceNo", rd.IsDBNull(0) ? "" : rd.GetString(0) },
                { "invoiceDate", rd.IsDBNull(1) ? "" : rd.GetString(1) },
                { "custName", rd.IsDBNull(2) ? "" : rd.GetString(2) },
                { "custPhone", rd.IsDBNull(3) ? "" : rd.GetString(3) },
                { "gstMode", !rd.IsDBNull(4) && Convert.ToInt32(rd.GetValue(4)) == 1 },
                { "gstRate", rd.IsDBNull(5) ? 18.0 : Convert.ToDouble(rd.GetValue(5)) },
                { "discount", rd.IsDBNull(6) ? 0.0 : Convert.ToDouble(rd.GetValue(6)) },
                { "payMode", payMode },
                { "grandTotal", grandTotal },
                { "cashPaid", cashPaid },
                { "upiPaid", upiPaid },
                { "dueAmount", dueAmount },
                { "upiAccount", upiAccount },
                { "items", items },
                { "savedAt", rd.IsDBNull(10) ? "" : rd.GetString(10) }
              });
            }
          }
        }
        return list;
      }
    }

    public void UpsertInvoice(Dictionary<string, object> inv) {
      if (inv == null) return;
      lock (_sync) {
        using (var conn = new OleDbConnection(ConnStr)) {
          conn.Open();
          string invNo = inv.ContainsKey("invoiceNo") ? Convert.ToString(inv["invoiceNo"]) : "";
          using (var del = new OleDbCommand("DELETE FROM Invoices WHERE InvoiceNo = ?", conn)) {
            del.Parameters.AddWithValue("@n", invNo);
            del.ExecuteNonQuery();
          }
          string itemsJson = inv.ContainsKey("items") ? Json.Serialize(inv["items"]) : "[]";
          using (var ins = new OleDbCommand(
            "INSERT INTO Invoices (InvoiceNo, InvoiceDate, CustName, CustPhone, GstMode, GstRate, Discount, PayMode, GrandTotal, ItemsJson, CreatedAt, CashPaid, UpiPaid, DueAmount, UpiAccount) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)", conn)) {
            ins.Parameters.AddWithValue("@p1", invNo);
            ins.Parameters.AddWithValue("@p2", inv.ContainsKey("invoiceDate") ? Convert.ToString(inv["invoiceDate"]) : "");
            ins.Parameters.AddWithValue("@p3", inv.ContainsKey("custName") ? Convert.ToString(inv["custName"]) : "");
            ins.Parameters.AddWithValue("@p4", inv.ContainsKey("custPhone") ? Convert.ToString(inv["custPhone"]) : "");
            ins.Parameters.AddWithValue("@p5", (inv.ContainsKey("gstMode") && Convert.ToBoolean(inv["gstMode"])) ? 1 : 0);
            ins.Parameters.AddWithValue("@p6", inv.ContainsKey("gstRate") ? Convert.ToDouble(inv["gstRate"]) : 18.0);
            ins.Parameters.AddWithValue("@p7", inv.ContainsKey("discount") ? Convert.ToDouble(inv["discount"]) : 0.0);
            ins.Parameters.AddWithValue("@p8", inv.ContainsKey("payMode") ? Convert.ToString(inv["payMode"]) : "UPI");
            ins.Parameters.AddWithValue("@p9", inv.ContainsKey("grandTotal") ? Convert.ToDouble(inv["grandTotal"]) : 0.0);
            ins.Parameters.AddWithValue("@p10", itemsJson);
            ins.Parameters.AddWithValue("@p11", DateTime.UtcNow.ToString("o"));
            ins.Parameters.AddWithValue("@p12", (inv.ContainsKey("cashPaid") && inv["cashPaid"] != null) ? Convert.ToDouble(inv["cashPaid"]) : 0.0);
            ins.Parameters.AddWithValue("@p13", (inv.ContainsKey("upiPaid") && inv["upiPaid"] != null) ? Convert.ToDouble(inv["upiPaid"]) : 0.0);
            ins.Parameters.AddWithValue("@p14", (inv.ContainsKey("dueAmount") && inv["dueAmount"] != null) ? Convert.ToDouble(inv["dueAmount"]) : 0.0);
            ins.Parameters.AddWithValue("@p15", inv.ContainsKey("upiAccount") && inv["upiAccount"] != null ? Convert.ToString(inv["upiAccount"]) : "");
            ins.ExecuteNonQuery();
          }
        }
      }
    }

    public List<Dictionary<string, object>> GetResumeTemplates() {
      lock (_sync) {
        var list = new List<Dictionary<string, object>>();
        using (var conn = new OleDbConnection(ConnStr)) {
          conn.Open();
          using (var cmd = new OleDbCommand("SELECT TplID, TplName, Category, DataJson, SavedAt FROM ResumeTemplates ORDER BY SavedAt DESC", conn))
          using (var rd = cmd.ExecuteReader()) {
            while (rd.Read()) {
              list.Add(new Dictionary<string, object> {
                { "id", rd.IsDBNull(0) ? "" : rd.GetString(0) },
                { "name", rd.IsDBNull(1) ? "" : rd.GetString(1) },
                { "category", rd.IsDBNull(2) ? "Saved Mine" : rd.GetString(2) },
                { "data", Json.DeserializeObject(rd.IsDBNull(3) ? "{}" : rd.GetString(3)) },
                { "savedAt", rd.IsDBNull(4) ? "" : rd.GetString(4) }
              });
            }
          }
        }
        return list;
      }
    }

    public void SaveResumeTemplate(Dictionary<string, object> tpl) {
      if (tpl == null) return;
      lock (_sync) {
        using (var conn = new OleDbConnection(ConnStr)) {
          conn.Open();
          string id = tpl.ContainsKey("id") ? Convert.ToString(tpl["id"]) : ("custom_" + DateTime.UtcNow.Ticks);
          using (var del = new OleDbCommand("DELETE FROM ResumeTemplates WHERE TplID = ?", conn)) {
            del.Parameters.AddWithValue("@id", id);
            del.ExecuteNonQuery();
          }
          using (var ins = new OleDbCommand("INSERT INTO ResumeTemplates (TplID, TplName, Category, DataJson, SavedAt) VALUES (?, ?, ?, ?, ?)", conn)) {
            ins.Parameters.AddWithValue("@id", id);
            ins.Parameters.AddWithValue("@n", tpl.ContainsKey("name") ? Convert.ToString(tpl["name"]) : "Saved Template");
            ins.Parameters.AddWithValue("@c", "Saved Mine");
            ins.Parameters.AddWithValue("@d", tpl.ContainsKey("data") ? Json.Serialize(tpl["data"]) : "{}");
            ins.Parameters.AddWithValue("@s", DateTime.UtcNow.ToString("o"));
            ins.ExecuteNonQuery();
          }
        }
      }
    }

    public void DeleteResumeTemplate(string id) {
      lock (_sync) {
        using (var conn = new OleDbConnection(ConnStr)) {
          conn.Open();
          using (var del = new OleDbCommand("DELETE FROM ResumeTemplates WHERE TplID = ?", conn)) {
            del.Parameters.AddWithValue("@id", id ?? "");
            del.ExecuteNonQuery();
          }
        }
      }
    }

    public List<Dictionary<string, object>> GetCustomerProfiles() {
      lock (_sync) {
        var list = new List<Dictionary<string, object>>();
        using (var conn = new OleDbConnection(ConnStr)) {
          conn.Open();
          using (var cmd = new OleDbCommand("SELECT CustID, CustName, CustPhone, Email, Address, Gstin, Notes, OpeningDue, UpdatedAt FROM Customers ORDER BY UpdatedAt DESC", conn))
          using (var rd = cmd.ExecuteReader()) {
            while (rd.Read()) {
              list.Add(new Dictionary<string, object> {
                { "id", rd.IsDBNull(0) ? "" : rd.GetString(0) },
                { "name", rd.IsDBNull(1) ? "" : rd.GetString(1) },
                { "phone", rd.IsDBNull(2) ? "" : rd.GetString(2) },
                { "email", rd.IsDBNull(3) ? "" : rd.GetString(3) },
                { "address", rd.IsDBNull(4) ? "" : rd.GetString(4) },
                { "gstin", rd.IsDBNull(5) ? "" : rd.GetString(5) },
                { "notes", rd.IsDBNull(6) ? "" : rd.GetString(6) },
                { "openingDue", rd.IsDBNull(7) ? 0.0 : Convert.ToDouble(rd.GetValue(7)) },
                { "updatedAt", rd.IsDBNull(8) ? "" : rd.GetString(8) }
              });
            }
          }
        }
        return list;
      }
    }

    public void SaveCustomerProfile(Dictionary<string, object> c) {
      if (c == null) return;
      lock (_sync) {
        using (var conn = new OleDbConnection(ConnStr)) {
          conn.Open();
          string id = c.ContainsKey("id") ? Convert.ToString(c["id"]) : ("cust_" + DateTime.UtcNow.Ticks);
          using (var del = new OleDbCommand("DELETE FROM Customers WHERE CustID = ?", conn)) {
            del.Parameters.AddWithValue("@id", id);
            del.ExecuteNonQuery();
          }
          using (var ins = new OleDbCommand("INSERT INTO Customers (CustID, CustName, CustPhone, Email, Address, Gstin, Notes, OpeningDue, UpdatedAt) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)", conn)) {
            ins.Parameters.AddWithValue("@p1", id);
            ins.Parameters.AddWithValue("@p2", c.ContainsKey("name") ? Convert.ToString(c["name"]) : "");
            ins.Parameters.AddWithValue("@p3", c.ContainsKey("phone") ? Convert.ToString(c["phone"]) : "");
            ins.Parameters.AddWithValue("@p4", c.ContainsKey("email") ? Convert.ToString(c["email"]) : "");
            ins.Parameters.AddWithValue("@p5", c.ContainsKey("address") ? Convert.ToString(c["address"]) : "");
            ins.Parameters.AddWithValue("@p6", c.ContainsKey("gstin") ? Convert.ToString(c["gstin"]) : "");
            ins.Parameters.AddWithValue("@p7", c.ContainsKey("notes") ? Convert.ToString(c["notes"]) : "");
            ins.Parameters.AddWithValue("@p8", (c.ContainsKey("openingDue") && c["openingDue"] != null) ? Convert.ToDouble(c["openingDue"]) : 0.0);
            ins.Parameters.AddWithValue("@p9", DateTime.UtcNow.ToString("o"));
            ins.ExecuteNonQuery();
          }
        }
      }
    }

    public void DeleteCustomerProfile(string id) {
      lock (_sync) {
        using (var conn = new OleDbConnection(ConnStr)) {
          conn.Open();
          using (var del = new OleDbCommand("DELETE FROM Customers WHERE CustID = ?", conn)) {
            del.Parameters.AddWithValue("@id", id ?? "");
            del.ExecuteNonQuery();
          }
        }
      }
    }

    public string GetLicenseBlob() {
      lock (_sync) {
        using (var conn = new OleDbConnection(ConnStr)) {
          conn.Open();
          using (var cmd = new OleDbCommand("SELECT LicenseBlob FROM LicenseStore WHERE ID = 1", conn)) {
            object val = cmd.ExecuteScalar();
            return (val == null || val == DBNull.Value) ? "" : val.ToString();
          }
        }
      }
    }

    public void SaveLicenseBlob(string machineId, string token) {
      lock (_sync) {
        using (var conn = new OleDbConnection(ConnStr)) {
          conn.Open();
          using (var del = new OleDbCommand("DELETE FROM LicenseStore WHERE ID = 1", conn)) del.ExecuteNonQuery();
          using (var ins = new OleDbCommand("INSERT INTO LicenseStore (ID, MachineId, LicenseBlob, LastSeenUtc) VALUES (1, ?, ?, ?)", conn)) {
            ins.Parameters.AddWithValue("@m", machineId ?? "");
            ins.Parameters.AddWithValue("@b", token ?? "");
            ins.Parameters.AddWithValue("@t", DateTime.UtcNow.ToString("o"));
            ins.ExecuteNonQuery();
          }
        }
      }
    }

    public bool SwitchDatabaseFolder(string folderPath) {
      lock (_sync) {
        if (string.IsNullOrWhiteSpace(folderPath)) throw new ArgumentException("Folder path required.");
        Directory.CreateDirectory(folderPath);
        string nextMdb = Path.Combine(folderPath, "CyberCafeStudio.mdb");
        bool attachedExisting = File.Exists(nextMdb);
        if (!attachedExisting && File.Exists(DbPath)) {
          File.Copy(DbPath, nextMdb, false);
        }
        DbPath = nextMdb;
        EnsureDatabaseReady();

        string appData = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.CommonApplicationData), "CyberCafeStudio");
        if (!Directory.Exists(appData)) Directory.CreateDirectory(appData);
        File.WriteAllText(Path.Combine(appData, "dbpath.txt"), nextMdb);
        return attachedExisting;
      }
    }

    public void ReplaceDatabaseBytes(byte[] rawBytes) {
      if (rawBytes == null || rawBytes.Length < 64) throw new InvalidOperationException("Database file is too small.");
      string hdr = System.Text.Encoding.ASCII.GetString(rawBytes, 4, 15);
      if (!hdr.Contains("Standard Jet DB")) throw new InvalidOperationException("Not a valid Microsoft Access (.mdb) database file.");
      lock (_sync) {
        string preservedLic = "";
        try { preservedLic = GetLicenseBlob(); } catch { }
        OleDbConnection.ReleaseObjectPool();
        GC.Collect();
        GC.WaitForPendingFinalizers();
        if (File.Exists(DbPath)) {
          try { File.Copy(DbPath, DbPath + ".bak", true); } catch { }
        }
        File.WriteAllBytes(DbPath, rawBytes);
        EnsureDatabaseReady();
        if (!string.IsNullOrEmpty(preservedLic)) {
          try { SaveLicenseBlob("", preservedLic); } catch { }
        }
      }
    }
  }
}
