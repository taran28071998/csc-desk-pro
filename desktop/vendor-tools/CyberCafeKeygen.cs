using System;
using System.Drawing;
using System.IO;
using System.Reflection;
using System.Security.Cryptography;
using System.Text;
using System.Web.Script.Serialization;
using System.Windows.Forms;

namespace CyberCafeVendorKeygen {
  internal static class KeygenProgram {
    [STAThread]
    static void Main() {
      Application.EnableVisualStyles();
      Application.SetCompatibleTextRenderingDefault(false);
      Application.Run(new KeygenForm());
    }
  }

  internal sealed class KeygenForm : Form {
    private static readonly JavaScriptSerializer Json = new JavaScriptSerializer();
    private readonly RadioButton _rbProductKey;
    private readonly RadioButton _rbMachineKey;
    private readonly TextBox _txtSerial;
    private readonly TextBox _txtMid;
    private readonly TextBox _txtShop;
    private readonly ComboBox _cmbPlan;
    private readonly TextBox _txtOut;
    private readonly Label _lblInfo;
    private readonly string _privXmlPath;
    private readonly string _privXmlContent;

    private string LoadPrivateKeyXml() {
      if (File.Exists(_privXmlPath)) return File.ReadAllText(_privXmlPath);
      using (Stream s = Assembly.GetExecutingAssembly().GetManifestResourceStream("vendor_private.xml")) {
        if (s != null) {
          using (var sr = new StreamReader(s, Encoding.UTF8)) return sr.ReadToEnd();
        }
      }
      return null;
    }

    public KeygenForm() {
      _privXmlPath = Path.Combine(AppDomain.CurrentDomain.BaseDirectory, "vendor_private.xml");
      _privXmlContent = LoadPrivateKeyXml();
      Text = "CSC Desk Pro — Vendor Product Keygen (Intellectual Technology | M. 9803721979)";
      try { Icon = Icon.ExtractAssociatedIcon(Application.ExecutablePath); } catch { }
      ClientSize = new Size(600, 480);
      FormBorderStyle = FormBorderStyle.FixedDialog;
      MaximizeBox = false;
      StartPosition = FormStartPosition.CenterScreen;
      Font = new Font("Segoe UI", 9.5f);

      int y = 16;
      Controls.Add(new Label { Text = "Key Mode:", Location = new Point(20, y), AutoSize = true, Font = new Font("Segoe UI", 9f, FontStyle.Bold) });
      _rbProductKey = new RadioButton {
        Text = "Pre-Issued Product Key (Client activates directly after install — NO Machine ID needed)",
        Checked = true, Location = new Point(20, y + 22), Size = new Size(555, 22)
      };
      _rbMachineKey = new RadioButton {
        Text = "Strict Pre-Bound Hardware Key (Locks beforehand to one CC-... Machine ID)",
        Location = new Point(20, y + 46), Size = new Size(555, 22)
      };
      y += 78;

      Controls.Add(new Label { Text = "Serial # / Invoice Ref:", Location = new Point(20, y), AutoSize = true, Font = new Font("Segoe UI", 9f, FontStyle.Bold) });
      _txtSerial = new TextBox { Text = "CCS-" + DateTime.Now.ToString("yyyyMMdd-HHmm"), Location = new Point(20, y + 22), Size = new Size(210, 26), Font = new Font("Consolas", 9.5f) };

      Controls.Add(new Label { Text = "Machine ID (Only for Strict Mode):", Location = new Point(244, y), AutoSize = true, Font = new Font("Segoe UI", 9f, FontStyle.Bold) });
      _txtMid = new TextBox { Enabled = false, Text = "CC-", Location = new Point(244, y + 22), Size = new Size(332, 26), Font = new Font("Consolas", 9.5f) };
      y += 58;

      _rbProductKey.CheckedChanged += (s, e) => { _txtMid.Enabled = _rbMachineKey.Checked; };
      _rbMachineKey.CheckedChanged += (s, e) => { _txtMid.Enabled = _rbMachineKey.Checked; };

      Controls.Add(new Label { Text = "Licensed Client / Cyber Cafe Shop Name:", Location = new Point(20, y), AutoSize = true, Font = new Font("Segoe UI", 9f, FontStyle.Bold) });
      _txtShop = new TextBox { Text = "SHARMA CYBER CAFE", Location = new Point(20, y + 22), Size = new Size(360, 26) };

      Controls.Add(new Label { Text = "License Plan:", Location = new Point(392, y), AutoSize = true, Font = new Font("Segoe UI", 9f, FontStyle.Bold) });
      _cmbPlan = new ComboBox { DropDownStyle = ComboBoxStyle.DropDownList, Location = new Point(392, y + 22), Size = new Size(184, 26) };
      _cmbPlan.Items.AddRange(new object[] { "LIFETIME (2099)", "2 YEARS", "1 YEAR", "7-DAY TRIAL" });
      _cmbPlan.SelectedIndex = 0;
      y += 62;

      var btnGen = new Button { Text = "Generate Signed Product Key (RSA-2048)", Location = new Point(20, y), Size = new Size(300, 36), BackColor = Color.FromArgb(37, 99, 235), ForeColor = Color.White, FlatStyle = FlatStyle.Flat, Font = new Font("Segoe UI", 9.5f, FontStyle.Bold) };
      var btnCopy = new Button { Text = "Copy Key", Location = new Point(332, y), Size = new Size(112, 36) };
      var btnSave = new Button { Text = "Save .lic File...", Location = new Point(454, y), Size = new Size(122, 36) };
      y += 48;

      _txtOut = new TextBox { Multiline = true, ReadOnly = true, ScrollBars = ScrollBars.Vertical, Location = new Point(20, y), Size = new Size(556, 154), Font = new Font("Consolas", 8.5f) };
      _lblInfo = new Label { Location = new Point(20, 444), Size = new Size(556, 26), ForeColor = Color.DimGray, Text = !string.IsNullOrEmpty(_privXmlContent) ? "Private RSA-2048 key loaded cleanly (Keep CyberCafeKeygen.exe strictly private)." : "ERROR: vendor_private.xml missing!" };

      btnGen.Click += (s, e) => GenerateKey();
      btnCopy.Click += (s, e) => { if (!string.IsNullOrEmpty(_txtOut.Text)) { Clipboard.SetText(_txtOut.Text); _lblInfo.Text = "Copied Product Key to clipboard — ready to send to client!"; } };
      btnSave.Click += (s, e) => {
        if (string.IsNullOrEmpty(_txtOut.Text)) GenerateKey();
        if (string.IsNullOrEmpty(_txtOut.Text)) return;
        string fname = (_txtSerial.Text.Trim() + "-" + _txtShop.Text.Trim()).Replace(" ", "_") + ".lic";
        using (var sfd = new SaveFileDialog { Filter = "License File (*.lic)|*.lic", FileName = fname }) {
          if (sfd.ShowDialog() == DialogResult.OK) {
            File.WriteAllText(sfd.FileName, _txtOut.Text, Encoding.UTF8);
            _lblInfo.Text = "Saved " + sfd.FileName;
          }
        }
      };

      Controls.AddRange(new Control[] { _rbProductKey, _rbMachineKey, _txtSerial, _txtMid, _txtShop, _cmbPlan, btnGen, btnCopy, btnSave, _txtOut, _lblInfo });
    }

