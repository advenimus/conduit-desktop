// Which Phosphor drawing stands for each name, in registry order. circleFilled is the state dot
// every pack shares. A weight other than "regular" is an "on" state, or a drawing too faint without it.

const row = (name, icon, weight = "regular") => ({ name, icon, weight });

export const PHOSPHOR_MAPPING = Object.freeze([
  // Actions
  row("close", "X"),
  row("plus", "Plus"),
  row("check", "Check"),
  row("search", "MagnifyingGlass"),
  row("trash", "Trash"),
  row("pencil", "PencilSimple"),
  row("copy", "Copy"),
  row("refresh", "ArrowsClockwise"),
  row("send", "PaperPlaneRight"),
  row("download", "DownloadSimple"),
  row("upload", "UploadSimple"),
  row("externalLink", "ArrowSquareOut"),
  row("login", "SignIn"),
  row("logout", "SignOut"),
  row("restore", "ArrowCounterClockwise"),
  row("rewind", "ClockCounterClockwise"),
  row("undo", "ArrowUUpLeft"),
  row("compose", "NotePencil"),
  row("settings", "Gear"),
  row("eye", "Eye"),
  row("eyeOff", "EyeSlash"),

  // Navigation
  row("home", "House"),
  row("arrowLeft", "ArrowLeft"),
  row("arrowRight", "ArrowRight"),
  row("arrowUp", "ArrowUp"),
  row("arrowsExchange", "ArrowsLeftRight"),
  row("chevronDown", "CaretDown"),
  row("chevronLeft", "CaretLeft"),
  row("chevronRight", "CaretRight"),

  // Status
  row("alertCircle", "WarningCircle"),
  row("alertTriangle", "Warning"),
  row("infoCircle", "Info"),
  row("circleCheck", "CheckCircle"),
  row("circleX", "XCircle"),
  row("circleStop", "StopCircle"),
  row("ban", "Prohibit"),
  row("hand", "HandPalm"),
  row("loader", "CircleNotch"),
  row("wifiOff", "WifiSlash"),

  // Security
  row("lock", "Lock"),
  row("lockOpen", "LockOpen"),
  row("key", "Key"),
  row("shield", "Shield"),
  row("shieldCheck", "ShieldCheck"),
  row("shieldLock", "Vault"),
  row("fingerprint", "FingerprintSimple"),

  // Files and folders
  row("file", "File"),
  row("fileCode", "FileCode"),
  row("fileImport", "FileArrowDown"),
  row("filePlus", "FilePlus"),
  row("fileText", "FileText"),
  row("fileX", "FileX"),
  row("folder", "Folder"),
  row("folderOpen", "FolderOpen"),
  row("folderPlus", "FolderPlus"),

  // People
  row("user", "User"),
  row("users", "Users"),
  row("crown", "Crown"),

  // Connection types
  row("terminal", "TerminalWindow"),
  row("terminalAlt", "Terminal"),
  row("desktop", "Desktop"),
  row("globe", "Globe"),
  row("globeWww", "GlobeHemisphereWest"),
  row("server", "ComputerTower"),
  row("serverAlt", "HardDrives"),
  row("devices", "Devices"),
  row("network", "Network"),
  row("plug", "Plug"),
  row("plugDisconnected", "LinkBreak"),

  // Favorites
  row("star", "Star"),
  row("starFilled", "Star", "fill"),
  row("pin", "PushPin"),
  row("pinFilled", "PushPin", "fill"),
  row("archive", "Archive"),
  row("archiveRestore", "BoxArrowUp"),

  // Data
  row("database", "Database"),
  row("history", "ClockCounterClockwise"),
  row("calendar", "CalendarBlank"),
  row("clock", "Clock"),
  row("tag", "Tag"),
  row("notes", "Notepad"),
  row("bookmark", "BookmarkSimple"),

  // Communication
  row("mail", "EnvelopeSimple"),
  row("message", "ChatCircle"),
  row("messageChatbot", "ChatCircleDots"),

  // Cloud
  row("cloud", "Cloud"),
  row("cloudOff", "CloudSlash"),
  row("cloudDownload", "CloudArrowDown"),
  row("cloudSync", "CloudCheck"),

  // Automation
  row("tool", "Wrench"),
  row("stack", "Stack"),
  row("bolt", "Lightning"),
  row("rocket", "Rocket"),

  // Media and controls
  row("playerPlay", "Play"),
  row("pauseCircle", "PauseCircle"),
  row("playerStop", "Stop"),
  row("playerStopFilled", "Stop", "fill"),
  row("playerSkipForward", "SkipForward"),

  // Input
  row("keyboard", "Keyboard"),
  row("qrcode", "QrCode"),
  row("target", "Crosshair"),

  // Appearance
  row("palette", "Palette"),
  row("icons", "Shapes"),
  row("photo", "Image"),

  // Devices
  row("deviceMobile", "DeviceMobile"),

  // Misc
  row("hammer", "Hammer"),
  row("bug", "BugBeetle"),
  row("floppy", "FloppyDisk"),

  // Markdown toolbar
  row("bold", "TextB"),
  row("italic", "TextItalic"),
  row("strikethrough", "TextStrikethrough"),
  row("heading1", "TextHOne"),
  row("heading2", "TextHTwo"),
  row("link", "Link"),
  row("code", "Code"),
  row("list", "ListBullets"),
  row("listNumbers", "ListNumbers"),
  row("table", "Table"),
  row("quote", "Quotes"),

  // Layout and chrome
  row("menu", "List"),
  row("splitHorizontal", "SquareSplitHorizontal"),
  row("splitVertical", "SquareSplitVertical"),
  row("sidebarShow", "SidebarSimple"),
  row("sidebarHide", "SidebarSimple"),
  row("ellipsis", "DotsThree", "bold"),

  // Editing
  row("textCursor", "CursorText"),
]);
