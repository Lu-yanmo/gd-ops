// tools/panel-cs/Panel.Hud.cs —— GD-OPS 指挥台 HUD 宿主(WebView2)。
//
// 决议⑬(2026-11-09 用户拍板)：高科技感指挥台(单文件 HTML，本目录 hud.html)用 WebView2
// 宿主进 panel-cs —— 新功能仍只落 C#，PS 面冻结为兜底。本文件只做"宿主"：窗体 + WebView2 +
// 加载 hud.html；不加任何判定。页面当前仍是演示数据原型(页内自带 DEMO 标注)，
// 真实内核桥接(WebMessage/ExecuteScript)另批再议。
//
// 入口两枚：
//   panel-cs.exe --hud            直开 HUD 窗(截图/单看)
//   主窗导航「指挥台 HUD」按钮     非模态开同一窗(单例，再点只激活不重建)
//
// 编译：build.ps1 自动下载 Microsoft.Web.WebView2 SDK(vendor/，已 gitignore)，引用
// lib/net462 两枚管理 dll 并把它们与原生 WebView2Loader.dll 拷到 exe 旁。
// 语言级随全仓：系统 csc(C# 5) —— 无 async/await、无串插值；WebView2 初始化走事件式
// (设 Source 自动触发初始化，InitializationCompleted 回调接成败)。
//
// 主题规矩豁免登记：存量"黑白双主题"管的是主面板现面；本窗是用户批准的新青色面(决议⑭待登记)。

using System;
using System.Drawing;
using System.IO;
using System.Windows.Forms;
using Microsoft.Web.WebView2.Core;
using Microsoft.Web.WebView2.WinForms;

namespace GdPanel
{
    sealed class HudForm : Form
    {
        readonly WebView2 web;
        readonly Label fallback;

        // 深色标题栏(Win10 1809+/Win11 DWMWA_USE_IMMERSIVE_DARK_MODE=20)：系统白框配青色 HUD 太跳；
        // 老系统返回非零就忽略，不影响功能。主面板黑白规矩不动，这是批准的新面。
        [System.Runtime.InteropServices.DllImport("dwmapi.dll")]
        static extern int DwmSetWindowAttribute(IntPtr h, int attr, ref int val, int size);
        protected override void OnHandleCreated(EventArgs e)
        {
            base.OnHandleCreated(e);
            try { int on = 1; DwmSetWindowAttribute(Handle, 20, ref on, 4); }
            catch { }
        }

        public HudForm()
        {
            // 仓库根锚与 PanelForm 同一套(VERSION 唯一来源)：exe 在 <root>\tools\panel-cs\ 下
            string exeDir = AppDomain.CurrentDomain.BaseDirectory;
            string guess = Path.GetFullPath(Path.Combine(exeDir, @"..\.."));
            string root;
            if (File.Exists(Path.Combine(guess, "VERSION"))) root = guess;
            else if (File.Exists(Path.Combine(exeDir, "VERSION"))) root = exeDir;
            else root = Directory.GetCurrentDirectory();
            string version = "0.0.0";
            try { version = File.ReadAllText(Path.Combine(root, "VERSION")).Trim(); }
            catch { }

            string html = Path.Combine(exeDir, "hud.html");
            if (!File.Exists(html)) html = Path.Combine(root, @"ui-hitech-reference\gd-ops.html");

            Text = "GD-OPS · 指挥台 · WebView2 宿主 · v" + version;
            StartPosition = FormStartPosition.CenterScreen;
            // 900 高 = 原型验证过的视口(880 会裁右列第 8 行开关)；宽 1560 留足三列
            ClientSize = new Size(1560, 900);
            MinimumSize = new Size(1100, 680);
            BackColor = Color.FromArgb(4, 7, 13);
            Font = new Font("Microsoft YaHei UI", 9.5f);

            fallback = new Label();
            fallback.Dock = DockStyle.Fill;
            fallback.ForeColor = Color.FromArgb(210, 230, 240);
            fallback.BackColor = BackColor;
            fallback.TextAlign = ContentAlignment.MiddleCenter;
            fallback.Text = "WebView2 加载中 ...";
            fallback.Visible = false;
            Controls.Add(fallback);

            web = new WebView2();
            web.Dock = DockStyle.Fill;
            web.DefaultBackgroundColor = Color.FromArgb(4, 7, 13);
            web.CreationProperties = new CoreWebView2CreationProperties();
            // 浏览器_profile 进 state/(gitignore)，不污染 exe 目录、也不碰用户 Edge _profile
            web.CreationProperties.UserDataFolder = Path.Combine(root, @"state\webview2");
            web.CoreWebView2InitializationCompleted += OnWebViewInit;
            web.NavigationCompleted += OnNavDone;
            Controls.Add(web);
            web.BringToFront();

            if (File.Exists(html)) web.Source = new Uri(html);
            else
            {
                web.Visible = false;
                fallback.Visible = true;
                fallback.Text = "缺 HUD 页：" + html;
            }
        }

        void OnWebViewInit(object sender, CoreWebView2InitializationCompletedEventArgs e)
        {
            if (e.IsSuccess)
            {
                web.CoreWebView2.Settings.IsStatusBarEnabled = false;
                return;
            }
            web.Visible = false;
            fallback.Visible = true;
            fallback.Text = "WebView2 初始化失败(运行时是否在场？)：" +
                (e.InitializationException == null ? "未知错误" : e.InitializationException.Message);
        }

        void OnNavDone(object sender, CoreWebView2NavigationCompletedEventArgs e)
        {
            if (e.IsSuccess) return;
            // 文档已加载过(有标题)就别盖页：个别子资源失败不算导览失败
            if (web.CoreWebView2 != null && web.CoreWebView2.DocumentTitle.Length > 0) return;
            web.Visible = false;
            fallback.Visible = true;
            fallback.Text = "页面加载失败：" + e.WebErrorStatus;
        }
    }

    sealed partial class PanelForm
    {
        HudForm hudForm;

        void OpenHud()
        {
            if (hudForm != null && !hudForm.IsDisposed) { hudForm.Activate(); return; }
            hudForm = new HudForm();
            hudForm.Show();
        }
    }
}