# The installer as a window. It looks at the PC, lets you choose, and lets install.ps1 and setup.mjs do the work: they write what happens
# into a small file this window reads, and the window writes your answers into another. It downloads nothing before you press Install.
# Test is only for the tests: a folder for pictures of each page and for the shortcut, with the window off the screen.
param([string]$To = '', [string]$Test = '')
$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName PresentationFramework, PresentationCore, WindowsBase, System.Windows.Forms
$here = $PSScriptRoot; $root = Split-Path -Parent $here
[xml]$x = @'
<Window xmlns="http://schemas.microsoft.com/winfx/2006/xaml/presentation" xmlns:x="http://schemas.microsoft.com/winfx/2006/xaml" Title="Install Vanta" Width="780" Height="640" MinWidth="680" MinHeight="560" WindowStartupLocation="CenterScreen" Background="#141312" Foreground="#efedea" FontFamily="Segoe UI Variable Text, Segoe UI" FontSize="14" UseLayoutRounding="True">
<Window.Resources>
 <Style TargetType="TextBlock"><Setter Property="TextWrapping" Value="Wrap"/><Setter Property="LineHeight" Value="21"/></Style>
 <Style x:Key="Dim" TargetType="TextBlock"><Setter Property="TextWrapping" Value="Wrap"/><Setter Property="LineHeight" Value="21"/><Setter Property="Foreground" Value="#a29e98"/></Style>
 <Style x:Key="Title" TargetType="TextBlock"><Setter Property="FontSize" Value="25"/><Setter Property="FontWeight" Value="SemiBold"/><Setter Property="Margin" Value="0,0,0,8"/><Setter Property="TextWrapping" Value="Wrap"/></Style>
 <Style TargetType="Button"><Setter Property="Foreground" Value="#efedea"/><Setter Property="Background" Value="#272523"/><Setter Property="Padding" Value="18,9"/><Setter Property="Margin" Value="10,0,0,0"/><Setter Property="Cursor" Value="Hand"/>
  <Setter Property="Template"><Setter.Value><ControlTemplate TargetType="Button"><Border x:Name="b" Background="{TemplateBinding Background}" CornerRadius="9" Padding="{TemplateBinding Padding}" BorderThickness="1.5" BorderBrush="Transparent"><ContentPresenter HorizontalAlignment="Center" VerticalAlignment="Center"/></Border>
   <ControlTemplate.Triggers><Trigger Property="IsMouseOver" Value="True"><Setter TargetName="b" Property="Opacity" Value="0.86"/></Trigger><Trigger Property="IsKeyboardFocused" Value="True"><Setter TargetName="b" Property="BorderBrush" Value="#a29e98"/></Trigger><Trigger Property="IsEnabled" Value="False"><Setter TargetName="b" Property="Opacity" Value="0.35"/></Trigger></ControlTemplate.Triggers></ControlTemplate></Setter.Value></Setter></Style>
 <Style x:Key="Main" TargetType="Button" BasedOn="{StaticResource {x:Type Button}}"><Setter Property="Background" Value="#efedea"/><Setter Property="Foreground" Value="#141312"/><Setter Property="FontWeight" Value="SemiBold"/></Style>
 <Style x:Key="Card" TargetType="Border"><Setter Property="Background" Value="#201f1d"/><Setter Property="CornerRadius" Value="12"/><Setter Property="Padding" Value="18,14"/><Setter Property="Margin" Value="0,14,0,0"/></Style>
 <Style x:Key="Pick" TargetType="ListBoxItem"><Setter Property="Margin" Value="0,0,0,8"/><Setter Property="HorizontalContentAlignment" Value="Stretch"/><Setter Property="Cursor" Value="Hand"/><Setter Property="AutomationProperties.Name" Value="{Binding name}"/>
  <Setter Property="Template"><Setter.Value><ControlTemplate TargetType="ListBoxItem"><Border x:Name="b" Background="#201f1d" CornerRadius="12" Padding="18,12" BorderThickness="1.5" BorderBrush="#201f1d"><ContentPresenter/></Border>
   <ControlTemplate.Triggers><Trigger Property="IsMouseOver" Value="True"><Setter TargetName="b" Property="Background" Value="#272523"/></Trigger><Trigger Property="IsSelected" Value="True"><Setter TargetName="b" Property="BorderBrush" Value="#efedea"/></Trigger></ControlTemplate.Triggers></ControlTemplate></Setter.Value></Setter></Style>
