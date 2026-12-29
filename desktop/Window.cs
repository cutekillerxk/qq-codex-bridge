using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.Drawing;
using System.IO;
using System.Reflection;
using System.Text;
using System.Threading;
using System.Threading.Tasks;
using System.Web.Script.Serialization;
using System.Windows.Forms;
using Microsoft.Web.WebView2.Core;
using Microsoft.Web.WebView2.WinForms;

[assembly: AssemblyTitle("QQ Codex")]
[assembly: AssemblyProduct("QQ Codex")]
[assembly: AssemblyDescription("QQ 与本机 Codex 的个人会话工作台")]
[assembly: AssemblyVersion("2.4.7.0")]
[assembly: AssemblyFileVersion("2.4.7.0")]

internal static class Program {
    [STAThread]
    private static void Main(string[] args) {
        if (args.Length > 0 && args[0] == "--desktop-host") {
            Environment.ExitCode = args.Length == 2 ? DesktopHost.Run(args[1]) : 12;
            return;
        }
        bool first;
        bool restart = false;
        using (var mutex = new Mutex(true, @"Local\QQCodexBridgeDesktop2", out first))
        using (var wake = new EventWaitHandle(false, EventResetMode.AutoReset, @"Local\QQCodexBridgeDesktopWake2")) {
            if (!first) { wake.Set(); return; }
            Application.EnableVisualStyles();
            Application.SetCompatibleTextRenderingDefault(false);
            using (var window = new BridgeWindow()) {
                var listener = ThreadPool.RegisterWaitForSingleObject(wake, delegate(object state, bool timedOut) {
                    window.Ui(window.Restore);
                }, null, Timeout.Infinite, false);
                Application.Run(window);
                listener.Unregister(null);
                restart = window.RestartRequested;
            }
            mutex.ReleaseMutex();
        }
        if (restart) {
            Process.Start(new ProcessStartInfo(Application.ExecutablePath) {
                UseShellExecute = false, WorkingDirectory = AppDomain.CurrentDomain.BaseDirectory,
                WindowStyle = ProcessWindowStyle.Normal
            });
        }
    }
}

internal sealed class BridgeWindow : Form {
    private const string TitleText = "QQ Codex";
    private const string Host = "app.qqcodex.local";
    private const string Page = "https://" + Host + "/index.html";
    private readonly string root = AppDomain.CurrentDomain.BaseDirectory;
    private readonly JavaScriptSerializer json = new JavaScriptSerializer { MaxJsonLength = 8000000 };
    private readonly WebView2 view = new WebView2();
    private readonly NotifyIcon tray = new NotifyIcon();
    private readonly UTF8Encoding utf8 = new UTF8Encoding(false);
    private Process service;
    private StreamWriter input;
    private bool hideOnClose = true, busy, desktopTask, dirty, quit, closing, warned, loaded;
    private bool wasMinimized;
    internal bool RestartRequested { get; private set; }
    private readonly Label splash = new Label();
    private readonly ToolStripMenuItem status = new ToolStripMenuItem("正在启动");

    public BridgeWindow() {
        Text = TitleText;
        Icon = Icon.ExtractAssociatedIcon(Application.ExecutablePath);
        StartPosition = FormStartPosition.Manual;
        BackColor = Color.White;
        float scale;
        using (Graphics g = CreateGraphics()) { scale = Math.Max(1, g.DpiX / 96f); }
        Rectangle area = Screen.FromPoint(Cursor.Position).WorkingArea;
        MinimumSize = new Size(Math.Min(area.Width, (int)(880 * scale)), Math.Min(area.Height,(int)(620 * scale)));
        Size = new Size(Math.Min(area.Width - 32,(int)(1230 * scale)), Math.Min(area.Height - 38,(int)(826 * scale)));
        // CreateGraphics can allocate the HWND before Size has been set. Centre the
        // final rectangle instead of leaving a resized form at the old origin.
        Location = new Point(area.Left + (area.Width - Width) / 2, area.Top + (area.Height - Height) / 2);
        splash.Dock = DockStyle.Fill;
        splash.TextAlign = ContentAlignment.MiddleCenter;
        splash.Font = new Font("Microsoft YaHei UI", 12f);
        splash.ForeColor = Color.FromArgb(70,89,124);
        splash.Text = "正在打开 QQ Codex…";
        view.Dock = DockStyle.Fill;
        view.DefaultBackgroundColor = Color.White;
        Controls.Add(view);
        Controls.Add(splash);
        splash.BringToFront();
        var menu = new ContextMenuStrip();
        status.Enabled = false;
        menu.Items.Add(status);
        menu.Items.Add("显示工作台", null, (s,e) => Restore());
        menu.Items.Add("重启工作台", null, (s,e) => RequestExit(true));
        menu.Items.Add(new ToolStripSeparator());
        menu.Items.Add("退出 QQ Codex", null, (s,e) => RequestExit(false));
        tray.Icon = Icon;
        tray.Visible = true;
        tray.Text = TitleText;
        tray.ContextMenuStrip = menu;
        tray.MouseClick += (s,e) => { if (e.Button == MouseButtons.Left) Restore(); };
        Shown += async (s,e) => await Start();
        Resize += (s,e) => {
            if (!loaded || closing) return;
            if (WindowState == FormWindowState.Minimized) {
                wasMinimized = true;
                view.Visible = false;
            } else if (wasMinimized) {
                wasMinimized = false;
                Ui(RefreshView);
            }
        };
        Activated += (s,e) => {
            if (loaded && !closing && WindowState != FormWindowState.Minimized) {
                if (!view.Visible) Ui(RefreshView);
                else Post("{\"event\":\"change\"}");
            }
        };
        FormClosing += OnClosing;
        FormClosed += (s,e) => { tray.Visible = false; tray.Dispose(); menu.Dispose(); };
    }

