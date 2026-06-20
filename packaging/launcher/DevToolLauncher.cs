using System;
using System.Collections;
using System.Diagnostics;
using System.Drawing;
using System.IO;
using System.Net;
using System.Text;
using System.Threading;
using System.Windows.Forms;

/// <summary>
/// Portable DevTool launcher — tray icon, hidden backend, browser on demand.
/// </summary>
internal static class DevToolLauncher
{
    private const string MutexName = "Global\\DevTool.Client.SingleInstance";
    private const string AppUrl = "http://127.0.0.1:55555";
    private const string HealthUrl = "http://127.0.0.1:55555/api/health";
    private const int StartupTimeoutSeconds = 90;
    private const int AppPort = 55555;

    private static Mutex _singleInstanceMutex;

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
            TryOpenBrowser();
            return 0;
        }

        string baseDir = GetBaseDir();
        Directory.SetCurrentDirectory(baseDir);

        string py = Path.Combine(baseDir, "python", "python.exe");
        string main = Path.Combine(baseDir, "backend", "main.py");

        if (!File.Exists(py))
        {
            ShowError("DevTool", "未找到嵌入式 Python:\n" + py);
            return 1;
        }

        if (!File.Exists(main))
        {
            ShowError("DevTool", "未找到 backend\\main.py:\n" + main);
            return 1;
        }

        string dataDir = Environment.GetEnvironmentVariable("DEVTOOL_DATA_DIR");
        if (string.IsNullOrWhiteSpace(dataDir))
        {
            dataDir = Path.Combine(
                Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData),
                "DevTool",
                "data"
            );
        }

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
            TryOpenBrowser();
            proc.WaitForExit();
            int code = proc.ExitCode;
            if (code != 0)
            {
                Console.WriteLine("[DevTool] 已退出，代码: " + code);
                PauseConsole();
            }
            return code;
        }

        TryOpenBrowser();
        Application.Run(new TrayAppContext(proc));
        return 0;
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
        psi.EnvironmentVariables["DEVTOOL_PACKAGED"] = "1";
        psi.EnvironmentVariables["DEVTOOL_DATA_DIR"] = dataDir;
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

    private sealed class TrayAppContext : ApplicationContext
    {
        private readonly Process _backend;
        private readonly NotifyIcon _tray;
        private bool _exiting;

        public TrayAppContext(Process backend)
        {
            _backend = backend;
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
            openItem.Click += delegate { OpenBrowser(); };
            menu.Items.Add(openItem);

            var exitItem = new ToolStripMenuItem("退出");
            exitItem.Click += delegate { ExitApplication(); };
            menu.Items.Add(exitItem);

            _tray.ContextMenuStrip = menu;
            _tray.DoubleClick += delegate { OpenBrowser(); };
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

    private static void OpenBrowser()
    {
        TryOpenBrowser();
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
            if (TryHealthCheck())
            {
                return true;
            }
            Thread.Sleep(400);
        }
        return proc.HasExited ? false : TryHealthCheck();
    }

    private static bool TryHealthCheck()
    {
        try
        {
            var req = (HttpWebRequest)WebRequest.Create(HealthUrl);
            req.Method = "GET";
            req.Timeout = 2500;
            req.ReadWriteTimeout = 2500;
            using (var res = (HttpWebResponse)req.GetResponse())
            {
                return res.StatusCode == HttpStatusCode.OK;
            }
        }
        catch
        {
            return false;
        }
    }

    private static string BuildStartupFailureMessage(Process proc, string logFile)
    {
        var sb = new StringBuilder();
        sb.AppendLine("本地服务未在预期时间内就绪。");
        sb.AppendLine();
        sb.AppendLine("地址: " + AppUrl);
        if (proc.HasExited)
        {
            sb.AppendLine("后端进程已退出，代码: " + proc.ExitCode);
        }
        else
        {
            sb.AppendLine("后端可能仍在启动或端口 " + AppPort + " 被占用。");
        }
        if (!string.IsNullOrEmpty(logFile))
        {
            sb.AppendLine();
            sb.AppendLine("日志: " + logFile);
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
        sb.AppendLine("请使用开始菜单中的「DevTool (控制台)」查看详细错误。");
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

        var kept = new System.Collections.Generic.List<string>();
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

    private static void TryOpenBrowser()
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
        if (value.IndexOf('"') >= 0)
        {
            return "\"" + value.Replace("\"", "\\\"") + "\"";
        }
        if (value.IndexOf(' ') >= 0 || value.IndexOf('\t') >= 0)
        {
            return "\"" + value + "\"";
        }
        return value;
    }

    private static void ShowError(string title, string message)
    {
        try
        {
            MessageBox.Show(message, title, MessageBoxButtons.OK, MessageBoxIcon.Error);
        }
        catch
        {
            try
            {
                Console.WriteLine(title + ": " + message);
            }
            catch
            {
                // ignore
            }
        }
    }

    private static void PauseConsole()
    {
        Console.WriteLine();
        Console.Write("按任意键退出…");
        try
        {
            Console.ReadKey(true);
        }
        catch
        {
            // ignore
        }
    }
}
