// tools/panel-cs/Diag.Pack.cs —— 阶段三/收尾：面板「诊断」按钮的无头打包出口（verb: pack-diagnostics）。
//
// 规则搬自 Panel.Console.cs 的 PackDiag/CopyRecentLogs/CopySupervision/WriteSettingsDigest：
//   * 打包本身不判定任何东西：只是把已经在盘上的读数/日志按清单抄一份压成 zip；
//   * settings 摘要里 visionApiKey / webhook 的值一律抹成 <已抹掉>，_readme 模板说明省略；
//   * logs 只拷最近最多 5 个 run-*.log（>4MB 跳过）；supervision-*.jsonl 只给最近 200 行；
//   * 压缩交给现成的 pwsh + Compress-Archive（写临时 ps1 再 -File 调，不引新程序集）。
// 与窗体版差别：这里只做「临时目录预览」那一档（outDir 缺省 %TEMP%\gd-diag-preview，不带 status.ps1 体检），
// 由面板按钮在异步命令里调；返回 Ok/Zip/Error/Logs/Supervision 五格。
//
// C# 5 语法：无 ?.、无插值、无表达式体成员。

using System;
using System.Collections.Generic;
using System.Globalization;
using System.IO;
using System.Text;
using System.Text.RegularExpressions;
using System.Diagnostics;

namespace GdPanel
{
    static class DiagPack
    {
        static string StrOf(Dictionary<string, object> m, string k)
        {
            object v;
            if (m != null && m.TryGetValue(k, out v) && v != null) return Gd.Str(v);
            return "";
        }

        internal static object Pack(Dictionary<string, object> raw)
        {
            GdEnv.Init(null);
            string root = GdEnv.Root;
            string outDir = StrOf(raw, "outDir");
            if (outDir.Length == 0) outDir = Path.Combine(Path.GetTempPath(), "gd-diag-preview");
            string stamp = DateTime.Now.ToString("yyyyMMdd-HHmmss", CultureInfo.InvariantCulture);
            string stage = Path.Combine(Path.GetTempPath(), "gd-diag-" + stamp);
            string packScript = "";
            try
            {
                Directory.CreateDirectory(Path.Combine(stage, "logs"));
                // 读数.txt：现取 emit-panel-summary 的行（== 面板上的读数原文）
                string dump = "";
                try
                {
                    List<string> lines = GdPanelSummary.Build();
                    dump = string.Join("\n", lines.ToArray());
                }
                catch (Exception ex) { dump = "(读数取不到：" + ex.Message + ")"; }
                File.WriteAllText(Path.Combine(stage, "读数.txt"), dump, new UTF8Encoding(true));

                // 配置摘要：逐行抄 settings.json，抹掉两枚密钥值
                WriteSettingsDigest(Path.Combine(stage, "配置摘要.txt"), Path.Combine(root, "config", "settings.json"));

                // 版本：版本号 + 引擎名 + 仓库根（根路径不进页面，但包里要有——照原版）
                string engine = "";
                try { engine = PanelForm.PickEngine(); } catch { engine = ""; }
                File.WriteAllText(Path.Combine(stage, "版本.txt"),
                    "版本 v" + GdEnv.Version + "\r\n面板 C# 外壳 · 引擎 " + (engine.Length > 0 ? Path.GetFileName(engine) : "(未找到)") +
                    "\r\n仓库根 " + root + "\r\n", new UTF8Encoding(true));

                // history.csv
                try
                {
                    string hist = Path.Combine(GdEnv.State, "history.csv");
                    if (File.Exists(hist)) File.Copy(hist, Path.Combine(stage, "history.csv"), true);
                }
                catch { }

                int logs = CopyRecentLogs(Path.Combine(stage, "logs"), root);
                int sv = CopySupervision(stage, root);

                if (engine.Length == 0)
                {
                    return Gd.Out("Ok", false, "Zip", "", "Error",
                        "这台机器上没有 pwsh.exe(PowerShell 7)：请先安装 PowerShell 7（winget install Microsoft.PowerShell）");
                }

                string dest = Path.Combine(outDir, "GD诊断-" + stamp + ".zip");
                packScript = Path.Combine(Path.GetTempPath(), "gd-diag-pack-" + Process.GetCurrentProcess().Id + ".ps1");
                StringBuilder ps = new StringBuilder();
                ps.AppendLine("$ErrorActionPreference = 'Stop'");
                ps.AppendLine("New-Item -ItemType Directory -Force -Path '" + QuoteSingle(outDir) + "' | Out-Null");
                ps.AppendLine("Compress-Archive -LiteralPath '" + QuoteSingle(stage) + "' -DestinationPath '" + QuoteSingle(dest) + "' -Force");
                File.WriteAllText(packScript, ps.ToString(), new UTF8Encoding(true));

                ProcessStartInfo psi = new ProcessStartInfo();
                psi.FileName = engine;
                psi.Arguments = "-NoProfile -ExecutionPolicy Bypass -File \"" + packScript + "\"";
                psi.WorkingDirectory = root;
                psi.UseShellExecute = false;
                psi.CreateNoWindow = true;
                psi.RedirectStandardOutput = true;
                psi.RedirectStandardError = true;
                psi.StandardOutputEncoding = Encoding.UTF8;
                psi.StandardErrorEncoding = Encoding.UTF8;
                string so, se;
                int code;
                using (Process p = Process.Start(psi))
                {
                    so = p.StandardOutput.ReadToEnd();
                    se = p.StandardError.ReadToEnd();
                    if (!p.WaitForExit(60000))
                    {
                        try { p.Kill(); } catch { }
                        return Gd.Out("Ok", false, "Zip", "", "Error", "打包超时(60 秒)");
                    }
                    code = p.ExitCode;
                }
                bool ok = code == 0 && File.Exists(dest);
                string err = ok ? "" : ("退出码 " + code + (se.Trim().Length > 0 ? "；" + se.Trim() : "；zip 没生成"));
                return Gd.Out("Ok", ok, "Zip", ok ? dest : "", "Error", err, "Logs", logs, "Supervision", sv);
            }
            catch (Exception ex)
            {
                return Gd.Out("Ok", false, "Zip", "", "Error", ex.Message);
            }
            finally
            {
                try { if (packScript.Length > 0 && File.Exists(packScript)) File.Delete(packScript); } catch { }
                try { if (Directory.Exists(stage)) Directory.Delete(stage, true); } catch { }
            }
        }