    private static string B64Url(byte[] b) {
      return Convert.ToBase64String(b).TrimEnd('=').Replace('+', '-').Replace('/', '_');
    }

    private void GenerateKey() {
      bool isMachineBound = _rbMachineKey.Checked;
      string mid = isMachineBound ? _txtMid.Text.Trim().ToUpperInvariant() : "ANY";
      if (isMachineBound && (!mid.StartsWith("CC-") || mid.Length < 10)) {
        MessageBox.Show("Enter a valid Client Machine ID (starts with CC-).", "Keygen", MessageBoxButtons.OK, MessageBoxIcon.Warning);
        return;
      }
      if (string.IsNullOrEmpty(_privXmlContent)) {
        MessageBox.Show("vendor_private.xml not found (neither embedded nor adjacent).", "Keygen", MessageBoxButtons.OK, MessageBoxIcon.Error);
        return;
      }

      DateTime exp = DateTime.UtcNow.AddYears(70);
      string plan = "LIFETIME";
      if (_cmbPlan.SelectedIndex == 1) { exp = DateTime.UtcNow.AddYears(2); plan = "2YEAR"; }
      else if (_cmbPlan.SelectedIndex == 2) { exp = DateTime.UtcNow.AddYears(1); plan = "1YEAR"; }
      else if (_cmbPlan.SelectedIndex == 3) { exp = DateTime.UtcNow.AddDays(7); plan = "TRIAL-7D"; }

      string serial = string.IsNullOrWhiteSpace(_txtSerial.Text) ? ("CCS-" + DateTime.Now.ToString("yyyyMMdd-HHmm")) : _txtSerial.Text.Trim();
      string shop = string.IsNullOrWhiteSpace(_txtShop.Text) ? "Licensed Cyber Cafe" : _txtShop.Text.Trim();

      var payload = new {
        ver = "1",
        serial = serial,
        mid = mid,
        shop = shop,
        plan = plan,
        exp = exp.ToString("yyyy-MM-dd"),
        iss = DateTime.UtcNow.ToString("yyyy-MM-dd"),
        nonce = Guid.NewGuid().ToString("N").Substring(0, 8)
      };

      byte[] payloadBytes = Encoding.UTF8.GetBytes(Json.Serialize(payload));
      using (var rsa = new RSACryptoServiceProvider(2048)) {
        rsa.FromXmlString(_privXmlContent);
        byte[] sig = rsa.SignData(payloadBytes, CryptoConfig.MapNameToOID("SHA256"));
        string prefix = isMachineBound ? "CCLIC1." : "CCPROD1.";
        string token = prefix + B64Url(payloadBytes) + "." + B64Url(sig);
        _txtOut.Text = token;
        _lblInfo.Text = "Issued " + plan + " Product Key (" + serial + ") for " + shop + (isMachineBound ? (" [" + mid + "]") : " [Any 1st PC]");

        // Append local vendor ledger CSV cleanly
        try {
          string logPath = Path.Combine(AppDomain.CurrentDomain.BaseDirectory, "issued_keys_log.csv");
          if (!File.Exists(logPath)) File.WriteAllText(logPath, "IssuedAt,Serial,Shop,Plan,Expiry,Mode,MachineId,Key\r\n");
          string line = string.Format("\"{0}\",\"{1}\",\"{2}\",\"{3}\",\"{4}\",\"{5}\",\"{6}\",\"{7}\"\r\n",
            DateTime.Now.ToString("yyyy-MM-dd HH:mm"), serial, shop.Replace("\"", ""), plan, payload.exp, isMachineBound ? "Strict" : "ProductKey", mid, token);
          File.AppendAllText(logPath, line);
        } catch { }
      }
    }
  }
}
