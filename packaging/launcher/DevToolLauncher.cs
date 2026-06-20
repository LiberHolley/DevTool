using System;
using System.Collections;
using System.Diagnostics;
using System.IO;
using System.Text;

/// <summary>
/// Portable DevTool launcher — starts embedded Python without a .bat file.
/// </summary>
internal static class DevToolLauncher
{
    private const string AppUrl = "http://127.0.0.1:55555";

    private static int Main(string[] args)
    {
        try
        {
            return Run(args ?? new string[0]);
        }
        catch (Exception ex)
        {
            Console.WriteLine("[DevTool] 启动失败: " + ex.Message);
            Pause();
            return 1;
        }
    }

    private static int Run(string[] args)
    {
        string baseDir = GetBaseDir();
        Directory.SetCurrentDirectory(baseDir);

        string py = Path.Combine(baseDir, "python", "python.exe");
        string main = Path.Combine(baseDir, "backend", "main.py");

        if (!File.Exists(py))
        {
            Console.WriteLine("[DevTool] 未找到嵌入式 Python: " + py);
            Pause();
            return 1;
        }

        if (!File.Exists(main))
        {
            Console.WriteLine("[DevTool] 未找到 backend\\main.py: " + main);
            Pause();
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

        Console.WriteLine("[DevTool] 数据目录: " + dataDir);
        Console.WriteLine("[DevTool] 正在启动…");

        TryOpenBrowser();

        var psi = new ProcessStartInfo
        {
            FileName = py,
            Arguments = Quote(main) + BuildForwardedArgs(args),
            WorkingDirectory = baseDir,
            UseShellExecute = false,
        };

        CopyEnvironment(psi);
        psi.EnvironmentVariables["DEVTOOL_PACKAGED"] = "1";
        psi.EnvironmentVariables["DEVTOOL_DATA_DIR"] = dataDir;

        using (var proc = Process.Start(psi))
        {
            if (proc == null)
            {
                Console.WriteLine("[DevTool] 无法启动 Python 进程");
                Pause();
                return 1;
            }
            proc.WaitForExit();
            int code = proc.ExitCode;
            if (code != 0)
            {
                Console.WriteLine("[DevTool] 已退出，代码: " + code);
                Pause();
            }
            return code;
        }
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
            if (string.IsNullOrEmpty(key)) continue;
            string value = Convert.ToString(entry.Value) ?? string.Empty;
            if (psi.EnvironmentVariables.ContainsKey(key))
                psi.EnvironmentVariables[key] = value;
            else
                psi.EnvironmentVariables.Add(key, value);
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
            // Browser open is best-effort.
        }
    }

    private static string BuildForwardedArgs(string[] args)
    {
        if (args == null || args.Length == 0) return string.Empty;
        var sb = new StringBuilder();
        foreach (string arg in args)
        {
            if (arg == null) continue;
            sb.Append(' ');
            sb.Append(Quote(arg));
        }
        return sb.ToString();
    }

    private static string Quote(string value)
    {
        if (string.IsNullOrEmpty(value)) return "\"\"";
        if (value.IndexOf('"') >= 0)
            return "\"" + value.Replace("\"", "\\\"") + "\"";
        if (value.IndexOf(' ') >= 0 || value.IndexOf('\t') >= 0)
            return "\"" + value + "\"";
        return value;
    }

    private static void Pause()
    {
        Console.WriteLine();
        Console.Write("按任意键退出…");
        try { Console.ReadKey(true); } catch { }
    }
}
