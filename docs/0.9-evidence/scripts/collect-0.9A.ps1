# 0.9-A 官方功能清单取证脚本（只读）
# 用途：从主机 upstream/master 与客户端参考树 moonlight-qt HEAD 提取源码行号证据，
#       原始输出落 docs/0.9-evidence/host/*.txt 与 docs/0.9-evidence/client/*.txt。
# 用法：pwsh -File docs\0.9-evidence\scripts\collect-0.9A.ps1
$ErrorActionPreference = 'Stop'
$clientRepo = 'D:\dev\SunMoonLink'
$hostRepo = 'D:\dev_fork\Sunshine-Foundation'
$qtRepo = 'D:\dev_fork\_ref\moonlight-qt'
$out = Join-Path $clientRepo 'docs\0.9-evidence'

function Dump($title, $repo, $argsList) {
    "### $title" | Write-Host
    $cmd = "git -C `"$repo`" " + ($argsList -join ' ')
    $text = @("`$ $cmd")
    $outText = & git -C $repo @argsList 2>&1 | Out-String -Width 400
    $text += $outText
    return ($text -join "`n")
}

# 0. 基线
$b = @()
$b += "0.9-A 清单取证基线（只读）"
$b += "采集时间：$(Get-Date -Format 'yyyy-MM-dd HH:mm:ss zzz')"
$b += ""
$b += "[客户端仓] $clientRepo"
$b += (Dump 'client HEAD' $clientRepo @('rev-parse','HEAD'))
$b += (Dump 'client branch' $clientRepo @('branch','--show-current'))
$b += (Dump 'client status' $clientRepo @('status','--short'))
$b += (Dump 'client version' $clientRepo @('grep','-n','-E','"version"|"buildVersion"','--','package.json'))
$b += ""
$b += "[主机仓] $hostRepo"
$b += (Dump 'host HEAD' $hostRepo @('rev-parse','HEAD'))
$b += (Dump 'host branch' $hostRepo @('branch','--show-current'))
$b += (Dump 'host status' $hostRepo @('status','--short'))
$b += (Dump 'host upstream/master' $hostRepo @('rev-parse','upstream/master'))
$b += (Dump 'host fork ahead count' $hostRepo @('rev-list','--count','upstream/master..HEAD'))
$b += ""
$b += "[moonlight-qt 参考树] $qtRepo"
$b += "开工时间：2026-12-30 23:49:44 +08:00"
$b += (Dump 'qt HEAD' $qtRepo @('rev-parse','HEAD'))
$b += (Dump 'qt branch' $qtRepo @('branch','--show-current'))
$b += (Dump 'qt status' $qtRepo @('status','--short'))
$b += (Dump 'qt remote tip (ls-remote origin master)' $qtRepo @('ls-remote','origin','master'))
$b += "冻结口径：本地 HEAD 15b25fa0d88ac56a11e81993f94edf4684930073 与远端 tip 292c58a594c5f34047c8dc3238b79607f07cde96 不一致 —— 本账冻结在 15b25fa0，不追新。"
$b += "文件树清单（主机 upstream/master src 顶层关键目录）："
$b += (Dump 'host src tree' $hostRepo @('ls-tree','-r','--name-only','upstream/master','src'))
$b += "文件树清单（客户端 moonlight-qt app）："
$b += (Dump 'qt app tree' $qtRepo @('ls-tree','-r','--name-only','HEAD','app'))
($b -join "`n") | Set-Content -Encoding utf8 (Join-Path $out '00-基线.txt')