    internal void Ui(Action callback) {
        try { if (IsHandleCreated && !IsDisposed) BeginInvoke(callback); }
        catch (InvalidOperationException) { }
    }

    internal void Restore() {
        if (closing || IsDisposed) return;
        if (WindowState == FormWindowState.Minimized) WindowState = FormWindowState.Normal;
        if (WindowState == FormWindowState.Normal) {
            Rectangle area = Screen.FromRectangle(Bounds).WorkingArea;
            if (!area.Contains(Bounds)) {
                Size = new Size(Math.Min(area.Width,Width),Math.Min(area.Height,Height));
                Location = new Point(area.Left + (area.Width - Width) / 2, area.Top + (area.Height - Height) / 2);
            }
        }
        Show();
        BringToFront();
        Activate();
        Ui(RefreshView);
    }

    private void RefreshView() {
        if (!loaded || closing || !Visible || WindowState == FormWindowState.Minimized) return;
        // Re-attach the child surface after a minimized / hidden parent is restored.
        // Keep the page alive so the selected conversation and unsent input survive.
        view.Visible = false;
        view.Bounds = ClientRectangle;
        view.Visible = true;
        view.BringToFront();
        view.Refresh();
        if (ContainsFocus) view.Focus();
        Post("{\"event\":\"change\"}");
    }

    private void RequestExit(bool restart) {
        if (closing) return;
        RestartRequested = restart;
        quit = true;
        Close();
    }

