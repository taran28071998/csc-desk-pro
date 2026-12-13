using System;
using System.Diagnostics;
using System.Drawing;
using System.IO;
using System.IO.Compression;
using System.Reflection;
using System.Security.AccessControl;
using System.Security.Principal;
using System.Threading;
using System.Windows.Forms;
using Microsoft.Win32;

namespace CyberCafeSetup {
  internal static class SetupProgram {
    public const string AppVersion = "1.2.0";

    [STAThread]
    static void Main(string[] args) {
      Application.EnableVisualStyles();
      Application.SetCompatibleTextRenderingDefault(false);

      // Optional automated /silent /installdir=... /nolaunch support for unattended IT upgrades
      string silentInstallDir = null;
      string silentDbDir = null;
      bool silent = false;
      bool noLaunch = false;
      foreach (string a in args ?? new string[0]) {
        if (string.Equals(a, "/SILENT", StringComparison.OrdinalIgnoreCase) || string.Equals(a, "--silent", StringComparison.OrdinalIgnoreCase)) silent = true;
        else if (string.Equals(a, "/NOLAUNCH", StringComparison.OrdinalIgnoreCase)) noLaunch = true;
        else if (a.StartsWith("/DIR=", StringComparison.OrdinalIgnoreCase)) silentInstallDir = a.Substring(5).Trim('"');
        else if (a.StartsWith("/DBDIR=", StringComparison.OrdinalIgnoreCase)) silentDbDir = a.Substring(7).Trim('"');
      }

      if (silent) {
        var ctx = DetectExistingInstall();
        string targetApp = !string.IsNullOrEmpty(silentInstallDir) ? silentInstallDir : ctx.InstallDir;
        string targetDb = !string.IsNullOrEmpty(silentDbDir) ? silentDbDir : ctx.DbDir;
        ExecuteInstallOrUpgrade(targetApp, targetDb, false, false, !noLaunch, null);
        return;
      }

      Application.Run(new SetupForm());
    }

    public sealed class InstallContext {
      public bool IsUpgrade { get; set; }
      public string ExistingVersion { get; set; }
      public string InstallDir { get; set; }
      public string DbDir { get; set; }
    }

    public static InstallContext DetectExistingInstall() {
      var ctx = new InstallContext {
        IsUpgrade = false,
        ExistingVersion = "",
        InstallDir = @"C:\CSCDeskPro",
        DbDir = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.CommonApplicationData), "CyberCafeStudio", "Database")
      };

      try {
        using (var rk = Registry.CurrentUser.OpenSubKey(@"Software\Microsoft\Windows\CurrentVersion\Uninstall\CyberCafeStudio")) {
          if (rk != null) {
            string loc = rk.GetValue("InstallLocation") as string;
            string ver = rk.GetValue("DisplayVersion") as string;
            if (!string.IsNullOrWhiteSpace(loc) && Directory.Exists(loc)) {
              ctx.InstallDir = loc;
              if (File.Exists(Path.Combine(loc, "CyberCafeStudio.exe"))) {
                ctx.IsUpgrade = true;
                ctx.ExistingVersion = string.IsNullOrWhiteSpace(ver) ? "1.0.0" : ver;
              }
            }
          }
        }
      } catch { }

      if (!ctx.IsUpgrade) {
        foreach (string probe in new[] { @"C:\CSCDeskPro", @"C:\CyberCafeStudio" }) {
          if (File.Exists(Path.Combine(probe, "CyberCafeStudio.exe"))) {
            ctx.IsUpgrade = true;
            ctx.ExistingVersion = "1.0.0";
            ctx.InstallDir = probe;
            break;
          }
        }
      }