        static string QuoteSingle(string s)
        {
            return s == null ? "" : s.Replace("'", "''");
        }

        static void WriteSettingsDigest(string path, string settingsPath)
        {
            StringBuilder sb = new StringBuilder();
            sb.AppendLine("settings.json 摘要(生成于 " + DateTime.Now.ToString("yyyy-MM-dd HH:mm:ss") + ")");
            sb.AppendLine("规则：_readme 那种长说明不抄；visionApiKey / webhook 两行按值抹成 <已抹掉>，其余原样。");
            try
            {
                if (!File.Exists(settingsPath)) { sb.AppendLine("(这台机器还没有 config\\settings.json)"); }
                else
                {
                    foreach (string raw in File.ReadAllLines(settingsPath))
                    {
                        string line = raw.TrimEnd();
                        if (line.Trim() == "{") continue;
                        if (line.IndexOf("\"_readme\"") >= 0) { sb.AppendLine("  \"_readme\": <模板说明，省略>"); continue; }
                        if (Regex.IsMatch(line, "\"(visionApiKey|webhook)\"\\s*:\\s*\"[^\"]+\""))
                            line = Regex.Replace(line, "(:\\s*)\"[^\"]+\"", "$1\"<已抹掉>\"");
                        sb.AppendLine(line);
                    }
                }
            }
            catch (Exception ex) { sb.AppendLine("(读 settings.json 失败：" + ex.Message + ")"); }
            File.WriteAllText(path, sb.ToString(), new UTF8Encoding(true));
        }

        static int CopySupervision(string stage, string root)
        {
            int n = 0;
            try
            {
                string sj = Path.Combine(GdEnv.State, "supervision.json");
                if (File.Exists(sj))
                {
                    try { File.WriteAllText(Path.Combine(stage, "监督.txt"), PanelForm.ReadAllShared(sj), new UTF8Encoding(true)); n++; } catch { }
                }
                string dir = Path.Combine(root, "logs");
                if (!Directory.Exists(dir)) return n;
                List<FileInfo> beats = new List<FileInfo>();
                foreach (string f in Directory.GetFiles(dir, "supervision-*.jsonl")) beats.Add(new FileInfo(f));
                beats.Sort(delegate(FileInfo a, FileInfo b) { return b.LastWriteTime.CompareTo(a.LastWriteTime); });
                if (beats.Count == 0) return n;
                string[] lines = PanelForm.ReadAllShared(beats[0].FullName).Replace("\r\n", "\n").Split('\n');
                int from = lines.Length > 200 ? lines.Length - 200 : 0;
                StringBuilder sb = new StringBuilder();
                sb.Append("# 摘自 ").Append(beats[0].Name).Append("，只给最近 200 拍(全文还在 logs\\ 里，包里没塞整本)").Append('\n');
                for (int i = from; i < lines.Length; i++) { if (lines[i].Trim().Length > 0) sb.Append(lines[i]).Append('\n'); }
                File.WriteAllText(Path.Combine(stage, "监督流水.txt"), sb.ToString(), new UTF8Encoding(true));
                n++;
            }
            catch { }
            return n;
        }

        static int CopyRecentLogs(string logStage, string root)
        {
            int n = 0;
            try
            {
                string dir = Path.Combine(root, "logs");
                if (!Directory.Exists(dir)) return 0;
                List<FileInfo> files = new List<FileInfo>();
                foreach (string f in Directory.GetFiles(dir, "run-*.log")) files.Add(new FileInfo(f));
                files.Sort(delegate(FileInfo a, FileInfo b) { return b.LastWriteTime.CompareTo(a.LastWriteTime); });
                for (int i = 0; i < files.Count && n < 5; i++)
                {
                    if (files[i].Length > 4L * 1024 * 1024) continue;
                    try { File.Copy(files[i].FullName, Path.Combine(logStage, files[i].Name), true); n++; } catch { }
                }
            }
            catch { }
            return n;
        }
    }
}
