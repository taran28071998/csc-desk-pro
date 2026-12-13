using System;
using System.Diagnostics;
using System.IO;
using System.Management;
using System.Security.Cryptography;
using System.Text;
using System.Web.Script.Serialization;
using Microsoft.Win32;

namespace CyberCafeStudio {
  public class LicensePayload {
    public string ver { get; set; }
    public string serial { get; set; }
    public string mid { get; set; }
    public string shop { get; set; }
    public string plan { get; set; }
    public string exp { get; set; }
    public string iss { get; set; }
    public string nonce { get; set; }
  }

  public class StoredActivationRecord {
    public string token { get; set; }
    public string boundMid { get; set; }
    public string activatedUtc { get; set; }
  }

  public class LicenseStatus {
    public bool valid { get; set; }
    public string machineId { get; set; }
    public string serial { get; set; }
    public string shopName { get; set; }
    public string plan { get; set; }
    public string expiresAt { get; set; }
    public string issuedAt { get; set; }
    public string keyKind { get; set; }
    public string error { get; set; }
  }

  internal static class LicenseCrypto {
    private static readonly JavaScriptSerializer Json = new JavaScriptSerializer();
    private const string RegGuardSubKey = @"Software\IntellectualTechnology\CSCDeskPro";
    private static string _cachedMid;