</Window.Resources>
<Grid x:Name="All" Background="#141312"><Grid Margin="34,26,34,26"><Grid.RowDefinitions><RowDefinition Height="Auto"/><RowDefinition/><RowDefinition Height="Auto"/></Grid.RowDefinitions>
 <StackPanel Orientation="Horizontal" Margin="0,0,0,20"><Border Width="40" Height="40" CornerRadius="10"><Border.Background><ImageBrush x:Name="Icon"/></Border.Background></Border><TextBlock Text="Vanta" FontSize="18" FontWeight="SemiBold" VerticalAlignment="Center" Margin="12,0,0,0"/></StackPanel>
 <Grid Grid.Row="1">
  <StackPanel x:Name="PageStart" Visibility="Collapsed"><TextBlock Style="{StaticResource Title}" Text="Install Vanta"/><TextBlock Style="{StaticResource Dim}" Text="A private chat app. The chat model runs on this PC, and your chats stay here."/>
   <Border Style="{StaticResource Card}"><StackPanel><TextBlock Text="Your PC" FontWeight="SemiBold"/><TextBlock x:Name="PC" Style="{StaticResource Dim}" Margin="0,4,0,0"/></StackPanel></Border>
   <Border Style="{StaticResource Card}"><StackPanel><TextBlock Text="Where it goes" FontWeight="SemiBold"/><DockPanel Margin="0,10,0,6"><Button x:Name="Browse" DockPanel.Dock="Right" Content="Choose folder"/><TextBox x:Name="Folder" Background="#141312" Foreground="#efedea" CaretBrush="#efedea" BorderBrush="#312f2c" Padding="10,8" VerticalContentAlignment="Center" AutomationProperties.Name="Folder"/></DockPanel><TextBlock x:Name="FolderNote" Style="{StaticResource Dim}"/></StackPanel></Border></StackPanel>
  <DockPanel x:Name="PageModel" Visibility="Collapsed"><StackPanel DockPanel.Dock="Top"><TextBlock Style="{StaticResource Title}" Text="Choose the chat model"/><TextBlock x:Name="ModelNote" Style="{StaticResource Dim}" Margin="0,0,0,14"/></StackPanel>
   <ListBox x:Name="Models" Background="Transparent" BorderThickness="0" Foreground="#efedea" ItemContainerStyle="{StaticResource Pick}" ScrollViewer.HorizontalScrollBarVisibility="Disabled" AutomationProperties.Name="Chat models"><ListBox.ItemTemplate><DataTemplate><DockPanel><TextBlock DockPanel.Dock="Right" Text="{Binding sizeText}" Foreground="#a29e98" VerticalAlignment="Center" Margin="16,0,0,0"/><StackPanel><StackPanel Orientation="Horizontal"><TextBlock Text="{Binding name}" FontWeight="SemiBold"/><Border Background="#efedea" CornerRadius="8" Padding="8,0" Margin="10,1,0,1" Visibility="{Binding bestShown}"><TextBlock Text="Best for this PC" Foreground="#141312" FontSize="12" LineHeight="18"/></Border></StackPanel><TextBlock Text="{Binding about}" Foreground="#a29e98"/></StackPanel></DockPanel></DataTemplate></ListBox.ItemTemplate></ListBox></DockPanel>
  <DockPanel x:Name="PagePlan" Visibility="Collapsed"><TextBlock DockPanel.Dock="Top" Style="{StaticResource Title}" Text="Ready to install"/><ScrollViewer VerticalScrollBarVisibility="Auto"><StackPanel><Border Style="{StaticResource Card}" Margin="0,4,0,0"><TextBlock x:Name="Plan"/></Border><TextBlock x:Name="PlanNote" Style="{StaticResource Dim}" Margin="2,12,0,0"/></StackPanel></ScrollViewer></DockPanel>
  <DockPanel x:Name="PageWork" Visibility="Collapsed"><StackPanel DockPanel.Dock="Top"><TextBlock x:Name="WorkTitle" Style="{StaticResource Title}" Text="Installing"/><TextBlock x:Name="WorkNote" Style="{StaticResource Dim}" Text="You can keep using your PC. If it stops, start it again and it goes on where it was."/>
    <Border Style="{StaticResource Card}"><StackPanel><DockPanel><TextBlock x:Name="Percent" DockPanel.Dock="Right" FontWeight="SemiBold"/><TextBlock x:Name="Stage" FontWeight="SemiBold" Text="Starting"/></DockPanel><ProgressBar x:Name="Bar" Height="8" Margin="0,12,0,10" Background="#312f2c" Foreground="#efedea" BorderThickness="0" Maximum="100" IsIndeterminate="True" AutomationProperties.Name="Progress"/><TextBlock x:Name="Amount" Style="{StaticResource Dim}" Text=" "/></StackPanel></Border></StackPanel>
   <Expander x:Name="More" Header="Details" Foreground="#a29e98" Margin="0,16,0,0" VerticalAlignment="Top"><TextBox x:Name="Log" Height="190" Margin="0,8,0,0" IsReadOnly="True" Background="#0c0b0b" Foreground="#a29e98" BorderThickness="0" Padding="12" FontFamily="Consolas" FontSize="12" VerticalScrollBarVisibility="Auto" TextWrapping="Wrap" AutomationProperties.Name="Details"/></Expander></DockPanel>
  <StackPanel x:Name="PageAsk" Visibility="Collapsed"><TextBlock x:Name="AskTitle" Style="{StaticResource Title}"/><Border Style="{StaticResource Card}" Margin="0,4,0,0"><TextBlock x:Name="AskText"/></Border></StackPanel>
  <StackPanel x:Name="PageDone" Visibility="Collapsed"><TextBlock Style="{StaticResource Title}" Text="Vanta is ready"/><TextBlock x:Name="DoneText"/><Border x:Name="DoneCard" Style="{StaticResource Card}"><TextBlock x:Name="DoneTest" Style="{StaticResource Dim}"/></Border></StackPanel>
  <StackPanel x:Name="PageError" Visibility="Collapsed"><TextBlock x:Name="ErrorTitle" Style="{StaticResource Title}" Text="It stopped"/><Border Style="{StaticResource Card}" Margin="0,4,0,0"><TextBlock x:Name="ErrorText"/></Border></StackPanel>
  <StackPanel x:Name="PageStop" Visibility="Collapsed"><TextBlock Style="{StaticResource Title}" Text="Stop installing?"/><TextBlock Text="What it already downloaded is kept. Start the installer again and it goes on from there."/></StackPanel>
 </Grid>
 <DockPanel Grid.Row="2" Margin="0,20,0,0" LastChildFill="False"><Button x:Name="Next" DockPanel.Dock="Right" Style="{StaticResource Main}" Content="Next" IsDefault="True"/><Button x:Name="Other" DockPanel.Dock="Right" Content="Back"/><Button x:Name="Third" DockPanel.Dock="Left" Margin="0" Content="Connect my phone or Mac"/></DockPanel>
