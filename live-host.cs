// AI OS "Live mode" host: lets Nova see the real screen and use the mouse and
// keyboard, the same way a person would. Compiled at runtime by Windows
// PowerShell (Add-Type, C# 5), driven by live.js over stdin/stdout.
//
// Protocol: one command per line, tab-separated, every free-text field base64
// (UTF-8):   <id>\t<cmd>\t<arg1>\t<arg2>...
// Replies:   <id>\tok\t<base64 payload>   or   <id>\terr\t<base64 message>
// Events:    ev\t<name>\t<detail>      (esc2 = Esc pressed twice, takeover = the
//            user moved the mouse while Nova was in control)
//
// Safety: an always-on-top glow frame shows while Nova is in control (excluded
// from screenshots), Esc twice or moving the mouse hands control back.

using System;
using System.Collections.Generic;
using System.Drawing;
using System.Drawing.Drawing2D;
using System.Drawing.Imaging;
using System.IO;
using System.Runtime.InteropServices;
using System.Text;
using System.Threading;
using System.Windows.Forms;

namespace NovaLive
{
    [StructLayout(LayoutKind.Sequential)]
    public struct MOUSEINPUT { public int dx; public int dy; public uint mouseData; public uint dwFlags; public uint time; public IntPtr dwExtraInfo; }
    [StructLayout(LayoutKind.Sequential)]
    public struct KEYBDINPUT { public ushort wVk; public ushort wScan; public uint dwFlags; public uint time; public IntPtr dwExtraInfo; }
    [StructLayout(LayoutKind.Explicit)]
    public struct InputUnion { [FieldOffset(0)] public MOUSEINPUT mi; [FieldOffset(0)] public KEYBDINPUT ki; }
    [StructLayout(LayoutKind.Sequential)]
    public struct INPUT { public uint type; public InputUnion U; }
    [StructLayout(LayoutKind.Sequential)]
    public struct POINT { public int X; public int Y; }

    static class Native
    {
        [DllImport("user32.dll", SetLastError = true)] public static extern uint SendInput(uint n, INPUT[] inputs, int size);
        [DllImport("user32.dll")] public static extern bool SetCursorPos(int x, int y);
        [DllImport("user32.dll")] public static extern bool GetCursorPos(out POINT p);
        [DllImport("user32.dll")] public static extern short GetAsyncKeyState(int vk);
        [DllImport("user32.dll")] public static extern bool SetProcessDPIAware();
        [DllImport("user32.dll")] public static extern bool SetProcessDpiAwarenessContext(IntPtr ctx);
        [DllImport("user32.dll")] public static extern bool SetWindowDisplayAffinity(IntPtr hwnd, uint affinity);
        [DllImport("user32.dll")] public static extern IntPtr GetForegroundWindow();
        [DllImport("user32.dll", CharSet = CharSet.Unicode)] public static extern int GetWindowText(IntPtr h, StringBuilder sb, int max);
    }

    // Click-through, never-focused, always-on-top frame around the screen.
    class Overlay : Form
    {
        public string Label = "Nova 正在操作";
        Point pulse = new Point(-1, -1);
        DateTime pulseAt = DateTime.MinValue;
        float phase = 0;
        System.Windows.Forms.Timer timer;

        public Overlay(Rectangle bounds)
        {
            FormBorderStyle = FormBorderStyle.None;
            ShowInTaskbar = false;
            TopMost = true;
            StartPosition = FormStartPosition.Manual;
            Bounds = bounds;
            BackColor = Color.FromArgb(1, 2, 3);
            TransparencyKey = BackColor;
            DoubleBuffered = true;
            timer = new System.Windows.Forms.Timer();
            timer.Interval = 40;
            timer.Tick += delegate { phase += 0.08f; Invalidate(); };
            timer.Start();
        }

        protected override bool ShowWithoutActivation { get { return true; } }
        protected override CreateParams CreateParams
        {
            get
            {
                CreateParams cp = base.CreateParams;
                // LAYERED | TRANSPARENT (click-through) | TOOLWINDOW | NOACTIVATE | TOPMOST
                cp.ExStyle |= 0x80000 | 0x20 | 0x80 | 0x08000000 | 0x8;
                return cp;
            }
        }
        protected override void OnHandleCreated(EventArgs e)
        {
            base.OnHandleCreated(e);
            // WDA_EXCLUDEFROMCAPTURE: Nova's screenshots never see this frame.
            Native.SetWindowDisplayAffinity(Handle, 0x11);
        }

