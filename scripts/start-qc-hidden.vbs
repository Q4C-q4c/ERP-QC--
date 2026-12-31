Option Explicit
' QC silent launcher (desktop icon points here):
'   1. service already running  -> just open the browser
'   2. otherwise start scripts\qc-start-server.bat hidden, wait until ready, open browser
'   3. closing the page makes qc-server.mjs exit automatically (heartbeat)
' Debug log: %TEMP%\qc-launcher.log

Dim fso, shell, scriptDir, rootDir, url, pingUrl, logFile
Set fso = CreateObject("Scripting.FileSystemObject")
Set shell = CreateObject("WScript.Shell")

scriptDir = fso.GetParentFolderName(WScript.ScriptFullName)
rootDir = fso.GetParentFolderName(scriptDir)
url = "http://localhost:4173/"
pingUrl = "http://127.0.0.1:4173/__qc/ping"
logFile = shell.ExpandEnvironmentStrings("%TEMP%") & "\qc-launcher.log"

Sub Log(msg)
  On Error Resume Next
  Dim f
  Set f = fso.OpenTextFile(logFile, 8, True)
  f.WriteLine Now & "  " & msg
  f.Close
End Sub

' True when /__qc/ping returns qc
Function PingQc()
  Dim xhr
  PingQc = False
  On Error Resume Next
  Set xhr = CreateObject("MSXML2.ServerXMLHTTP.6.0")
  If Err.Number <> 0 Then
    Err.Clear
    Set xhr = CreateObject("WinHttp.WinHttpRequest.5.1")
  End If
  If Err.Number <> 0 Or xhr Is Nothing Then
    Err.Clear
    Exit Function
  End If
  xhr.setTimeouts 800, 800, 800, 800
  xhr.Open "GET", pingUrl, False
  xhr.Send
  If Err.Number = 0 Then
    If xhr.Status = 200 Then
      If Trim(Replace(xhr.responseText, vbCr, "")) = "qc" Then PingQc = True
    End If
  End If
  Err.Clear
  On Error GoTo 0
  Set xhr = Nothing
End Function

Log "launcher start; rootDir=" & rootDir

' 1. already running -> open browser only
If PingQc() Then
  Log "already running -> open browser"
  shell.Run url, 1, False
  WScript.Quit 0
End If

' 2. port busy by another program? show a message instead of a broken page
Dim busy, probe
busy = False
On Error Resume Next
Set probe = CreateObject("MSXML2.ServerXMLHTTP.6.0")
If Err.Number <> 0 Then
  Err.Clear
  Set probe = CreateObject("WinHttp.WinHttpRequest.5.1")
End If
If Err.Number = 0 And Not probe Is Nothing Then
  probe.setTimeouts 800, 800, 800, 800
  probe.Open "GET", "http://127.0.0.1:4173/", False
  probe.Send
  If Err.Number = 0 Then
    If probe.Status > 0 Then busy = True
  End If
End If
Err.Clear
On Error GoTo 0
If busy Then
  Log "port 4173 busy by another program"
  MsgBox "Port 4173 is being used by another program." & vbCrLf & _
         "Close that program and double-click the QC icon again.", 48, "QC"
  WScript.Quit 1
End If

' 3. start local server hidden via helper bat
shell.CurrentDirectory = rootDir
Dim cmd
cmd = "cmd.exe /c """ & scriptDir & "\qc-start-server.bat"""
Log "run: " & cmd
On Error Resume Next
shell.Run cmd, 0, False
If Err.Number <> 0 Then
  Log "run error " & Err.Number & ": " & Err.Description
End If
Err.Clear
On Error GoTo 0

' 4. wait until ready (about 15 seconds max)
Dim i, ok
ok = False
For i = 1 To 60
  WScript.Sleep 250
  If PingQc() Then
    ok = True
    Exit For
  End If
Next
Log "wait done; ok=" & ok

If Not ok Then
  Log "start timeout"
  MsgBox "QC local service did not start in time." & vbCrLf & _
         "See %TEMP%\qc-server.log and %TEMP%\qc-launcher.log for details.", 48, "QC"
  WScript.Quit 1
End If

' 5. open the page; closing it stops the local service automatically
Log "open browser"
shell.Run url, 1, False
Log "launcher done"
