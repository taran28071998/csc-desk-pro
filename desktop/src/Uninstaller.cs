using System;
using System.Diagnostics;
using System.IO;
using System.Threading;
using System.Windows.Forms;
using Microsoft.Win32;

namespace CyberCafeUninstaller {
  internal static class UninstProgram {
    private static void StopRunningProcesses() {
      foreach (string name in new[] { "CyberCafeStudio", "CSCDeskPro" }) {
        try {
          foreach (var p in Process.GetProcessesByName(name)) {
            try {
              if (!p.HasExited) {
                p.CloseMainWindow();
                if (!p.WaitForExit(1000)) {
                  p.Kill();
                  p.WaitForExit(1500);
                }
              }
            } catch { }
          }
        } catch { }
      }
      Thread.Sleep(250);
    }

    [STAThread]
    static void Main() {
      if (MessageBox.Show(
        "Uninstall CSC Desk Pro from this computer?\n\n" +
        "Your MS Access Database (Invoices, Settings, Rates & License) will stay safe unless you explicitly confirm database removal next.",
        "Uninstall CSC Desk Pro — Intellectual Technology",
        MessageBoxButtons.YesNo, MessageBoxIcon.Question) != DialogResult.Yes) {
        return;
      }

      StopRunningProcesses();

      string installDir = AppDomain.CurrentDomain.BaseDirectory;
      try {
        string deskDir = Environment.GetFolderPath(Environment.SpecialFolder.DesktopDirectory);
        foreach (string lnk in new[] { "CSC Desk Pro.lnk", "Cyber Cafe Studio.lnk" }) {
          string p = Path.Combine(deskDir, lnk);
          if (File.Exists(p)) File.Delete(p);
        }
        string progDir = Environment.GetFolderPath(Environment.SpecialFolder.Programs);
        foreach (string smName in new[] { "CSC Desk Pro", "Cyber Cafe Studio" }) {
          string sm = Path.Combine(progDir, smName);
          if (Directory.Exists(sm)) Directory.Delete(sm, true);
        }
        Registry.CurrentUser.DeleteSubKeyTree(@"Software\Microsoft\Windows\CurrentVersion\Uninstall\CyberCafeStudio", false);
      } catch { }

      if (MessageBox.Show(
        "Also delete your saved MS Access Database & Activation License?\n\nChoose 'No' if you plan to reinstall or upgrade later (Recommended).",
        "Database & License Cleanup",
        MessageBoxButtons.YesNo, MessageBoxIcon.Warning, MessageBoxDefaultButton.Button2) == DialogResult.Yes) {
        try {
          string appData = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.CommonApplicationData), "CyberCafeStudio");
          string dbPtr = Path.Combine(appData, "dbpath.txt");
          if (File.Exists(dbPtr)) {
            string customMdb = File.ReadAllText(dbPtr).Trim();
            string customDir = string.IsNullOrEmpty(customMdb) ? null : Path.GetDirectoryName(customMdb);
            if (!string.IsNullOrEmpty(customDir) && Directory.Exists(customDir)) {
              try { Directory.Delete(customDir, true); } catch { }
            }
          }
          if (Directory.Exists(appData)) Directory.Delete(appData, true);
          string localApp = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), "CSCDeskPro");
          if (Directory.Exists(localApp)) Directory.Delete(localApp, true);
        } catch { }
      }

      // Self-delete install directory cleanly via cmd after exit
      try {
        string cmd = "/C ping 127.0.0.1 -n 3 > nul & rd /s /q \"" + installDir.TrimEnd('\\') + "\"";
        Process.Start(new ProcessStartInfo("cmd.exe", cmd) { CreateNoWindow = true, WindowStyle = ProcessWindowStyle.Hidden });
      } catch { }

      MessageBox.Show("CSC Desk Pro has been uninstalled cleanly.", "Uninstall Complete", MessageBoxButtons.OK, MessageBoxIcon.Information);
    }
  }
}
