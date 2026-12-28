using System;
using System.Diagnostics;
using System.Runtime.InteropServices;
using System.Text;
using System.Threading;

// Address only the installed OpenAI desktop package. Never consume arbitrary
// executable names, endpoints, paths, command lines or chat text from QQ.
internal static class DesktopHost {
    private const string Family = "OpenAI.Codex_2p2nqsd0c76g0";
    private const string AppId = Family + "!App";
    [ComImport, Guid("45BA127D-10A8-46EA-8AB7-56EA9078943C")]
    private class ActivationManager { }
    [ComImport, Guid("2E941141-7F97-4756-BA1D-9DECDE894A3D"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
    private interface IActivationManager {
        [PreserveSig] int ActivateApplication([MarshalAs(UnmanagedType.LPWStr)] string app,
            [MarshalAs(UnmanagedType.LPWStr)] string args, uint options, out uint process);
    }
    [DllImport("kernel32.dll", CharSet=CharSet.Unicode, ExactSpelling=true)]
    private static extern int GetPackageFamilyName(IntPtr process, ref uint length, StringBuilder family);

    private static bool Running() {
        int session;
        using (var self = Process.GetCurrentProcess()) session = self.SessionId;
        foreach (var name in new [] { "ChatGPT", "Codex" }) {
            var apps = Process.GetProcessesByName(name);
            try {
                foreach (var app in apps) {
                    try {
                        if (app.SessionId != session || !String.Equals(app.MainModule.ModuleName, name + ".exe", StringComparison.OrdinalIgnoreCase)) continue;
                        // Do not count a bundled CLI, language extension, or a helper in resources.
                        if (app.MainModule.FileName.IndexOf(@"\app\resources\", StringComparison.OrdinalIgnoreCase) >= 0) continue;
                        uint length = 256;
                        var family = new StringBuilder((int)length);
                        if (GetPackageFamilyName(app.Handle, ref length, family)==0 && family.ToString().Equals(Family, StringComparison.OrdinalIgnoreCase))
                            return true;
                    } catch (Exception) { /* A process can exit between enumeration and query. */ }
                }
            } finally { foreach (var app in apps) app.Dispose(); }
        }
        return false;
    }

    // Exit status is the only result passed to the local service. Invoked before
    // the GUI singleton check so these helpers never bring up another workbench.
    internal static int Run(string action) {
        try {
            Guid id;
            bool start = action == "start";
            if (action == "status") return Running() ? 0 : 10;
            if (start && Running()) return 0;
            string args = "";
            if (!start) {
                if (!Guid.TryParseExact(action, "D", out id) || id == Guid.Empty) return 12;
                args = "--single-argument codex://threads/" + id.ToString("D");
            }
            var manager = (IActivationManager)new ActivationManager();
            uint pid;
            try {
                if (manager.ActivateApplication(AppId, args, 0, out pid) < 0) return 11;
            } finally { Marshal.ReleaseComObject(manager); }
            for (var n=0; n<24; n++) {
                if (Running()) return 0;
                Thread.Sleep(250);
            }
            return 10;
        } catch (Exception) { return 11; }
    }
}