</Grid></Grid></Window>
'@
$w = [Windows.Markup.XamlReader]::Load((New-Object Xml.XmlNodeReader $x))
$u = @{}; foreach ($n in $x.SelectNodes('//*[@*[local-name()="Name" and namespace-uri()="http://schemas.microsoft.com/winfx/2006/xaml"]]')) { $k = $n.GetAttribute('Name', 'http://schemas.microsoft.com/winfx/2006/xaml'); $f = $w.FindName($k); if ($f) { $u[$k] = $f } }
$pic = New-Object Windows.Media.Imaging.BitmapImage; $pic.BeginInit(); $pic.CacheOption = 'OnLoad'; $pic.UriSource = New-Object Uri (Join-Path $root 'app\icon.png'); $pic.EndInit(); $u.Icon.ImageSource = $pic; $w.Icon = $pic
$s = @{ page = ''; before = ''; plan = $null; model = $null; proc = $null; talk = ''; at = 0L; rest = ''; ask = 0; stage = ''; said = ''; test = ''; seen = @{}; t0 = $null; b0 = 0; desk = '' }
$pages = 'Start', 'Model', 'Plan', 'Work', 'Ask', 'Done', 'Error', 'Stop'
function Set-Button($b, $text) { $b.Visibility = if ($text) { 'Visible' } else { 'Collapsed' }; if ($text) { $b.Content = $text; [Windows.Automation.AutomationProperties]::SetName($b, $text) }; $b.IsEnabled = $true }
function Show-Page($p, $next, $other, $third) {
  foreach ($n in $pages) { $u["Page$n"].Visibility = if ($n -eq $p) { 'Visible' } else { 'Collapsed' } }
  $s.page = $p; Set-Button $u.Next $next; Set-Button $u.Other $other; Set-Button $u.Third $third
  if ($Test) { $w.Dispatcher.BeginInvoke([Windows.Threading.DispatcherPriority]::ApplicationIdle, [Action]{ Save-Picture $s.page }) | Out-Null }
}
function Save-Picture($name) { $a = $u.All; $b = New-Object Windows.Media.Imaging.RenderTargetBitmap ([int]($a.ActualWidth * 2)), ([int]($a.ActualHeight * 2)), 192, 192, ([Windows.Media.PixelFormats]::Pbgra32); $b.Render($a); $e = New-Object Windows.Media.Imaging.PngBitmapEncoder; $e.Frames.Add([Windows.Media.Imaging.BitmapFrame]::Create($b)); $f = [IO.File]::Create((Join-Path $Test "$name.png")); try { $e.Save($f) } finally { $f.Close() } }
function Format-GB($n) { ($n / 1e9).ToString('0.0', [Globalization.CultureInfo]::InvariantCulture) + ' GB' }
function Show-Fault($title, $text, $again) { $u.ErrorTitle.Text = $title; $u.ErrorText.Text = $text; Show-Page 'Error' 'Close' $again '' }