    private async Task Start() {
        try {
            if (!File.Exists(Path.Combine(root, "web", "index.html"))) throw new FileNotFoundException();
            string user = Environment.GetEnvironmentVariable("QQ_CODEX_HOME");
            if (String.IsNullOrEmpty(user)) user = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData),"QQCodexBridge");
            var environment = await CoreWebView2Environment.CreateAsync(null, Path.Combine(user,"WebView"), null);
            if (closing) return;
            await view.EnsureCoreWebView2Async(environment);
            var web = view.CoreWebView2;
            web.Settings.AreDevToolsEnabled = false;
            web.Settings.AreDefaultContextMenusEnabled = false;
            web.Settings.AreBrowserAcceleratorKeysEnabled = false;
            web.Settings.AreHostObjectsAllowed = false;
            web.Settings.AreDefaultScriptDialogsEnabled = false;
            web.Settings.IsPasswordAutosaveEnabled = false;
            web.Settings.IsGeneralAutofillEnabled = false;
            web.Settings.IsStatusBarEnabled = false;
            web.Settings.IsZoomControlEnabled = false;
            web.Settings.IsWebMessageEnabled = true;
            web.SetVirtualHostNameToFolderMapping(Host,Path.Combine(root,"web"),CoreWebView2HostResourceAccessKind.DenyCors);
            web.NavigationStarting += (s,e) => { e.Cancel = e.Uri != Page; };
            web.NewWindowRequested += (s,e) => { e.Handled = true; };
            web.PermissionRequested += (s,e) => { e.State = CoreWebView2PermissionState.Deny; };
            web.DownloadStarting += (s,e) => { e.Cancel = true; };
            web.WebMessageReceived += OnMessage;
            web.NavigationCompleted += (s,e) => {
                if (!e.IsSuccess) { Fatal("无法打开本机界面，请确认 web 目录已完整解压。"); return; }
                loaded = true;
                splash.Visible = false;
                view.Focus();
            };
            web.ProcessFailed += (s,e) => {
                if (e.ProcessFailedKind == CoreWebView2ProcessFailedKind.RenderProcessExited && !closing) web.Reload();
            };
            StartService();
            web.Navigate(Page);
        } catch (WebView2RuntimeNotFoundException) {
            Fatal("请先安装 Microsoft Edge WebView2 Runtime，再重新打开。");
        } catch (FileNotFoundException) {
            Fatal("缺少启动文件。请完整解压应用，并确认已安装 Node.js 24.12 或更新版本。");
        } catch (Exception ex) {
            Fatal("桌面窗口启动失败（" + ex.GetType().Name + "）。请检查 WebView2 和本机运行环境。");
        }
    }

    private string NodePath() {
        foreach (string file in new [] {
            Path.Combine(root,"runtime","node.exe"),
            Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.ProgramFiles),"nodejs","node.exe"),
            Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData),"Programs","nodejs","node.exe")
        }) if (File.Exists(file)) return file;
        foreach(string part in (Environment.GetEnvironmentVariable("PATH") ?? "").Split(Path.PathSeparator)) {
            string dir = part.Trim('"');
            if (Path.IsPathRooted(dir) && File.Exists(Path.Combine(dir,"node.exe"))) return Path.Combine(dir,"node.exe");
        }
        throw new FileNotFoundException();
    }

    private void StartService() {
        // A portable workbench can be renamed. Identify the actual running host
        // to its own child, never via a WebView field or a QQ message.
        string name = Path.GetFileName(Application.ExecutablePath);
        var info = new ProcessStartInfo(NodePath(), "--disable-warning=ExperimentalWarning src/desktop.ts --workbench-host \"" + name + "\"");
        info.WorkingDirectory = root;
        info.CreateNoWindow = true;
        info.UseShellExecute = false;
        info.RedirectStandardInput = info.RedirectStandardOutput = info.RedirectStandardError = true;
        info.StandardOutputEncoding = info.StandardErrorEncoding = utf8;
        info.EnvironmentVariables.Remove("NODE_OPTIONS");
        info.EnvironmentVariables.Remove("NODE_PATH");
        service = new Process { StartInfo=info, EnableRaisingEvents=true };
        service.OutputDataReceived += (s,e) => {
            if (!String.IsNullOrEmpty(e.Data) && e.Data[0] == '{') Ui(delegate { Post(e.Data); });
        };
        service.ErrorDataReceived += (s,e) => { };
        service.Exited += (s,e) => Ui(delegate {
            if (!closing) Fatal("本机服务已退出。请确认 Node.js 版本至少为 24.12，并保留完整的 src 与 node_modules 目录。");
        });
        service.Start();
        input = new StreamWriter(service.StandardInput.BaseStream, utf8) { AutoFlush = true };
        service.BeginOutputReadLine();
        service.BeginErrorReadLine();
    }

    private void Post(string data) {
        if (closing || view.CoreWebView2 == null || view.CoreWebView2.Source != Page) return;
        try { view.CoreWebView2.PostWebMessageAsJson(data); }
        catch (Exception) { if (loaded && !closing) Fatal("界面通信失败，请重新打开应用。"); }
    }

    private void Fatal(string text) {
        if (closing) return;
        quit = true;
        MessageBox.Show(this,text,TitleText,MessageBoxButtons.OK,MessageBoxIcon.Error);
        Close();
    }

    private static bool Flag(Dictionary<string,object> obj, string key) {
        return obj != null && obj.ContainsKey(key) && obj[key] is bool && (bool)obj[key];
    }
    // The UI may select a destination, never supply a URL, command or arguments.
    private static string GuideDestination(Dictionary<string,object> parameters) {
        object target;
        if (parameters == null || parameters.Count != 1 || !parameters.TryGetValue("target", out target)) return null;
        switch (target as string) {
            case "platform": return "https://q.qq.com/#/apps";
            case "bots": return "https://q.qq.com/#/app/bot";
            case "guide": return "https://github.com/cutekillerxk/qq-codex-bridge/blob/main/docs/qq-bot-setup.md";
            default: return null;
        }
    }
    private static bool OpenGuideLink(Dictionary<string,object> parameters) {
        var address = GuideDestination(parameters);
        if (address == null) return false;
        try {
            // A running default browser can accept the URL without returning a process.
            using (Process browser = Process.Start(new ProcessStartInfo(address) { UseShellExecute = true })) {}
            return true;
        } catch (System.ComponentModel.Win32Exception) { return false; }
          catch (InvalidOperationException) { return false; }
          catch (System.Security.SecurityException) { return false; }
    }
    private void OnMessage(object sender, CoreWebView2WebMessageReceivedEventArgs e) {
        if (closing || e.Source != Page) return;
        try {
            string line = e.WebMessageAsJson;
            if (line.Length > 128000) return;
            var data = json.Deserialize<Dictionary<string,object>>(line);
            var method = (string)data["method"];
            int id = Convert.ToInt32(data["id"]);
            var p = data.ContainsKey("params") ? data["params"] as Dictionary<string,object> : null;
            if (method == "host") {
                hideOnClose = Flag(p,"tray");
                busy = Flag(p,"busy");
                desktopTask = Flag(p,"desktopTask");
                dirty = Flag(p,"dirty");
                string label = busy ? "正在处理" : Flag(p,"online") ? "已连接" : "未连接";
                status.Text = "QQ 机器人  ·  " + label;
                tray.Text = TitleText + "  ·  " + label;
                return;
            }
            if (method == "quit" || method == "restart") { RequestExit(method=="restart"); return; }
            if (method == "openGuideLink") {
                Post(json.Serialize(new { id=id, ok=true, result=OpenGuideLink(p) }));
                return;
            }
            if (method == "folder" || method == "binary") {
                string result = null;
                string current = p != null && p.ContainsKey("path") ? p["path"] as string : null;
                if (method == "folder") {
                    using (var dlg = new FolderBrowserDialog()) {
                        dlg.Description = "请选择项目工作目录";
                        if (Directory.Exists(current)) dlg.SelectedPath = current;
                        if (dlg.ShowDialog(this) == DialogResult.OK) result = dlg.SelectedPath;
                    }
                } else {
                    using (var dlg = new OpenFileDialog()) {
                        dlg.Title = "选择 Codex 程序";
                        dlg.Filter = "Codex 程序|codex.exe;codex.js;codex.mjs|程序与脚本|*.exe;*.js;*.mjs";
                        if (File.Exists(current)) dlg.FileName = current;
                        if (dlg.ShowDialog(this) == DialogResult.OK) result = dlg.FileName;
                    }
                }
                Post(json.Serialize(new { id=id, ok=true, result=result }));
                return;
            }
            if (method == "shutdown" || line.IndexOfAny(new [] {'\r','\n'}) >= 0) return;
            if (input != null && !service.HasExited) input.WriteLine(line);
        } catch (IOException) {
            Fatal("本机服务通信中断。请重新打开工作台。");
        } catch (Exception) {
            Post(json.Serialize(new { @event="nativeError" }));
        }
    }

    private async void OnClosing(object sender, FormClosingEventArgs e) {
        if (closing) return;
        bool forced = e.CloseReason == CloseReason.WindowsShutDown || e.CloseReason == CloseReason.TaskManagerClosing;
        if (!quit && hideOnClose && loaded && !forced) {
            e.Cancel = true;
            view.Visible = false;
            Hide();
            if (!warned) {
                warned = true;
                tray.ShowBalloonTip(2400,TitleText,"已收至系统托盘。点击图标恢复，右键可退出。",ToolTipIcon.Info);
            }
            return;
        }
        if (!forced && (busy || dirty)) {
            string action = RestartRequested ? "重启" : "退出";
            string message = (busy ? (desktopTask ? action+"只会停止等待，任务可能仍在 Codex 桌面端运行。" :
                action+"会中断当前处理并请求停止本机任务。") : "") +
                (dirty ? "未保存的设置会丢失。" : "") + "\n确定"+action+"吗？";
            if (MessageBox.Show(this,message,TitleText,MessageBoxButtons.OKCancel,
                MessageBoxIcon.Warning,MessageBoxDefaultButton.Button2) != DialogResult.OK) {
                e.Cancel = true;
                quit = false;
                RestartRequested = false;
                return;
            }
        }
        closing = true;
        tray.Visible = false;
        if (input == null || service == null || service.HasExited) return;
        e.Cancel = !forced;
        Hide();
        try {
            input.WriteLine("{\"method\":\"shutdown\",\"id\":-1}");
            input.Close();
            if (!forced) {
                await Task.Yield();
                bool stopped = await Task.Run(() => service.WaitForExit(18000));
                if (!stopped && !service.HasExited) service.Kill();
            }
        } catch (Exception) { }
        finally { if (!forced) Ui(Close); }
    }
}