      try {
        string cfg = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.CommonApplicationData), "CyberCafeStudio", "dbpath.txt");
        if (File.Exists(cfg)) {
          string dbFile = File.ReadAllText(cfg).Trim();
          if (!string.IsNullOrEmpty(dbFile)) {
            string dir = Path.GetDirectoryName(dbFile);
            if (!string.IsNullOrEmpty(dir)) ctx.DbDir = dir;
          }
        }
      } catch { }

      return ctx;
    }

    private static void StopRunningAppProcesses(string installDir) {
      foreach (string name in new[] { "CyberCafeStudio", "CSCDeskPro" }) {
        try {
          foreach (var proc in Process.GetProcessesByName(name)) {
            try {
              if (!proc.HasExited) {
                proc.CloseMainWindow();
                if (!proc.WaitForExit(1200)) {
                  proc.Kill();
                  proc.WaitForExit(2000);
                }
              }
            } catch { }
          }
        } catch { }
      }
      // Give OS file handle table a brief moment to release locks
      Thread.Sleep(250);
    }

    private static void CopyWithRetry(string src, string dest) {
      for (int attempt = 0; attempt < 8; attempt++) {
        try {
          File.Copy(src, dest, true);
          return;
        } catch (IOException) {
          Thread.Sleep(250);
        } catch (UnauthorizedAccessException) {
          Thread.Sleep(250);
        }
      }
      // Final fallback: move locked binary to .old so new binary writes cleanly
      string oldPath = dest + ".old";
      try { if (File.Exists(oldPath)) File.Delete(oldPath); } catch { }
      if (File.Exists(dest)) File.Move(dest, oldPath);
      File.Copy(src, dest, true);
    }

    private static void GrantUsersModify(string dirPath) {
      try {
        var di = new DirectoryInfo(dirPath);
        var sec = di.GetAccessControl();
        var users = new SecurityIdentifier(WellKnownSidType.BuiltinUsersSid, null);
        sec.AddAccessRule(new FileSystemAccessRule(users, FileSystemRights.Modify, InheritanceFlags.ContainerInherit | InheritanceFlags.ObjectInherit, PropagationFlags.None, AccessControlType.Allow));
        di.SetAccessControl(sec);
      } catch { }
    }

    private static void CreateShortcut(string lnkPath, string targetExe, string workDir) {
      Type shellType = Type.GetTypeFromProgID("WScript.Shell");
      object shell = Activator.CreateInstance(shellType);
      object sc = shellType.InvokeMember("CreateShortcut", BindingFlags.InvokeMethod, null, shell, new object[] { lnkPath });
      sc.GetType().InvokeMember("TargetPath", BindingFlags.SetProperty, null, sc, new object[] { targetExe });
      sc.GetType().InvokeMember("WorkingDirectory", BindingFlags.SetProperty, null, sc, new object[] { workDir });
      sc.GetType().InvokeMember("IconLocation", BindingFlags.SetProperty, null, sc, new object[] { targetExe + ",0" });
      sc.GetType().InvokeMember("Description", BindingFlags.SetProperty, null, sc, new object[] { "CSC Desk Pro — © Intellectual Technology" });
      sc.GetType().InvokeMember("Save", BindingFlags.InvokeMethod, null, sc, null);
    }

    public static void ExecuteInstallOrUpgrade(string installDir, string dbDir, bool createDesktop, bool createStartMenu, bool launchAfter, Action<int, string> onProgress) {
      Action<int, string> report = (pct, msg) => {
        if (onProgress != null) onProgress(pct, msg);
      };

      report(10, "Closing any running CSC Desk Pro instances...");
      StopRunningAppProcesses(installDir);

      report(20, "Preparing folders & preserving database...");
      Directory.CreateDirectory(installDir);
      Directory.CreateDirectory(dbDir);
      string appDataRoot = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.CommonApplicationData), "CyberCafeStudio");
      Directory.CreateDirectory(appDataRoot);
      GrantUsersModify(appDataRoot);
      GrantUsersModify(dbDir);

      // Preserve existing database file path on upgrade; never overwrite existing .mdb!
      string cfgPath = Path.Combine(appDataRoot, "dbpath.txt");
      string dbFile = Path.Combine(dbDir, "CyberCafeStudio.mdb");
      if (!File.Exists(cfgPath) || !string.Equals(Path.GetDirectoryName(File.ReadAllText(cfgPath).Trim()), dbDir, StringComparison.OrdinalIgnoreCase)) {
        File.WriteAllText(cfgPath, dbFile);
      }

      // Clean up legacy loose www folder from v1.0 upgrades so code stays RAM-protected
      string legacyWww = Path.Combine(installDir, "www");
      if (Directory.Exists(legacyWww)) {
        try { Directory.Delete(legacyWww, true); } catch { }
      }
      string legacyOld = Path.Combine(installDir, "CyberCafeStudio.exe.old");
      if (File.Exists(legacyOld)) {
        try { File.Delete(legacyOld); } catch { }
      }

      report(45, "Installing updated CSC Desk Pro v" + AppVersion + " files...");
      string tempZip = Path.Combine(Path.GetTempPath(), "ccs_payload_" + Guid.NewGuid().ToString("N") + ".zip");
      using (Stream res = Assembly.GetExecutingAssembly().GetManifestResourceStream("payload.zip")) {
        if (res == null) throw new Exception("Embedded setup payload missing.");
        using (var fs = File.Create(tempZip)) res.CopyTo(fs);
      }

      string tempExtract = Path.Combine(Path.GetTempPath(), "ccs_ext_" + Guid.NewGuid().ToString("N"));
      ZipFile.ExtractToDirectory(tempZip, tempExtract);
      File.Delete(tempZip);

      foreach (string dirPath in Directory.GetDirectories(tempExtract, "*", SearchOption.AllDirectories)) {
        Directory.CreateDirectory(dirPath.Replace(tempExtract, installDir));
      }
      foreach (string filePath in Directory.GetFiles(tempExtract, "*.*", SearchOption.AllDirectories)) {
        string dest = filePath.Replace(tempExtract, installDir);
        CopyWithRetry(filePath, dest);
      }
      try { Directory.Delete(tempExtract, true); } catch { }

      report(82, "Updating shortcuts & version registry...");
      string exePath = Path.Combine(installDir, "CyberCafeStudio.exe");
      string uninstPath = Path.Combine(installDir, "Uninstall.exe");

      if (createDesktop) {
        string oldDesk = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.DesktopDirectory), "Cyber Cafe Studio.lnk");
        if (File.Exists(oldDesk)) { try { File.Delete(oldDesk); } catch { } }
        string desktopLnk = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.DesktopDirectory), "CSC Desk Pro.lnk");
        CreateShortcut(desktopLnk, exePath, installDir);
      }
      if (createStartMenu) {
        string smDir = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.Programs), "CSC Desk Pro");
        Directory.CreateDirectory(smDir);
        CreateShortcut(Path.Combine(smDir, "CSC Desk Pro.lnk"), exePath, installDir);
        CreateShortcut(Path.Combine(smDir, "Uninstall CSC Desk Pro.lnk"), uninstPath, installDir);
      }

      try {
        using (var rk = Registry.CurrentUser.CreateSubKey(@"Software\Microsoft\Windows\CurrentVersion\Uninstall\CyberCafeStudio")) {
          rk.SetValue("DisplayName", "CSC Desk Pro");
          rk.SetValue("DisplayVersion", AppVersion);
          rk.SetValue("Publisher", "Intellectual Technology (intellectualtechnology.in)");
          rk.SetValue("HelpTelephone", "9803721979");
          rk.SetValue("InstallLocation", installDir);
          rk.SetValue("UninstallString", "\"" + uninstPath + "\"");
          rk.SetValue("DisplayIcon", exePath);
        }
      } catch { }

      report(100, "Complete! Installed CSC Desk Pro v" + AppVersion + " at " + installDir);

      if (launchAfter && File.Exists(exePath)) {
        Process.Start(new ProcessStartInfo(exePath) { WorkingDirectory = installDir, UseShellExecute = true });
      }
    }
  }

  internal sealed class SetupForm : Form {
    private readonly SetupProgram.InstallContext _ctx;
    private readonly TextBox _txtInstallDir;
    private readonly TextBox _txtDbDir;
    private readonly CheckBox _chkDesktop;
    private readonly CheckBox _chkStartMenu;
    private readonly CheckBox _chkLaunch;
    private readonly ProgressBar _bar;
    private readonly Label _lblStatus;
    private readonly Button _btnInstall;

    public SetupForm() {
      _ctx = SetupProgram.DetectExistingInstall();
      Text = _ctx.IsUpgrade
        ? "CSC Desk Pro — Upgrade Setup (v" + SetupProgram.AppVersion + ")"
        : "CSC Desk Pro — Setup Wizard (v" + SetupProgram.AppVersion + ")";
      try { Icon = Icon.ExtractAssociatedIcon(Application.ExecutablePath); } catch { }
      ClientSize = new Size(572, 464);
      FormBorderStyle = FormBorderStyle.FixedDialog;
      MaximizeBox = false;
      StartPosition = FormStartPosition.CenterScreen;
      Font = new Font("Segoe UI", 9.5f);
      BackColor = Color.White;

      var header = new Panel { Dock = DockStyle.Top, Height = 82, BackColor = Color.FromArgb(15, 23, 42) };
      PictureBox picLogo = null;
      try {
        using (Stream ls = Assembly.GetExecutingAssembly().GetManifestResourceStream("logo.png")) {
          if (ls != null) {
            picLogo = new PictureBox {
              Image = Image.FromStream(ls),
              SizeMode = PictureBoxSizeMode.Zoom,
              Location = new Point(16, 13),
              Size = new Size(56, 56)
            };
            header.Controls.Add(picLogo);
          }
        }
      } catch { }
      int hx = picLogo != null ? 84 : 20;
      header.Controls.Add(new Label {
        Text = _ctx.IsUpgrade
          ? "CSC Desk Pro — Upgrade v" + _ctx.ExistingVersion + " → v" + SetupProgram.AppVersion
          : "CSC Desk Pro — Windows Setup v" + SetupProgram.AppVersion,
        Location = new Point(hx, 13), Size = new Size(470, 26),
        ForeColor = Color.White, Font = new Font("Segoe UI", 13.5f, FontStyle.Bold)
      });
      header.Controls.Add(new Label {
        Text = "© 2026 Intellectual Technology (intellectualtechnology.in). All Rights Reserved. · M. 9803721979",
        Location = new Point(hx, 44), Size = new Size(480, 20),
        ForeColor = Color.FromArgb(148, 163, 184), Font = new Font("Segoe UI", 8.2f)
      });
      Controls.Add(header);

      int y = 94;
      if (_ctx.IsUpgrade) {
        var upgradeBanner = new Label {
          Text = "✓ Existing installation detected! Upgrading will keep ALL your Invoices, Settings, Rate Card, Templates & License intact.",
          Location = new Point(22, y), Size = new Size(528, 34),
          BackColor = Color.FromArgb(236, 253, 245),
          ForeColor = Color.FromArgb(6, 95, 70),
          BorderStyle = BorderStyle.FixedSingle,
          TextAlign = ContentAlignment.MiddleLeft,
          Padding = new Padding(8, 0, 8, 0),
          Font = new Font("Segoe UI", 8.5f, FontStyle.Bold)
        };
        Controls.Add(upgradeBanner);
        y += 44;
      }

      Controls.Add(new Label { Text = "Installation Folder (C:\\ Program Folder):", Location = new Point(22, y), AutoSize = true, Font = new Font("Segoe UI", 9f, FontStyle.Bold) });
      _txtInstallDir = new TextBox {
        Text = _ctx.InstallDir,
        Location = new Point(22, y + 22), Size = new Size(428, 26)
      };
      var btnBrowseApp = new Button { Text = "Browse...", Location = new Point(458, y + 21), Size = new Size(92, 27) };
      btnBrowseApp.Click += (s, e) => {
        using (var fbd = new FolderBrowserDialog { SelectedPath = _txtInstallDir.Text }) {
          if (fbd.ShowDialog() == DialogResult.OK) _txtInstallDir.Text = fbd.SelectedPath;
        }
      };
      y += 60;

      Controls.Add(new Label { Text = "Microsoft Access Database Folder (Invoices, Settings, Rates, Templates):", Location = new Point(22, y), AutoSize = true, Font = new Font("Segoe UI", 9f, FontStyle.Bold) });
      _txtDbDir = new TextBox { Text = _ctx.DbDir, Location = new Point(22, y + 22), Size = new Size(428, 26) };
      var btnBrowseDb = new Button { Text = "Browse...", Location = new Point(458, y + 21), Size = new Size(92, 27) };
      btnBrowseDb.Click += (s, e) => {
        using (var fbd = new FolderBrowserDialog { SelectedPath = _txtDbDir.Text }) {
          if (fbd.ShowDialog() == DialogResult.OK) _txtDbDir.Text = fbd.SelectedPath;
        }
      };
      y += 62;

      _chkDesktop = new CheckBox { Text = "Desktop Shortcut", Checked = true, Location = new Point(22, y), AutoSize = true };
      _chkStartMenu = new CheckBox { Text = "Start Menu Shortcut", Checked = true, Location = new Point(195, y), AutoSize = true };
      _chkLaunch = new CheckBox { Text = "Launch after " + (_ctx.IsUpgrade ? "Upgrade" : "Install"), Checked = true, Location = new Point(380, y), AutoSize = true };
      y += 34;

      _bar = new ProgressBar { Location = new Point(22, y), Size = new Size(528, 22), Minimum = 0, Maximum = 100 };
      y += 28;
      _lblStatus = new Label {
        Text = _ctx.IsUpgrade ? "Ready to upgrade existing CSC Desk Pro safely." : "Ready to install on your computer.",
        Location = new Point(22, y), Size = new Size(528, 34), ForeColor = Color.FromArgb(71, 85, 105)
      };

      var chkEula = new CheckBox {
        Text = "Accept License Terms",
        Checked = true,
        Location = new Point(22, 419), AutoSize = true,
        Font = new Font("Segoe UI", 8.5f)
      };
      var lnkTerms = new LinkLabel {
        Text = "View EULA",
        Location = new Point(176, 420), AutoSize = true,
        Font = new Font("Segoe UI", 8.5f)
      };
      lnkTerms.Click += (s, e) => {
        MessageBox.Show(
          "CSC Desk Pro — End User License Agreement (EULA)\n\n" +
          "© 2026 Intellectual Technology (intellectualtechnology.in). All Rights Reserved.\n\n" +
          "1. Licensed per Cyber Cafe / CSC terminal as specified in your product key.\n" +
          "2. All customer documents stay 100% private on your local computer.\n" +
          "3. Decompilation, reverse engineering, or keygen redistribution is prohibited.\n\n" +
          "Support & Licensing: M. 9803721979",
          "License Agreement", MessageBoxButtons.OK, MessageBoxIcon.Information);
      };
      chkEula.CheckedChanged += (s, e) => { _btnInstall.Enabled = chkEula.Checked; };

      _btnInstall = new Button {
        Text = _ctx.IsUpgrade ? "Upgrade Now" : "Install Now",
        Location = new Point(304, 412), Size = new Size(146, 36),
        BackColor = Color.FromArgb(37, 99, 235), ForeColor = Color.White, FlatStyle = FlatStyle.Flat,
        Font = new Font("Segoe UI", 9.5f, FontStyle.Bold)
      };
      var btnCancel = new Button { Text = "Cancel", Location = new Point(460, 412), Size = new Size(90, 36) };
      btnCancel.Click += (s, e) => Close();
      _btnInstall.Click += (s, e) => RunInstall();

      Controls.AddRange(new Control[] { _txtInstallDir, btnBrowseApp, _txtDbDir, btnBrowseDb, _chkDesktop, _chkStartMenu, _chkLaunch, _bar, _lblStatus, chkEula, lnkTerms, _btnInstall, btnCancel });
    }

    private void RunInstall() {
      _btnInstall.Enabled = false;
      try {
        string installDir = _txtInstallDir.Text.Trim();
        string dbDir = _txtDbDir.Text.Trim();
        if (string.IsNullOrEmpty(installDir) || string.IsNullOrEmpty(dbDir)) {
          MessageBox.Show("Please choose valid installation and database paths.", "Setup", MessageBoxButtons.OK, MessageBoxIcon.Warning);
          _btnInstall.Enabled = true;
          return;
        }

        SetupProgram.ExecuteInstallOrUpgrade(
          installDir, dbDir, _chkDesktop.Checked, _chkStartMenu.Checked, _chkLaunch.Checked,
          (pct, msg) => {
            _bar.Value = Math.Max(0, Math.Min(100, pct));
            _lblStatus.Text = msg;
            Application.DoEvents();
          });

        if (!_chkLaunch.Checked) {
          MessageBox.Show(
            (_ctx.IsUpgrade ? "Upgraded " : "Installed ") + "CSC Desk Pro v" + SetupProgram.AppVersion + " cleanly!\n\nLocation: " + installDir + "\nDatabase: " + Path.Combine(dbDir, "CyberCafeStudio.mdb"),
            "Setup Complete", MessageBoxButtons.OK, MessageBoxIcon.Information);
        }
        Close();
      } catch (Exception ex) {
        _lblStatus.Text = "Setup error: " + ex.Message;
        MessageBox.Show("Setup failed:\n" + ex.Message, "Setup Error", MessageBoxButtons.OK, MessageBoxIcon.Error);
        _btnInstall.Enabled = true;
      }
    }
  }
}