        public void Pulse(int x, int y) { pulse = new Point(x - Left, y - Top); pulseAt = DateTime.Now; }

        protected override void OnPaint(PaintEventArgs e)
        {
            Graphics g = e.Graphics;
            g.SmoothingMode = SmoothingMode.AntiAlias;
            int w = ClientSize.Width, h = ClientSize.Height;
            double t = (Math.Sin(phase) + 1) / 2; // breathing glow
            Color a = Color.FromArgb(130, 110, 255), b = Color.FromArgb(70, 200, 255);
            for (int i = 0; i < 6; i++)
            {
                int alpha = (int)((200 - i * 32) * (0.6 + 0.4 * t));
                if (alpha < 0) alpha = 0;
                Color c = Color.FromArgb(alpha > 255 ? 255 : alpha, i % 2 == 0 ? a : b);
                using (Pen p = new Pen(c, 2)) g.DrawRectangle(p, i * 2 + 1, i * 2 + 1, w - i * 4 - 3, h - i * 4 - 3);
            }

            // Status pill, top centre.
            using (Font f = new Font("Microsoft JhengHei UI", 11f, FontStyle.Bold))
            {
                string text = "✦ " + Label + "   ·   連按兩次 Esc 或移動滑鼠即可接手";
                SizeF sz = g.MeasureString(text, f);
                RectangleF r = new RectangleF((w - sz.Width) / 2 - 18, 14, sz.Width + 36, sz.Height + 14);
                using (GraphicsPath path = Rounded(r, r.Height / 2))
                {
                    using (SolidBrush bg = new SolidBrush(Color.FromArgb(235, 22, 20, 48))) g.FillPath(bg, path);
                    using (Pen p = new Pen(Color.FromArgb(220, a), 1.5f)) g.DrawPath(p, path);
                }
                g.TextRenderingHint = System.Drawing.Text.TextRenderingHint.AntiAliasGridFit;
                using (SolidBrush fg = new SolidBrush(Color.White)) g.DrawString(text, f, fg, r.X + 18, r.Y + 7);
            }

            // Ripple where Nova just clicked.
            double age = (DateTime.Now - pulseAt).TotalMilliseconds;
            if (age < 700 && pulse.X >= 0)
            {
                float k = (float)(age / 700.0);
                float rad = 10 + 34 * k;
                int alpha = (int)(255 * (1 - k));
                using (Pen p = new Pen(Color.FromArgb(alpha, b), 3)) g.DrawEllipse(p, pulse.X - rad, pulse.Y - rad, rad * 2, rad * 2);
                using (SolidBrush dot = new SolidBrush(Color.FromArgb(alpha, a))) g.FillEllipse(dot, pulse.X - 6, pulse.Y - 6, 12, 12);
            }
        }

        static GraphicsPath Rounded(RectangleF r, float rad)
        {
            GraphicsPath p = new GraphicsPath();
            float d = rad * 2;
            p.AddArc(r.X, r.Y, d, d, 180, 90);
            p.AddArc(r.Right - d, r.Y, d, d, 270, 90);
            p.AddArc(r.Right - d, r.Bottom - d, d, d, 0, 90);
            p.AddArc(r.X, r.Bottom - d, d, d, 90, 90);
            p.CloseFigure();
            return p;
        }
    }

    public static class Host
    {
        static readonly object outLock = new object();
        static Overlay overlay;
        static Rectangle screen;
        static double scale = 1.0;           // screenshot px = screen px * scale
        static volatile bool armed = false;   // Nova is in control
        static volatile bool acting = false;  // an injected action is running
        static DateTime actionEnd = DateTime.MinValue;
        static POINT expected;

        static void Emit(string line) { lock (outLock) { Console.Out.WriteLine(line); Console.Out.Flush(); } }
        static string B64(string s) { return Convert.ToBase64String(Encoding.UTF8.GetBytes(s)); }
        static string Un64(string s) { return Encoding.UTF8.GetString(Convert.FromBase64String(s)); }

