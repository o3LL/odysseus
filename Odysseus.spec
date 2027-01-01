# -*- mode: python ; coding: utf-8 -*-


a = Analysis(
    ['launcher.py'],
    pathex=[],
    binaries=[],
    datas=[
        ('licenses', 'licenses'), ('THIRD_PARTY_PROVENANCE.json', '.'), ('ACKNOWLEDGMENTS.md', '.'),
        ('HARNESS_VERSION', '.'), ('.env.example', '.'),
        ('static', 'static'), ('scripts', 'scripts'), ('config', 'config'),
        ('resources', 'resources'), ('integrations', 'integrations'),
        ('mcp_servers', 'mcp_servers'), ('services/hwfit/data', 'services/hwfit/data'),
        # Source files the app reads as text, to run them elsewhere.
        ('routes/cookbook/package_probe.py', 'routes/cookbook'),
        ('services/hwfit/kv_cache.py', 'services/hwfit'),
        ('services/cookbook/llama_prebuilt.py', 'services/cookbook'),
        ('src/live_browser_stealth.js', 'src'),
    ],
    # Started as scripts, so PyInstaller does not see them or what they import.
    hiddenimports=[
        'src.containment_worker',
        'mcp_servers.email_server', 'mcp_servers.image_gen_server',
        'mcp_servers.memory_server', 'mcp_servers.rag_server',
    ],
    hookspath=[],
    hooksconfig={},
    runtime_hooks=[],
    excludes=[],
    noarchive=False,
    optimize=0,
)
pyz = PYZ(a.pure)

exe = EXE(
    pyz,
    a.scripts,
    [],
    exclude_binaries=True,
    name='Odysseus',
    debug=False,
    bootloader_ignore_signals=False,
    strip=False,
    upx=True,
    console=False,
    disable_windowed_traceback=False,
    argv_emulation=False,
    target_arch=None,
    codesign_identity=None,
    entitlements_file=None,
    icon=['static\\icon.ico'],
)
coll = COLLECT(
    exe,
    a.binaries,
    a.datas,
    strip=False,
    upx=True,
    upx_exclude=[],
    name='Odysseus',
)
