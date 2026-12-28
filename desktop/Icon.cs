using System;
using System.Collections.Generic;
using System.Drawing;
using System.Drawing.Drawing2D;
using System.Drawing.Imaging;
using System.IO;

class IconPainter {
    static byte[] Paint(int size) {
        using (var bitmap = new Bitmap(size, size))
        using (var g = Graphics.FromImage(bitmap))
        using (var shape = new GraphicsPath())
        using (var brush = new LinearGradientBrush(new Rectangle(0,0,64,64),Color.FromArgb(74,133,255),Color.FromArgb(45,69,223),60f))
        using (var pen = new Pen(Color.White,5.5f))
        using (var ms = new MemoryStream()) {
            g.SmoothingMode = SmoothingMode.AntiAlias;
            g.ScaleTransform(size/64f, size/64f);
            shape.AddArc(2,2,30,30,180,90);
            shape.AddArc(32,2,30,30,270,90);
            shape.AddArc(32,28,30,30,0,90);
            shape.AddLine(29,58,17,63);
            shape.AddLine(17,63,17,58);
            shape.AddArc(2,28,30,30,90,90);
            shape.CloseFigure();
            g.FillPath(brush,shape);
            pen.StartCap = pen.EndCap = LineCap.Round;
            pen.LineJoin = LineJoin.Round;
            g.DrawLines(pen,new Point[] {new Point(18,20),new Point(29,30),new Point(18,40)});
            g.DrawLine(pen,34,40,46,40);
            g.FillEllipse(Brushes.Aquamarine,41,17,8,8);
            bitmap.Save(ms,ImageFormat.Png);
            return ms.ToArray();
        }
    }
    public static void Main(string[] args) {
        int[] sizes = {16,24,32,48,64,128,256};
        var images = new List<byte[]>();
        using (var writer = new BinaryWriter(File.Create(args[0]))) {
            writer.Write((ushort)0); writer.Write((ushort)1); writer.Write((ushort)sizes.Length);
            int offset = 6+16*sizes.Length;
            foreach(int size in sizes) {
                byte[] b = Paint(size);
                images.Add(b);
                writer.Write((byte)size);writer.Write((byte)size);writer.Write((ushort)0);
                writer.Write((ushort)1);writer.Write((ushort)32);
                writer.Write(b.Length);writer.Write(offset);offset+=b.Length;
            }
            foreach(byte[] b in images) writer.Write(b);
        }
    }
}