        public static void Run()
        {
            try { if (!Native.SetProcessDpiAwarenessContext(new IntPtr(-4))) Native.SetProcessDPIAware(); }
            catch { Native.SetProcessDPIAware(); }
            screen = Screen.PrimaryScreen.Bounds;
            // Fit screenshots in 1366 px on the long edge: sharp enough to read, fast to send.
            int longEdge = Math.Max(screen.Width, screen.Height);
            scale = longEdge > 1366 ? 1366.0 / longEdge : 1.0;

            Thread ui = new Thread(delegate ()
            {
                Application.EnableVisualStyles();
                overlay = new Overlay(screen);
                overlay.Opacity = 1;
                IntPtr unused = overlay.Handle; // create the handle on this thread
                Application.Run();
            });
            ui.SetApartmentState(ApartmentState.STA);
            ui.IsBackground = true;
            ui.Start();

            Thread watch = new Thread(Watch);
            watch.IsBackground = true;
            watch.Start();

            Emit("ready\t" + Sw() + "\t" + Sh() + "\t" + screen.Width + "\t" + screen.Height);

            Console.InputEncoding = Encoding.UTF8;
            string line;
            while ((line = Console.In.ReadLine()) != null)
            {
                if (line.Length == 0) continue;
                string[] a = line.Split('\t');
                string id = a[0];
                try
                {
                    string result = Dispatch(a);
                    Emit(id + "\tok\t" + B64(result));
                }
                catch (Exception ex)
                {
                    Emit(id + "\terr\t" + B64(ex.Message));
                }
            }
        }

        static int Sw() { return (int)Math.Round(screen.Width * scale); }
        static int Sh() { return (int)Math.Round(screen.Height * scale); }

        // Screenshot space -> real screen pixels.
        static Point ToScreen(string sx, string sy)
        {
            double x = double.Parse(sx, System.Globalization.CultureInfo.InvariantCulture);
            double y = double.Parse(sy, System.Globalization.CultureInfo.InvariantCulture);
            if (x < 0 || y < 0 || x > Sw() || y > Sh()) throw new Exception("座標超出螢幕範圍 (" + x + "," + y + ")，螢幕截圖大小是 " + Sw() + "x" + Sh());
            return new Point(screen.Left + (int)Math.Round(x / scale), screen.Top + (int)Math.Round(y / scale));
        }

        static string Dispatch(string[] a)
        {
            string cmd = a[1];
            switch (cmd)
            {
                case "arm": armed = true; Remember(); Ui(delegate { overlay.Show(); }); return "armed";
                case "disarm": armed = false; Ui(delegate { overlay.Hide(); }); return "disarmed";
                case "label": { string l = Un64(a[2]); Ui(delegate { overlay.Label = l; }); return "ok"; }
                case "screenshot": return Shot(null);
                case "zoom": return Shot(a);
                case "cursor":
                    {
                        POINT p; Native.GetCursorPos(out p);
                        if (!screen.Contains(p.X, p.Y)) return "游標目前在另一個螢幕上（Nova 只看得到主螢幕）。用 mouse_move 把它移回主螢幕。";
                        return "X=" + (int)Math.Round((p.X - screen.Left) * scale) + ",Y=" + (int)Math.Round((p.Y - screen.Top) * scale);
                    }
                case "foreground":
                    {
                        StringBuilder sb = new StringBuilder(512);
                        Native.GetWindowText(Native.GetForegroundWindow(), sb, 512);
                        return sb.ToString();
                    }
            }

            acting = true;
            try
            {
                switch (cmd)
                {
                    case "move": { Point p = ToScreen(a[2], a[3]); Native.SetCursorPos(p.X, p.Y); break; }
                    case "click":
                        {
                            // a: id click button count x|"" y|"" mods
                            if (a[4].Length > 0) { Point p = ToScreen(a[4], a[5]); Native.SetCursorPos(p.X, p.Y); Thread.Sleep(30); }
                            List<ushort> mods = Mods(Un64(a[6]));
                            foreach (ushort m in mods) Key(m, false);
                            int n = int.Parse(a[3]);
                            for (int i = 0; i < n; i++) { Mouse(a[2], true); Mouse(a[2], false); if (i < n - 1) Thread.Sleep(40); }
                            for (int i = mods.Count - 1; i >= 0; i--) Key(mods[i], true);
                            PulseAtCursor();
                            break;
                        }
                    case "down": Mouse("left", true); break;
                    case "up": Mouse("left", false); PulseAtCursor(); break;
                    case "drag":
                        {
                            Point s = ToScreen(a[2], a[3]), d = ToScreen(a[4], a[5]);
                            List<ushort> mods = Mods(Un64(a[6]));
                            foreach (ushort m in mods) Key(m, false);
                            Native.SetCursorPos(s.X, s.Y); Thread.Sleep(40);
                            Mouse("left", true);
                            for (int i = 1; i <= 12; i++) { Native.SetCursorPos(s.X + (d.X - s.X) * i / 12, s.Y + (d.Y - s.Y) * i / 12); Thread.Sleep(15); }
                            Mouse("left", false);
                            for (int i = mods.Count - 1; i >= 0; i--) Key(mods[i], true);
                            PulseAtCursor();
                            break;
                        }
                    case "scroll":
                        {
                            if (a[4].Length > 0) { Point p = ToScreen(a[4], a[5]); Native.SetCursorPos(p.X, p.Y); Thread.Sleep(30); }
                            List<ushort> mods = Mods(Un64(a[6]));
                            foreach (ushort m in mods) Key(m, false);
                            int amount = int.Parse(a[3]);
                            string dir = a[2];
                            bool horiz = dir == "left" || dir == "right";
                            int delta = (dir == "up" || dir == "right") ? 120 : -120;
                            for (int i = 0; i < amount; i++) { Wheel(delta, horiz); Thread.Sleep(20); }
                            for (int i = mods.Count - 1; i >= 0; i--) Key(mods[i], true);
                            break;
                        }
                    case "type": TypeText(Un64(a[2])); break;
                    case "key":
                        {
                            int repeat = int.Parse(a[3]);
                            for (int i = 0; i < repeat; i++) { Combo(Un64(a[2]), 0); if (i < repeat - 1) Thread.Sleep(30); }
                            break;
                        }
                    case "hold": Combo(Un64(a[2]), (int)(double.Parse(a[3], System.Globalization.CultureInfo.InvariantCulture) * 1000)); break;
                    default: throw new Exception("未知的指令：" + cmd);
                }
            }
            finally
            {
                Thread.Sleep(60);
                Remember();
                actionEnd = DateTime.Now;
                acting = false;
            }
            return "OK";
        }

