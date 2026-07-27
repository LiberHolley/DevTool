using System;
using System.Collections;
using System.Collections.Generic;
using System.Diagnostics;
using System.Drawing;
using System.IO;
using System.Net;
using System.Text;
using System.Threading;
using System.Windows.Forms;
using Microsoft.Web.WebView2.Core;
using Microsoft.Web.WebView2.WinForms;

/// <summary>
/// Portable DevTool launcher — WebView2 main window + tray, hidden backend.
/// </summary>
internal static class DevToolLauncher
{
    private const string MutexName = "Global\\DevTool.Client.SingleInstance";
    private const string ActivateEventName = "Local\\DevTool.Client.Activate";
    private const string AppUrl = "http://127.0.0.1:55555";
    private const string HealthUrl = "http://127.0.0.1:55555/api/health";
    private const int StartupTimeoutSeconds = 90;

    private static Mutex _singleInstanceMutex;
    private static EventWaitHandle _activateEvent;
    private static MainForm _mainForm;

    [STAThread]
    private static int Main(string[] args)
    {
        Application.EnableVisualStyles();
        Application.SetCompatibleTextRenderingDefault(false);

        try
        {
            return Run(args ?? new string[0]);
        }
        catch (Exception ex)
        {
            ShowError("DevTool 启动失败", ex.Message);
            return 1;
        }
    }

    private static int Run(string[] args)
    {
        bool consoleMode;
        string[] forwarded = ExtractConsoleFlag(args, out consoleMode);

        if (!consoleMode && !TryAcquireSingleInstance())
        {
            SignalActivateExisting();
            return 0;
        }

        string baseDir = GetBaseDir();
        Directory.SetCurrentDirectory(baseDir);

        string main = Path.Combine(baseDir, "backend", "main.py");
        if (!File.Exists(main))
        {
            ShowError("DevTool", "未找到 backend\\main.py:\n" + main);
            return 1;
        }

        string py = ResolvePython(baseDir, consoleMode);
        if (string.IsNullOrEmpty(py))
        {
            ShowError(
                "DevTool",
                "未找到可用的 Python。\n请安装 Python 3.10+，或在 DevTool 目录创建 .venv，"
                    + "或使用便携版自带的 python\\python.exe。"
            );
            return 1;
        }

        string dataDir = ResolveDataDir();
        string logFile = Path.Combine(
            Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData),
            "DevTool",
            "log",
            "backend.log"
        );

        var psi = BuildProcessStartInfo(py, main, forwarded, baseDir, dataDir, consoleMode, logFile);
        Process proc = StartBackendProcess(psi, consoleMode, logFile);
        if (proc == null)
        {
            return 1;
        }

        if (!WaitForServerReady(proc, StartupTimeoutSeconds))
        {
            string detail = BuildStartupFailureMessage(proc, consoleMode ? null : logFile);
            ShowError("DevTool 未能启动", detail);
            TryTerminate(proc);
            if (consoleMode)
            {
                PauseConsole();
            }
            return 1;
        }

        if (consoleMode)
        {
            TryOpenExternalBrowser();
            proc.WaitForExit();
            int code = proc.ExitCode;
            if (code != 0)
            {
                Console.WriteLine("[DevTool] 已退出，代码: " + code);
                PauseConsole();
            }
            return code;
        }

