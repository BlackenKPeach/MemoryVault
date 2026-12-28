Set shell = CreateObject("WScript.Shell")
Set fso = CreateObject("Scripting.FileSystemObject")
appDirectory = fso.GetParentFolderName(WScript.ScriptFullName)
shell.CurrentDirectory = appDirectory
shell.Run "node.exe """ & appDirectory & "\scripts\background.mjs"" --open", 0, False