        static void Ui(MethodInvoker f) { if (overlay != null && overlay.IsHandleCreated) overlay.Invoke(f); }
        static void Remember() { Native.GetCursorPos(out expected); }
        static void PulseAtCursor() { POINT p; Native.GetCursorPos(out p); Ui(delegate { overlay.Pulse(p.X, p.Y); }); }

        // a: id zoom x0 y0 x1 y1  (screenshot space)
        static string Shot(string[] zoom)
        {
            using (Bitmap full = new Bitmap(screen.Width, screen.Height, PixelFormat.Format24bppRgb))
            {
                using (Graphics g = Graphics.FromImage(full))
                {
                    g.CopyFromScreen(screen.Left, screen.Top, 0, 0, screen.Size, CopyPixelOperation.SourceCopy);
                    // Draw the mouse pointer so Nova can see where it is.
                    POINT c; Native.GetCursorPos(out c);
                    try { Cursors.Default.Draw(g, new Rectangle(c.X - screen.Left, c.Y - screen.Top, 32, 32)); } catch { }
                }
                Rectangle src = new Rectangle(0, 0, screen.Width, screen.Height);
                int ow = Sw(), oh = Sh();
                if (zoom != null)
                {
                    Point p0 = ToScreen(zoom[2], zoom[3]), p1 = ToScreen(zoom[4], zoom[5]);
                    int x0 = Math.Min(p0.X, p1.X) - screen.Left, y0 = Math.Min(p0.Y, p1.Y) - screen.Top;
                    int w = Math.Abs(p1.X - p0.X), h = Math.Abs(p1.Y - p0.Y);
                    if (w < 4 || h < 4) throw new Exception("zoom 區域太小");
                    src = new Rectangle(x0, y0, w, h);
                    double k = Math.Min((double)Sw() / w, (double)Sh() / h);
                    ow = Math.Max(1, (int)(w * k)); oh = Math.Max(1, (int)(h * k));
                }
                using (Bitmap outBmp = new Bitmap(ow, oh, PixelFormat.Format24bppRgb))
                {
                    using (Graphics g = Graphics.FromImage(outBmp))
                    {
                        g.InterpolationMode = InterpolationMode.HighQualityBicubic;
                        g.PixelOffsetMode = PixelOffsetMode.HighQuality;
                        g.DrawImage(full, new Rectangle(0, 0, ow, oh), src, GraphicsUnit.Pixel);
                    }
                    using (MemoryStream ms = new MemoryStream())
                    {
                        ImageCodecInfo jpeg = null;
                        foreach (ImageCodecInfo ci in ImageCodecInfo.GetImageEncoders()) if (ci.MimeType == "image/jpeg") jpeg = ci;
                        EncoderParameters ep = new EncoderParameters(1);
                        ep.Param[0] = new EncoderParameter(System.Drawing.Imaging.Encoder.Quality, 70L);
                        outBmp.Save(ms, jpeg, ep);
                        return Convert.ToBase64String(ms.ToArray());
                    }
                }
            }
        }