$hostDumps = @(
  @{ f='01-audio.txt'; t='主机 M1 音频'; g=@(
      @('grep','-n','-E','OPUS_APPLICATION_RESTRICTED_LOWDELAY|packetDuration|frame_size =|SAMPLE_RATE|map_stream|audio_sink_plan|sink_for|muted_route|wait_default_output|is_audio_ctx_sink_available|CODEC_MAT_LIVE|MAX_STREAM_CONFIG','upstream/master','--','src/audio.cpp','src/audio.h'),
      @('grep','-n','-E','"(audio_sink|virtual_sink|keep_sink_default|host_audio|stream_audio|stream_mic|install_steam_audio_drivers|mat_live)"','upstream/master','--','src/config.cpp'),
      @('grep','-n','-E','MIC_STREAM_PORT|opus/48000/2|a=rtpmap:96','upstream/master','--','src/rtsp.cpp','src/stream.h')
  )},
  @{ f='02-video.txt'; t='主机 M2 视频'; g=@(
      @('grep','-n','-E','"(qp|min_threads|hevc_mode|av1_mode|sw_preset|sw_tune|nvenc_preset|nvenc_frame_budget_guard|nvenc_vbv_increase|nvenc_spatial_aq|nvenc_twopass|nvenc_h264_cavlc|nvenc_split_encode|nvenc_lookahead_depth|nvenc_lookahead_level|nvenc_temporal_filter|nvenc_rate_control|nvenc_target_quality|nvenc_cuda_array_input|nvenc_realtime_hags|nvenc_manage_driver_settings|nvenc_vdd_force_vsync|nvenc_opengl_vulkan_on_dxgi|nvenc_latency_over_power|qsv_preset|qsv_coder|qsv_slow_hevc|amd_quality|amd_rc|amd_coder|amd_usage|amd_preanalysis|amd_vbaq|amd_enforce_hrd|amd_qvbr_quality|amd_ltr_frames|amd_slices_per_frame|amd_avcodec_compat|amd_vpe|amd_hevc_gop_size|amd_multi_hw_instance|amd_high_motion_qb|amd_lowlatency_mode|amd_input_queue_size|amd_av1_latency_mode|vt_coder|vt_software|vt_realtime|vaapi_strict_rc_buffer|capture|encoder|adapter_name|max_bitrate|variable_refresh_rate|minimum_fps_target|input_activity_boost|input_activity_boost_fps|input_activity_boost_window_ms|hdr_luminance_analysis|wgc_disable_secure_desktop|dynamic_resolution_follow_display|video_pacing_threshold|fec_percentage|fec_auto|fec_auto_max_percentage|capture_cursor|downscaling_quality|capture_compute_shader)"','upstream/master','--','src/config.cpp'),
      @('grep','-n','-E','fec|FEC|encoder_availability|encoders|video_format|colorspace|minimum_frame_time|packet_size','upstream/master','--','src/video.cpp','src/stream.cpp')
  )},
  @{ f='03-input.txt'; t='主机 M3 输入'; g=@(
      @('grep','-n','-E','"(keybindings|key_rightalt_to_key_win|back_button_timeout|key_repeat_frequency|key_repeat_delay|gamepad|ds4_back_as_touchpad_click|motion_as_ds4|touchpad_as_ds4|enable_dsu_server|client_gamepad_override|dsu_server_port|mouse|keyboard|controller|always_send_scancodes|high_resolution_scrolling|native_pen_touch|native_touchpad_optimization|virtual_mouse|amf_draw_mouse_cursor|clipboard_sync)"','upstream/master','--','src/config.cpp'),
      @('ls-tree','-r','--name-only','upstream/master','src/ds5','src/haptics','src/platform/windows/ds5','src/platform/windows/dsu_server.cpp','src/platform/windows/virtual_mouse.cpp','src/input.cpp','src/platform/windows/input.cpp'),
      @('grep','-n','-E','virtual_mouse|dsu|keybindings|keyboard|mouse|controller|touch|pen','upstream/master','--','src/input.cpp','src/platform/windows/input.cpp')
  )},
  @{ f='04-display.txt'; t='主机 M4 显示'; g=@(
      @('grep','-n','-E','enum class|no_operation|ensure_active|ensure_primary|ensure_only_display|ensure_secondary|automatic|manual|display_off','upstream/master','--','src/display_device/parsed_config.h','src/display_device/parsed_config.cpp'),
      @('grep','-n','-E','"(display_device_prep|resolution_change|manual_resolution|refresh_rate_change|manual_refresh_rate|hdr_prep|output_name|vdd_keep_enabled|vdd_headless_create|vdd_reuse|vdd_vulkan_hdr_bridge|vdd_privacy_screen|vdd_privacy_image)"','upstream/master','--','src/config.cpp'),
      @('grep','-n','-E','/displays|display-scale|rotate-display','upstream/master','--','src/nvhttp.cpp'),
      @('ls-tree','-r','--name-only','upstream/master','src/display_device','src/platform/windows/display_device','src/platform/windows/display_vdd.cpp','src/platform/windows/display_cursor.cpp','src/platform/windows/privacy_screen.cpp'),
      @('grep','-n','-E','restore|apply|hdr|topology|ensure_only_display|display_off|settings_restore','upstream/master','--','src/display_device/session.cpp','src/platform/windows/display_device/settings_restore.cpp')
  )},
  @{ f='05-network.txt'; t='主机 M5 网络与协议'; g=@(
      @('grep','-n','-E','PORT_HTTP|PORT_HTTPS|RTSP_SETUP_PORT|VIDEO_STREAM_PORT|CONTROL_PORT|AUDIO_STREAM_PORT|MIC_STREAM_PORT|map_port|47989','upstream/master','--','src/network.h','src/network.cpp','src/stream.h','src/rtsp.h','src/nvhttp.h','src/confighttp.h'),
      @('grep','-n','-E','"(lan_encryption_mode|wan_encryption_mode|origin_web_ui_allowed|external_ip|external_endpoints|stun_servers|network_external_check|usb_forwarding_enabled|usb_forwarding_port|usb_wired_streaming_enabled|remote_connect_enabled|file_mapping_port|pkey|cert|credentials_file|address_family)"','upstream/master','--','src/config.cpp'),
      @('grep','-n','resource\[','upstream/master','--','src/nvhttp.cpp'),
      @('ls-tree','-r','--name-only','upstream/master','src/upnp.cpp','src/nat_discovery.cpp','src/usb_stream_tunnel.cpp','src/file_mapping','src/file_transfer','src/clipboard_http.cpp','src/rtsp.cpp','src/stream.cpp'),
      @('grep','-n','-E','OPTIONS|ANNOUNCE|SETUP|PLAY|TEARDOWN|GET_PARAMETER','upstream/master','--','src/rtsp.cpp')
  )},
  @{ f='06-management.txt'; t='主机 M6 管理面与 Web API'; g=@(
      @('grep','-n','-E','server\.resource|/\^?api','upstream/master','--','src/confighttp/auth.cpp','src/confighttp/configuration.cpp','src/confighttp/apps.cpp','src/confighttp/apps_scan.cpp','src/confighttp/clients.cpp','src/confighttp/network.cpp','src/confighttp/doctor.cpp','src/confighttp/systeminfo.cpp','src/confighttp/telemetry.cpp','src/confighttp/diagnostics.cpp','src/confighttp/ui_layout.cpp'),
      @('grep','-n','-E','server\.resource','upstream/master','--','src/tray/tray_http.cpp','src/widget_http.cpp','src/confighttp/pairing.cpp','src/clipboard_http.cpp','src/file_transfer','src/ai/http.cpp'),
      @('ls-tree','-r','--name-only','upstream/master','src/confighttp'),
      @('grep','-n','-E','/api/auth|/api/config|/api/apps|/api/clients|/api/pin|telemetry|/api/network|/api/system/info|/api/doctor','upstream/master','--','src/confighttp/auth.cpp','src/confighttp/configuration.cpp')
  )},
  @{ f='07-pairing.txt'; t='主机 M7 配对与信任'; g=@(
      @('grep','-n','-E','^/pair|\^/pair|\^/api/pin|pair_max_attempts|client_fingerprint|approve-remote-enrollment|/api/clients|preset_pin|pairing_pending','upstream/master','--','src/nvhttp.cpp','src/confighttp/clients.cpp','src/config.cpp','src/nvhttp/pairing.cpp','src/nvhttp/preset_pin.cpp','src/nvhttp/pairing_pending.cpp'),
      @('grep','-n','-E','CA_DIR|PRIVATE_KEY_FILE|CERTIFICATE_FILE|credentials_file|generate_cert|load_cert|client_cert','upstream/master','--','src/config.cpp','src/nvhttp.cpp','src/nvhttp/pairing.cpp','src/crypto.cpp'),
      @('ls-tree','-r','--name-only','upstream/master','src/nvhttp/pairing.cpp','src/nvhttp/pairing.h','src/nvhttp/pairing_pending.cpp','src/nvhttp/pairing_pending.h','src/nvhttp/preset_pin.cpp','src/client_fingerprint.cpp','src/client_interface.cpp')
  )}
)