# ---- the folder and the PC
function Update-Folder {
  $f = $u.Folder.Text.Trim().Trim('"'); $ok = $false
  if ($f -notmatch '^[A-Za-z]:\\[^\\]') { $note = 'Choose a folder on this PC, like D:\Vanta.' }
  elseif ($f -match '["%!^&<>|?*]') { $note = 'Pick a folder name without " % ! ^ & < > | ? or *.' }
  else { try { $d = New-Object IO.DriveInfo $f.Substring(0, 1); if (-not $d.IsReady) { throw 'x' }; $ok = $true; $note = if (Test-Path -LiteralPath (Join-Path $f 'local\config.json')) { "Vanta is already here. This updates it and keeps your chats and settings." } else { "$(Format-GB $d.AvailableFreeSpace) free on this drive." } } catch { $note = "This PC has no drive $($f.Substring(0, 2)) that can be used." } }
  $u.FolderNote.Text = $note; if ($s.page -eq 'Start') { $u.Next.IsEnabled = $ok }
}
function Read-PC($folder) { $s.plan = & (Join-Path $here 'plan.ps1') -To $folder -AsObject }
function Open-Models {
  $f = [IO.Path]::GetFullPath($u.Folder.Text.Trim().Trim('"')).TrimEnd('\'); $u.Folder.Text = $f
  try { Read-PC $f } catch { Show-Fault "Vanta can’t run on this PC" $_.Exception.Message 'Back'; return }
  $u.ModelNote.Text = $s.plan.note; $u.Models.ItemsSource = @($s.plan.fits); $u.Models.SelectedIndex = 0; Show-Page 'Model' 'Next' 'Back' ''
}
function Open-Plan {
  $m = $u.Models.SelectedItem; if (-not $m) { return }; $s.model = $m; $u.Plan.Text = $m.plan
  $done = Test-Path -LiteralPath (Join-Path $u.Folder.Text "parts\strata\local\Strata\install\strata-qwen4-35b-a3b-$($m.build.ToLower()).json"); $need = if ($done) { 5e9 } else { $m.need }; $room = $s.plan.disk -ge $need
  $u.PlanNote.Text = if ($room) { 'Nothing is downloaded until you press Install. It needs no administrator rights and opens nothing to the internet.' } else { "There isn’t enough room: this needs about $(Format-GB $need) free, and $($u.Folder.Text) has $(Format-GB $s.plan.disk). Go back and pick another folder or a smaller model." }
  Show-Page 'Plan' 'Install' 'Back' ''; $u.Next.IsEnabled = $room
}

# ---- the work
function Clear-Talk { if ($s.talk) { for ($i = 0; $i -lt 10 -and (Test-Path -LiteralPath $s.talk); $i++) { Remove-Item -Recurse -Force -LiteralPath $s.talk -ErrorAction SilentlyContinue; if (Test-Path -LiteralPath $s.talk) { Start-Sleep -Milliseconds 100 } } }; $s.talk = '' }
function Start-Work {
  Clear-Talk
  $s.talk = Join-Path ([IO.Path]::GetTempPath()) ('vanta-setup-' + [guid]::NewGuid().ToString('N')); New-Item -ItemType Directory $s.talk | Out-Null
  $s.at = 0L; $s.rest = ''; $s.said = ''; $s.test = ''; $s.stage = ''; $s.t0 = $null; $u.Log.Clear(); $u.WorkTitle.Text = 'Installing'; $u.WorkNote.Visibility = 'Visible'; Set-Stage 'Starting'
  $i = New-Object Diagnostics.ProcessStartInfo; $i.FileName = Join-Path $PSHOME 'powershell.exe'; $i.UseShellExecute = $false; $i.CreateNoWindow = $true
  $i.Arguments = "-NoProfile -ExecutionPolicy Bypass -File `"$(Join-Path $here 'install.ps1')`" -To `"$($u.Folder.Text)`" -Model $($s.model.id) -Talk `"$($s.talk)`"" + $(if ($Test) { ' -Desktop "' + $Test + '"' })
  $s.proc = [Diagnostics.Process]::Start($i); Show-Page 'Work' '' 'Stop' ''
}
function Set-Stage($t) { if ($s.stage -eq $t) { return }; $s.stage = $t; $u.Stage.Text = $t; $u.Percent.Text = ''; $u.Amount.Text = ' '; $u.Bar.IsIndeterminate = $true; $s.t0 = $null }
function Set-Bar($have, $size, $timed) {
  if ($size -le 0) { return }; $u.Bar.IsIndeterminate = $false; $p = [math]::Min(100, 100 * $have / $size); $u.Bar.Value = $p; $u.Percent.Text = "$([math]::Floor($p))%"; $left = ''
  if ($timed) { $now = Get-Date; if (-not $s.t0) { $s.t0 = $now; $s.b0 = $have } else { $sec = ($now - $s.t0).TotalSeconds; $got = $have - $s.b0; if ($sec -gt 8 -and $got -gt 0) { $m = [math]::Ceiling(($size - $have) / ($got / $sec) / 60); $left = if ($m -ge 90) { ", about $([math]::Round($m / 60)) hours left" } elseif ($m -gt 1) { ", about $m minutes left" } else { ', less than a minute left' } } } }
  $u.Amount.Text = if ($size -ge 1e9) { "$(Format-GB $have) of $(Format-GB $size)$left" } else { "$([math]::Round($have / 1e6)) of $([math]::Round($size / 1e6)) MB" }
}
function Add-Log($t) { $u.Log.AppendText("$t`n"); $u.Log.ScrollToEnd() }
function Send-Answer($o) { [IO.File]::AppendAllText((Join-Path $s.talk 'answers.jsonl'), (ConvertTo-Json -Compress $o) + "`n") }
function Read-Event($e) {
  if ($e.stage) { Set-Stage $e.stage }
  if ($null -ne $e.have) { Set-Bar $e.have $e.size $e.timed }
  if ($e.log) { Add-Log $e.log }
  if ($e.say) { Add-Log $e.say; $s.said = "$($e.say)".Trim(); if ($e.testing) { $u.Amount.Text = $s.said } }
  if ($e.ask) {
    $s.ask = $e.id
    if ($e.ask -eq 'test') { $u.AskTitle.Text = 'Find the fastest settings?'; $u.AskText.Text = $e.text; Show-Page 'Ask' 'Run the speed test' 'Skip' '' } else { $u.AskTitle.Text = 'Faster settings found'; $u.AskText.Text = $e.text -replace '^Faster settings found\. ', ''; Show-Page 'Ask' 'Use them' 'Keep my settings' '' }
  }
  if ($e.finished) {
    $s.proc = $null; $s.folder = $u.Folder.Text; $u.DoneText.Text = "Press Open Vanta, then type the 8 numbers its window shows.$(if ($e.icon) { " Next time, open it with $($e.icon) on your desktop." })"
    $u.DoneTest.Text = $e.result; $u.DoneCard.Visibility = if ($e.result) { 'Visible' } else { 'Collapsed' }; Show-Page 'Done' 'Open Vanta' 'Close' 'Connect my phone or Mac'
  }
  if ($e.fault) { $s.proc = $null; Show-Fault 'It stopped' "$($e.fault)" 'Try again' }
}
function Read-Talk {
  $f = Join-Path $s.talk 'events.jsonl'; if (-not $s.talk -or -not (Test-Path -LiteralPath $f)) { return }
  $r = New-Object IO.FileStream $f, 'Open', 'Read', 'ReadWrite'; try { $r.Position = $s.at; $b = New-Object byte[] ([math]::Min(1048576, $r.Length - $s.at)); $n = $r.Read($b, 0, $b.Length) } finally { $r.Close() }
  if (-not $n) { return }; $end = [Array]::LastIndexOf($b, [byte]10, $n - 1); if ($end -lt 0) { return }; $s.at += $end + 1
  foreach ($l in [Text.Encoding]::UTF8.GetString($b, 0, $end).Split("`n")) { if ($l.Trim()) { Read-Event (ConvertFrom-Json $l.TrimStart([char]0xFEFF)) } }
}
function Stop-Work { if ($s.proc -and -not $s.proc.HasExited) { & "$env:SystemRoot\System32\taskkill.exe" /pid $s.proc.Id /t /f 2>&1 | Out-Null }; $s.proc = $null }
$tick = New-Object Windows.Threading.DispatcherTimer; $tick.Interval = [TimeSpan]::FromMilliseconds(200)
$tick.Add_Tick({ if (-not $s.proc -or $s.page -eq 'Stop') { return }; try { $gone = $s.proc.HasExited; Read-Talk; if ($gone -and $s.proc) { $s.proc = $null; Show-Fault 'It stopped' 'The installer closed before it was done. Try again, everything it already got is kept.' 'Try again' } } catch { Add-Log $_.Exception.Message } })

# ---- the buttons
$u.Folder.Add_TextChanged({ Update-Folder })
$u.Browse.Add_Click({ $d = New-Object Windows.Forms.FolderBrowserDialog; $d.Description = 'Vanta makes its own folder inside the one you choose.'; if ($d.ShowDialog() -eq 'OK') { $p = $d.SelectedPath; $u.Folder.Text = if ((Split-Path $p -Leaf) -match 'vanta') { $p } else { Join-Path $p 'Vanta' } } })
$u.Models.Add_MouseDoubleClick({ if ($s.page -eq 'Model') { Open-Plan } })
$u.Next.Add_Click({ try { switch ($s.page) {
  'Start' { Open-Models } 'Model' { Open-Plan } 'Plan' { Start-Work }
  'Ask' { Send-Answer @{ id = $s.ask; yes = $true }; if ($u.AskTitle.Text -like 'Find*') { $s.test = 'on'; $u.WorkTitle.Text = 'Speed test'; $u.WorkNote.Text = 'Close games and other heavy programs. The PC may feel slow for a while.'; Set-Stage 'Measuring' }; Show-Page 'Work' '' $(if ($s.test) { 'Stop the test' } else { '' }) '' }
  'Done' { Start-Process -FilePath (Join-Path $s.folder 'Start Vanta.bat') -WorkingDirectory $s.folder; $w.Close() }
  'Error' { $w.Close() } 'Stop' { Stop-Work; $w.Close() } } } catch { Show-Fault 'It stopped' $_.Exception.Message 'Try again' } })
$u.Other.Add_Click({ try { switch ($s.page) {
  'Model' { Show-Page 'Start' 'Next' '' ''; Update-Folder } 'Plan' { Show-Page 'Model' 'Next' 'Back' '' }
  'Work' { if ($s.test) { Send-Answer @{ stop = $true }; $u.Other.IsEnabled = $false; $u.Amount.Text = 'Stopping' } else { Open-Stop } }
  'Ask' { Send-Answer @{ id = $s.ask; yes = $false }; $s.test = ''; Set-Stage 'Finishing'; Show-Page 'Work' '' '' '' }
  'Done' { $w.Close() } 'Error' { if ($s.model) { Open-Plan } else { Show-Page 'Start' 'Next' '' ''; Update-Folder } }
  'Stop' { if ($s.before -eq 'Ask') { Show-Page 'Ask' $s.next $s.other '' } else { Show-Page 'Work' '' $s.other '' } } } } catch { Show-Fault 'It stopped' $_.Exception.Message 'Try again' } })
$u.Third.Add_Click({ Start-Process -FilePath (Join-Path $s.folder 'Connect my devices.bat') -WorkingDirectory $s.folder })
function Open-Stop { $s.before = $s.page; $s.next = $u.Next.Content; $s.other = if ($u.Other.Visibility -eq 'Visible') { $u.Other.Content } else { '' }; Show-Page 'Stop' 'Stop' 'Keep going' '' }
$w.Add_Closing({ param($o, $e) if ($s.proc -and $s.page -ne 'Stop') { $e.Cancel = $true; Open-Stop } else { Stop-Work } })
$w.Add_Closed({ $tick.Stop(); Clear-Talk })

if ($Test) { $w.WindowStartupLocation = 'Manual'; $w.Left = -6000; $w.Top = 0; $w.ShowInTaskbar = $false; $w.ShowActivated = $false }
if (-not $To) { $best = [IO.DriveInfo]::GetDrives() | Where-Object { $_.IsReady -and $_.DriveType -eq 'Fixed' } | Sort-Object AvailableFreeSpace -Descending | Select-Object -First 1; $To = "$($best.Name)Vanta" }
$w.Add_ContentRendered({ try { Read-PC $To; $u.PC.Text = $s.plan.pc; $u.Folder.Text = $To; Show-Page 'Start' 'Next' '' ''; Update-Folder } catch { Show-Fault "Vanta can’t run on this PC" $_.Exception.Message '' }; $tick.Start() })
Show-Page 'Start' 'Next' '' ''; $u.PC.Text = 'Looking at your PC'; $u.Next.IsEnabled = $false
$w.ShowDialog() | Out-Null