        // ---- Input injection ----
        const uint INPUT_MOUSE = 0, INPUT_KEYBOARD = 1;
        const uint KEYUP = 0x2, UNICODE = 0x4, EXTENDED = 0x1;

        static void Send(INPUT i) { Native.SendInput(1, new INPUT[] { i }, Marshal.SizeOf(typeof(INPUT))); }

        static void Mouse(string button, bool down)
        {
            uint f;
            if (button == "right") f = down ? 0x0008u : 0x0010u;
            else if (button == "middle") f = down ? 0x0020u : 0x0040u;
            else f = down ? 0x0002u : 0x0004u;
            INPUT i = new INPUT(); i.type = INPUT_MOUSE; i.U.mi.dwFlags = f;
            Send(i);
        }

        static void Wheel(int delta, bool horizontal)
        {
            INPUT i = new INPUT(); i.type = INPUT_MOUSE;
            i.U.mi.dwFlags = horizontal ? 0x01000u : 0x0800u;
            i.U.mi.mouseData = unchecked((uint)delta);
            Send(i);
        }

        static readonly HashSet<ushort> Extended = new HashSet<ushort> { 0x21, 0x22, 0x23, 0x24, 0x25, 0x26, 0x27, 0x28, 0x2D, 0x2E, 0x5B, 0x5C, 0xA3, 0xA5, 0x6F, 0x90 };

        static void Key(ushort vk, bool up)
        {
            INPUT i = new INPUT(); i.type = INPUT_KEYBOARD;
            i.U.ki.wVk = vk;
            i.U.ki.dwFlags = (up ? KEYUP : 0) | (Extended.Contains(vk) ? EXTENDED : 0);
            Send(i);
        }

        static void TypeText(string text)
        {
            foreach (char ch in text)
            {
                if (ch == '\r') continue;
                if (ch == '\n') { Key(0x0D, false); Key(0x0D, true); continue; }
                if (ch == '\t') { Key(0x09, false); Key(0x09, true); continue; }
                INPUT d = new INPUT(); d.type = INPUT_KEYBOARD; d.U.ki.wScan = ch; d.U.ki.dwFlags = UNICODE;
                INPUT u = d; u.U.ki.dwFlags = UNICODE | KEYUP;
                Native.SendInput(2, new INPUT[] { d, u }, Marshal.SizeOf(typeof(INPUT)));
                Thread.Sleep(4);
            }
        }

        static List<ushort> Mods(string text)
        {
            List<ushort> list = new List<ushort>();
            if (string.IsNullOrEmpty(text)) return list;
            foreach (string part in text.Split('+'))
            {
                string p = part.Trim();
                if (p.Length == 0) continue;
                list.Add(Vk(p));
            }
            return list;
        }

        // Press a "+"-joined combination like ctrl+shift+t, holding it for holdMs.
        static void Combo(string combo, int holdMs)
        {
            List<ushort> keys = new List<ushort>();
            foreach (string part in combo.Split('+'))
            {
                string p = part.Trim();
                if (p.Length == 0) { if (combo.EndsWith("+")) keys.Add(0xBB); continue; }
                keys.Add(Vk(p));
            }
            foreach (ushort k in keys) Key(k, false);
            if (holdMs > 0) Thread.Sleep(Math.Min(holdMs, 300000));
            for (int i = keys.Count - 1; i >= 0; i--) Key(keys[i], true);
        }