    private static string DataFolder {
      get {
        string dir = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.CommonApplicationData), "CyberCafeStudio");
        if (!Directory.Exists(dir)) Directory.CreateDirectory(dir);
        return dir;
      }
    }

    private static string ClockGuardPath {
      get { return Path.Combine(DataFolder, "clock.guard"); }
    }

    private static string StoredLicensePath {
      get { return Path.Combine(DataFolder, "license.dat"); }
    }

    public static string GetMachineId() {
      if (!string.IsNullOrEmpty(_cachedMid)) return _cachedMid;
      var sb = new StringBuilder();
      try {
        using (var rk = RegistryKey.OpenBaseKey(RegistryHive.LocalMachine, RegistryView.Registry64)
          .OpenSubKey(@"SOFTWARE\Microsoft\Cryptography")) {
          if (rk != null) sb.Append(rk.GetValue("MachineGuid"));
        }
      } catch { }
      try {
        using (var s = new ManagementObjectSearcher("SELECT SerialNumber FROM Win32_BaseBoard")) {
          foreach (ManagementObject o in s.Get()) { sb.Append("|").Append(o["SerialNumber"]); break; }
        }
      } catch { }
      try {
        using (var s = new ManagementObjectSearcher("SELECT ProcessorId FROM Win32_Processor")) {
          foreach (ManagementObject o in s.Get()) { sb.Append("|").Append(o["ProcessorId"]); break; }
        }
      } catch { }
      try {
        using (var disk = new ManagementObject("win32_logicaldisk.deviceid=\"C:\"")) {
          disk.Get();
          sb.Append("|").Append(disk["VolumeSerialNumber"]);
        }
      } catch { }

      using (var sha = SHA256.Create()) {
        byte[] hash = sha.ComputeHash(Encoding.UTF8.GetBytes(sb.ToString() + "|CCS_V1"));
        string hex = BitConverter.ToString(hash).Replace("-", "").Substring(0, 16);
        _cachedMid = string.Format("CC-{0}-{1}-{2}-{3}",
          hex.Substring(0, 4), hex.Substring(4, 4), hex.Substring(8, 4), hex.Substring(12, 4));
        return _cachedMid;
      }
    }

    private static byte[] Base64UrlDecode(string input) {
      string s = (input ?? "").Trim().Replace('-', '+').Replace('_', '/');
      while (s.Length % 4 != 0) s += "=";
      return Convert.FromBase64String(s);
    }

    private static DateTime ReadGuardUtc(byte[] enc) {
      byte[] raw = ProtectedData.Unprotect(enc, Encoding.UTF8.GetBytes(GetMachineId()), DataProtectionScope.LocalMachine);
      return new DateTime(BitConverter.ToInt64(raw, 0), DateTimeKind.Utc);
    }

    private static byte[] ProtectTicks(DateTime dt) {
      return ProtectedData.Protect(BitConverter.GetBytes(dt.Ticks), Encoding.UTF8.GetBytes(GetMachineId()), DataProtectionScope.LocalMachine);
    }

    private static bool CheckAndBumpClockGuard() {
      try {
        DateTime now = DateTime.UtcNow;
        DateTime lastUtc = DateTime.MinValue;

        if (File.Exists(ClockGuardPath)) {
          DateTime fDt = ReadGuardUtc(File.ReadAllBytes(ClockGuardPath));
          if (fDt > lastUtc) lastUtc = fDt;
        }
        try {
          using (var rk = Registry.CurrentUser.OpenSubKey(RegGuardSubKey)) {
            if (rk != null) {
              byte[] regEnc = rk.GetValue("ClkGuard") as byte[];
              if (regEnc != null) {
                DateTime rDt = ReadGuardUtc(regEnc);
                if (rDt > lastUtc) lastUtc = rDt;
              }
            }
          }
        } catch { }

        if (lastUtc > DateTime.MinValue && now < lastUtc.AddHours(-2)) {
          return false; // Clock rollback detected
        }

        if (now > lastUtc) {
          byte[] enc = ProtectTicks(now);
          File.WriteAllBytes(ClockGuardPath, enc);
          try {
            using (var rk = Registry.CurrentUser.CreateSubKey(RegGuardSubKey)) {
              if (rk != null) rk.SetValue("ClkGuard", enc, RegistryValueKind.Binary);
            }
          } catch { }
        }
      } catch { }
      return true;
    }

    public static LicenseStatus VerifyToken(string keyToken, string expectedBoundMid = null) {
      string mid = GetMachineId();
      var res = new LicenseStatus { valid = false, machineId = mid };

      if (Debugger.IsAttached) {
        res.error = "Debugger attached. License verification blocked for anti-tamper protection.";
        return res;
      }

      if (string.IsNullOrWhiteSpace(keyToken)) {
        res.error = "No activation product key found on this computer.";
        return res;
      }

      string cleaned = keyToken.Trim();
      string[] parts = cleaned.Split('.');
      if (parts.Length != 3 || (parts[0] != "CCLIC1" && parts[0] != "CCPROD1")) {
        res.error = "Invalid Product Key format (must start with CCPROD1. or CCLIC1.).";
        return res;
      }

      try {
        byte[] payloadBytes = Base64UrlDecode(parts[1]);
        byte[] sigBytes = Base64UrlDecode(parts[2]);

        string pubXml = VendorPublicKey.GetVerifiedXml();
        if (string.IsNullOrEmpty(pubXml)) {
          res.error = "Binary integrity check failed (public key checksum mismatch).";
          return res;
        }

        using (var rsa = new RSACryptoServiceProvider()) {
          rsa.FromXmlString(pubXml);
          bool sigOk = rsa.VerifyData(payloadBytes, CryptoConfig.MapNameToOID("SHA256"), sigBytes);
          if (!sigOk) {
            res.error = "Tampered or counterfeit product key (RSA-2048 verification failed).";
            return res;
          }
        }

        string jsonText = Encoding.UTF8.GetString(payloadBytes);
        var payload = Json.Deserialize<LicensePayload>(jsonText);
        if (payload == null) {
          res.error = "Corrupt product key payload.";
          return res;
        }

        bool isPreIssuedProductKey = (parts[0] == "CCPROD1") &&
          string.Equals(payload.mid, "ANY", StringComparison.OrdinalIgnoreCase);

        if (isPreIssuedProductKey) {
          if (expectedBoundMid != null && !string.Equals(expectedBoundMid, mid, StringComparison.OrdinalIgnoreCase)) {
            res.error = "This activated license was copied from another computer (" + expectedBoundMid + ").";
            return res;
          }
        } else {
          if (!string.Equals(payload.mid, mid, StringComparison.OrdinalIgnoreCase)) {
            res.error = "This license key belongs to another computer (" + payload.mid + ").";
            return res;
          }
        }

        if (!CheckAndBumpClockGuard()) {
          res.error = "System date rollback detected. Please restore accurate Windows Date & Time.";
          return res;
        }

        DateTime expDt;
        if (!DateTime.TryParse(payload.exp, out expDt)) {
          res.error = "Invalid product key expiry date.";
          return res;
        }
        if (DateTime.UtcNow.Date > expDt.Date) {
          res.error = "Product key expired on " + payload.exp + ". Contact Intellectual Technology (M. 9803721979) for renewal.";
          return res;
        }

        res.valid = true;
        res.serial = string.IsNullOrEmpty(payload.serial) ? "STD" : payload.serial;
        res.shopName = payload.shop;
        res.plan = payload.plan;
        res.expiresAt = payload.exp;
        res.issuedAt = payload.iss;
        res.keyKind = isPreIssuedProductKey ? "Product Key (Bound to this PC)" : "Hardware Key";
        res.error = "";
        return res;
      } catch (Exception ex) {
        res.error = "Activation check error: " + ex.Message;
        return res;
      }
    }

    private static StoredActivationRecord DecodeStoredBlob(string blobText) {
      if (string.IsNullOrWhiteSpace(blobText)) return null;
      string s = blobText.Trim();
      if (s.StartsWith("{")) {
        return Json.Deserialize<StoredActivationRecord>(s);
      }
      return new StoredActivationRecord { token = s, boundMid = "" };
    }

    public static LicenseStatus LoadAndVerifyStored(AccessDb db) {
      StoredActivationRecord rec = null;
      try {
        if (File.Exists(StoredLicensePath)) {
          byte[] enc = File.ReadAllBytes(StoredLicensePath);
          byte[] raw = ProtectedData.Unprotect(enc, Encoding.UTF8.GetBytes(GetMachineId()), DataProtectionScope.LocalMachine);
          rec = DecodeStoredBlob(Encoding.UTF8.GetString(raw));
        }
      } catch { }

      if (rec == null || string.IsNullOrEmpty(rec.token)) {
        try {
          using (var rk = Registry.CurrentUser.OpenSubKey(RegGuardSubKey)) {
            if (rk != null) {
              byte[] regEnc = rk.GetValue("LicGuard") as byte[];
              if (regEnc != null) {
                byte[] raw = ProtectedData.Unprotect(regEnc, Encoding.UTF8.GetBytes(GetMachineId()), DataProtectionScope.LocalMachine);
                rec = DecodeStoredBlob(Encoding.UTF8.GetString(raw));
              }
            }
          }
        } catch { }
      }

      if ((rec == null || string.IsNullOrEmpty(rec.token)) && db != null) {
        try {
          string dbBlob = db.GetLicenseBlob();
          if (!string.IsNullOrEmpty(dbBlob)) {
            if (dbBlob.StartsWith("DPAPI:")) {
              byte[] enc = Convert.FromBase64String(dbBlob.Substring(6));
              byte[] raw = ProtectedData.Unprotect(enc, Encoding.UTF8.GetBytes(GetMachineId()), DataProtectionScope.LocalMachine);
              rec = DecodeStoredBlob(Encoding.UTF8.GetString(raw));
            } else {
              rec = DecodeStoredBlob(dbBlob);
            }
          }
        } catch { }
      }

      if (rec == null || string.IsNullOrEmpty(rec.token)) {
        return VerifyToken(null);
      }
      // Always enforce a non-empty bound machine ID on stored tokens to block DB-editing bypasses
      string storedMid = string.IsNullOrEmpty(rec.boundMid) ? "__UNBOUND__" : rec.boundMid;
      return VerifyToken(rec.token, storedMid);
    }

    public static LicenseStatus SaveIfValid(string keyToken, AccessDb db) {
      var st = VerifyToken(keyToken, null);
      if (!st.valid) return st;

      var rec = new StoredActivationRecord {
        token = keyToken.Trim(),
        boundMid = st.machineId,
        activatedUtc = DateTime.UtcNow.ToString("o")
      };
      string recJson = Json.Serialize(rec);
      byte[] enc = ProtectedData.Protect(Encoding.UTF8.GetBytes(recJson), Encoding.UTF8.GetBytes(st.machineId), DataProtectionScope.LocalMachine);
      string protectedDbBlob = "DPAPI:" + Convert.ToBase64String(enc);

      try { File.WriteAllBytes(StoredLicensePath, enc); } catch { }
      try {
        using (var rk = Registry.CurrentUser.CreateSubKey(RegGuardSubKey)) {
          if (rk != null) rk.SetValue("LicGuard", enc, RegistryValueKind.Binary);
        }
      } catch { }
      try { if (db != null) db.SaveLicenseBlob(st.machineId, protectedDbBlob); } catch { }
      return st;
    }
  }
}
