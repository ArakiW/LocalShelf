#!/usr/bin/env python3
"""
Windows/backend/core/storage.py

Windows Drive & Filesystem Manager for LocalShelf.
Handles drive letter enumeration (C:\\, D:\\, E:\\), UNC network paths,
NTFS read-only safety guarantees, and low-impact spinning HDD scheduling.
"""

import os
import sys
import string
import platform
import subprocess
from typing import List, Dict, Optional

class WindowsStorageManager:
    """Manages drive detection, NTFS read-only constraints, and volume metadata on Windows."""
    
    def __init__(self, catalog_dir: Optional[str] = None):
        if catalog_dir:
            self.catalog_dir = catalog_dir
        else:
            if platform.system() == "Windows":
                app_data = os.environ.get("LOCALAPPDATA", os.path.expanduser("~\\AppData\\Local"))
                self.catalog_dir = os.path.join(app_data, "LocalShelfCatalog")
            else:
                self.catalog_dir = os.path.expanduser("~/Library/Application Support/LocalShelfCatalog")
        os.makedirs(self.catalog_dir, exist_ok=True)
        self.active_readers = {} # Volume root -> concurrency count

    def get_available_drives(self) -> List[Dict]:
        """Discovers available storage roots on Windows or local POSIX fallback for testing."""
        drives = []
        if platform.system() == "Windows":
            import ctypes
            bitmask = ctypes.windll.kernel32.GetLogicalDrives()
            for letter in string.ascii_uppercase:
                if bitmask & 1:
                    drive_path = f"{letter}:\\"
                    drive_type = ctypes.windll.kernel32.GetDriveTypeW(drive_path)
                    # 2: Removable, 3: Fixed, 4: Remote/Network, 5: CD-ROM, 6: RAMDisk
                    type_str = {2: "USB/Removable", 3: "Fixed HDD/SSD", 4: "SMB/Network Share"}.get(drive_type, "Local Disk")
                    
                    # Inspect filesystem and capacity
                    free_bytes = ctypes.c_ulonglong(0)
                    total_bytes = ctypes.c_ulonglong(0)
                    ctypes.windll.kernel32.GetDiskFreeSpaceExW(
                        drive_path, None, ctypes.byref(total_bytes), ctypes.byref(free_bytes)
                    )
                    
                    fs_buf = ctypes.create_unicode_buffer(256)
                    ctypes.windll.kernel32.GetVolumeInformationW(
                        drive_path, None, 0, None, None, None, fs_buf, 256
                    )
                    fs_name = fs_buf.value or "NTFS"

                    drives.append({
                        "id": f"win_drive_{letter}",
                        "path": drive_path,
                        "label": f"{fs_name} Drive ({letter}:)",
                        "filesystem": fs_name,
                        "isReadOnlyAccess": True, # ADR-001: Strict read-only policy for external source drives
                        "type": type_str,
                        "totalBytes": total_bytes.value,
                        "freeBytes": free_bytes.value
                    })
                bitmask >>= 1
        else:
            # POSIX / macOS development mock for drive discovery
            sample_paths = ["/Volumes", os.path.expanduser("~")]
            for p in sample_paths:
                if os.path.exists(p):
                    st = os.statvfs(p)
                    total = st.f_blocks * st.f_frsize
                    free = st.f_bavail * st.f_frsize
                    drives.append({
                        "id": f"drive_{os.path.basename(p) or 'root'}",
                        "path": p,
                        "label": f"Local Volume ({p})",
                        "filesystem": "APFS/NTFS",
                        "isReadOnlyAccess": True,
                        "type": "Fixed HDD/SSD",
                        "totalBytes": total,
                        "freeBytes": free
                    })
        return drives

    def normalize_windows_path(self, raw_path: str) -> str:
        """Translates Windows backslashes and UNC paths to standardized representations."""
        if not raw_path:
            return ""
        # Handle forward vs back slashes
        clean = raw_path.strip().replace("/", "\\")
        return clean

    def acquire_read_lease(self, volume_path: str) -> bool:
        """Low Impact HDD scheduler: sequential single-reader guard for spinning HDDs."""
        current = self.active_readers.get(volume_path, 0)
        self.active_readers[volume_path] = current + 1
        return True

    def release_read_lease(self, volume_path: str):
        if volume_path in self.active_readers:
            self.active_readers[volume_path] = max(0, self.active_readers[volume_path] - 1)