foreach ($m in $hostDumps) {
    $parts = @("0.9-A $($m.t) 取证（基准 upstream/master 43f2f41c410fe2fb4515b12f64e571ae959dfd79）")
    foreach ($g in $m.g) { $parts += (Dump ($g -join ' ') $hostRepo $g) }
    ($parts -join "`n") | Set-Content -Encoding utf8 (Join-Path $out "host\$($m.f)")
}

$clientDumps = @(
  @{ f='01-quality.txt'; t='客户端 画质'; g=@(
      @('grep','-n','-E','enum AudioConfig|enum VideoCodecConfig|enum VideoDecoderSelection|enum RendererSelection|enum WindowMode|enum UIDisplayMode|enum Language|enum CaptureSysKeysMode|Q_PROPERTY','HEAD','--','app/settings/streamingpreferences.h'),
      @('grep','-n','-E','SER_WIDTH|SER_HEIGHT|SER_FPS|SER_BITRATE|SER_UNLOCK_BITRATE|SER_AUTOADJUSTBITRATE|SER_VSYNC|SER_HDR|SER_YUV444|SER_GAMEOPTS|SER_FRAMEPACING|SER_SHOWPERFOVERLAY|SER_CONNWARNINGS|SER_CONFWARNINGS|SER_DETECTNETBLOCKING|width = settings|height = settings|fps = settings|enableHdr = settings|videoCodecConfig|videoDecoderSelection|rendererSelection|getDefaultBitrate','HEAD','--','app/settings/streamingpreferences.cpp'),
      @('grep','-n','-E','VCC_FORCE|VIDEO_FORMAT_|enableHdr|enableYuv444|kbps|bitrateKbps','HEAD','--','app/streaming/session.cpp'),
      @('grep','-n','-E','class OverlayManager|OverlayDebug|setOverlayState','HEAD','--','app/streaming/video/overlaymanager.h','app/streaming/video/overlaymanager.cpp')
  )},
  @{ f='02-audio.txt'; t='客户端 音频'; g=@(
      @('grep','-n','-E','SER_AUDIOCFG|SER_HOSTAUDIO|SER_MUTEONFOCUSLOSS|audioConfig = static_cast|playAudioOnHost|muteOnFocusLoss','HEAD','--','app/settings/streamingpreferences.cpp'),
      @('grep','-n','-E','createAudioRenderer|SdlAudioRenderer|SLAudioRenderer|getAudioRendererCapabilities|CAPABILITY_|opus_multistream|samplesPerFrame|sampleRate = 48000','HEAD','--','app/streaming/audio/audio.cpp'),
      @('grep','-n','-E','samples = SDL_max|LiGetPendingAudioDuration|SDL_GetQueuedAudioSize|SDL_QueueAudio','HEAD','--','app/streaming/audio/renderers/sdlaud.cpp')
  )},
  @{ f='03-input.txt'; t='客户端 输入'; g=@(
      @('grep','-n','-E','SER_ABSMOUSEMODE|SER_ABSTOUCHMODE|SER_CAPTURESYSKEYS|SER_SWAPMOUSEBUTTONS|SER_REVERSESCROLL|SER_MULTICONT|SER_SWAPFACEBUTTONS|SER_BACKGROUNDGAMEPAD|SER_GAMEPADMOUSE|absoluteMouseMode = settings|absoluteTouchMode = settings|captureSysKeysMode = static_cast|swapMouseButtons = settings|reverseScrollDirection = settings|multiController = settings|swapFaceButtons = settings|backgroundGamepad = settings|gamepadMouse = settings','HEAD','--','app/settings/streamingpreferences.cpp'),
      @('grep','-n','-E','m_MultiController|m_GamepadMouse|m_SwapFaceButtons|ALLOW_BACKGROUND_EVENTS|m_CaptureSystemKeysMode|shouldGrab|SDL_SetWindowGrab|m_AbsoluteTouchMode|handleTouchFingerEvent|CSK_','HEAD','--','app/streaming/input/input.cpp'),
      @('grep','-n','-E','Detected keyboard grab toggle combo|m_CaptureSystemKeysMode|scancodes|keycode|keyboard','HEAD','--','app/streaming/input/keyboard.cpp'),
      @('grep','-n','-E','rumble|rumbleTriggers|setMotionEventState|setControllerLED|touchpad|LI_CCAP_|m_SwapFaceButtons|gamepadMouse|SwapFaceButtons','HEAD','--','app/streaming/input/gamepad.cpp'),
      @('grep','-n','-E','LiSendMouse|absolute|relative|Lock|lock|Capture','HEAD','--','app/streaming/input/mouse.cpp'),
      @('ls-tree','-r','--name-only','HEAD','app/streaming/input/abstouch.cpp','app/streaming/input/reltouch.cpp','app/gui/GamepadMapper.qml','app/settings/mappingmanager.cpp')
  )},
  @{ f='04-display.txt'; t='客户端 显示'; g=@(
      @('grep','-n','-E','WM_FULLSCREEN|WM_FULLSCREEN_DESKTOP|WM_WINDOWED|recommendedFullScreenMode|UI_WINDOWED|UI_MAXIMIZED|UI_FULLSCREEN|SER_FULLSCREEN|SER_KEEPAWAKE|keepAwake = settings','HEAD','--','app/settings/streamingpreferences.h','app/settings/streamingpreferences.cpp'),
      @('grep','-n','-E','m_FullScreenFlag|SDL_WINDOW_FULLSCREEN|windowMode|m_IsFullScreen|SDL_GetWindowDisplayIndex|SDL_GetDisplayBounds|SDL_WINDOWPOS_CENTERED_DISPLAY|SetWindowDisplayMode|SDL_SetWindowDisplayMode','HEAD','--','app/streaming/session.cpp'),
      @('grep','-n','-E','keepAwake|PreventDisplaySleep|SDL_DisableScreenSaver|gamingInput','HEAD','--','app/streaming/session.cpp','app/platform','app/main.cpp')
  )},
  @{ f='05-session.txt'; t='客户端 会话控制'; g=@(
      @('grep','-n','-E','LiStartConnection|LiStopConnection|LiInterruptConnection|quitAppAfter|autoAdjustBitrate|connectionWarnings|configurationWarnings|showPerformanceOverlay|muteOnFocusLoss|keepAwake','HEAD','--','app/streaming/session.cpp'),
      @('ls-tree','-r','--name-only','HEAD','app/cli'),
      @('grep','-n','-E','quitAppAfter|m_IsReconnected|reconnect|autoAdjustBitrate','HEAD','--','app/backend','app/cli','app/streaming/bandwidth.cpp'),
      @('grep','-n','-E','LiStartConnection|LiStopConnection','HEAD','--','app/streaming/session.cpp')
  )},
  @{ f='06-ui.txt'; t='客户端 界面项'; g=@(
      @('grep','-n','-E','SER_LANGUAGE|language = static_cast|SER_MDNS|enableMdns = settings|SER_RICHPRESENCE|richPresence = settings|SER_QUITAPPAFTER|quitAppAfter = settings','HEAD','--','app/settings/streamingpreferences.cpp'),
      @('ls-tree','-r','--name-only','HEAD','app/gui','app/backend','app/cli'),
      @('grep','-n','-E','SettingsView|StackView|Settings|CheckBox|Slider|ComboBox','HEAD','--','app/gui/SettingsView.qml'),
      @('grep','-n','-E','AppView|GridView|CenteredGridView|appgrid|AppModel','HEAD','--','app/gui/AppView.qml','app/gui/CenteredGridView.qml','app/gui/main.qml')
  )}
)

foreach ($m in $clientDumps) {
    $parts = @("0.9-A $($m.t) 取证（基准 moonlight-qt 15b25fa0d88ac56a11e81993f94edf4684930073）")
    foreach ($g in $m.g) { $parts += (Dump ($g -join ' ') $qtRepo $g) }
    ($parts -join "`n") | Set-Content -Encoding utf8 (Join-Path $out "client\$($m.f)")
}
Write-Host 'done'
