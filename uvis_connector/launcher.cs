using System;
using System.Diagnostics;
using System.IO;

internal static class Launcher
{
    private static int Main()
    {
        string folder = AppDomain.CurrentDomain.BaseDirectory;
        string python = File.ReadAllText(Path.Combine(folder, "python-path.txt")).Trim();
        var start = new ProcessStartInfo {
            FileName = python,
            Arguments = "-B \"" + Path.Combine(folder, "host.py") + "\"",
            WorkingDirectory = folder,
            UseShellExecute = false,
            CreateNoWindow = true,
            RedirectStandardInput = true,
            RedirectStandardOutput = true
        };
        using (var child = Process.Start(start))
        {
            var input = child.StandardInput.BaseStream;
            Console.OpenStandardInput().CopyToAsync(input).ContinueWith(task => input.Dispose());
            child.StandardOutput.BaseStream.CopyTo(Console.OpenStandardOutput());
            child.WaitForExit();
            return child.ExitCode;
        }
    }
}