        static readonly Dictionary<string, ushort> Names = BuildNames();
        static Dictionary<string, ushort> BuildNames()
        {
            Dictionary<string, ushort> d = new Dictionary<string, ushort>(StringComparer.OrdinalIgnoreCase);
            d["ctrl"] = 0x11; d["control"] = 0x11; d["shift"] = 0x10; d["alt"] = 0x12; d["option"] = 0x12;
            d["super"] = 0x5B; d["win"] = 0x5B; d["windows"] = 0x5B; d["cmd"] = 0x5B; d["meta"] = 0x5B;
            d["return"] = 0x0D; d["enter"] = 0x0D; d["kp_enter"] = 0x0D; d["tab"] = 0x09; d["space"] = 0x20;
            d["escape"] = 0x1B; d["esc"] = 0x1B; d["backspace"] = 0x08; d["back_space"] = 0x08;
            d["delete"] = 0x2E; d["del"] = 0x2E; d["insert"] = 0x2D; d["home"] = 0x24; d["end"] = 0x23;
            d["page_up"] = 0x21; d["pageup"] = 0x21; d["prior"] = 0x21; d["page_down"] = 0x22; d["pagedown"] = 0x22; d["next"] = 0x22;
            d["up"] = 0x26; d["down"] = 0x28; d["left"] = 0x25; d["right"] = 0x27;
            d["caps_lock"] = 0x14; d["capslock"] = 0x14; d["print"] = 0x2C; d["printscreen"] = 0x2C; d["menu"] = 0x5D;
            d["minus"] = 0xBD; d["plus"] = 0xBB; d["equal"] = 0xBB; d["comma"] = 0xBC; d["period"] = 0xBE;
            d["slash"] = 0xBF; d["semicolon"] = 0xBA; d["apostrophe"] = 0xDE; d["grave"] = 0xC0;
            d["bracketleft"] = 0xDB; d["bracketright"] = 0xDD; d["backslash"] = 0xDC;
            d["volumeup"] = 0xAF; d["volumedown"] = 0xAE; d["volumemute"] = 0xAD;
            d["xf86audioraisevolume"] = 0xAF; d["xf86audiolowervolume"] = 0xAE; d["xf86audiomute"] = 0xAD;
            d["xf86audioplay"] = 0xB3; d["xf86audionext"] = 0xB0; d["xf86audioprev"] = 0xB1;
            for (int i = 1; i <= 24; i++) d["f" + i] = (ushort)(0x70 + i - 1);
            return d;
        }

        static ushort Vk(string name)
        {
            ushort v;
            if (Names.TryGetValue(name, out v)) return v;
            if (name.Length == 1)
            {
                char c = char.ToUpperInvariant(name[0]);
                if ((c >= 'A' && c <= 'Z') || (c >= '0' && c <= '9')) return c;
                switch (c)
                {
                    case '-': return 0xBD; case '=': return 0xBB; case ',': return 0xBC; case '.': return 0xBE;
                    case '/': return 0xBF; case ';': return 0xBA; case '\'': return 0xDE; case '`': return 0xC0;
                    case '[': return 0xDB; case ']': return 0xDD; case '\\': return 0xDC;
                }
            }
            if (name.StartsWith("KP_", StringComparison.OrdinalIgnoreCase) && name.Length == 4 && char.IsDigit(name[3])) return (ushort)(0x60 + (name[3] - '0'));
            throw new Exception("不認得的按鍵：" + name);
        }

        // ---- Hand-back watcher: Esc twice, or the user moves the mouse ----
        static void Watch()
        {
            bool escWasDown = false;
            DateTime lastEsc = DateTime.MinValue;
            while (true)
            {
                Thread.Sleep(30);
                if (!armed) { escWasDown = false; continue; }
                bool injecting = acting || (DateTime.Now - actionEnd).TotalMilliseconds < 250;

                bool escDown = (Native.GetAsyncKeyState(0x1B) & 0x8000) != 0;
                if (escDown && !escWasDown && !injecting)
                {
                    if ((DateTime.Now - lastEsc).TotalMilliseconds < 700) { armed = false; Ui(delegate { overlay.Hide(); }); Emit("ev\tesc2\t"); lastEsc = DateTime.MinValue; }
                    else lastEsc = DateTime.Now;
                }
                escWasDown = escDown;

                if (!injecting && armed)
                {
                    POINT p; Native.GetCursorPos(out p);
                    int dx = p.X - expected.X, dy = p.Y - expected.Y;
                    if (dx * dx + dy * dy > 30 * 30)
                    {
                        armed = false;
                        Ui(delegate { overlay.Hide(); });
                        Emit("ev\ttakeover\t" + p.X + "," + p.Y);
                    }
                }
            }
        }
    }
}