        EnsureActivateEvent();
        _mainForm = new MainForm();
        Application.Run(new TrayAppContext(proc, _mainForm));
        return 0;
    }

    private static string ResolveDataDir()
    {
        string dataDir = FirstNonEmpty(
            Environment.GetEnvironmentVariable("VELIS_DEVTOOL_DATA_DIR"),
            Environment.GetEnvironmentVariable("DEVTOOL_DATA_DIR")
        );
        if (!string.IsNullOrWhiteSpace(dataDir))
        {
            return dataDir;
        }

        string steamId = FirstNonEmpty(
            Environment.GetEnvironmentVariable("VELIS_STEAM_ID_64"),
            Environment.GetEnvironmentVariable("DEVTOOL_STEAM_ID_64")
        );
        if (!string.IsNullOrWhiteSpace(steamId))
        {
            return Path.Combine(
                Environment.GetFolderPath(Environment.SpecialFolder.ApplicationData),
                "Velis",
                steamId.Trim(),
                "DevTool"
            );
        }

        return Path.Combine(
            Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData),
            "DevTool",
            "data"
        );
    }

    private static ProcessStartInfo BuildProcessStartInfo(
        string py,
        string main,
        string[] forwarded,
        string baseDir,
        string dataDir,
        bool consoleMode,
        string logFile)
    {
        var psi = new ProcessStartInfo
        {
            FileName = py,
            Arguments = Quote(main) + BuildForwardedArgs(forwarded),
            WorkingDirectory = baseDir,
            UseShellExecute = false,
            CreateNoWindow = !consoleMode,
        };

        CopyEnvironment(psi);
        bool packaged = File.Exists(Path.Combine(baseDir, "python", "python.exe"))
            || File.Exists(Path.Combine(baseDir, "python", "pythonw.exe"));
        if (packaged)
        {
            psi.EnvironmentVariables["DEVTOOL_PACKAGED"] = "1";
        }
        psi.EnvironmentVariables["DEVTOOL_DATA_DIR"] = dataDir;
        psi.EnvironmentVariables["VELIS_DEVTOOL_DATA_DIR"] = dataDir;
        psi.EnvironmentVariables["PYTHONUNBUFFERED"] = "1";

        if (!consoleMode)
        {
            try
            {
                Directory.CreateDirectory(Path.GetDirectoryName(logFile));
                File.WriteAllText(
                    logFile,
                    string.Format("[{0:yyyy-MM-dd HH:mm:ss}] DevTool 启动{1}", DateTime.Now, Environment.NewLine),
                    Encoding.UTF8
                );
            }
            catch
            {
                // ignore
            }

            psi.RedirectStandardOutput = true;
            psi.RedirectStandardError = true;
            psi.StandardOutputEncoding = Encoding.UTF8;
            psi.StandardErrorEncoding = Encoding.UTF8;
        }

        return psi;
    }

    private static Process StartBackendProcess(ProcessStartInfo psi, bool consoleMode, string logFile)
    {
        Process proc = Process.Start(psi);
        if (proc == null)
        {
            ShowError("DevTool", "无法启动 Python 进程");
            return null;
        }

        if (!consoleMode && !string.IsNullOrEmpty(logFile))
        {
            StartLogPump(proc.StandardOutput, logFile);
            StartLogPump(proc.StandardError, logFile);
        }

        return proc;
    }

    private static bool TryAcquireSingleInstance()
    {
        try
        {
            bool created;
            _singleInstanceMutex = new Mutex(true, MutexName, out created);
            return created;
        }
        catch
        {
            return true;
        }
    }

    private static void EnsureActivateEvent()
    {
        bool created;
        _activateEvent = new EventWaitHandle(false, EventResetMode.AutoReset, ActivateEventName, out created);
    }

    private static void SignalActivateExisting()
    {
        try
        {
            using (var ev = EventWaitHandle.OpenExisting(ActivateEventName))
            {
                ev.Set();
            }
        }
        catch
        {
            TryOpenExternalBrowser();
        }
    }

    private sealed class MainForm : Form
    {
        private readonly WebView2 _webView;
        private bool _ready;
        private bool _forceClose;

        public MainForm()
        {
            Text = "DevTool";
            Width = 1280;
            Height = 800;
            StartPosition = FormStartPosition.CenterScreen;
            Icon = LoadAppIcon();
            MinimumSize = new Size(900, 600);

            _webView = new WebView2 { Dock = DockStyle.Fill };
            Controls.Add(_webView);
            Load += async (s, e) => await InitWebViewAsync();
            FormClosing += OnFormClosing;
        }

        public void RequestClose()
        {
            _forceClose = true;
            Close();
        }

        private async System.Threading.Tasks.Task InitWebViewAsync()
        {
            try
            {
                var env = await CoreWebView2Environment.CreateAsync(null, Path.Combine(
                    Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData),
                    "DevTool",
                    "webview2"
                ));
                await _webView.EnsureCoreWebView2Async(env);
                _webView.CoreWebView2.NewWindowRequested += (sender, args) =>
                {
                    args.Handled = true;
                    try
                    {
                        Process.Start(new ProcessStartInfo(args.Uri) { UseShellExecute = true });
                    }
                    catch
                    {
                        // ignore
                    }
                };
                _webView.CoreWebView2.Navigate(AppUrl);
                _ready = true;
            }
            catch (Exception ex)
            {
                ShowError(
                    "WebView2 初始化失败",
                    "请安装 Microsoft Edge WebView2 Runtime 后重试。\n\n" + ex.Message
                );
            }
        }

        public void ShowAndActivate()
        {
            if (InvokeRequired)
            {
                BeginInvoke(new Action(ShowAndActivate));
                return;
            }
            Show();
            if (WindowState == FormWindowState.Minimized)
            {
                WindowState = FormWindowState.Normal;
            }
            Activate();
            BringToFront();
            if (_ready && _webView.CoreWebView2 != null)
            {
                try
                {
                    _webView.CoreWebView2.Navigate(AppUrl);
                }
                catch
                {
                    // ignore
                }
            }
        }

        private void OnFormClosing(object sender, FormClosingEventArgs e)
        {
            if (_forceClose)
            {
                return;
            }
            if (e.CloseReason == CloseReason.UserClosing)
            {
                e.Cancel = true;
                Hide();
            }
        }
    }

    private sealed class TrayAppContext : ApplicationContext
    {
        private readonly Process _backend;
        private readonly NotifyIcon _tray;
        private readonly MainForm _form;
        private readonly Thread _activateWatcher;
        private volatile bool _exiting;

        public TrayAppContext(Process backend, MainForm form)
        {
            _backend = backend;
            _form = form;
            _backend.EnableRaisingEvents = true;
            _backend.Exited += OnBackendExited;

            _tray = new NotifyIcon
            {
                Text = "DevTool",
                Icon = LoadAppIcon(),
                Visible = true,
            };

            var menu = new ContextMenuStrip();
            var openItem = new ToolStripMenuItem("打开界面");
            openItem.Click += delegate { ShowMainWindow(); };
            menu.Items.Add(openItem);

            var exitItem = new ToolStripMenuItem("退出");
            exitItem.Click += delegate { ExitApplication(); };
            menu.Items.Add(exitItem);

            _tray.ContextMenuStrip = menu;
            _tray.DoubleClick += delegate { ShowMainWindow(); };

            _activateWatcher = new Thread(ActivateWatchLoop)
            {
                IsBackground = true,
                Name = "DevToolActivateWatcher",
            };
            _activateWatcher.Start();

            ShowMainWindow();
        }

        private void ActivateWatchLoop()
        {
            while (!_exiting && _activateEvent != null)
            {
                try
                {
                    if (_activateEvent.WaitOne(500))
                    {
                        ShowMainWindow();
                    }
                }
                catch
                {
                    break;
                }
            }
        }

        private void ShowMainWindow()
        {
            if (_form == null)
            {
                return;
            }
            _form.ShowAndActivate();
        }

        private void OnBackendExited(object sender, EventArgs e)
        {
            if (_exiting)
            {
                return;
            }
            _tray.Visible = false;
            _tray.Dispose();
            ExitThread();
        }

        private void ExitApplication()
        {
            if (_exiting)
            {
                return;
            }
            _exiting = true;
            TryTerminate(_backend);
            try
            {
                if (_form != null)
                {
                    _form.RequestClose();
                    _form.Dispose();
                }
            }
            catch
            {
                // ignore
            }
            _tray.Visible = false;
            _tray.Dispose();
            ExitThread();
        }

        protected override void Dispose(bool disposing)
        {
            if (disposing)
            {
                if (_tray != null)
                {
                    _tray.Visible = false;
                    _tray.Dispose();
                }
            }
            base.Dispose(disposing);
        }
    }

    private static Icon LoadAppIcon()
    {
        try
        {
            var icon = Icon.ExtractAssociatedIcon(Application.ExecutablePath);
            if (icon != null)
            {
                return icon;
            }
        }
        catch
        {
            // ignore
        }
        return SystemIcons.Application;
    }

    private static void StartLogPump(StreamReader reader, string logFile)
    {
        var thread = new Thread(() =>
        {
            try
            {
                string line;
                while ((line = reader.ReadLine()) != null)
                {
                    try
                    {
                        File.AppendAllText(logFile, line + Environment.NewLine, Encoding.UTF8);
                    }
                    catch
                    {
                        // ignore
                    }
                }
            }
            catch
            {
                // stream closed
            }
        });
        thread.IsBackground = true;
        thread.Start();
    }

    private static bool WaitForServerReady(Process proc, int timeoutSeconds)
    {
        var deadline = DateTime.UtcNow.AddSeconds(Math.Max(5, timeoutSeconds));
        while (DateTime.UtcNow < deadline)
        {
            if (proc.HasExited)
            {
                return false;
            }
            try
            {
                var req = (HttpWebRequest)WebRequest.Create(HealthUrl);
                req.Timeout = 1500;
                req.Method = "GET";
                using (var resp = (HttpWebResponse)req.GetResponse())
                {
                    if ((int)resp.StatusCode >= 200 && (int)resp.StatusCode < 300)
                    {
                        return true;
                    }
                }
            }
            catch
            {
                // retry
            }
            Thread.Sleep(400);
        }
        return false;
    }

    private static string BuildStartupFailureMessage(Process proc, string logFile)
    {
        var sb = new StringBuilder();
        sb.AppendLine("后端未能在时限内就绪。");
        if (proc != null && proc.HasExited)
        {
            sb.AppendLine("进程已退出，代码: " + proc.ExitCode);
        }
        if (!string.IsNullOrEmpty(logFile))
        {
            try
            {
                if (File.Exists(logFile))
                {
                    var lines = File.ReadAllLines(logFile);
                    int start = Math.Max(0, lines.Length - 8);
                    if (start < lines.Length)
                    {
                        sb.AppendLine();
                        sb.AppendLine("最近输出:");
                        for (int i = start; i < lines.Length; i++)
                        {
                            sb.AppendLine(lines[i]);
                        }
                    }
                }
            }
            catch
            {
                // ignore
            }
        }
        sb.AppendLine();
        sb.AppendLine("请使用 DevTool.exe --console 查看详细错误。");
        return sb.ToString();
    }

    private static void TryTerminate(Process proc)
    {
        if (proc == null)
        {
            return;
        }
        try
        {
            if (!proc.HasExited)
            {
                proc.Kill();
                proc.WaitForExit(5000);
            }
        }
        catch
        {
            // ignore
        }
    }

    private static string[] ExtractConsoleFlag(string[] args, out bool consoleMode)
    {
        consoleMode = false;
        if (args == null || args.Length == 0)
        {
            return new string[0];
        }

        var kept = new List<string>();
        foreach (string arg in args)
        {
            if (arg != null && string.Equals(arg, "--console", StringComparison.OrdinalIgnoreCase))
            {
                consoleMode = true;
                continue;
            }
            kept.Add(arg);
        }
        return kept.ToArray();
    }

    private static string GetBaseDir()
    {
        string exe = Process.GetCurrentProcess().MainModule.FileName;
        return Path.GetDirectoryName(exe) ?? Environment.CurrentDirectory;
    }

    private static string FirstNonEmpty(params string[] values)
    {
        if (values == null)
        {
            return null;
        }
        foreach (string value in values)
        {
            if (!string.IsNullOrWhiteSpace(value))
            {
                return value.Trim();
            }
        }
        return null;
    }

    private static string ResolvePython(string baseDir, bool consoleMode)
    {
        var candidates = new List<string>();
        if (consoleMode)
        {
            candidates.Add(Path.Combine(baseDir, "python", "python.exe"));
            candidates.Add(Path.Combine(baseDir, ".venv", "Scripts", "python.exe"));
            candidates.Add(Path.Combine(baseDir, "python", "pythonw.exe"));
            candidates.Add(Path.Combine(baseDir, ".venv", "Scripts", "pythonw.exe"));
        }
        else
        {
            candidates.Add(Path.Combine(baseDir, "python", "pythonw.exe"));
            candidates.Add(Path.Combine(baseDir, "python", "python.exe"));
            candidates.Add(Path.Combine(baseDir, ".venv", "Scripts", "pythonw.exe"));
            candidates.Add(Path.Combine(baseDir, ".venv", "Scripts", "python.exe"));
        }

        foreach (string path in candidates)
        {
            if (File.Exists(path))
            {
                return path;
            }
        }

        return FindOnPath(consoleMode ? "python.exe" : "pythonw.exe")
            ?? FindOnPath(consoleMode ? "pythonw.exe" : "python.exe");
    }

    private static string FindOnPath(string fileName)
    {
        string pathEnv = Environment.GetEnvironmentVariable("PATH") ?? string.Empty;
        foreach (string dir in pathEnv.Split(new[] { ';' }, StringSplitOptions.RemoveEmptyEntries))
        {
            try
            {
                string candidate = Path.Combine(dir.Trim().Trim('"'), fileName);
                if (File.Exists(candidate))
                {
                    return candidate;
                }
            }
            catch
            {
                // ignore
            }
        }
        return null;
    }

    private static void CopyEnvironment(ProcessStartInfo psi)
    {
        foreach (DictionaryEntry entry in Environment.GetEnvironmentVariables())
        {
            string key = Convert.ToString(entry.Key);
            if (string.IsNullOrEmpty(key))
            {
                continue;
            }
            string value = Convert.ToString(entry.Value) ?? string.Empty;
            if (psi.EnvironmentVariables.ContainsKey(key))
            {
                psi.EnvironmentVariables[key] = value;
            }
            else
            {
                psi.EnvironmentVariables.Add(key, value);
            }
        }
    }

    private static void TryOpenExternalBrowser()
    {
        try
        {
            Process.Start(new ProcessStartInfo(AppUrl) { UseShellExecute = true });
        }
        catch
        {
            // best-effort
        }
    }

    private static string BuildForwardedArgs(string[] args)
    {
        if (args == null || args.Length == 0)
        {
            return string.Empty;
        }
        var sb = new StringBuilder();
        foreach (string arg in args)
        {
            if (arg == null)
            {
                continue;
            }
            sb.Append(' ');
            sb.Append(Quote(arg));
        }
        return sb.ToString();
    }

    private static string Quote(string value)
    {
        if (string.IsNullOrEmpty(value))
        {
            return "\"\"";
        }
        if (value.IndexOfAny(new[] { ' ', '\t', '"' }) < 0)
        {
            return value;
        }
        return "\"" + value.Replace("\"", "\\\"") + "\"";
    }

    private static void ShowError(string title, string message)
    {
        try
        {
            MessageBox.Show(message, title, MessageBoxButtons.OK, MessageBoxIcon.Error);
        }
        catch
        {
            Console.Error.WriteLine(title + ": " + message);
        }
    }

    private static void PauseConsole()
    {
        try
        {
            Console.WriteLine("按 Enter 退出…");
            Console.ReadLine();
        }
        catch
        {
            // ignore
        }
    }
}
