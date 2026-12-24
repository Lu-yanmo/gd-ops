// tools/panel-cs/Audit.Data.cs —— 阶段三「决策读」：1999 活动进度审计证据的只读出口。
//
// verb: read-1999-audit
//   数据面 = state\1999-progress-audit\ 下**结果文件**（YYYYMMDD-HHMMSS.json，不是 ask-*.json 请求单）。
//   本 verb 只读最新一枚结果，把面板「看审计证据」要的那几格原样交回：
//     Found / File / Ts / EventKey / EventTip / Verdict / Acked / Apply / Model / Text / HasPng
//   不读 calls.jsonl（那是模型调用账，不是判定证据）、不读 png 内容（面板只报有没有）、不写盘、不猜缺键。
//   目录或结果文件不在 → Found=false（面板显示「目录里还没有记录」），不抛。
//   结果文件坏了 → 原样抛（CLI 通用 catch 转成 ok=false），不让坏盘装成「没有记录」。
//
// 键名与 tools\1999-event-audit.ps1 落盘的 JSON 同形（ts/eventKey/eventTip/verdict/acked/apply/model/text/png），
// 本文件不新增字段含义——只是把它们搬给面板。C# 5 语法（无 ?.、无插值、无表达式体成员）。

using System;
using System.Collections.Generic;
using System.IO;
using System.Text.RegularExpressions;

namespace GdPanel
{
    static class AuditData
    {
        static readonly Regex ResultName = new Regex(@"^\d{8}-\d{6}\.json$", RegexOptions.IgnoreCase);

        internal static object Read1999Audit(Dictionary<string, object> raw)
        {
            GdEnv.Init(null);
            string dir = Path.Combine(GdEnv.State, "1999-progress-audit");
            string best = "";
            if (Directory.Exists(dir))
            {
                string[] files;
                try { files = Directory.GetFiles(dir, "*.json"); }
                catch { files = new string[0]; }
                Array.Sort(files, StringComparer.Ordinal);
                for (int i = 0; i < files.Length; i++)
                {
                    string name = Path.GetFileName(files[i]);
                    if (!ResultName.IsMatch(name)) continue;
                    if (string.CompareOrdinal(name, best) > 0) best = name;
                }
            }
            if (best.Length == 0)
                return Gd.Out("Found", false);

            string path = Path.Combine(dir, best);
            object o = GdJson.Read(path);           // 坏了就抛：坏盘不能装成「没有记录」
            Dictionary<string, object> m = Gd.Map(o);
            if (m == null) throw new InvalidDataException("1999 审计结果不是对象：" + best);

            string png = Gd.Str(Gd.Get(m, "png"));
            bool hasPng = png.Length > 0 && File.Exists(png);
            string text = Gd.Str(Gd.Get(m, "text"));
            if (text.Length > 4000) text = text.Substring(0, 4000) + "…";

            return Gd.Out(
                "Found", true,
                "File", best,
                "Ts", Gd.Str(Gd.Get(m, "ts")),
                "EventKey", Gd.Str(Gd.Get(m, "eventKey")),
                "EventTip", Gd.Str(Gd.Get(m, "eventTip")),
                "Verdict", Gd.Str(Gd.Get(m, "verdict")),
                "Acked", Gd.Truthy(Gd.Get(m, "acked")),
                "Apply", Gd.Truthy(Gd.Get(m, "apply")),
                "Model", Gd.Str(Gd.Get(m, "model")),
                "Text", text,
                "HasPng", hasPng);
        }
    }
}
